# Canvas Fireflies

A dependency-free JavaScript canvas effect with drifting particles and Gaussian depth-of-field blur. Includes a native ES module and a prebuilt classic browser script. No build step required to use it.

## Try it

Open `index.html` directly in your browser. The demo uses classic scripts so it also works from `file://` without a server.

Alternatively, run `npm run demo` and open http://localhost:8080.

The demo has live controls for count, blur, FPS, color palettes, system/light/dark appearance, and separate light/dark background colors. `npm test` checks that the browser bundle is current and runs the simulation and lifecycle tests.

The demo generates its palette buttons and swatches from the `palettes` object in `demo/demo.js`. Add or edit a `{ light: [...], dark: [...] }` entry there; no HTML changes are needed. Each appearance can have any number of colors.

Appearance buttons embed Lucide's [monitor](https://lucide.dev/icons/monitor), [sun](https://lucide.dev/icons/sun), and [moon](https://lucide.dev/icons/moon) SVGs directly in the HTML. Their upstream license is included in `demo/lucide-LICENSE.txt`; no icon package or runtime download is required.

## Use it

Give the canvas an explicit **CSS size**; the library manages its backing resolution for high-DPI displays. A fixed overlay can use `pointer-events: none` to allow interaction with the page beneath it. Use a dedicated canvas: each frame clears the canvas, then optionally paints its configured background.

For a direct file or a page without ES modules, load the prebuilt classic script. It exposes `window.Fireflies`:

```html
<canvas id="fireflies" style="width: 100%; height: 400px;"></canvas>
<script src="./dist/fireflies.js"></script>
<script>
  const effect = new Fireflies(document.querySelector('#fireflies'), {
    count: 150,
    colors: ['hsl(348.36, 100%, 54.51%)', 'hsl(110.55, 100%, 53.92%)', 'hsl(217.57, 100%, 58.04%)'],
    maxBlur: 12,
    maxFPS: 30,
  });
</script>
```

For ES module imports, serve the page over HTTP(S). Chrome blocks external module scripts loaded through `file://` with a CORS error. `npm run demo` supplies a local HTTP server for this example:

```html
<canvas id="fireflies" aria-hidden="true"></canvas>
<style>
  #fireflies {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
</style>
<script type="module">
  import Fireflies from './src/fireflies.js';

  const effect = new Fireflies(document.querySelector('#fireflies'), {
    count: 150,
    colors: ['hsl(78.39, 100%, 75.69%)', 'hsl(153.71, 81.65%, 78.63%)', 'hsl(45.96, 100%, 81.57%)'],
    maxBlur: 12,
    maxFPS: 30,
  });

  // effect.stop();
  // effect.start();
  // effect.configure({ count: 80, maxBlur: 6 });
  // effect.destroy(); // Call when removing the layer, e.g. on component unmount.
</script>
```

For a local npm install, run `npm install /path/to/firefly` in the consuming project, then `import Fireflies from 'canvas-fireflies'`. This repository is not published to npm.

## Configuration

| Option | Default | Meaning |
| --- | --- | --- |
| `count` | `120` | Integer from 0 to 10,000. |
| `colors` | Green/mint/gold palettes for light and dark | A non-empty CSS color array shared by both appearances, or `{ light: [...], dark: [...] }`. |
| `theme` | `'auto'` | Detect system appearance with `prefers-color-scheme`, or force `'light'` / `'dark'`. |
| `backgroundColors` | `{ light: null, dark: null }` | CSS background color for each appearance. `null` leaves the canvas transparent. Partial updates merge. |
| `maxBlur` | `12` | Maximum Gaussian standard deviation, in CSS pixels, from 0 to 64. Zero disables blur. |
| `maxFPS` | `60` | Target frame cap, from 1 to 240, limited by display refresh. |
| `depth` | `[-400, 400]` | Near and far Z bounds in pixels. Near must be less than far. |
| `focus` | `0` | Sharp focal plane within the depth bounds. |
| `speed` | `{ x: [-14, 14], y: [-22, 22], z: [-30, 30] }` | Velocity ranges, in pixels per second. Positive X is right, positive Y is down, positive Z is farther away. |
| `lifespan` | `[180, 650]` | Positive range of distances traveled, in pixels. |
| `radius` | `[1, 2.6]` | Base dot radius range, from 0.25 to 32 CSS pixels. |
| `opacity` | `0.85` | Overall opacity, from 0 to 1. |
| `pixelRatio` | Device ratio, capped at 4 | Override backing resolution, from 0.25 to 4. |
| `autoStart` | `true` | Start the animation on construction. |
| `createParticle` | `undefined` | Per-particle customization callback, described below. |
| `random` | `Math.random` | Random function returning values in `[0, 1)`, useful for reproducible scenes. |

