// Background worker: reads QR codes in camera pictures and says where their corners are.
import { prepareZXingModule, readBarcodes } from 'https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.9/dist/es/reader/index.js';

const FILES = 'https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.9/dist/reader/';
const OPTIONS = { formats: ['QRCode'], maxNumberOfSymbols: 4, tryHarder: true, tryInvert: false };

const canvas = new OffscreenCanvas(1, 1), context = canvas.getContext('2d', { willReadFrequently: true });
const start = prepareZXingModule({ overrides: { locateFile: (name) => FILES + name }, fireImmediately: true });

start.then(() => postMessage({ ready: true }), (error) => postMessage({ error: String(error) }));

/** Answers { code } for the first code whose text contains `wanted`, or {} when there is none. */
onmessage = async ({ data: { picture, wanted } }) => {
  const { width, height } = picture;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  context.drawImage(picture, 0, 0);
  picture.close();
  try {
    const codes = await readBarcodes(context.getImageData(0, 0, width, height), OPTIONS);
    const code = codes.find(({ isValid, text }) => isValid && text.includes(wanted));
    if (!code) return postMessage({});
    const { topLeft, topRight, bottomRight, bottomLeft } = code.position, { data, width: squares } = code.symbol;
    postMessage({ code: { corners: [topLeft, topRight, bottomRight, bottomLeft].map(({ x, y }) => [x / width, y / height]), symbol: { data, width: squares } } });
  } catch (error) {
    console.warn(error);
    postMessage({});
  }
};
