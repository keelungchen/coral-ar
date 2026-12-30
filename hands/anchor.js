// Holds a fixed place in the scene while the camera moves. The place is found on a QR code; after that it is held by the
// code itself and by whatever else can be seen on the surface around it, so a hand may cover the code. No DOM, no 3D.
//
// Lengths are in widths of the code. Surface: X to the right of the code, Y down the code, Z into the table.
// Camera: x right, y down, z forward. A pose { R, t } turns surface points into camera points: R * point + t.

const POINTS = 1200;                          // most points looked at in one picture
const PRINT_GRID = 32, PRINT_SCALE = 8;       // points across the code; pixels per square in the ideal print
const NOISE = 2;                              // a step in brightness must be this many times the noise of the camera to be used
const LOGO = 7.5;                             // squares around the middle that a logo may cover
const REACH = 14;                             // surface farther away than this many code widths is not used
const VIEWS = 10;                             // remembered looks at the surface

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ------------------------------------------------------------------------------------------------ small matrices

const multiply = (A, B) => Float64Array.from({ length: 9 }, (_, i) => {
  const r = Math.floor(i / 3) * 3, c = i % 3;
  return A[r] * B[c] + A[r + 1] * B[c + 3] + A[r + 2] * B[c + 6];
});
const apply = (A, v) => [0, 3, 6].map((r) => A[r] * v[0] + A[r + 1] * v[1] + A[r + 2] * v[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };

/** Rotation by the vector w: its direction is the axis, its length the angle. */
function rotation([x, y, z]) {
  const a = Math.hypot(x, y, z), s = a < 1e-9 ? 1 : Math.sin(a) / a, c = a < 1e-9 ? 0.5 : (1 - Math.cos(a)) / (a * a);
  return [1 - c * (y * y + z * z), c * x * y - s * z, c * x * z + s * y,
    c * x * y + s * z, 1 - c * (x * x + z * z), c * y * z - s * x,
    c * x * z - s * y, c * y * z + s * x, 1 - c * (x * x + y * y)];
}

function rotationVector(R) {
  const a = Math.acos(clamp((R[0] + R[4] + R[8] - 1) / 2, -1, 1)), k = a < 1e-6 ? 0.5 : a / (2 * Math.sin(a));
  return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k];
}

/** The pose after a small further movement of the camera: shift [0..2], turn [3..5]. */
function moved({ R, t }, step) {
  const D = rotation(step.slice(3, 6)), N = multiply(D, R), s = apply(D, t);
  const x = unit([N[0], N[3], N[6]]), z = unit(cross(x, [N[1], N[4], N[7]])), y = cross(z, x);     // keeps it a true rotation
  return { R: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: [s[0] + step[0], s[1] + step[1], s[2] + step[2]] };
}

/** Solves A x = b for a symmetric 6 x 6 matrix; null if the points do not pin the pose down. */
function solve(A, b) {
  const n = 6, L = new Float64Array(36), x = new Float64Array(6);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i * n + j];
    for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
    if (i === j) { if (!(s > 1e-12)) return null; L[i * n + i] = Math.sqrt(s); } else L[i * n + j] = s / L[j * n + j];
  }
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k]; x[i] = s / L[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]; x[i] = s / L[i * n + i]; }
  return Array.from(x);
}

// ------------------------------------------------------------------------------------------------ pictures and points

/** The picture and ever smaller copies, each half the size of the one before. `old` gives back its memory. */
export function shrink(data, w, h, old, least = 40) {
  const levels = [{ data, w, h, scale: 1 }];
  for (let k = 1; Math.min(w, h) >= least * 2; k++) {
    const from = levels[k - 1].data, W = w;
    w >>= 1; h >>= 1;
    const to = old?.[k]?.data.length === w * h ? old[k].data : new Float32Array(w * h);
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0, o = 2 * y * W; x < w; x++, o += 2) to[i++] = (from[o] + from[o + 1] + from[o + W] + from[o + W + 1]) / 4;
    }
    levels.push({ data: to, w, h, scale: levels[k - 1].scale / 2 });
  }
  return levels;
}

/**
 * Points on the surface: place X, Y, brightness M, and the block B they belong to (blocks are judged together).
 * least, most: the contrast they may have in the picture, compared with M.
 */
function pointSet(size, blocks, least, most) {
  return { n: 0, blocks, least, most, X: new Float32Array(size), Y: new Float32Array(size), M: new Float32Array(size), B: new Uint8Array(size),
    trust: new Float32Array(blocks).fill(1), gain: 0, shift: 0 };
}

