// Hand detection with MediaPipe. Everything runs on the phone; no picture leaves it.
// The same file is the background worker and, where a worker cannot do it, a plain module.
import { FilesetResolver, HandLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const TEST = { url: new URL('./selftest.jpg', import.meta.url), thumbTip: [0.725, 0.625] };
const inWorker = typeof document === 'undefined';

export async function createDetector(model, delegate) {
  const files = await FilesetResolver.forVisionTasks(WASM, inWorker);
  const landmarker = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate }, runningMode: 'VIDEO', numHands: 2,
    ...(inWorker && { canvas: new OffscreenCanvas(1, 1) }),
  });
  const detect = (picture, time) => {
    const { landmarks, worldLandmarks } = landmarker.detectForVideo(picture, time);
    return landmarks.map((points, i) => ({ points, world: worldLandmarks[i] }));
  };
  await selfTest(detect).catch((error) => { landmarker.close(); throw error; });
  return detect;
}

/** Some graphics chips start without an error and then return nonsense, so first find a hand whose place is known. */
async function selfTest(detect) {
  const response = await fetch(TEST.url);
  if (!response.ok) throw new Error(`${response.status} ${TEST.url}`);
  const picture = await createImageBitmap(await response.blob());
  const [hand] = detect(picture, 1);
  picture.close();
  const off = hand ? Math.hypot(hand.points[4].x - TEST.thumbTip[0], hand.points[4].y - TEST.thumbTip[1]) : Infinity;
  if (!(off < 0.08)) throw new Error(`self-test: thumb ${off} away from its place`);
}

if (inWorker) {
  let detect;
  self.onmessage = async ({ data }) => {
    try {
      if (data.model) {
        detect = await createDetector(data.model, data.delegate);
        self.postMessage({ ready: true });
      } else {
        const start = performance.now();
        const hands = detect(data.picture, data.time);
        data.picture.close();
        self.postMessage({ hands, ms: performance.now() - start });
      }
    } catch (error) {
      self.postMessage({ error: String(error) });
    }
  };
}
