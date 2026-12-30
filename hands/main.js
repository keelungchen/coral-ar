// The coral you can hold: camera picture at the back, the coral and its fish on top, moved by hands.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Grip, HandReader } from './gesture.js';
import { MotionWatcher } from './motion.js';
import { HandTracker } from './tracker.js';
import { School } from './fish.js';

const CORAL = { url: '../model.glb', bytes: 4517996 };
const FISH = 26;
const HINT_MS = 7000;     // how long the last hint stays after the first grab
const MOTION_MS = 80;     // time between two looks for moving objects

const $ = (id) => document.getElementById(id);
const video = $('camera'), canvas = $('scene');
const view = { width: 1, height: 1, unit: 1 };     // page size in pixels; unit is the short side
const trouble = { camera: '', coral: '', hands: '' };

// ---------------------------------------------------------------- coral and fish

const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 0.1, 10);
const block = new THREE.Group();                   // coral and fish, centred on the coral
const school = new School(FISH), sun = new THREE.DirectionalLight('#fff6e8', 1.6);
sun.position.set(0.4, 1, 0.7);
scene.add(new THREE.HemisphereLight('#ffffff', '#8ea3aa', 2.2), sun, block);
block.add(school.mesh);
block.visible = false;

new GLTFLoader().load(CORAL.url, ({ scene: coral }) => {
  coral.position.sub(new THREE.Box3().setFromObject(coral).getCenter(new THREE.Vector3()));
  coral.traverse((part) => { if (part.material?.map) part.material.map.anisotropy = 4; });
  block.add(coral);
  block.visible = true;
  $('bar').hidden = true;
}, ({ loaded }) => { $('bar').style.width = `${Math.min(100, loaded / CORAL.bytes * 100)}%`; }, (error) => {
  console.error(error);
  trouble.coral = '珊瑚模型載入失敗，請重新整理。';
});

function layout() {
  view.width = canvas.clientWidth;
  view.height = canvas.clientHeight;
  view.unit = Math.min(view.width, view.height);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(view.width, view.height, false);
  camera.aspect = view.width / view.height;
  const tall = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  camera.position.z = Math.max(0.42 / (tall * camera.aspect), 0.36 / tall);   // 30 cm of coral plus room for the fish
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
addEventListener('resize', layout);
layout();

const sight = { clip: new THREE.Matrix4(), right: new THREE.Vector3(), up: new THREE.Vector3(), toward: new THREE.Vector3() };
const undo = new THREE.Quaternion();

/** How the viewer sees the block at this moment, in the block's own directions. */
function lookAtBlock() {
  block.updateMatrixWorld();
  sight.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(block.matrixWorld);
  undo.copy(block.quaternion).invert();
  sight.right.set(1, 0, 0).applyQuaternion(undo);
  sight.up.set(0, 1, 0).applyQuaternion(undo);
  sight.toward.set(0, 0, 1).applyQuaternion(undo);
  return Object.assign(sight, view);
}

// ---------------------------------------------------------------- camera

let facing = 'environment', mirrored = false, stream = null, running = false;

async function openCamera() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
  // Webcams do not say which way they face; on a computer that is always toward the user.
  const real = stream.getVideoTracks()[0].getSettings().facingMode ?? (matchMedia('(pointer: coarse)').matches ? facing : 'user');
  mirrored = real === 'user';
  video.classList.toggle('mirrored', mirrored);
  video.srcObject = stream;
  await video.play();
  reader.hands = [];
  motion.reset();
}

const cameraProblem = (error) => ({
  NoCamera: '這個瀏覽器不能開相機。請改用 Safari 或 Chrome 打開這個網頁。',
  NotAllowedError: '相機沒有獲得允許。請在網站設定打開相機權限，或改用 Safari、Chrome 開啟，再試一次。',
  NotFoundError: '這個裝置找不到相機。',
}[error.name] ?? `相機打不開（${error.name}）。請先關掉其他正在用相機的程式，再試一次。`);

$('start').addEventListener('click', async () => {
  $('start').disabled = true;
  trouble.camera = '';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NoCamera' });
    await openCamera();
  } catch (error) {
    console.error(error);
    trouble.camera = cameraProblem(error);
    $('start').disabled = false;
    return;
  }
  running = true;
  $('start').hidden = $('privacy').hidden = true;
  stayAwake();
  const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');
  $('flip').hidden = cameras.length < 2;
});

$('start').textContent = '開啟相機，用手互動';
$('start').disabled = false;

$('flip').addEventListener('click', async () => {
  facing = mirrored ? 'environment' : 'user';
  $('flip').disabled = true;
  try { await openCamera(); trouble.camera = ''; } catch (error) { trouble.camera = cameraProblem(error); }
  $('flip').disabled = false;
});

/** Nobody touches the screen while using their hands, so the phone would otherwise switch it off. */
async function stayAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* refused, for example when the battery is low */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !running) return;
  stayAwake();
  if (stream.getVideoTracks()[0].readyState === 'ended') openCamera().catch((error) => { trouble.camera = cameraProblem(error); });
  else video.play().catch(() => {});
});

/** Page position of a point in the camera picture (0..1). The picture fills the page and is cropped to fit. */
function toScreen(x, y) {
  const scale = Math.max(view.width / video.videoWidth, view.height / video.videoHeight);
  const across = (x - 0.5) * video.videoWidth * scale;
  return [view.width / 2 + (mirrored ? -across : across), view.height / 2 + (y - 0.5) * video.videoHeight * scale];
}

