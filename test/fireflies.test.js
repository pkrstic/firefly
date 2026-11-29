import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import Fireflies from "../src/fireflies.js";

function environment() {
  const frames = new Map();
  const windowListeners = new Map();
  const documentListeners = new Map();
  const themeListeners = new Set();
  const media = {
    matches: true,
    addEventListener(name, listener) { themeListeners.add(listener); },
    removeEventListener(name, listener) { themeListeners.delete(listener); },
  };
  let id = 0;
  let disconnects = 0;
  const context = () => ({
    filter: "none", draws: [], alphas: [], fills: [], blends: [],
    setTransform() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {},
    fillRect() { this.fills.push({ color: this.fillStyle, blend: this.globalCompositeOperation, alpha: this.globalAlpha }); },
    drawImage(...args) { this.draws.push(args); this.alphas.push(this.globalAlpha); this.blends.push(this.globalCompositeOperation); },
  });
  const window = {
    devicePixelRatio: 2,
    matchMedia: () => media,
    requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
    cancelAnimationFrame(handle) { frames.delete(handle); },
    addEventListener(name, fn) { windowListeners.set(name, fn); },
    removeEventListener(name) { windowListeners.delete(name); },
    ResizeObserver: class { observe() {} disconnect() { disconnects++; } },
  };
  const document = {
    defaultView: window, hidden: false,
    createElement() { return { getContext: context }; },
    addEventListener(name, fn) { documentListeners.set(name, fn); },
    removeEventListener(name) { documentListeners.delete(name); },
  };
  const ctx = context();
  const bounds = { width: 800, height: 600 };
  const canvas = { ownerDocument: document, getContext: () => ctx, getBoundingClientRect: () => bounds };
  return {
    canvas, ctx, bounds, frames, windowListeners, documentListeners, themeListeners,
    get disconnects() { return disconnects; },
    frame(time) {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(time));
    },
    visibility(hidden) { document.hidden = hidden; documentListeners.get("visibilitychange")(); },
    appearance(dark) { media.matches = dark; themeListeners.forEach((listener) => listener({ matches: dark })); },
  };
}

function make(options = {}) {
  const env = environment();
  const effect = new Fireflies(env.canvas, {
    count: 1, autoStart: false, random: () => 0.5,
    createParticle: () => ({ start: { x: 100, y: 100, z: 0 }, velocity: { x: 3, y: 4, z: 12 }, lifespan: 1000 }),
    ...options,
  });
  return { ...env, effect, env };
}

test("moves in CSS pixels per second and measures lifespan over all three axes", () => {
  const { effect, canvas } = make();
  effect.update(0.5);
  const [particle] = effect.particles;
  assert.deepEqual(particle.position, { x: 101.5, y: 102, z: 6 });
  assert.deepEqual(particle.start, { x: 100, y: 100, z: 0 });
  assert.equal(particle.distance, 6.5);
  assert.equal(canvas.width, 1600);
  assert.equal(canvas.height, 1200);
});

test("renews each particle at its distance lifespan, including pure Z movement", () => {
  let births = 0;
  const { effect } = make({ createParticle: () => {
    births++;
    return { start: { x: 100, y: 100, z: 0 }, velocity: { x: 0, y: 0, z: 10 }, lifespan: 5 };
  } });
  effect.update(0.4);
  assert.equal(births, 1);
  effect.update(0.1);
  assert.equal(births, 2);
  assert.equal(effect.particles[0].distance, 0);
  assert.deepEqual(effect.particles[0].position, effect.particles[0].start);
});

test("stationary particles keep their distance lifespan", () => {
  const { effect, ctx } = make({ speed: { x: [0, 0], y: [0, 0], z: [0, 0] }, createParticle: undefined });
  effect.update(1).render();
  assert.equal(effect.particles[0].distance, 0);
  assert.ok(ctx.alphas.at(-1) > 0, "stationary particles remain visible");
});

test("reflects Z correctly through multiple near/far crossings", () => {
  const { effect } = make({ depth: [-10, 10], createParticle: () => ({
    start: { x: 100, y: 100, z: 0 }, velocity: { x: 0, y: 0, z: 75 }, lifespan: 1000,
  }) });
  effect.update(1);
  assert.equal(effect.particles[0].position.z, -5);
  assert.equal(effect.particles[0].velocity.z, 75);
  effect.update(0.2);
  assert.equal(effect.particles[0].position.z, 10);
  assert.equal(effect.particles[0].velocity.z, -75);
  effect.update(0.2);
  assert.equal(effect.particles[0].position.z, -5);
});

