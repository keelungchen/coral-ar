// The camera picture inside the 3D scene, and the hands in it. A hand is not drawn; only its shape and distance are
// written into the depth picture, so whatever lies behind it is left out there and the real hand shows.
import * as THREE from 'three';

const HANDS = 2;
const NEARER = 0.015;                 // metres in favour of the hand, because its distance is only an estimate
const BLUR = 22;                      // how much less the place of a hand is trusted, for every metre per second it moves
const CALM = 0.15;                    // metres per second; from a quicker hand no colours are learnt
const ARM = 0.22;                     // metres of forearm behind the wrist
const LARGER = 0.8;                   // a hand that seems this much too far away means that the code is larger than the original print

const FADE = 0.96;                    // what was counted fades by this in every picture
const FAINT = 0.0003;                 // a colour this rare says little

// Half thickness in metres at the 21 points, checked on photos of real hands.
const THICK = [.021, .0165, .0118, .0096, .0083, .012, .0088, .0076, .0068, .012, .0086, .0078, .0071, .0115, .0081, .0073, .0067, .0115, .0082, .0068, .0060];
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [17, 18], [18, 19], [19, 20],
  [0, 5], [0, 9], [0, 13], [0, 17], [1, 5], [5, 9], [9, 13], [13, 17]];
const PARTS = BONES.length + 1;       // and the forearm

/**
 * Which colours are hand and which are not. Both are counted in every picture, in places where there is no doubt, so this
 * fits any skin, any light and any table. The shader reads the result: 1 hand, 0 not, 0.5 never seen or both.
 */
const HUES = 32, LIGHTS = 10, CELLS = HUES * HUES * LIGHTS;
const SORT = `vec3 sort(vec3 c) { float s = c.r + c.g + c.b + 0.1; return vec3((c.r - c.g) / s * 1.25 + 0.31, (c.g - c.b) / s * 1.25 + 0.38, log(s) * 0.28 + 0.67); }`;

class Colours {
  constructor() {
    this.hand = new Float32Array(CELLS);
    this.near = new Float32Array(CELLS);        // right around the hands
    this.scene = new Float32Array(CELLS);       // everything, as long as there was no hand; so also what a hand now covers
    this.table = new THREE.Data3DTexture(new Uint8Array(CELLS).fill(128), HUES, HUES, LIGHTS);
    Object.assign(this.table, { format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, unpackAlignment: 1, needsUpdate: true });
  }

  /** Counts one colour (0..255) into one of them, shared between the nearest cells. */
  add(counts, r, g, b) {
    const s = (r + g + b) / 255 + 0.1;        // the same as in the shader
    const x = clamp(((r - g) / 255 / s * 1.25 + 0.31) * HUES - 0.5, HUES), y = clamp(((g - b) / 255 / s * 1.25 + 0.38) * HUES - 0.5, HUES);
    const z = clamp((Math.log(s) * 0.28 + 0.67) * LIGHTS - 0.5, LIGHTS), i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = x - i, v = y - j, w = z - k;
    for (let n = 0; n < 8; n++) {
      counts[((k + (n >> 2)) * HUES + j + (n >> 1 & 1)) * HUES + i + (n & 1)] += (n & 1 ? u : 1 - u) * (n & 2 ? v : 1 - v) * (n & 4 ? w : 1 - w);
    }
  }

  /** Works out the table. fresh: those that have been added to; the others keep, so the next hand is known at once. */
  finish(...fresh) {
    const { hand, near, scene, table: { image: { data } } } = this, sum = (counts) => counts.reduce((a, b) => a + b, 1), hands = sum(hand), around = sum(near) * 2, before = sum(scene) * 2;
    for (let i = 0; i < CELLS; i++) {
      const h = hand[i] / hands, o = near[i] / around + scene[i] / before;
      data[i] = (h + FAINT / 2) / (h + o + FAINT) * 255;
    }
    for (const counts of fresh) for (let i = 0; i < CELLS; i++) counts[i] *= FADE;
    this.table.needsUpdate = true;
  }
}

