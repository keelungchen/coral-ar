// Feeds camera pictures to the hand detector: in a background worker if possible, otherwise on the page itself.

const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const MODEL_BYTES = 7819105;
const LONG_SIDE = 640;           // pictures are shrunk to this before detection
const WORKER_START_MS = 60000;   // includes downloading about 3.5 MB of program

async function downloadOnce(url, bytes, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  const reader = response.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / bytes));
  }
  return new Blob(parts).arrayBuffer();
}

async function download(url, bytes, onProgress) {
  for (let tries = 1; ; tries++) {
    try { return await downloadOnce(url, bytes, onProgress); } catch (error) {
      if (tries === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500));      // phones lose the network for a moment
    }
  }
}

export class HandTracker {
  /**
   * onHands(hands, ms, taken) is called after every picture, onBroken() when detection stops working.
   * mode: '', 'page' (no worker) or 'cpu'.
   */
  constructor(onHands, onBroken, mode = '') {
    Object.assign(this, { onHands, onBroken, mode, busy: true, lastTime: 0, seen: -1, restUntil: 0, errors: 0, where: '' });
  }

  async load(onProgress) {
    const model = await download(MODEL, MODEL_BYTES, onProgress);
    const plans = [['worker', 'GPU'], ['page', 'GPU'], ['worker', 'CPU'], ['page', 'CPU']];
    const allowed = { page: ([place]) => place === 'page', cpu: ([, chip]) => chip === 'CPU' }[this.mode] ?? (() => true);
    let problem;
    for (const [place, chip] of plans.filter(allowed)) {
      try {
        await (place === 'worker' ? this.#startWorker(model, chip) : this.#startHere(model, chip));
        this.where = `${place} ${chip}`;
        this.busy = false;
        return;
      } catch (error) {
        console.warn(`Hand detection (${place}, ${chip}) did not start:`, error);
        problem = error;
      }
    }
    throw problem;
  }

  /** Call as often as you like; a picture is taken only when the previous one is finished. */
  look(video, now) {
    if (this.busy || now < this.restUntil || video.readyState < 2) return;
    if (video.currentTime === this.seen && now - this.lastTime < 100) return;      // still the same picture
    this.seen = video.currentTime;
    this.busy = true;
    this.taken = now;
    const time = this.lastTime = Math.max(this.lastTime + 1, Math.round(now));
    if (this.worker) {
      const shrink = Math.min(1, LONG_SIDE / Math.max(video.videoWidth, video.videoHeight));
      createImageBitmap(video, {
        resizeWidth: Math.round(video.videoWidth * shrink), resizeHeight: Math.round(video.videoHeight * shrink), resizeQuality: 'low',
      }).then((picture) => this.worker.postMessage({ picture, time }, [picture]), () => { this.busy = false; });
    } else {
      const start = performance.now();
      let hands;
      try { hands = this.detect(video, time); } catch (error) { console.warn(error); }
      const end = performance.now();
      this.restUntil = end * 2 - start;      // the page stands still while it looks, so leave as much time for drawing
      this.#answer(hands, end - start);
    }
  }

  #answer(hands, ms) {
    this.busy = false;
    this.errors = hands ? 0 : this.errors + 1;
    if (hands) this.onHands(hands, ms, this.taken);
    else if (this.errors === 10) this.onBroken();
  }

  async #startHere(model, delegate) {
    const { createDetector } = await import('./detector.js');
    this.detect = await createDetector(model, delegate);
  }

  #startWorker(model, delegate) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./detector.js', import.meta.url), { type: 'module' });
      const fail = (reason) => { clearTimeout(timer); worker.terminate(); reject(reason); };
      const timer = setTimeout(() => fail(new Error('worker took too long')), WORKER_START_MS);
      worker.onerror = (event) => fail(new Error(event.message || 'worker error'));
      worker.onmessage = ({ data }) => {
        if (data.error) return fail(new Error(data.error));
        clearTimeout(timer);
        this.worker = worker;
        worker.onerror = null;
        worker.onmessage = ({ data }) => this.#answer(data.hands, data.ms);
        resolve();
      };
      worker.postMessage({ model, delegate });
    });
  }
}
