// Knows where the printed QR code lies in front of the camera, picture by picture.
// The code is read in a background worker; between two readings the place is followed by anchor.js.
import { Anchor, prepare } from './anchor.js';

const LONG_SIDE = 640;           // pixels along the long side of the picture that is followed
const SIGHT = 66;                // degrees the camera sees along its long side. Phones do not tell; main cameras are close to this
const SQUARE = 0.001016;         // metres per square of the code when it is printed at its original size
const WANTED = '/coral-ar/';     // other QR codes on the table are ignored
const CHECK_MS = 1200;           // the code is read again this often, in case someone moved it
const MOVED = 0.2;               // code widths between where it is and where it should be

export class Place {
  constructor(onBroken) {
    Object.assign(this, { anchor: new Anchor(), pose: null, sure: null, seenAt: -Infinity, width: 45 * SQUARE, ms: 0,
      ready: false, asked: null, askAt: 0, doubts: 0, levels: null, spare: null });
    this.focal = LONG_SIDE / 2 / Math.tan(SIGHT / 2 * Math.PI / 180);
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d', { willReadFrequently: true });
    try { this.worker = new Worker(new URL('./codes.js', import.meta.url), { type: 'module' }); } catch (error) {
      console.error(error);
      onBroken();
      return;
    }
    this.worker.onerror = (event) => { console.error(event.message ?? event); onBroken(); };
    this.worker.onmessage = ({ data }) => {
      if (data.error) { console.error(data.error); onBroken(); } else if (data.ready) this.ready = true;
      else this.#answer(data.code);
    };
  }

  get lost() { return this.anchor.lost; }

  forget() {
    this.anchor.forget();
    Object.assign(this, { pose: null, sure: null, seenAt: -Infinity, doubts: 0, askAt: 0 });
    if (this.asked) this.asked.stale = true;
  }

  /** Takes the camera's current picture. Call follow() next, for the same picture. */
  take(video, now) {
    const scale = LONG_SIDE / Math.max(video.videoWidth, video.videoHeight);
    const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale);
    if (w !== this.canvas.width || h !== this.canvas.height) {        // first picture, or the phone was turned
      this.canvas.width = w;
      this.canvas.height = h;
      this.levels = this.spare = null;
      this.forget();
    }
    this.context.drawImage(video, 0, 0, w, h);
    this.photo = this.ready && !this.asked && now >= this.askAt ? createImageBitmap(video) : null;
  }

  /** hidden: { data, w, h } marks what a hand covers. Returns the picture's colours. */
  follow(now, hidden) {
    const { width: w, height: h } = this.canvas, { data: rgba } = this.context.getImageData(0, 0, w, h), start = performance.now();
    const old = this.spare, grey = old?.[0].data ?? new Float32Array(w * h);
    for (let i = 0, o = 0; i < grey.length; i++, o += 4) grey[i] = rgba[o] * 0.3 + rgba[o + 1] * 0.59 + rgba[o + 2] * 0.11;
    this.spare = this.levels === this.asked?.levels ? null : this.levels;       // a picture that is being read is still needed
    this.levels = prepare(grey, w, h, old);
    const pose = this.anchor.track(this.levels, this.focal, hidden);
    if (pose) Object.assign(this, { pose, seenAt: now });
    else if (this.sure) this.pose = this.sure;          // rough guesses made while losing the place are worth nothing now
    if (pose && !this.anchor.misses && this.anchor.held !== 'blur') this.sure = pose;
    this.ms += (performance.now() - start - this.ms) * 0.1;
    if (this.photo) this.#ask(this.photo, { levels: this.levels, pose });
    this.photo = null;
    return rgba;
  }

  /** Places in the picture (0..1) spread over the table on and around the code; none while the code is lost. */
  nearby(n = 30) {
    if (this.lost || !this.pose) return [];
    const { R, t } = this.pose, { width: w, height: h } = this.canvas;
    return Array.from({ length: n * n }, (_, i) => {
      const X = (i % n + Math.random()) / n * 2 - 1, Y = (Math.floor(i / n) + Math.random()) / n * 2 - 1, z = R[6] * X + R[7] * Y + t[2];
      return [this.focal * (R[0] * X + R[1] * Y + t[0]) / z / w + 0.5, this.focal * (R[3] * X + R[4] * Y + t[1]) / z / h + 0.5];
    });
  }

  async #ask(photo, asked) {
    this.asked = asked;
    try {
      const picture = await photo;
      this.worker.postMessage({ picture, wanted: WANTED }, [picture]);
    } catch { this.asked = null; }
  }

  #answer(code) {
    const { levels, pose, stale } = this.asked, now = performance.now();
    this.asked = null;
    this.askAt = this.lost ? 0 : now + CHECK_MS;
    if (!code || stale) return;
    const { w, h, cx, cy } = levels[0], corners = code.corners.map(([x, y]) => [x * w - 0.5, y * h - 0.5]);
    if (pose && !this.lost && this.anchor.apart(corners, this.focal, cx, cy, pose) < MOVED) { this.doubts = 0; return; }
    // Not where it should be: believe it at once when the place is lost, otherwise only when a second look agrees.
    if (!this.lost && ++this.doubts < 2) { this.askAt = 0; return; }
    this.doubts = 0;
    if (!this.anchor.lock(levels, this.focal, corners, code.symbol)) return;
    this.width = code.symbol.width * SQUARE;
    this.askAt = now + CHECK_MS;
    const newest = levels === this.levels ? this.anchor.pose : this.anchor.track(this.levels, this.focal);      // catch up with the camera
    if (newest) Object.assign(this, { pose: newest, seenAt: now });
  }
}
