/**
 * ASCII Clouds / Gas Animation
 *
 * Renders drifting, organic cloud-like formations using layered 2D simplex
 * noise (fBm). Multiple octaves at different scales and drift velocities
 * produce depth and turbulence. The noise field is sampled per grid cell and
 * mapped to an ASCII density ramp.
 */

// ── Density ramp (space → solid) ────────────────────────────────────────────
const RAMP = " .`'-~:;!=+*?%&#@";

// ── Frame rate ───────────────────────────────────────────────────────────────
const TARGET_FPS = 18; // clouds don't need 60 fps
const FRAME_INTERVAL = 1 / TARGET_FPS;

// ── Noise / fBm tunables ────────────────────────────────────────────────────
const OCTAVES = 3; // fractal layers (was 5 – barely visible difference)
const LACUNARITY = 2.0; // frequency multiplier per octave
const GAIN = 0.5; // amplitude multiplier per octave
const BASE_SCALE = 0.045; // spatial frequency of the lowest octave

// ── Drift ───────────────────────────────────────────────────────────────────
const DRIFT_X = 0.5; // base horizontal drift (cells / sec equivalent)
const DRIFT_Y = 0.25; // base vertical drift
const TIME_SCALE = 0.12; // how fast the noise field morphs

// ── Contrast / density ──────────────────────────────────────────────────────
const FLOOR = 0.3; // noise values below this → space
const CEILING = 0.8; // noise values above this → densest char

// Pre-computed char codes for the ramp (avoids per-cell charCodeAt)
const RAMP_CODES = new Uint16Array(RAMP.length);
for (let i = 0; i < RAMP.length; i++) RAMP_CODES[i] = RAMP.charCodeAt(i);

// ─────────────────────────────────────────────────────────────────────────────
// Minimal 2D simplex noise (self-contained, no dependencies)
// Based on Stefan Gustavson's implementation, adapted to a compact form.
// ─────────────────────────────────────────────────────────────────────────────

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

// Gradient set (12 directions)
const GRAD = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

// Permutation table (seeded once)
const perm = new Uint8Array(512);
const grad = new Array(512);
{
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  // Fisher-Yates with a fixed seed so every page load looks the same
  let seed = 42;
  const rng = () => {
    seed = (seed * 16807 + 0) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
    grad[i] = GRAD[perm[i] % 12];
  }
}

function simplex2(x, y) {
  const s = (x + y) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const t = (i + j) * G2;
  const X0 = i - t;
  const Y0 = j - t;
  const x0 = x - X0;
  const y0 = y - Y0;

  const i1 = x0 > y0 ? 1 : 0;
  const j1 = x0 > y0 ? 0 : 1;

  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;

  const ii = i & 255;
  const jj = j & 255;

  let n0 = 0,
    n1 = 0,
    n2 = 0;

  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 > 0) {
    t0 *= t0;
    const g = grad[ii + perm[jj]];
    n0 = t0 * t0 * (g[0] * x0 + g[1] * y0);
  }

  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 > 0) {
    t1 *= t1;
    const g = grad[ii + i1 + perm[jj + j1]];
    n1 = t1 * t1 * (g[0] * x1 + g[1] * y1);
  }

  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 > 0) {
    t2 *= t2;
    const g = grad[ii + 1 + perm[jj + 1]];
    n2 = t2 * t2 * (g[0] * x2 + g[1] * y2);
  }

  // Returns roughly in [-1, 1]
  return 70 * (n0 + n1 + n2);
}

// Fractal Brownian Motion — sum of octaves
function fbm(x, y) {
  let value = 0;
  let amp = 1;
  let freq = 1;
  let max = 0;
  for (let i = 0; i < OCTAVES; i++) {
    value += amp * simplex2(x * freq, y * freq);
    max += amp;
    amp *= GAIN;
    freq *= LACUNARITY;
  }
  return value / max; // normalise to roughly [-1, 1]
}

// ─────────────────────────────────────────────────────────────────────────────
// Renderer
// ─────────────────────────────────────────────────────────────────────────────