Distances and velocities use **CSS pixels**, independent of device pixel ratio. Lifespan accumulates `hypot(vx, vy, vz) × seconds`, including Z motion. A stationary dot does not consume its distance-based lifespan. Dots fade in and out over the beginning and end of their journey, regenerate at their lifespan, wrap across screen edges, and reflect at the Z bounds. X/Y stay in canvas coordinates; Z changes blur, apparent size, and brightness rather than projecting X/Y.

Blur increases linearly with distance from `focus`, reaching `maxBlur` at the farther depth bound. Near dots appear larger and brighter. Gaussian sprites are cached with quantized blur and radius; native canvas Gaussian filtering is used where available, with a separable Gaussian convolution fallback. Sprite dimensions and cache size are bounded. Highly blurred small dots naturally become faint as their light spreads across a larger area.

## Light and dark appearance

```js
const effect = new Fireflies(canvas, {
  theme: 'auto',
  backgroundColors: { light: 'hsl(80, 36%, 95.1%)', dark: 'hsl(162, 41.67%, 4.71%)' },
  colors: {
    light: ['hsl(347.38, 85.6%, 50.98%)', 'hsl(132.97, 91.36%, 31.76%)', 'hsl(221.79, 100%, 54.12%)'],
    dark: ['hsl(348.36, 100%, 54.51%)', 'hsl(110.55, 100%, 53.92%)', 'hsl(217.57, 100%, 58.04%)'],
  },
});

console.log(effect.theme); // Resolved 'light' or 'dark'.
effect.configure({ theme: 'dark' });
effect.configure({ theme: 'auto', backgroundColors: { light: 'hsl(0, 0%, 100%)' } });
```

Automatic mode follows live system changes, including while paused, and falls back to light when `matchMedia` is unavailable. Themed palettes recolor existing dots immediately while preserving positions, velocities, and lifecycle progress. A single color array keeps the same colors in either appearance; individual `createParticle` color overrides also stay unchanged. Light mode uses source-over blending so dots remain visible against pale backgrounds; dark mode uses additive blending for a glow. The library themes only its canvas; the demo also adapts its page and controls.

## Individual trajectories

The factory runs on initial creation and again whenever that dot reaches its lifespan. Return any subset of these fields; unspecified fields use configured defaults. `bounds` contains `{ width, height, depth }` in CSS pixels.

```js
const effect = new Fireflies(canvas, {
  count: 60,
  createParticle(index, bounds, random) {
    return {
      start: {
        x: random() * bounds.width,
        y: random() * bounds.height,
        z: (random() - 0.5) * 800,
      },
      velocity: { x: 10, y: -15, z: 25 },
      lifespan: 500,
      radius: 2,
      color: index % 2 ? 'hsl(51.85, 100%, 84.12%)' : 'hsl(136.36, 75%, 82.75%)',
    };
  },
});
```

## Lifecycle

- `start()` / `stop()` resume or pause without jumping ahead. Both are idempotent.
- `configure(options, { reset: false })` merges settings and redraws. Count, blur, opacity, FPS, focus, theme, background colors, and themed palettes take effect immediately. Single-array colors, speed, radius, lifespan, and the factory apply to newly created dots. Pass `{ reset: true }` to recreate every dot immediately. Changing `depth` also recreates dots. Changing `autoStart` after construction does not start/stop the instance.
- `resize()` re-measures the canvas. Resizing is automatic with `ResizeObserver` and window resize; current X/Y positions scale with the canvas, while the original start and distance traveled are preserved.
- `update(seconds)` / `render()` support an external animation loop when `autoStart: false`. Each manual update accepts 0–1 seconds; split longer intervals into steps.
- `particles` returns snapshots with `start`, `position`, `velocity`, `lifespan`, `distance`, `radius`, and the current themed `color`. `options` returns a configuration copy. `theme` reports the resolved appearance. `running` reports playback intent, including when the tab is hidden.
- `destroy()` cancels animation, removes observers/listeners, clears the canvas and caches, and releases particles. It is idempotent; other methods throw after destruction.

Animation uses `requestAnimationFrame` with a target average frame cap and time-based motion. Hidden documents suspend scheduling and resume without catch-up. Long main-thread stalls are capped to 100 ms or one configured frame interval, whichever is larger. The demo honors `prefers-reduced-motion`; applications can set `autoStart: false` when this preference is active.

## Browser support

Modern browsers with Canvas 2D and `requestAnimationFrame`; the module entry also requires ES module support. `ResizeObserver` and native canvas filters are optional. No DOM work happens on module import or classic script loading; construct instances in the browser after the canvas exists.

## Updating the browser build

After editing `src/fireflies.js`, run `npm run build:browser` to regenerate `dist/fireflies.js`. The build uses only Node.js, and `npm test` rejects a stale bundle. Packaging also rebuilds it automatically. Keep the generated browser script with the source so direct-file demos continue to work.

MIT licensed.