/** The code as a flat, evenly lit print, seen sharp and ever more blurred. */
function idealPrint({ data, width: squares }) {
  const margin = 2, side = (squares + 2 * margin) * PRINT_SCALE, page = new Float32Array(side * side).fill(1);
  for (let y = 0; y < squares * PRINT_SCALE; y++) for (let x = 0; x < squares * PRINT_SCALE; x++) {
    if (!data[Math.floor(y / PRINT_SCALE) * squares + Math.floor(x / PRINT_SCALE)]) page[(y + margin * PRINT_SCALE) * side + x + margin * PRINT_SCALE] = 0;
  }
  // Seen very small, single squares are lost and only larger parts of the code can be compared.
  const blurred = shrink(page, side, side, null, 5), sets = blurred.map((_, k) => pointSet(PRINT_GRID ** 2, k < 6 ? 36 : 9, 20, 255));
  const span = 1 + 2 * (margin - 0.7) / squares;
  for (let j = 0; j < PRINT_GRID; j++) for (let i = 0; i < PRINT_GRID; i++) {
    // Uneven steps, so the points do not fall in step with the squares.
    const X = ((i + 0.5 + 0.35 * Math.sin(j * 2.4 + i)) / PRINT_GRID - 0.5) * span, Y = ((j + 0.5 + 0.35 * Math.sin(i * 1.7 + j)) / PRINT_GRID - 0.5) * span;
    if (Math.max(Math.abs(X), Math.abs(Y)) < LOGO / squares) continue;
    blurred.forEach((level, k) => {
      const set = sets[k], n = set.n++;
      const u = (X * squares + squares / 2 + margin) * PRINT_SCALE * level.scale - 0.5, v = (Y * squares + squares / 2 + margin) * PRINT_SCALE * level.scale - 0.5;
      const x = clamp(Math.floor(u), 0, level.w - 2), y = clamp(Math.floor(v), 0, level.h - 2), a = clamp(u - x, 0, 1), b = clamp(v - y, 0, 1), o = y * level.w + x;
      const across = Math.sqrt(set.blocks);
      set.X[n] = X; set.Y[n] = Y; set.B[n] = Math.floor(j / PRINT_GRID * across) * across + Math.floor(i / PRINT_GRID * across);
      set.M[n] = (1 - b) * ((1 - a) * level.data[o] + a * level.data[o + 1]) + b * ((1 - a) * level.data[o + level.w] + a * level.data[o + level.w + 1]);
    });
  }
  return { squares, sets };
}

const value = new Float32Array(POINTS), rows = new Float32Array(POINTS * 6), which = new Int32Array(POINTS), weight = new Float64Array(POINTS);

/** Finds the points in the picture: how bright it is there, and how that changes when the camera moves. Returns how many are in view. */
function look(level, focal, { R, t }, set, hidden) {
  const { data, w, h, scale } = level, f = focal * scale, cx = level.cx, cy = level.cy, { X, Y, n } = set;
  const [r0, r1, , r3, r4, , r6, r7] = R, [t0, t1, t2] = t, right = w - 3, bottom = h - 3;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const z = r6 * X[i] + r7 * Y[i] + t2;
    if (z < 0.3) continue;
    const x = (r0 * X[i] + r1 * Y[i] + t0) / z, y = (r3 * X[i] + r4 * Y[i] + t1) / z, u = f * x + cx, v = f * y + cy;
    if (!(u > 1 && v > 1 && u < right && v < bottom)) continue;
    if (hidden && hidden.data[Math.floor(v / h * hidden.h) * hidden.w + Math.floor(u / w * hidden.w)]) continue;
    const ui = u | 0, vi = v | 0, a = u - ui, b = v - vi, o = vi * w + ui, p = o + w, c = 1 - a, d = 1 - b;
    const top = c * data[o] + a * data[o + 1], low = c * data[p] + a * data[p + 1];
    const across = d * (c * (data[o + 1] - data[o - 1]) + a * (data[o + 2] - data[o])) + b * (c * (data[p + 1] - data[p - 1]) + a * (data[p + 2] - data[p]));
    const above = c * data[o - w] + a * data[o - w + 1], below = c * data[p + w] + a * data[p + w + 1], down = d * (low - above) + b * (below - top);
    const gu = across * 0.5 * f, gv = down * 0.5 * f, j = k * 6;
    value[k] = d * top + b * low;
    rows[j] = gu / z; rows[j + 1] = gv / z; rows[j + 2] = -(gu * x + gv * y) / z;
    rows[j + 3] = -gu * x * y - gv * (1 + y * y); rows[j + 4] = gu * (1 + x * x) + gv * x * y; rows[j + 5] = gv * x - gu * y;
    which[k++] = i;
  }
  return k;
}