test("wraps XY without resetting distance or the original start", () => {
  const { effect } = make({ createParticle: () => ({
    start: { x: 799, y: 100, z: 0 }, velocity: { x: 200, y: 0, z: 0 }, lifespan: 1000,
  }) });
  effect.update(1);
  assert.ok(effect.particles[0].position.x < 300);
  assert.equal(effect.particles[0].distance, 200);
  assert.equal(effect.particles[0].start.x, 799);
});

test("frame caps maintain velocity at 60, 30, 24, and 1 FPS", () => {
  for (const maxFPS of [60, 30, 24, 1]) {
    const { effect, env, ctx } = make({ maxFPS });
    effect.start();
    ctx.draws = [];
    for (let frame = 0; frame <= 60; frame++) env.frame(frame * 1000 / 60);
    assert.ok(Math.abs(effect.particles[0].distance - 13) < 1e-8, `${maxFPS} FPS preserves velocity`);
    assert.equal(ctx.draws.length, maxFPS + 1, `${maxFPS} FPS draw count`);
  }
});

test("start/stop and visibility suspend frames without catching up", () => {
  const { effect, env } = make();
  effect.start().start();
  assert.equal(env.frames.size, 1);
  env.frame(0);
  env.frame(1000 / 60);
  const before = effect.particles[0].distance;
  env.visibility(true);
  assert.equal(env.frames.size, 0);
  assert.equal(effect.running, true);
  env.visibility(false);
  env.frame(60000);
  assert.equal(effect.particles[0].distance, before);
  effect.stop().stop();
  assert.equal(env.frames.size, 0);
  effect.start();
  env.frame(120000);
  assert.equal(effect.particles[0].distance, before);
});

test("configure applies count immediately and reset applies trajectory/color settings", () => {
  const { effect } = make({ createParticle: undefined });
  const original = effect.particles[0];
  effect.configure({ count: 3, colors: ["#ff0000"], speed: { x: [50, 50] } });
  assert.equal(effect.particles.length, 3);
  assert.deepEqual(effect.particles[0], original);
  assert.equal(effect.particles[1].color, "#ff0000");
  effect.configure({}, { reset: true });
  assert.ok(effect.particles.every((particle) => particle.color === "#ff0000" && particle.velocity.x === 50));
  effect.configure({ count: 0 });
  assert.equal(effect.particles.length, 0);
});

test("resize scales current XY positions, preserves starts, and updates backing pixels", () => {
  const { effect, env } = make();
  env.bounds.width = 400;
  env.bounds.height = 300;
  effect.resize();
  assert.deepEqual(effect.particles[0].position, { x: 50, y: 50, z: 0 });
  assert.equal(effect.particles[0].start.x, 100);
  assert.equal(env.canvas.width, 800);
});

test("returned snapshots cannot mutate configuration or trajectories", () => {
  const { effect } = make();
  effect.particles[0].velocity.x = 999;
  effect.options.colors.dark[0] = "red";
  effect.options.backgroundColors.light = "pink";
  effect.options.speed.x[0] = 999;
  assert.equal(effect.particles[0].velocity.x, 3);
  assert.equal(effect.options.colors.dark[0], "hsl(78.39, 100%, 75.69%)");
  assert.equal(effect.options.backgroundColors.light, null);
  assert.equal(effect.options.speed.x[0], -14);
});

test("destroy releases scheduling and listeners and is idempotent", () => {
  const { effect, env } = make();
  effect.start();
  effect.destroy();
  effect.destroy();
  assert.equal(env.frames.size, 0);
  assert.equal(env.documentListeners.size, 0);
  assert.equal(env.windowListeners.size, 0);
  assert.equal(env.themeListeners.size, 0);
  assert.equal(env.disconnects, 1);
  assert.equal(effect.particles.length, 0);
  assert.throws(() => effect.start(), /destroyed/);
  assert.throws(() => effect.update(1), /destroyed/);
});

test("rejects invalid public configuration before changing valid state", () => {
  const { effect } = make();
  for (const options of [
    { count: -1 }, { count: 1.5 }, { maxFPS: 0 }, { maxBlur: NaN }, { colors: [] },
    { depth: [1, 1] }, { depth: [2, 3] }, { lifespan: [0, 1] }, { speed: { z: [2, 1] } },
    { theme: "sepia" }, { colors: { dark: ["red"] } }, { backgroundColors: { light: 123 } },
  ]) assert.throws(() => effect.configure(options));
  assert.equal(effect.options.count, 1);
  assert.throws(() => effect.update(-1));
  assert.throws(() => effect.update(2));
  assert.throws(() => new Fireflies(null));
});

