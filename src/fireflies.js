const DEFAULTS = {
  count: 120,
  colors: { light: ["hsl(99.21, 69.66%, 28.43%)", "hsl(165.76, 88.06%, 26.27%)", "hsl(33.04, 92.94%, 33.33%)"], dark: ["hsl(78.39, 100%, 75.69%)", "hsl(153.71, 81.65%, 78.63%)", "hsl(45.96, 100%, 81.57%)"] },
  theme: "auto",
  backgroundColors: { light: null, dark: null },
  maxBlur: 12,
  maxFPS: 60,
  depth: [-400, 400],
  focus: 0,
  speed: { x: [-14, 14], y: [-22, 22], z: [-30, 30] },
  lifespan: [180, 650],
  radius: [1, 2.6],
  opacity: 0.85,
  pixelRatio: undefined,
  autoStart: true,
  createParticle: undefined,
  random: Math.random,
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const mix = (min, max, amount) => min + (max - min) * amount;

function number(value, name, min = -Infinity, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a finite number between ${min} and ${max}`);
  }
}

function range(value, name, min = -Infinity, strict = false) {
  if (!Array.isArray(value) || value.length !== 2) throw new TypeError(`${name} must be [min, max]`);
  value.forEach((item) => number(item, name, min));
  if (value[0] > value[1] || (strict && value[0] === value[1])) throw new RangeError(`${name} has invalid bounds`);
}

function normalize(options, previous = DEFAULTS) {
  const next = {
    ...previous, ...options,
    speed: { ...previous.speed, ...options.speed },
    backgroundColors: { ...previous.backgroundColors, ...options.backgroundColors },
  };
  number(next.count, "count", 0, 10000);
  if (!Number.isInteger(next.count)) throw new RangeError("count must be an integer");
  const palettes = Array.isArray(next.colors) ? [next.colors] : [next.colors?.light, next.colors?.dark];
  if (palettes.some((palette) => !Array.isArray(palette) || !palette.length || palette.some((color) => typeof color !== "string" || !color.trim()))) {
    throw new TypeError("colors must be a non-empty CSS color array or { light: [...], dark: [...] }");
  }
  if (!["auto", "light", "dark"].includes(next.theme)) throw new TypeError("theme must be auto, light, or dark");
  for (const theme of ["light", "dark"]) {
    const color = next.backgroundColors[theme];
    if (color !== null && (typeof color !== "string" || !color.trim())) throw new TypeError(`backgroundColors.${theme} must be a CSS color or null`);
  }
  number(next.maxBlur, "maxBlur", 0, 64);
  number(next.maxFPS, "maxFPS", 1, 240);
  range(next.depth, "depth", -Infinity, true);
  number(next.focus, "focus", next.depth[0], next.depth[1]);
  for (const axis of ["x", "y", "z"]) range(next.speed[axis], `speed.${axis}`);
  range(next.lifespan, "lifespan", Number.EPSILON);
  range(next.radius, "radius", 0.25);
  number(next.radius[1], "radius maximum", 0.25, 32);
  number(next.opacity, "opacity", 0, 1);
  if (next.pixelRatio !== undefined) number(next.pixelRatio, "pixelRatio", 0.25, 4);
  if (typeof next.random !== "function") throw new TypeError("random must be a function");
  if (next.createParticle !== undefined && typeof next.createParticle !== "function") throw new TypeError("createParticle must be a function");
  if (typeof next.autoStart !== "boolean") throw new TypeError("autoStart must be a boolean");
  return {
    ...next,
    colors: Array.isArray(next.colors) ? [...next.colors] : { light: [...next.colors.light], dark: [...next.colors.dark] },
    backgroundColors: { ...next.backgroundColors },
    depth: [...next.depth], lifespan: [...next.lifespan], radius: [...next.radius],
    speed: Object.fromEntries(Object.entries(next.speed).map(([axis, bounds]) => [axis, [...bounds]])),
  };
}

// Actual separable Gaussian convolution for browsers without CanvasRenderingContext2D.filter.
function gaussianAlpha(context, width, height, sigma) {
  const data = context.getImageData(0, 0, width, height);
  const reach = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma ** 2)));
  const sum = kernel.reduce((total, weight) => total + weight, 0);
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const horizontal = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let alpha = 0;
      for (let k = -reach; k <= reach; k++) {
        if (x + k >= 0 && x + k < width) alpha += data.data[(y * width + x + k) * 4 + 3] * kernel[k + reach];
      }
      horizontal[y * width + x] = alpha;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let alpha = 0;
      for (let k = -reach; k <= reach; k++) {
        if (y + k >= 0 && y + k < height) alpha += horizontal[(y + k) * width + x] * kernel[k + reach];
      }
      const offset = (y * width + x) * 4;
      data.data[offset] = data.data[offset + 1] = data.data[offset + 2] = 255;
      data.data[offset + 3] = alpha;
    }
  }
  context.putImageData(data, 0, 0);
}

/** An independently owned canvas particle layer. All distances use CSS pixels. */
export class Fireflies {
  constructor(canvas, options = {}) {
    if (!canvas || typeof canvas.getContext !== "function" || !canvas.ownerDocument) {
      throw new TypeError("Pass an HTML canvas element to Fireflies");
    }
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    if (!this.context) throw new Error("A 2D canvas context is required");
    this._document = canvas.ownerDocument;
    this._window = this._document.defaultView;
    this._options = normalize(options);
    this._colorScheme = this._window.matchMedia?.("(prefers-color-scheme: dark)");
    this._particles = [];
    this._sprites = new Map();
    this._running = false;
    this._destroyed = false;
    this._frame = null;
    this._lastTime = null;
    this._nextFrameTime = null;
    this._tick = this._tick.bind(this);
    this._onTheme = () => {
      if (this._options.theme === "auto") {
        this._sprites.clear();
        this.render();
      }
    };
    this._onResize = () => this.resize();
    this._onVisibility = () => {
      this._lastTime = null;
      if (this._document.hidden) {
        this._window.cancelAnimationFrame(this._frame);
        this._frame = null;
      } else if (this._running && this._frame === null) {
        this._frame = this._window.requestAnimationFrame(this._tick);
      }
    };
    this.resize();
    this._fillParticles();
    if (this._window.ResizeObserver) {
      this._observer = new this._window.ResizeObserver(this._onResize);
      this._observer.observe(canvas);
    }
    this._window.addEventListener("resize", this._onResize);
    this._document.addEventListener("visibilitychange", this._onVisibility);
    this._colorScheme?.addEventListener("change", this._onTheme);
    if (this._options.autoStart) this.start();
    else this.render();
  }

  get running() { return this._running; }
  get theme() {
    return this._options.theme === "auto" ? (this._colorScheme?.matches ? "dark" : "light") : this._options.theme;
  }
  get options() { return normalize({}, this._options); }
  get particles() {
    return this._particles.map((particle) => {
      const { _colorIndex, _customColor, ...snapshot } = particle;
      return { ...snapshot, color: this._particleColor(particle), start: { ...particle.start }, position: { ...particle.position }, velocity: { ...particle.velocity } };
    });
  }

  _particleColor(particle) {
    if (particle._customColor || Array.isArray(this._options.colors)) return particle.color;
    const palette = this._options.colors[this.theme];
    return palette[particle._colorIndex % palette.length];
  }

  _assertAlive() {
    if (this._destroyed) throw new Error("This Fireflies instance has been destroyed");
  }

  _sample(bounds) { return mix(bounds[0], bounds[1], this._options.random()); }

  _createParticle(index) {
    const options = this._options;
    const custom = options.createParticle?.(index, { width: this.width, height: this.height, depth: [...options.depth] }, options.random) ?? {};
    const start = {
      x: custom.start?.x ?? this._sample([0, this.width]),
      y: custom.start?.y ?? this._sample([0, this.height]),
      z: custom.start?.z ?? this._sample(options.depth),
    };
    const velocity = Object.fromEntries(["x", "y", "z"].map((axis) => [axis, custom.velocity?.[axis] ?? this._sample(options.speed[axis])]));
    for (const axis of ["x", "y", "z"]) {
      number(start[axis], `particle.start.${axis}`);
      number(velocity[axis], `particle.velocity.${axis}`);
    }
    number(start.z, "particle.start.z", ...options.depth);
    const lifespan = custom.lifespan ?? this._sample(options.lifespan);
    const radius = custom.radius ?? this._sample(options.radius);
    const palette = Array.isArray(options.colors) ? options.colors : options.colors[this.theme];
    const colorIndex = Math.min(palette.length - 1, Math.floor(options.random() * palette.length));
    const color = custom.color ?? palette[colorIndex];
    number(lifespan, "particle.lifespan", Number.EPSILON);
    number(radius, "particle.radius", 0.25, 32);
    if (typeof color !== "string" || !color.trim()) throw new TypeError("particle.color must be a CSS color");
    return { start, position: { ...start }, velocity, lifespan, radius, color, distance: 0, _colorIndex: colorIndex, _customColor: custom.color !== undefined };
  }

  _fillParticles() {
    this._particles.length = Math.min(this._particles.length, this._options.count);
    while (this._particles.length < this._options.count) this._particles.push(this._createParticle(this._particles.length));
  }

  resize() {
    this._assertAlive();
    const bounds = this.canvas.getBoundingClientRect();
    const oldWidth = this.width;
    const oldHeight = this.height;
    this.width = Math.max(1, bounds.width);
    this.height = Math.max(1, bounds.height);
    this._ratio = this._options.pixelRatio ?? clamp(this._window.devicePixelRatio || 1, 0.25, 4);
    const width = Math.round(this.width * this._ratio);
    const height = Math.round(this.height * this._ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    if (oldWidth && oldHeight) {
      for (const particle of this._particles) {
        particle.position.x *= this.width / oldWidth;
        particle.position.y *= this.height / oldHeight;
      }
    }
    this._sprites.clear();
    this.render();
    return this;
  }

  /** Updates configuration immediately. Existing particles keep their trajectories unless reset is true. */
  configure(options, { reset = false } = {}) {
    this._assertAlive();
    const next = normalize(options, this._options);
    const depthChanged = next.depth.some((value, i) => value !== this._options.depth[i]);
    this._options = next;
    if (reset || depthChanged) this._particles = [];
    this._fillParticles();
    this._lastTime = null;
    this.resize();
    return this;
  }

  start() {
    this._assertAlive();
    if (this._running) return this;
    this._running = true;
    this._lastTime = null;
    if (!this._document.hidden) this._frame = this._window.requestAnimationFrame(this._tick);
    return this;
  }

  stop() {
    this._assertAlive();
    this._running = false;
    this._window.cancelAnimationFrame(this._frame);
    this._frame = null;
    this._lastTime = null;
    return this;
  }

  _tick(timestamp) {
    if (!this._running) return;
    if (this._lastTime === null) {
      this._lastTime = timestamp;
      this._nextFrameTime = timestamp + 1000 / this._options.maxFPS;
      this.render();
    } else if (timestamp + 0.001 >= this._nextFrameTime) {
      const elapsed = (timestamp - this._lastTime) / 1000;
      this._lastTime = timestamp;
      const interval = 1000 / this._options.maxFPS;
      this._nextFrameTime += (Math.floor(Math.max(0, timestamp - this._nextFrameTime) / interval) + 1) * interval;
      // Bound catch-up after a stalled main thread; pause/resume never jumps particles.
      this.update(Math.min(elapsed, Math.max(0.1, 1 / this._options.maxFPS)));
      this.render();
    }
    this._frame = this._window.requestAnimationFrame(this._tick);
  }

  /** Advance the simulation manually by seconds (use autoStart: false for an external loop). */
  update(seconds) {
    this._assertAlive();
    number(seconds, "seconds", 0, 1);
    const [near, far] = this._options.depth;
    const span = far - near;
    for (let i = 0; i < this._particles.length; i++) {
      const particle = this._particles[i];
      const { position, velocity } = particle;
      particle.distance += Math.hypot(velocity.x, velocity.y, velocity.z) * seconds;
      if (particle.distance >= particle.lifespan) {
        this._particles[i] = this._createParticle(i);
        continue;
      }
      position.x += velocity.x * seconds;
      position.y += velocity.y * seconds;
      // Reflect Z at the depth bounds, including multiple crossings in one update.
      const offset = position.z - near + velocity.z * seconds;
      const folded = ((offset % (2 * span)) + 2 * span) % (2 * span);
      position.z = near + (folded <= span ? folded : 2 * span - folded);
      if (folded === 0) velocity.z = Math.abs(velocity.z);
      else if (folded === span) velocity.z = -Math.abs(velocity.z);
      else if (folded > span) velocity.z = -velocity.z;
      // Wrap offscreen, including the soft edges of the largest Gaussian sprite.
      const margin = particle.radius * 1.5 + this._options.maxBlur * 3 + 2;
      for (const [axis, size] of [["x", this.width], ["y", this.height]]) {
        if (position[axis] < -margin || position[axis] > size + margin) {
          const extent = size + margin * 2;
          position[axis] = ((position[axis] + margin) % extent + extent) % extent - margin;
        }
      }
    }
    return this;
  }

  _sprite(color, radius, blur) {
    // Quantize cached sprites to avoid convolving a new image on every frame.
    radius = Math.round(radius * 4) / 4;
    blur = Math.min(this._options.maxBlur, Math.round(blur * 2) / 2);
    const padding = Math.ceil(blur * 3 + 2);
    const ratio = Math.min(this._ratio, 2, 128 / (radius + padding));
    const key = `${color}|${radius}|${blur}|${ratio}`;
    if (this._sprites.has(key)) return this._sprites.get(key);
    const canvas = this._document.createElement("canvas");
    const size = Math.ceil((radius + padding) * 2);
    canvas.width = canvas.height = Math.ceil(size * ratio);
    const context = canvas.getContext("2d");
    const nativeBlur = "filter" in context;
    if (nativeBlur && blur > 0) context.filter = `blur(${blur * ratio}px)`;
    context.fillStyle = "white";
    context.beginPath();
    context.arc(canvas.width / 2, canvas.height / 2, radius * ratio, 0, Math.PI * 2);
    context.fill();
    if (blur > 0 && !nativeBlur) gaussianAlpha(context, canvas.width, canvas.height, blur * ratio);
    if (nativeBlur) context.filter = "none";
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const sprite = { canvas, size: canvas.width / ratio };
    // A bounded cache also supports particle factories with many colors and radii.
    if (this._sprites.size >= 256) this._sprites.delete(this._sprites.keys().next().value);
    this._sprites.set(key, sprite);
    return sprite;
  }

  render() {
    this._assertAlive();
    const context = this.context;
    const options = this._options;
    context.setTransform(this._ratio, 0, 0, this._ratio, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, this.width, this.height);
    const background = options.backgroundColors[this.theme];
    if (background !== null) {
      context.fillStyle = background;
      context.fillRect(0, 0, this.width, this.height);
    }
    context.globalCompositeOperation = this.theme === "dark" ? "lighter" : "source-over";
    const focusDistance = Math.max(options.focus - options.depth[0], options.depth[1] - options.focus);
    for (const particle of this._particles) {
      const depth = (particle.position.z - options.depth[0]) / (options.depth[1] - options.depth[0]);
      const blur = options.maxBlur * Math.abs(particle.position.z - options.focus) / focusDistance;
      const radius = particle.radius * mix(1.4, 0.65, depth);
      const sprite = this._sprite(this._particleColor(particle), radius, blur);
      const progress = particle.distance / particle.lifespan;
      const stationary = particle.velocity.x === 0 && particle.velocity.y === 0 && particle.velocity.z === 0;
      const fade = stationary ? 1 : Math.min(1, progress / 0.08, (1 - progress) / 0.18);
      context.globalAlpha = options.opacity * fade * mix(1, 0.5, depth);
      context.drawImage(sprite.canvas, particle.position.x - sprite.size / 2, particle.position.y - sprite.size / 2, sprite.size, sprite.size);
    }
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this.stop();
    this._observer?.disconnect();
    this._window.removeEventListener("resize", this._onResize);
    this._document.removeEventListener("visibilitychange", this._onVisibility);
    this._colorScheme?.removeEventListener("change", this._onTheme);
    this.context.clearRect(0, 0, this.width, this.height);
    this._particles = [];
    this._sprites.clear();
    this._destroyed = true;
  }
}

export default Fireflies;