const counts = new Float64Array(256 * 6), score = new Float32Array(256);

/** Compares the points with the picture block by block. Returns the share of blocks that look right, and the share that was in sight. */
function judge(set, k) {
  const { blocks } = set;
  counts.fill(0, 0, blocks * 6);
  for (let i = 0; i < k; i++) {
    const p = which[i], b = set.B[p] * 6, I = value[i], M = set.M[p];
    counts[b]++; counts[b + 1] += I; counts[b + 2] += M; counts[b + 3] += I * I; counts[b + 4] += M * M; counts[b + 5] += I * M;
  }
  let good = 0, seen = 0;
  for (let b = 0; b < blocks; b++) {
    const [n, I, M, II, MM, IM] = counts.subarray(b * 6, b * 6 + 6);
    score[b] = -1;
    if (n < 6) continue;
    const vi = II / n - (I / n) ** 2, vm = MM / n - (M / n) ** 2;
    score[b] = vm > 1e-6 && vi > 0.5 ? (IM / n - I * M / (n * n)) / Math.sqrt(vi * vm) : 0;
    seen += set.trust[b];
    if (score[b] > 0.6) good += set.trust[b];
  }
  return { share: seen ? good / seen : 0, seen: seen / blocks };
}

/** Adds one set's pull on the pose to the equations A x = b. Blocks and points that do not fit count little or nothing. */
function pull(set, k, A, b) {
  if (k < 12) return;
  const { M, B, trust, least, most } = set;
  let { gain, shift } = set;
  // The camera's exposure: picture = gain * remembered + shift. The gain is the ratio of the contrasts, which stays right
  // while the points are still a little off their places. A gain that no exposure can cause means something covers them.
  for (let round = gain ? 1 : 0; round < 2; round++) {
    // How far off a typical point is; a covered or changed place is much farther off and is left out.
    const typical = gain ? usual(M, k, gain, shift) : 0, limit = typical * 3.5;
    let sw = 0, sm = 0, si = 0, smm = 0, sii = 0;
    for (let i = 0; i < k; i++) {
      const p = which[i], m = M[p], v = value[i], c = B[p], q = gain ? 1 - ((v - gain * m - shift) / limit) ** 2 : 1;
      const w = weight[i] = q > 0 ? q * q * trust[c] * (score[c] > 0.3 ? 1 : 0.05) : 0;
      sw += w; sm += w * m; si += w * v; smm += w * m * m; sii += w * v * v;
    }
    const spread = smm - sm * sm / sw;
    if (!(sw > 6 && spread > 0)) return;
    const wants = Math.sqrt(Math.max(0, sii - si * si / sw) / spread);
    if (wants < least / 2) { set.gain = 0; return; }
    gain = clamp(wants, least, most);
    shift = (si - gain * sm) / sw;
    set.typical = typical || 5;
  }
  set.gain = gain; set.shift = shift;
  const even = 1 / (set.typical * set.typical);
  let a00 = 0, a10 = 0, a11 = 0, a20 = 0, a21 = 0, a22 = 0, a30 = 0, a31 = 0, a32 = 0, a33 = 0, a40 = 0, a41 = 0, a42 = 0, a43 = 0, a44 = 0;
  let a50 = 0, a51 = 0, a52 = 0, a53 = 0, a54 = 0, a55 = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0;
  for (let i = 0, j = 0; i < k; i++, j += 6) {
    const w = weight[i] * even;
    if (w === 0) continue;
    const r = value[i] - gain * M[which[i]] - shift, x0 = rows[j], x1 = rows[j + 1], x2 = rows[j + 2], x3 = rows[j + 3], x4 = rows[j + 4], x5 = rows[j + 5];
    const w0 = w * x0, w1 = w * x1, w2 = w * x2, w3 = w * x3, w4 = w * x4, w5 = w * x5;
    a00 += w0 * x0; a10 += w1 * x0; a11 += w1 * x1; a20 += w2 * x0; a21 += w2 * x1; a22 += w2 * x2; a30 += w3 * x0; a31 += w3 * x1; a32 += w3 * x2; a33 += w3 * x3;
    a40 += w4 * x0; a41 += w4 * x1; a42 += w4 * x2; a43 += w4 * x3; a44 += w4 * x4; a50 += w5 * x0; a51 += w5 * x1; a52 += w5 * x2; a53 += w5 * x3; a54 += w5 * x4; a55 += w5 * x5;
    b0 -= w0 * r; b1 -= w1 * r; b2 -= w2 * r; b3 -= w3 * r; b4 -= w4 * r; b5 -= w5 * r;
  }
  [a00, , , , , , a10, a11, , , , , a20, a21, a22, , , , a30, a31, a32, a33, , , a40, a41, a42, a43, a44, , a50, a51, a52, a53, a54, a55].forEach((v, i) => { A[i] += v; });
  [b0, b1, b2, b3, b4, b5].forEach((v, i) => { b[i] += v; });
}

