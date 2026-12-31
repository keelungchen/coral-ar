// The coral you can hold: it stands on the printed QR code, hands turn it, and a hand in front of it stays in sight.
import { CameraLayer } from './cover.js';
import { Grip, HandReader } from './gesture.js';
import { HandTracker } from './tracker.js';
import { MotionWatcher } from './motion.js';
import { animalMenu } from './menu.js';
import { Place } from './place.js';
import { Stage } from './stage.js';

const HINT_MS = 7000;            // how long the last hint stays after the first grab
const MOTION_MS = 80;            // time between two looks for moving objects
const PATIENT_MS = 5000;         // a code that is not read for this long is probably too far away or seen too flat
const BLIND_MS = 600;            // the coral stays where it was this long when its place is out of sight, or as long as a hand
const GONE_MS = 6000;            // may be covering it; it floats again after this

const $ = (id) => document.getElementById(id);
const video = $('camera'), canvas = $('scene');
const view = { width: 1, height: 1, unit: 1, focal: 1, fit: [1, 1] };     // page size in pixels; unit is the short side
const trouble = { camera: '', coral: '', hands: '', place: '' };
const asked = new URLSearchParams(location.search);

/** ?m=name shows another coral from this site, made with the model tool; its about.json tells the size of the file. */
async function whichCoral() {
  const name = asked.get('m');
  if (!name || !/^[a-z0-9-]+$/.test(name)) return { url: '../model.glb', bytes: 4517996 };
  const about = await fetch(`../${name}/about.json`, { cache: 'no-cache' }).then((answer) => (answer.ok ? answer.json() : {})).catch(() => ({}));
  if (about.title) document.title = about.title;
  return { url: `../${name}/model.glb?v=${about.bytes ?? 0}`, bytes: about.bytes ?? 5e6, animals: about.animals };
}
const coral = await whichCoral();

// ---------------------------------------------------------------- what is drawn

const stage = new Stage(canvas, coral, (part) => {
  $('bar').style.width = `${part * 100}%`;
  $('bar').hidden = part === 1;
}, (error) => {
  console.error(error);
  trouble.coral = '珊瑚模型載入失敗，請重新整理。';
});
const layer = new CameraLayer(video);
stage.scene.add(layer.page, layer.shape);
const place = new Place(() => { trouble.place = 'QR code 讀取無法啟動，珊瑚會浮在畫面上。'; });

animalMenu({ button: $('choose'), panel: $('animals'), outside: canvas, wanted: asked.get('animals')?.split(',') ?? coral.animals, onChange: (ids) => stage.choose(ids) });

/** The camera picture fills the page and is cropped to fit; the 3D camera sees exactly what the real one sees. */
function layout() {
  view.width = canvas.clientWidth;
  view.height = canvas.clientHeight;
  view.unit = Math.min(view.width, view.height);
  const upright = view.height > view.width, wide = video.videoWidth || (upright ? 9 : 16), high = video.videoHeight || (upright ? 16 : 9);
  const size = 640 / Math.max(wide, high), scale = Math.max(view.width / (wide * size), view.height / (high * size));
  view.focal = place.focal * scale;
  view.fit = [view.width / (wide * size * scale), view.height / (high * size * scale)];
  stage.layout(view, view.focal);
  layer.layout(view, view.fit, stage.camera);
}
addEventListener('resize', layout);
video.addEventListener('resize', layout);
layout();

/** Page position of a point in the camera picture (0..1), and back. The front camera's page is mirrored as a whole, by CSS. */
const toScreen = (x, y) => [((x - 0.5) / view.fit[0] + 0.5) * view.width, ((y - 0.5) / view.fit[1] + 0.5) * view.height];
const toPicture = (x, y) => [(x / view.width - 0.5) * view.fit[0] + 0.5, (y / view.height - 0.5) * view.fit[1] + 0.5];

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
  for (const element of [video, canvas]) element.classList.toggle('mirrored', mirrored);
  video.srcObject = stream;
  await video.play();
  layout();
  reader.hands = [];
  motion.reset();
  place.forget();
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
  openedAt = performance.now();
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

let announced = null, shownTime = -1, shownAt = 0;       // announced: the browser has told of a new picture

function waitForPicture() {
  video.requestVideoFrameCallback?.(() => { announced = true; waitForPicture(); });
}
waitForPicture();

function newPicture(now) {
  if (!running || video.readyState < 2) return false;
  const fresh = announced === null ? video.currentTime !== shownTime : announced;      // null: this browser never tells
  if (!fresh && now - shownAt < 100) return false;
  if (announced) announced = false;
  shownTime = video.currentTime;
  shownAt = now;
  return true;
}

// ---------------------------------------------------------------- hands, moving objects, fingers on the screen

const reader = new HandReader(), grip = new Grip(-0.44, 0.7), motion = new MotionWatcher();
const count = { frames: 0, looks: 0, ms: 0, since: performance.now() };
let share = 0, ready = false, openedAt = 0, grabbedAt = 0, stoodAt = 0, movers = [], movedAt = 0;