const clamp = (x, size) => Math.min(size - 1.001, Math.max(0, x));
const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];

export class CameraLayer {
  constructor(video) {
    this.video = video;
    // Like three's VideoTexture, but it changes only when take() says so.
    this.picture = Object.assign(new THREE.Texture(video), { isVideoTexture: true, update() {}, generateMipmaps: false, minFilter: THREE.LinearFilter, flipY: false });
    const uniforms = { picture: { value: this.picture }, fit: { value: new THREE.Vector2(1, 1) }, page: { value: new THREE.Vector2(1, 1) }, lens: { value: new THREE.Vector2() }, known: { value: null } };
    this.uniforms = uniforms;
    this.colours = new Colours();
    uniforms.known.value = this.colours.table;

    // Two triangles over the whole page.
    const page = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms, depthTest: false, depthWrite: false,
      vertexShader: 'uniform vec2 fit; varying vec2 at; void main() { at = vec2(position.x, -position.y) * 0.5 * fit + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D picture; varying vec2 at; void main() { gl_FragColor = vec4(texture2D(picture, at).rgb, 1.0); }',
    }));

    // One soft-ended stroke per bone: from a to b, each { x, y in page pixels, distance in metres, half thickness in page pixels }.
    const strokes = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2, 2));
    const perStroke = (name, size) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(HANDS * PARTS * size), size).setUsage(THREE.DynamicDrawUsage);
      strokes.setAttribute(name, attribute);
      return attribute;
    };
    this.a = perStroke('a', 4); this.b = perStroke('b', 4);
    this.sure = perStroke('sure', 4);        // how sure its place alone makes it hand, at most, at a and at b; how steeply that falls toward the edge; metres per page pixel
    const shape = new THREE.Mesh(strokes, new THREE.ShaderMaterial({
      uniforms, colorWrite: false, side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 a, b, sure; uniform vec2 page;
        varying vec2 at; flat varying vec4 A, B, K;
        void main() {
          vec2 along = b.xy - a.xy; along = length(along) > 0.01 ? normalize(along) : vec2(1.0, 0.0);
          float r = max(a.w, b.w) * (1.0 + 1.0 / sure.z);
          at = (position.x < 0.0 ? a.xy - along * r : b.xy + along * r) + vec2(-along.y, along.x) * position.y * r;
          A = a; B = b; K = sure;
          gl_Position = vec4(at.x / page.x * 2.0 - 1.0, 1.0 - at.y / page.y * 2.0, 0.0, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D picture; uniform sampler3D known; uniform vec2 page, fit, lens;
        varying vec2 at; flat varying vec4 A, B, K;
        ${SORT}
        void main() {
          vec2 ab = B.xy - A.xy;
          float h = clamp(dot(at - A.xy, ab) / max(dot(ab, ab), 0.01), 0.0, 1.0), r = mix(A.w, B.w, h), far = distance(at, A.xy + h * ab) / r;
          // Its place says how likely this is hand: more than 0 inside, less outside. Its colour adds between 1 (hand) and -1.
          // For a hand at rest that moves the edge by up to half the thickness, for a quick one by more.
          float likely = min((1.0 - far) * K.z, mix(K.x, K.y, h)) + texture(known, sort(texture2D(picture, (at / page - 0.5) * fit + 0.5).rgb)).r * 2.0 - 1.0;
          if (likely < 0.0) discard;
          float z = 1.0 / mix(1.0 / A.z, 1.0 / B.z, h) - sqrt(max(0.0, 1.0 - far * far)) * r * K.w;
          gl_FragDepth = clamp((lens.y / max(z, 0.03) - lens.x) * 0.5 + 0.5, 0.0, 1.0);
        }`,
    }));
    page.renderOrder = -2;
    shape.renderOrder = -1;
    page.frustumCulled = shape.frustumCulled = false;
    page.visible = false;
    Object.assign(this, { page, shape, strokes, lines: [], closer: 1, print: 1, idle: 0 });
    strokes.instanceCount = 0;
  }

  /** The camera's current picture becomes the background. */
  take(renderer) {
    this.page.visible = true;
    this.picture.needsUpdate = true;
    renderer.initTexture(this.picture);
  }

  /** fit: how much of the picture the page shows, across and down. */
  layout(view, fit, camera) {
    const e = camera.projectionMatrix.elements;
    this.uniforms.page.value.set(view.width, view.height);
    this.uniforms.fit.value.set(...fit);
    this.uniforms.lens.value.set(e[10], e[14]);
  }

  /**
   * Places the hands. focal: page pixels per metre at one metre. floor(x, y): distance of the table behind a page position.
   * Hands have `px` (21 page positions), `world` (21 points in metres), `reach` (page pixels per metre) and `lead` (how far
   * they have moved since their picture was taken); a `missed` one counts only where the picture has the colour of a hand.
   */
  update(hands, focal, view, floor) {
    this.strokes.instanceCount = 0;
    this.lines = [];
    let n = 0;
    for (const hand of hands.slice(0, HANDS)) {
      const depth = hand.world.reduce((s, p) => s + p.z, 0) / 21;
      const away = hand.world.map((p) => Math.max(0.06, focal / hand.reach + p.z - depth));
      const closer = floor ? this.#fit(middle(hand.px.map(([x, y], i) => floor(x, y) / away[i]))) : 1;
      hand.away = focal / hand.reach * closer;
      const at = hand.px.map(([x, y], i) => [x + hand.lead[0], y + hand.lead[1], away[i], THICK[i] * focal / away[i]]);

      // The forearm: straight on from the middle of the hand through the wrist, ever wider because the wrist bends, and ever
      // less sure. What has the colour of the table there is no arm; a sleeve has a colour not seen elsewhere.
      const knuckles = [5, 9, 13, 17], mean = (k) => knuckles.reduce((s, i) => s + at[i][k], 0) / 4, scale = focal / away[0];
      const dx = (at[0][0] - mean(0)) / scale, dy = (at[0][1] - mean(1)) / scale, dz = away[0] - mean(2), long = ARM / (Math.hypot(dx, dy, dz) || 1);
      const end = Math.max(0.1, away[0] + dz * long), elbow = [at[0][0] + dx * long * scale, at[0][1] + dy * long * scale, end, 0.07 * focal / end];
      const wrist = [at[0][0], at[0][1], away[0], 0.026 * scale];

      const speed = hand.speed / hand.reach, steep = 2 / (1 + BLUR * speed), learn = !hand.missed && speed < CALM;
      const most = hand.missed ? -0.2 : 2, parts = [...BONES.map(([i, j]) => [at[i], at[j], most, most]), [wrist, elbow, Math.min(most, 1.2), Math.min(most, 0.5)]];
      for (const [a, b, sureA, sureB] of parts) {
        this.a.set([a[0], a[1], a[2] * closer - NEARER, a[3]], n * 4);
        this.b.set([b[0], b[1], b[2] * closer - NEARER, b[3]], n * 4);
        this.sure.set([sureA, sureB, steep, closer / hand.reach], n * 4);
        this.lines.push([a, b, learn && sureA === 2]);      // not from the forearm, which may be somewhere else
        n++;
      }
    }
    for (const attribute of [this.a, this.b, this.sure]) attribute.needsUpdate = true;
    this.strokes.instanceCount = n;
  }

  /**
   * How much nearer than they seem hands must be counted, so that none lies behind the table, which cannot be seen through.
   * room: distance of the table behind a hand, as a share of the hand's own distance.
   */
  #fit(room) {
    // Up to a point the hand may just be small, and is then taken to be right at the table. Beyond, the code is larger than
    // the original print, say on a poster or a screen. That is remembered, with something to spare: hardly any hand touches it.
    if (room < LARGER) this.print += Math.min(0, room * LARGER - this.print) * 0.1; else this.print = Math.min(1, this.print * 1.0003);
    const goal = Math.min(room, this.print);
    return (this.closer = this.closer > goal ? Math.max(goal, this.closer * 0.93) : Math.min(this.print, this.closer * 1.004));
  }

  /**
   * Learns the colours of the hands and of what is around them. rgba: the camera picture, w x h; mask: from mask(), null
   * without hands; nearby: places in the picture (0..1) where the coral stands.
   */
  learn(rgba, w, h, spot, mask, nearby) {
    if (!mask && ++this.idle % 3) return;                  // nothing urgent
    const { colours } = this, W = mask?.w ?? w >> 3, H = mask?.h ?? h >> 3, box = [W, H, 0, 0];
    const count = (counts, x, y) => { const o = (Math.floor(y * h / H) * w + Math.floor(x * w / W)) * 4; colours.add(counts, rgba[o], rgba[o + 1], rgba[o + 2]); };
    for (const [a, b, learn] of this.lines) {
      if (!learn) continue;
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, across = [(a[1] - b[1]) / long, (b[0] - a[0]) / long];
      for (const s of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const side of [-0.35, 0, 0.35]) {
        const off = side * (a[3] + (b[3] - a[3]) * s), [u, v] = spot(a[0] + (b[0] - a[0]) * s + across[0] * off, a[1] + (b[1] - a[1]) * s + across[1] * off);
        if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
        const x = u * W, y = v * H;
        count(colours.hand, x, y);
        box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
      }
    }
    if (mask && !box[2]) return;
    // Around the hand, or everywhere while there is none.
    const [left, top, right, bottom] = (mask ? [Math.max(0, box[0] - 5), Math.max(0, box[1] - 5), Math.min(W, box[2] + 5), Math.min(H, box[3] + 5)] : [0, 0, W - 1, H - 1]).map(Math.floor), step = mask ? 1 : 2;
    for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) {
      if (mask) { if (!mask.data[y * W + x]) count(colours.near, x + 0.5, y + 0.5); } else count(colours.scene, x + Math.random() * 2, y + Math.random() * 2);
    }
    if (mask) { colours.finish(colours.near, colours.hand); return; }
    for (const [u, v] of nearby) if (u > 0 && v > 0 && u < 1 && v < 1) count(colours.scene, u * W, v * H);
    colours.finish(colours.scene);
  }

  /** The hands as a coarse black and white picture, for whoever must not look at them. spot: page to picture position (0..1). */
  mask(w, h, spot, view) {
    if (!this.lines.length) return null;
    const data = new Uint8Array(w * h), [x0] = spot(0, 0), [x1] = spot(view.width, 0), perPixel = (x1 - x0) / view.width * w;
    for (const [a, b] of this.lines) {
      const [ax, ay] = spot(a[0], a[1]), [bx, by] = spot(b[0], b[1]), x = ax * w, y = ay * h, dx = bx * w - x, dy = by * h - y, long = dx * dx + dy * dy || 1;
      const ra = a[3] * perPixel * 1.3 + 0.7, rb = b[3] * perPixel * 1.3 + 0.7, r = Math.max(ra, rb);
      const left = Math.max(0, Math.floor(Math.min(x, x + dx) - r)), right = Math.min(w - 1, Math.ceil(Math.max(x, x + dx) + r));
      const top = Math.max(0, Math.floor(Math.min(y, y + dy) - r)), bottom = Math.min(h - 1, Math.ceil(Math.max(y, y + dy) + r));
      for (let v = top; v <= bottom; v++) for (let u = left; u <= right; u++) {
        const s = Math.min(1, Math.max(0, ((u + 0.5 - x) * dx + (v + 0.5 - y) * dy) / long));
        if (Math.hypot(u + 0.5 - x - s * dx, v + 0.5 - y - s * dy) < ra + (rb - ra) * s) data[v * w + u] = 1;
      }
    }
    return { data, w, h };
  }
}