// ---------------------------------------------------------------- hands, moving objects, fingers on the screen

const reader = new HandReader(), grip = new Grip(-0.44, 0.7), motion = new MotionWatcher();
const count = { frames: 0, looks: 0, ms: 0, since: performance.now() };
let share = 0, ready = false, grabbedAt = 0, movers = [], movedAt = 0;

// ?detector=page and ?detector=cpu switch parts off, to find out what a phone has trouble with.
const tracker = new HandTracker((hands, ms) => {
  reader.update(hands, performance.now(), toScreen);
  count.looks++;
  count.ms += ms;
}, () => { trouble.hands = '手部辨識中斷了，請重新整理網頁。'; }, new URLSearchParams(location.search).get('detector') ?? '');
tracker.load((part) => { share = part; }).then(() => { ready = true; }, (error) => {
  console.error(error);
  trouble.hands = '手部辨識無法啟動，仍可用手指在螢幕上轉動珊瑚。';
});

function watchForMovers(now) {
  if (now - movedAt < MOTION_MS || video.readyState < 2) return;
  movedAt = now;
  movers = motion.look(video, now).map((blob) => {
    const [x, y] = toScreen(blob.x, blob.y), [edge] = toScreen(blob.x + blob.r, blob.y);
    return { x, y, r: Math.abs(edge - x) + view.unit * 0.12, power: 0.8 };
  });
}

/** What the fish flee from. A hand holding the coral is calm, so it hardly scares them. */
function threats(hands) {
  if (!hands.length) return movers;
  return hands.map((hand) => ({
    x: hand.cx, y: hand.cy, r: hand.reach * 0.13,     // 13 cm around the middle of the hand
    power: hand.pinching ? 0.25 : Math.min(1, 0.4 + hand.speed / view.unit / 1.5),
  }));
}

const touches = new Map();
const apart = (a, b) => Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
canvas.addEventListener('pointerdown', (event) => {
  canvas.setPointerCapture(event.pointerId);
  touches.set(event.pointerId, [event.clientX, event.clientY]);
});
canvas.addEventListener('pointermove', (event) => {
  const from = touches.get(event.pointerId), to = [event.clientX, event.clientY];
  if (!from) return;
  const other = [...touches].find(([id]) => id !== event.pointerId)?.[1];
  if (other) grip.scale(apart(to, other) / apart(from, other));
  else grip.drag(to[0] - from[0], to[1] - from[1], view.unit);
  touches.set(event.pointerId, to);
});
for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, (event) => touches.delete(event.pointerId));
canvas.addEventListener('wheel', (event) => grip.scale(Math.exp(-event.deltaY / 1000)), { passive: true });

// ---------------------------------------------------------------- what is written and marked on the page

const tips = Array.from({ length: 4 }, () => {
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  canvas.after(tip);
  return tip;
});

function markFingers(hands) {
  tips.forEach((tip, i) => {
    const hand = hands[i >> 1];
    tip.hidden = !hand;
    if (!hand) return;
    const [x, y] = hand.tips[i & 1];
    tip.style.transform = `translate(${x}px, ${y}px)`;
    tip.classList.toggle('pinching', hand.pinching);
  });
}

function hint(hands, now) {
  if (trouble.camera || trouble.coral) return trouble.camera || trouble.coral;
  if (!running) return '';
  if (trouble.hands) return trouble.hands;
  if (!ready) return share < 1 ? `正在下載手部辨識 ${Math.round(share * 100)}%` : '正在啟動手部辨識…';
  if (!grabbedAt && hands.some((hand) => hand.pinching)) grabbedAt = now;
  if (grabbedAt) return now - grabbedAt < HINT_MS ? '抓住了！移動手來轉動，靠近或遠離鏡頭來縮放' : '';
  return hands.length ? '拇指和食指捏在一起，抓住珊瑚' : '把一隻手從旁邊伸進畫面';
}

function write(id, text) { if ($(id).textContent !== text) $(id).textContent = text; }

function writeStats(now) {
  count.frames++;
  const seconds = (now - count.since) / 1000;
  if (seconds < 1) return;
  if (running && ready) {
    write('stats', `畫面 ${Math.round(count.frames / seconds)}／秒　手部 ${Math.round(count.looks / seconds)}／秒　`
      + `${count.looks ? Math.round(count.ms / count.looks) : '–'} ms　${tracker.where}`);
  }
  Object.assign(count, { frames: 0, looks: 0, ms: 0, since: now });
}

// ---------------------------------------------------------------- every frame

let before = performance.now(), held = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min(0.05, (now - before) / 1000);
  before = now;
  if (running) {
    tracker.look(video, now);
    watchForMovers(now);
  } else {
    grip.goal.yaw += dt * 0.25;      // turns by itself until the camera is on
  }
  const hands = reader.seen(now);
  grip.hold(hands, view.unit);
  held += ((hands.some((hand) => hand.pinching) ? 1 : 0) - held) * (1 - Math.exp(-dt / 0.06));

  const { yaw, pitch, zoom } = grip.step(dt);
  block.rotation.set(pitch, yaw, 0);
  block.scale.setScalar(zoom * (1 + held * 0.05));     // swells a little when grabbed
  school.update(dt, running ? threats(hands) : [], lookAtBlock());
  renderer.render(scene, camera);

  markFingers(hands);
  write('hint', hint(hands, now));
  writeStats(now);
});