class AsciiClouds {
  constructor(el) {
    this.el = el;
    this.cols = 0;
    this.rows = 0;
    this.running = false;
    this.lastFrame = 0;
    this.time = 0;
    this._buf = null; // pre-allocated Uint16Array for building output

    // Character metrics
    this._measure = document.createElement("span");
    this._measure.textContent = "M";
    Object.assign(this._measure.style, {
      position: "absolute",
      left: "-9999px",
      top: "-9999px",
      visibility: "hidden",
      whiteSpace: "pre",
      fontFamily: "monospace",
      fontSize: this._getFontSize(),
    });
    document.body.appendChild(this._measure);

    this._onResize = this._onResize.bind(this);
    globalThis.addEventListener("resize", this._onResize);
    this._onResize();
  }

  _getFontSize() {
    return getComputedStyle(this.el).fontSize || "14px";
  }

  _onResize() {
    this._measure.style.fontSize = this._getFontSize();
    const rect = this._measure.getBoundingClientRect();
    const cw = rect.width || 8;
    // BOSH: why did I have to do the ol' magic number (minus 16) here?
    const ch = rect.height - 16 || 16;
    this.cols = Math.floor(globalThis.innerWidth / cw);
    this.rows = Math.floor(globalThis.innerHeight / ch);
    // Pre-allocate output buffer: cols*rows chars + (rows-1) newlines
    const total = this.cols * this.rows + Math.max(0, this.rows - 1);
    this._buf = new Uint16Array(total);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now() / 100000;
    this._loop = this._tick.bind(this);
    requestAnimationFrame(this._loop);
  }

  stop() {
    // console.error("Stopping animation");
    this.running = false;
  }

  _tick(now) {
    if (!this.running) return;
    const t = now / 1000;
    const dt = t - this.lastFrame;
    // Skip frame if we haven't reached the target interval
    if (dt < FRAME_INTERVAL) {
      requestAnimationFrame(this._loop);
      return;
    }
    this.lastFrame = t;
    this.time += Math.min(dt, 0.1);
    this._render();
    requestAnimationFrame(this._loop);
  }

  _render() {
    // console.info("Rendering frame at time:", this.time.toFixed(2));
    const { cols, rows, time, _buf: buf } = this;
    if (!buf || rows <= 0 || rows > 1000) return;

    const rampEnd = RAMP_CODES.length - 1;
    const range = CEILING - FLOOR;
    const invRange = 1 / range;

    // Pre-compute drift offsets
    const dx = time * DRIFT_X * BASE_SCALE;
    const dy = time * DRIFT_Y * BASE_SCALE;
    const tz = time * TIME_SCALE;
    const tz07 = tz * 0.7;
    const NL = 10; // '\n' char code

    let idx = 0;

    for (let y = 0; y < rows; y++) {
      const ny = y * BASE_SCALE * 2 + dy;
      const nyTz = ny + tz07;

      for (let x = 0; x < cols; x++) {
        const nx = x * BASE_SCALE + dx;

        // Sample fBm
        const n = fbm(nx + tz, nyTz);

        // Remap [-1,1] → [0,1], apply contrast stretch, pick char
        const v = (n + 1) * 0.5;
        const clamped = (v - FLOOR) * invRange;
        const ci =
          clamped <= 0
            ? 0
            : clamped >= 1
              ? rampEnd
              : (clamped * rampEnd + 0.5) | 0;

        buf[idx++] = RAMP_CODES[ci];
      }
      if (y < rows - 1) buf[idx++] = NL;
    }

    // Build string from typed array in one pass (chunked for call-stack safety)
    let str = "";
    const CHUNK = 8192;
    for (let i = 0; i < idx; i += CHUNK) {
      str += String.fromCharCode.apply(
        null,
        buf.subarray(i, Math.min(i + CHUNK, idx)),
      );
    }
    this.el.textContent = str;
  }

  destroy() {
    this.stop();
    globalThis.removeEventListener("resize", this._onResize);
    this._measure.remove();
  }
}

// ── Bootstrap ────────────────────────────────────────────────────────────────
function init() {
  const el = document.getElementById("ascii-bg");
  if (!el) return;
  const clouds = new AsciiClouds(el);
  globalThis.toggle = () => {
    if (clouds.running) {
      clouds.stop();
    } else {
      clouds.start();
    }
  }; // for debugging
  clouds.start();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
