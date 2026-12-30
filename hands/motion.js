// Finds anything that moves in front of a still camera. Stays quiet while the camera itself moves.

const WIDTH = 96, CELL = 8;   // the picture is shrunk to 96 pixels across and read in blocks of 8 x 8
const LEVEL = 22;             // brightness change (0-255) that counts as movement

/** Compares two grey pictures. Blobs are in picture shares: x, y, r from 0 to 1 (r relative to the width). */
export function compare(before, after, w, h) {
  let shift = 0;
  for (let i = 0; i < after.length; i++) shift += after[i] - before[i];
  shift /= after.length;      // the camera adjusting its exposure is not movement

  const cols = Math.floor(w / CELL), rows = Math.floor(h / CELL);
  const active = new Uint8Array(cols * rows);
  let total = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let changed = 0;
    for (let y = r * CELL; y < (r + 1) * CELL; y++) for (let x = c * CELL; x < (c + 1) * CELL; x++) {
      if (Math.abs(after[y * w + x] - before[y * w + x] - shift) > LEVEL) changed++;
    }
    if (changed > CELL * CELL * 0.2) { active[r * cols + c] = 1; total++; }
  }
  if (total > active.length * 0.35) return { shaking: true, blobs: [] };

  const blobs = [];
  for (let start = 0; start < active.length; start++) {
    if (!active[start]) continue;
    const queue = [start];
    let n = 0, sx = 0, sy = 0;
    active[start] = 0;
    while (queue.length) {
      const i = queue.pop(), c = i % cols, r = (i - c) / cols;
      n++; sx += c + 0.5; sy += r + 0.5;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc, rr = r + dr, j = rr * cols + cc;
        if (cc >= 0 && rr >= 0 && cc < cols && rr < rows && active[j]) { active[j] = 0; queue.push(j); }
      }
    }
    blobs.push({ n, x: sx / n * CELL / w, y: sy / n * CELL / h, r: Math.sqrt(n / Math.PI) * CELL / w });
  }
  blobs.sort((a, b) => b.n - a.n);
  // Small changes scattered all over the picture mean a trembling camera, not an object.
  if (blobs.length > 2 && blobs[0].n < total * 0.5) return { shaking: true, blobs: [] };
  return { shaking: false, blobs: blobs.filter((b) => b.n >= 2).slice(0, 2) };
}

export class MotionWatcher {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d', { willReadFrequently: true });
    this.reset();
  }

  reset() { this.last = null; this.quietUntil = 0; }

  look(video, now) {
    const w = WIDTH, h = Math.round(WIDTH * video.videoHeight / video.videoWidth);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.last = null; }
    this.context.drawImage(video, 0, 0, w, h);
    const rgba = this.context.getImageData(0, 0, w, h).data;
    const grey = new Float32Array(w * h);
    for (let i = 0; i < grey.length; i++) grey[i] = rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11;
    const before = this.last;
    this.last = grey;
    if (!before) return [];
    const { shaking, blobs } = compare(before, grey, w, h);
    if (shaking) this.quietUntil = now + 500;
    return now < this.quietUntil ? [] : blobs;
  }
}