const bins = new Int32Array(256);
/** The typical difference between picture and memory, from every third point, to a quarter of a grey level. */
function usual(M, k, gain, shift) {
  bins.fill(0);
  let n = 0, c = 0, q = 0;
  for (let i = 0; i < k; i += 3, n++) bins[Math.min(255, (Math.abs(value[i] - gain * M[which[i]] - shift) * 4) | 0)]++;
  while ((c += bins[q]) < n / 2) q++;
  return clamp((q + 0.5) / 4 * 1.48, 1.5, 14);
}

// ------------------------------------------------------------------------------------------------ remembered looks at the surface

/** The squared step in brightness that stands out from the noise of the camera. */
function grain({ data, w, h }) {
  bins.fill(0);
  let n = 0, c = 0, q = 0;
  for (let y = 1; y < h - 1; y += 3) for (let x = 1 + y % 2; x < w - 1; x += 3, n++) {
    const o = y * w + x, a = data[o - 1] + data[o + 1], b = data[o - w] + data[o + w];
    const d = 4 * data[o] - 2 * (a + b) + data[o - w - 1] + data[o - w + 1] + data[o + w - 1] + data[o + w + 1];
    bins[Math.min(255, Math.abs(d) | 0)]++;
  }
  while ((c += bins[q]) < n / 2) q++;
  const noise = Math.min((q + 0.5) / 6 * 1.48, 3);        // the median of |d| is 0.67 * 6 times the noise
  return Math.max(9, (NOISE * noise) ** 2);
}

/** The surface as seen from one pose: its clearest points at three sizes, and a thumbnail to recognise it by. */
class View {
  constructor(levels, focal, pose, hidden) {
    Object.assign(this, { pose, sets: [] });
    const { R, t } = pose, normal = [R[2], R[5], R[8]], away = normal[0] * t[0] + normal[1] * t[1] + normal[2] * t[2];
    levels.forEach((level, l) => {
      const { data, w, h, scale } = level, least = grain(level), cell = Math.max(3, Math.ceil(Math.sqrt(w * h / POINTS))), set = pointSet(Math.ceil(w / cell) * Math.ceil(h / cell), 60, 0.4, 2.5);
      this.sets.push(set);
      for (let y0 = 2; y0 + cell < h - 2; y0 += cell) for (let x0 = 2; x0 + cell < w - 2; x0 += cell) {
        let best = least, at = 0;
        for (let y = y0; y < y0 + cell; y++) for (let x = x0; x < x0 + cell; x++) {
          const o = y * w + x, gx = data[o + 1] - data[o - 1], gy = data[o + w] - data[o - w], g = gx * gx + gy * gy;
          if (g > best) { best = g; at = o; }
        }
        if (!at) continue;
        const u = at % w, v = (at - u) / w;
        if (hidden && hidden.data[Math.floor(v / h * hidden.h) * hidden.w + Math.floor(u / w * hidden.w)]) continue;
        // Where the line of sight through this pixel meets the surface.
        const x = (u - level.cx) / (focal * scale), y = (v - level.cy) / (focal * scale), z = away / (normal[0] * x + normal[1] * y + normal[2]);
        if (!(z > 0.3 && z < REACH * 2)) continue;
        const p = [x * z - t[0], y * z - t[1], z - t[2]], X = R[0] * p[0] + R[3] * p[1] + R[6] * p[2], Y = R[1] * p[0] + R[4] * p[1] + R[7] * p[2];
        if (Math.hypot(X, Y) > REACH) continue;
        const n = set.n++;
        set.X[n] = X; set.Y[n] = Y; set.M[n] = data[at];
        set.B[n] = Math.floor(v / h * (h > w ? 10 : 6)) * (h > w ? 6 : 10) + Math.floor(u / w * (h > w ? 6 : 10));
      }
    });
    this.thumb = Float32Array.from(levels.at(-1).data);
  }