// ?detector=page and ?detector=cpu switch parts off, to find out what a phone has trouble with.
const tracker = new HandTracker((hands, ms, taken) => {
  reader.update(hands, taken, toScreen);
  count.looks++;
  count.ms += ms;
}, () => { trouble.hands = '手部辨識中斷了，請重新整理網頁。'; }, asked.get('detector') ?? '');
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
  else grip.drag((to[0] - from[0]) * (mirrored ? -1 : 1), to[1] - from[1], view.unit);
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
    const [x, y] = hand.tips[i & 1], at = x + hand.lead[0];
    tip.style.transform = `translate(${mirrored ? view.width - at : at}px, ${y + hand.lead[1]}px)`;
    tip.classList.toggle('pinching', hand.pinching);
  });
}

function hint(hands, now) {
  if (trouble.camera || trouble.coral) return trouble.camera || trouble.coral;
  if (!running) return '';
  if (trouble.hands) return trouble.hands;
  if (!hands.length && !place.lost) {
    if (!stoodAt) stoodAt = now;
    if (now - stoodAt < 3000) return '珊瑚站好了，可以繞著它看';
  } else if (!hands.length) {
    if (trouble.place) return trouble.place;
    if (stoodAt) return '看不到 QR code 了，把鏡頭轉回去';
    return now - openedAt < PATIENT_MS ? '把印出的 QR code 放進畫面，珊瑚會站上去' : '還沒讀到 QR code。靠近到 30 公分內，從上方看';
  }
  if (!ready) return share < 1 ? `正在下載手部辨識 ${Math.round(share * 100)}%` : '正在啟動手部辨識…';
  if (!grabbedAt && hands.some((hand) => hand.pinching)) grabbedAt = now;
  if (grabbedAt) return now - grabbedAt < HINT_MS ? '抓住了！移動手來轉動，靠近或遠離鏡頭來縮放' : '';
  return hands.length ? '拇指和食指捏在一起，抓住珊瑚' : '把一隻手從旁邊伸進畫面';
}

function write(id, text) { if ($(id).textContent !== text) $(id).textContent = text; }

const HOLDS = { both: 'QR＋特徵點', code: 'QR', scene: '特徵點', blur: '移動中' };

function writeStats(now, hands) {
  count.frames++;
  const seconds = (now - count.since) / 1000;
  if (seconds < 1) return;
  if (running) {
    const lines = [`畫面 ${Math.round(count.frames / seconds)}／秒　定位 ${place.lost ? '尋找中' : HOLDS[place.anchor.held]} ${place.ms.toFixed(0)} ms`];
    if (ready) lines.push(`手部 ${Math.round(count.looks / seconds)}／秒　${count.looks ? Math.round(count.ms / count.looks) : '–'} ms　${tracker.where}`);
    if (hands.length) lines.push(`離鏡頭　手 ${Math.round(hands[0].away * 100)} cm　珊瑚 ${Math.round(-stage.block.position.z * 100)} cm`);
    write('stats', lines.join('\n'));
  }
  Object.assign(count, { frames: 0, looks: 0, ms: 0, since: now });
}

// ---------------------------------------------------------------- every frame

/** Distance of the table behind a page position, in metres. */
function floor(x, y) {
  const { R, t } = place.pose, u = (x - view.width / 2) / view.focal, v = (y - view.height / 2) / view.focal;
  const away = (R[2] * t[0] + R[5] * t[1] + R[8] * t[2]) / (R[2] * u + R[5] * v + R[8]);
  return away > 0 ? away * place.width : Infinity;
}

let before = performance.now(), held = 0, stands = false, trustedAt = -Infinity;
stage.renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min(0.05, (now - before) / 1000);
  before = now;
  const all = reader.seen(now), hands = all.filter((hand) => hand.fresh);
  layer.update(all, view.focal, view, stands ? floor : null);
  if (newPicture(now)) {
    // The coral's place is found in the same picture that is drawn behind it, so the two never drift apart.
    place.take(video, now);
    layer.take(stage.renderer);
    const { width, height } = place.canvas, covered = layer.mask(width >> 3, height >> 3, toPicture, view);
    layer.learn(place.follow(now, covered), width, height, toPicture, covered, covered ? null : place.nearby());
  }
  if (running) {
    tracker.look(video, now);
    watchForMovers(now);
  } else {
    grip.goal.yaw += dt * 0.25;      // turns by itself until the camera is on
  }

  if (!place.lost || (stands && hands.length)) trustedAt = now;
  const blind = now - trustedAt;
  stands = blind < BLIND_MS;
  grip.hold(hands, view.unit);
  held += ((hands.some((hand) => hand.pinching) ? 1 : 0) - held) * (1 - Math.exp(-dt / 0.06));
  stage.move(dt, grip.step(dt), held, { pose: stands ? place.pose : null, width: place.width, visible: stands || blind > GONE_MS });
  stage.swim(dt, running ? threats(hands) : []);
  stage.draw();

  markFingers(hands);
  write('hint', hint(hands, now));
  writeStats(now, hands);
});