test("uses a Gaussian kernel when native canvas filters are unavailable", () => {
  const env = environment();
  const filtered = [];
  env.canvas.ownerDocument.createElement = () => {
    const canvas = {};
    canvas.getContext = () => ({
      beginPath() {}, arc() {}, fill() {}, fillRect() {},
      getImageData(x, y, width, height) {
        const data = new Uint8ClampedArray(width * height * 4);
        data[(Math.floor(height / 2) * width + Math.floor(width / 2)) * 4 + 3] = 255;
        return { data };
      },
      putImageData(image) { filtered.push({ ...image, width: canvas.width, height: canvas.height }); },
    });
    return canvas;
  };
  new Fireflies(env.canvas, {
    count: 1, autoStart: false, pixelRatio: 1, maxBlur: 2, depth: [-1, 1],
    createParticle: () => ({ start: { x: 100, y: 100, z: 1 }, velocity: { x: 0, y: 0, z: 0 }, radius: 1 }),
  });
  assert.equal(filtered.length, 1);
  const { data, width, height } = filtered[0];
  const centerX = Math.floor(width / 2);
  const centerY = Math.floor(height / 2);
  const alpha = (dx, dy) => data[((centerY + dy) * width + centerX + dx) * 4 + 3];
  assert.ok(alpha(0, 0) > alpha(2, 0) && alpha(2, 0) > alpha(4, 0));
  assert.equal(alpha(2, 0), alpha(-2, 0));
  assert.equal(alpha(0, 2), alpha(2, 0));
  assert.ok(Math.abs(alpha(2, 0) / alpha(0, 0) - Math.exp(-0.5)) < 0.1);
});

test("auto theme follows system appearance and recolors paused dots without resetting motion", () => {
  const { effect, env, ctx } = make({
    colors: { light: ["#005500"], dark: ["#99ff99"] },
    backgroundColors: { light: "#ffffff", dark: "#000000" },
  });
  effect.update(0.5).render();
  const original = effect.particles[0];
  assert.equal(effect.theme, "dark");
  assert.equal(original.color, "#99ff99");
  assert.equal(ctx.blends.at(-1), "lighter");
  env.appearance(false);
  assert.equal(effect.theme, "light");
  assert.deepEqual(effect.particles[0], { ...original, color: "#005500" });
  assert.deepEqual(ctx.fills.at(-1), { color: "#ffffff", blend: "source-over", alpha: 1 });
  assert.equal(ctx.blends.at(-1), "source-over");
  assert.equal(effect.running, false);
  assert.equal(env.frames.size, 0);
});

test("explicit themes ignore system changes, and switching back to auto uses current preference", () => {
  const { effect, env } = make({ theme: "light" });
  assert.equal(effect.theme, "light");
  env.appearance(true);
  assert.equal(effect.theme, "light");
  effect.configure({ theme: "dark" });
  env.appearance(false);
  assert.equal(effect.theme, "dark");
  effect.configure({ theme: "auto" });
  assert.equal(effect.theme, "light");
});

test("background colors merge independently and null keeps the canvas transparent", () => {
  const { effect, ctx } = make({ backgroundColors: { dark: "#123456" } });
  assert.equal(ctx.fills.at(-1).color, "#123456");
  effect.configure({ backgroundColors: { light: "#eeeeee" } });
  assert.deepEqual(effect.options.backgroundColors, { light: "#eeeeee", dark: "#123456" });
  ctx.fills = [];
  effect.configure({ backgroundColors: { dark: null } });
  assert.equal(ctx.fills.length, 0);
});

test("single palettes and factory color overrides retain their colors across themes", () => {
  const { effect, env } = make({ colors: ["red"] });
  env.appearance(false);
  assert.equal(effect.particles[0].color, "red");
  effect.configure({ colors: { light: ["blue"], dark: ["green"] }, createParticle: () => ({ color: "purple" }) }, { reset: true });
  env.appearance(true);
  assert.equal(effect.particles[0].color, "purple");
});

test("classic browser build exposes only Fireflies and runs without module imports", () => {
  const globals = {};
  runInNewContext(readFileSync(new URL("../dist/fireflies.js", import.meta.url), "utf8"), globals);
  assert.deepEqual(Object.keys(globals), ["Fireflies"]);
  const env = environment();
  const effect = new globals.Fireflies(env.canvas, {
    count: 1, autoStart: false,
    createParticle: () => ({ start: { x: 100, y: 100, z: 0 }, velocity: { x: 3, y: 4, z: 12 }, lifespan: 1000 }),
  });
  effect.update(0.5).render();
  assert.equal(effect.particles[0].distance, 6.5);
  assert.equal(effect.particles[0].position.x, 101.5);
  effect.destroy();
  assert.equal(env.themeListeners.size, 0);
});
