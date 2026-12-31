// Tools for building an animal: smooth outlines, sheets of small squares, and a skin painted on a canvas.
// Every animal lies along x with its nose at +0.5 and is about 1 long; y is up. "u" is the distance behind the nose.
import * as THREE from 'three';

export const { lerp, clamp, smoothstep } = THREE.MathUtils;

/** A smooth curve through rows of [t, a, b, ...] that never overshoots. Returns t => [a, b, ...]. */
export function curve(rows) {
  const steep = (i, c) => (rows[i + 1][c] - rows[i][c]) / (rows[i + 1][0] - rows[i][0]);
  const slopes = rows.map((row, i) => row.map((_, c) => {
    if (!i) return steep(0, c);
    if (i === rows.length - 1) return steep(i - 1, c);
    const before = steep(i - 1, c), after = steep(i, c);
    return before * after <= 0 ? 0 : 2 * before * after / (before + after);
  }));
  return (t) => {
    let i = 0;
    while (i < rows.length - 2 && t > rows[i + 1][0]) i++;
    const long = rows[i + 1][0] - rows[i][0], k = clamp((t - rows[i][0]) / long, 0, 1), k2 = k * k, k3 = k2 * k;
    return rows[i].slice(1).map((value, j) => value * (2 * k3 - 3 * k2 + 1) + slopes[i][j + 1] * long * (k3 - 2 * k2 + k)
      + rows[i + 1][j + 1] * (3 * k2 - 2 * k3) + slopes[i + 1][j + 1] * long * (k3 - k2));
  };
}

/** The same through points in space; the returned function takes the share of the way along them, 0 to 1. */
export function path(points) {
  let way = 0;
  const rows = points.map((point, i) => {
    if (i) way += Math.hypot(...point.map((value, c) => value - points[i - 1][c]));
    return [way, ...point];
  });
  const through = curve(rows);
  return (share) => through(share * way);
}

export class Shape {
  position = []; uv = []; limb = []; index = [];

  /**
   * Adds a sheet of rows x columns squares. at(r, c), both from 0 to 1, gives [x, y, z, u, v, limb]; u, v: place in the picture;
   * limb: how far along a fin or flipper that moves by itself. closed: the last column joins the first.
   */
  sheet(rows, columns, at, closed = false) {
    const first = this.limb.length, across = columns + (closed ? 0 : 1);
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c < across; c++) {
        const [x, y, z, u, v, limb = 0] = at(r / rows, c / columns);
        this.position.push(x, y, z);
        this.uv.push(u, v);
        this.limb.push(limb);
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const a = first + r * across + c, b = first + r * across + (c + 1) % across;
        this.index.push(a, b, a + across, b, b + across, a + across);
      }
    }
    return this;
  }

  /**
   * Adds a closed body along x. at(u) gives [top, bottom, half width]; place(u, y, z, a) gives what at() gives for a sheet; a: angle from the
   * top, 0 to 2 pi. The rows are closest together at the nose and at the tail.
   */
  body(rows, columns, end, at, place) {
    return this.sheet(rows, columns, (r, c) => {
      const u = end * (1 - Math.cos(Math.PI * r)) / 2, [top, bottom, wide] = at(u), a = c * Math.PI * 2, open = r > 0 && r < 1 ? 1 : 0;
      return place(u, (top + bottom) / 2 + open * Math.cos(a) * (top - bottom) / 2, open * Math.sin(a) * wide, a);
    }, true);
  }

  geometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute('limb', new THREE.Float32BufferAttribute(this.limb, 1));
    geometry.setIndex(this.index);
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** Random numbers that are the same every time, so an animal always looks the same. */
export function dice(seed) {
  return (lo = 0, hi = 1) => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return lo + ((t ^ t >>> 14) >>> 0) / 4294967296 * (hi - lo);
  };
}

/** A canvas picture as the skin of an animal. paint(context) draws in units of the picture's width, y up from `low`. */
export function skin(pixels, low, high, paint) {
  const canvas = Object.assign(document.createElement('canvas'), { width: pixels, height: Math.round(pixels * (high - low)) });
  const context = canvas.getContext('2d');
  context.setTransform(pixels, 0, 0, -pixels, 0, high * pixels);
  context.lineCap = context.lineJoin = 'round';
  paint(context);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

/** Draws a line, or fills the area inside it, through points. smooth: number of short pieces for a smooth line. */
export function trace(context, points, { fill, stroke, width = 0.004, smooth = 0, close = false, alpha = 1 }) {
  const through = smooth && path(points), all = smooth ? Array.from({ length: smooth + 1 }, (_, i) => through(i / smooth)) : points;
  context.beginPath();
  all.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
  if (close) context.closePath();
  context.globalAlpha = alpha;
  if (fill) { context.fillStyle = fill; context.fill(); }
  if (stroke) { context.strokeStyle = stroke; context.lineWidth = width; context.stroke(); }
  context.globalAlpha = 1;
}