  /** How differently the surface looks from another pose: 0 for the same place, about 1 when little can be matched. */
  distance({ R, t }) {
    const a = this.pose, eye = (p) => [0, 1, 2].map((c) => -(p.R[c] * p.t[0] + p.R[c + 3] * p.t[1] + p.R[c + 6] * p.t[2]));
    const here = eye({ R, t }), there = eye(a), near = Math.min(Math.abs(here[2]), Math.abs(there[2])) + 0.5;
    const turn = Math.acos(clamp((R.reduce((s, r, i) => s + r * a.R[i], 0) - 1) / 2, -1, 1));
    return Math.hypot(...here.map((c, i) => c - there[i])) / near * 0.8 + turn * 0.6;
  }
}

/** By how many pixels one thumbnail has slid against another. */
function slide(from, to, w, h, most = 7) {
  let best = Infinity, dx = 0, dy = 0;
  for (let y = -most; y <= most; y++) for (let x = -most; x <= most; x++) {
    let n = 0, s = 0, a = 0;
    for (let v = most; v < h - most; v += 2) for (let u = most + (v >> 1) % 2; u < w - most; u += 2) {
      const d = to[(v + y) * w + u + x] - from[v * w + u];
      n++; s += d; a += d * d;
    }
    const cost = a / n - (s / n) ** 2 + 0.02 * (x * x + y * y);
    if (cost < best) { best = cost; dx = x; dy = y; }
  }
  return [dx, dy, best];
}

const TWISTS = [0, 0.26, -0.26, 0.52, -0.52], NOTHING = { share: 0, seen: 0 };

/** A thumbnail turned about its middle. */
function twist(thumb, w, h, angle) {
  if (!angle) return thumb;
  const c = Math.cos(angle), s = Math.sin(angle), out = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const u = clamp(Math.round(c * (x - w / 2) + s * (y - h / 2) + w / 2), 0, w - 1), v = clamp(Math.round(c * (y - h / 2) - s * (x - w / 2) + h / 2), 0, h - 1);
    out[i] = thumb[v * w + u];
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the anchor

export class Anchor {
  constructor() { this.forget(); }

  forget() {
    Object.assign(this, { print: null, pose: null, before: null, views: [], view: null, held: '', misses: 0, strays: 0, odd: 0, rough: 0, searches: 0, thumb: null, lost: true, stats: {} });
  }

  /**
   * One camera picture, already shrunk with prepare(). hidden: { data, w, h } marks places covered by a hand.
   * Returns the pose, or null when the place is not known.
   */
  track(levels, focal, hidden = null) {
    if (!this.pose) return null;
    const last = levels.at(-1), next = this.before ? this.#ahead(0.9) : this.pose;
    // Most of the time the camera moves on as expected and a close look settles it. If not, search with a blurred look first.
    let result = this.lost ? null : this.#fit(levels, focal, next, this.#nearest(next), hidden);
    if (!(result?.score > 0.75)) {
      let best = null;
      for (const guess of this.lost ? this.#recognise(last, focal) : [next, this.pose, this.#swung(last, focal)]) {
        const view = guess.view ?? this.#nearest(guess), pose = this.#settle(levels, focal, guess, view, [3, 2], hidden, 5);
        const worth = this.#worth(levels, 2, focal, pose, view, hidden);
        if (!best || worth > best.worth) best = { pose, view, worth };
        if (worth > 0.8) break;
      }
      const other = best && this.#fit(levels, focal, best.pose, best.view, hidden);
      if (other && !(result?.score > other.score)) result = other;
      // A picture smeared by a quick move fits only roughly. That is enough to stay on the place, not to find it again.
      if (!result && best?.worth > 0.6 && !this.lost && ++this.rough < 6) result = { ...best, held: 'blur' };
    }
    this.thumb = Float32Array.from(last.data);
    if (!result) {
      if (++this.misses > 8) this.lost = true;
      if (this.lost) this.before = null;
      return this.lost ? null : this.pose;
    }
    this.before = this.lost || this.misses ? null : this.pose;
    Object.assign(this, { pose: result.pose, held: result.held, misses: 0, lost: false, view: result.view ?? this.view });
    if (result.held === 'blur') return this.pose;
    this.rough = 0;
    this.#remember(levels, focal, hidden, result);
    return this.pose;
  }

  /** Starts from a code that has just been read. corners: top left, top right, bottom right, bottom left in pixels of level 0. */
  lock(levels, focal, corners, symbol) {
    const print = this.print?.squares === symbol.width ? this.print : idealPrint(symbol), old = this.print;
    this.print = print;
    let best = null;
    for (const start of posesFrom(corners, focal, levels[0].cx, levels[0].cy)) {
      let pose = this.#settle(levels, focal, start, null, [1], null, 8, 1);
      pose = this.#settle(levels, focal, pose, null, [1, 0], null, 8);
      const { share } = this.#check(levels, 0, focal, pose, null, null);
      if (!best || share > best.share) best = { pose, share };
    }
    this.stats.lock = best?.share ?? 0;
    if (!best || best.share < 0.6) { this.print = old; return false; }
    if (this.views.length) {
      const view = this.#nearest(best.pose), { share, seen } = this.#check(levels, 1, focal, best.pose, view, null);
      if (seen > 0.13 && share < 0.4) this.views = [];      // the code now lies somewhere else
    }
    Object.assign(this, { pose: best.pose, before: null, held: 'code', misses: 0, lost: false, thumb: Float32Array.from(levels.at(-1).data) });
    if (!this.views.length) this.views.push(this.view = new View(levels, focal, best.pose, null));
    return true;
  }

  /** How far (in code widths) a code that was read is from where this pose puts it. */
  apart(corners, focal, cx, cy, { R, t }) {
    const edge = Math.hypot(corners[0][0] - corners[2][0], corners[0][1] - corners[2][1]) / Math.SQRT2;
    return Math.max(...[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([X, Y], i) => {
      const z = R[6] * X + R[7] * Y + t[2];
      return Math.hypot(focal * (R[0] * X + R[1] * Y + t[0]) / z + cx - corners[i][0], focal * (R[3] * X + R[4] * Y + t[1]) / z + cy - corners[i][1]) / edge;
    }));
  }

  #ahead(share) {
    const D = multiply(this.pose.R, transpose(this.before.R)), w = rotationVector(D).map((c) => c * share), s = apply(D, this.before.t);
    return moved(this.pose, [...this.pose.t.map((c, i) => (c - s[i]) * share), ...w]);
  }

  #nearest(pose) {
    let best = null, least = Infinity;
    for (const view of this.views) {
      const d = view.distance(pose) - (view === this.view ? 0.06 : 0);        // stay with the current one unless another is clearly closer
      if (d < least) { least = d; best = view; }
    }
    return best;
  }

  /** The camera swung round by as much as the picture has slid. */
  #swung(last, focal) { return turned(this.pose, slide(this.thumb ?? last.data, last.data, last.w, last.h), 0, focal * last.scale); }

  /** Remembered places that look like this picture, also when the phone is held at another angle. */
  *#recognise(last, focal) {
    const found = [];
    for (const view of this.views) {
      const angle = TWISTS[this.searches % TWISTS.length], [dx, dy, cost] = slide(twist(view.thumb, last.w, last.h, angle), last.data, last.w, last.h);
      found.push({ ...turned(view.pose, [dx, dy], angle, focal * last.scale), view, cost });
    }
    this.searches++;
    yield* found.sort((a, b) => a.cost - b.cost).slice(0, 3);
  }

  /** The print at the sharpness it has in this picture, or null when it is too small or out of view. */
  #printSet(level, focal, { R, t }, blur = 0) {
    if (!this.print || t[2] < 0.3) return null;
    const lean = Math.sqrt(Math.max(0.05, Math.abs(R[8]))), across = focal * level.scale / t[2] * lean;
    if (across < 7) return null;
    return this.print.sets[clamp(Math.round(Math.log2(PRINT_SCALE * this.print.squares / across) + 0.25 + blur), 0, this.print.sets.length - 1)];
  }

  #settle(levels, focal, pose, view, steps, hidden, rounds, blur = 0, code = true) {
    for (const l of steps) {
      const level = levels[l];
      if (!level) continue;
      for (let round = 0; round < rounds; round++) {
        const A = new Float64Array(36), b = new Float64Array(6), print = code && this.#printSet(level, focal, pose, blur);
        for (const set of [print, view?.sets[l]]) {
          if (!set) continue;
          const k = look(level, focal, pose, set, hidden);
          judge(set, k);
          pull(set, k, A, b);
        }
        // A gentle hold, so directions the points say nothing about stay as they are.
        const hold = (A[0] + A[7] + A[14]) * 1e-5 + 1e-3, stay = (A[21] + A[28] + A[35]) * 1e-5 + 1e-3;
        for (let i = 0; i < 6; i++) { A[i * 7] += i < 3 ? hold : stay; for (let j = 0; j < i; j++) A[j * 6 + i] = A[i * 6 + j]; }
        const step = solve(A, b);
        if (!step) break;
        const size = Math.hypot(...step.slice(0, 3)) / Math.max(1, pose.t[2]) + Math.hypot(...step.slice(3)), tame = Math.min(1, 0.15 / size);
        const next = moved(pose, step.map((s) => s * tame));
        if (!(next.t[2] > 0.5)) break;
        pose = next;
        if (size * focal * level.scale < (l > 1 ? 0.1 : 0.03)) break;       // the step is a small part of a pixel
      }
    }
    return pose;
  }

  /** How well the picture agrees with the remembered view (or with the print when view is null). */
  #check(levels, l, focal, pose, view, hidden) {
    const set = view ? view.sets[l] : this.#printSet(levels[l], focal, pose);
    return set ? judge(set, look(levels[l], focal, pose, set, hidden)) : NOTHING;
  }

  /** How sure a pose is, 0 to 1, by the code or by its surroundings. */
  #worth(levels, l, focal, pose, view, hidden) {
    const code = this.#check(levels, l, focal, pose, null, hidden), around = view ? this.#check(levels, l, focal, pose, view, hidden) : NOTHING;
    return Math.max(code.share * Math.min(1, code.seen * 3), around.share * Math.min(1, around.seen * 8));
  }

  /** The exact pose near `start`, or null when neither the surroundings nor the code agree with the picture there. */
  #fit(levels, focal, start, view, hidden) {
    // Something similar turns up by chance if one looks often enough. So only a believable pose may count (the code at least
    // 18 pixels across, not seen edge-on, not suddenly much nearer or farther), and finding a lost place takes more proof.
    const last = this.pose.t[2], { lost } = this;
    const sane = ({ R, t }) => focal / t[2] > 18 && Math.abs(R[8]) > 0.15 && (lost || Math.abs(Math.log(t[2] / last)) < 0.3);
    const known = (code) => code.seen > (lost ? 0.6 : 0.3) && code.share >= (lost ? 0.75 : 0.55);
    // A few matching spots prove nothing, and less so while the code is in sight but looks wrong.
    const fits = (around, code) => around.seen > (lost ? 0.25 : 0.15) && around.share >= (lost || code.seen > 0.5 && code.share < 0.35 ? 0.6 : 0.45);
    const l = levels[1].scale * focal / start.t[2] > 18 ? 1 : 0, readCode = (pose) => this.#check(levels, l, focal, pose, null, hidden);
    const by = (pose) => ({ pose, view, code: readCode(pose), around: this.#check(levels, 1, focal, pose, view, hidden) });
    const both = (a) => known(a.code) && fits(a.around, a.code) && sane(a.pose) && { ...a, held: 'both', score: Math.max(a.around.share, a.code.share) };
    if (view) {
      const near = by(this.#settle(levels, focal, start, view, [1, 0], hidden, 4)), { pose, code, around } = near;
      Object.assign(this.stats, { code: code.share, codeSeen: code.seen, around: around.share, aroundSeen: around.seen });
      if (both(near)) { this.strays = this.odd = 0; return both(near); }
      if (fits(around, code) && sane(pose)) {
        this.strays = 0;
        if (code.seen > 0.5 && !lost) {
          // The code is in sight but not where the surroundings put it; along the grain of wood, say, they hardly show a
          // shift. If the code is found close by, it is right.
          const other = this.#settle(levels, focal, pose, null, [2, 1, 0], hidden, 6), found = readCode(other);
          if (found.seen > 0.5 && found.share > 0.7 && sane(other)) {
            const together = both(by(this.#settle(levels, focal, other, view, [0], hidden, 3)));
            if (together) { this.odd = 0; return together; }
            // Several times running in sharp pictures: this view was remembered in the wrong place.
            if (this.#still(other) && ++this.odd > 4) { this.odd = 0; this.views = this.views.filter((v) => v !== view); }
            return { pose: other, held: 'code', score: found.share };
          }
        }
        return { ...near, held: 'scene', score: around.share };
      }
    }
    const pose = this.#settle(levels, focal, start, null, [2, 1, 0], hidden, 6);
    const code = readCode(pose);
    if (known(code) && sane(pose)) {
      if (view && ++this.strays > 12) { this.views = []; this.view = null; this.strays = 0; }        // new surroundings: learn them
      return { pose, held: 'code', score: code.share };
    }
    return null;
  }

  /** Whether the camera hardly moves, so the picture is sharp. */
  #still(pose) { return !this.lost && this.before && Math.hypot(...pose.t.map((c, i) => c - this.before.t[i])) / pose.t[2] < 0.012; }

  /** Learns which parts of a view can be trusted, and adds a new view when the surface looks different from all others. */
  #remember(levels, focal, hidden, { pose, view, held, around }) {
    if (view && around) {
      this.#check(levels, 1, focal, pose, view, hidden);
      for (const { trust } of view.sets) for (let b = 0; b < 60; b++) {
        if (score[b] >= 0) trust[b] = clamp(trust[b] + (score[b] > 0.5 ? 0.06 : -0.04), 0.1, 1);
      }
    }
    const far = Math.min(Infinity, ...this.views.map((v) => v.distance(pose)));
    if (!this.#still(pose) || held === 'scene' && around.share < 0.7 || far < 0.3) return;
    this.views.push(this.view = new View(levels, focal, pose, hidden));
    if (this.views.length > VIEWS) {
      const crowded = this.views.slice(1, -1).map((v) => [Math.min(...this.views.filter((o) => o !== v).map((o) => o.distance(v.pose))), v]).sort((a, b) => a[0] - b[0])[0][1];
      this.views.splice(this.views.indexOf(crowded), 1);
    }
  }
}

const transpose = (R) => [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
const turned = (pose, [dx, dy], angle, f) => moved(angle ? moved(pose, [0, 0, 0, 0, 0, angle]) : pose, [0, 0, 0, -dy / f, dx / f, 0]);

/** Picture sizes with the place of the lens axis on each. */
export function prepare(data, w, h, old) {
  const levels = shrink(data, w, h, old);
  for (const level of levels) { level.cx = w / 2 * level.scale - 0.5; level.cy = h / 2 * level.scale - 0.5; }
  return levels;
}

/** The two poses from which a flat square looks like these four corners; seen from afar they are hard to tell apart. */
function posesFrom(corners, f, cx, cy) {
  const square = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], M = [];
  corners.forEach(([u, v], i) => {
    const x = (u - cx) / f, y = (v - cy) / f, [X, Y] = square[i];
    M.push([X, Y, 1, 0, 0, 0, -x * X, -x * Y, x], [0, 0, 0, X, Y, 1, -y * X, -y * Y, y]);
  });
  for (let c = 0; c < 8; c++) {                 // eight equations, eight unknowns
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return [];
    for (let r = 0; r < 8; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j < 9; j++) M[r][j] -= k * M[c][j]; }
  }
  const H = [...M.map((row, i) => row[8] / row[i]), 1], a = [H[0], H[3], H[6]], b = [H[1], H[4], H[7]], size = 2 / (Math.hypot(...a) + Math.hypot(...b));
  const t = [H[2] * size, H[5] * size, size], x0 = unit(a), y0 = unit(b), z = unit(cross(x0, y0)), half = unit([x0[0] + y0[0], x0[1] + y0[1], x0[2] + y0[2]]), side = unit(cross(z, half));
  const x = unit(half.map((c, i) => c - side[i])), y = cross(z, x), R = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  // The other pose leans the opposite way as seen along the line of sight.
  const sight = unit(t), n = [z[0], z[1], z[2]], along = 2 * (n[0] * sight[0] + n[1] * sight[1] + n[2] * sight[2]), m = sight.map((c, i) => c * along - n[i]);
  const axis = cross(n, m), s = Math.hypot(...axis), angle = Math.atan2(s, n[0] * m[0] + n[1] * m[1] + n[2] * m[2]);
  return s < 1e-3 ? [{ R, t }] : [{ R, t }, { R: Array.from(multiply(rotation(axis.map((c) => c / s * angle)), R)), t }];
}
