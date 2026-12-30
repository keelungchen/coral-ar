// Turns raw hand landmarks into steady hands, pinches and a pose for the coral. No DOM, no 3D.

const WRIST = 0, THUMB_TIP = 4, INDEX_TIP = 8, MIDDLE_BASE = 9;
// Gap between thumb and index tip, as a share of the palm length. The detector guesses depth poorly when the fingers
// are half hidden, so depth counts for a quarter only (checked on photos of real hands: touching 0.04-0.25, apart 0.6 and more).
const PINCH_ON = 0.34, PINCH_OFF = 0.5, LOOSE = 0.42, DEPTH = 0.25;
const PALM = 0.092;                        // metres from the wrist to the middle knuckle of an average adult
const LET_GO_MS = 350;                     // a hand the detector misses for a moment does not let go,
const FORGET_MS = 800;                     // and where it was the coral does not cover it for a little longer
const TURN = Math.PI, TILT = 1.6;          // radians for a move across the short side of the screen
const PITCH = [0.1, Math.PI / 2], ZOOM = [0.5, 3];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const gap = (a, b, depth) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * depth);

/** One Euro filter: calm while the hand is still, quick when it moves. */
class Steady {
  constructor(calm, eager) { this.calm = calm; this.eager = eager; this.value = null; this.slope = 0; }
  next(v, dt) {
    if (this.value === null) return (this.value = v);
    const mix = (hz) => 1 - Math.exp(-2 * Math.PI * hz * dt);
    this.slope += ((v - this.value) / dt - this.slope) * mix(1);
    return (this.value += (v - this.value) * mix(this.calm + this.eager * Math.abs(this.slope)));
  }
}

function centreAndSpread(points) {
  const n = points.length;
  const cx = points.reduce((s, p) => s + p[0], 0) / n, cy = points.reduce((s, p) => s + p[1], 0) / n;
  return [cx, cy, Math.sqrt(points.reduce((s, p) => s + (p[0] - cx) ** 2 + (p[1] - cy) ** 2, 0) / n)];
}

class Hand {
  constructor(id, now) {
    Object.assign(this, { id, seenAt: now - 33, pinching: false, votes: 0, speed: 0, vx: 0, vy: 0, lead: [0, 0] });
    this.fx = new Steady(1.6, 0.012); this.fy = new Steady(1.6, 0.012); this.fr = new Steady(1.2, 0.002);
  }

  see(px, world, [cx, cy], reach, now) {
    const dt = clamp((now - this.seenAt) / 1000, 1 / 120, 0.25);
    const fresh = this.cx === undefined;
    const speed = fresh ? 0 : Math.hypot(cx - this.cx, cy - this.cy) / dt;
    this.speed += (speed - this.speed) * (1 - Math.exp(-dt / 0.08));
    if (!fresh) {
      const mix = 1 - Math.exp(-dt / 0.05);
      this.vx += ((cx - this.cx) / dt - this.vx) * mix;
      this.vy += ((cy - this.cy) / dt - this.vy) * mix;
    }
    this.px = px; this.world = world; this.missed = false;
    this.cx = cx; this.cy = cy; this.seenAt = now;
    this.tips = [px[THUMB_TIP], px[INDEX_TIP]];
    this.x = this.fx.next((px[THUMB_TIP][0] + px[INDEX_TIP][0]) / 2, dt);
    this.y = this.fy.next((px[THUMB_TIP][1] + px[INDEX_TIP][1]) / 2, dt);
    this.reach = this.fr.next(reach, dt);
    this.gap = gap(world[THUMB_TIP], world[INDEX_TIP], DEPTH) / gap(world[WRIST], world[MIDDLE_BASE], 1);
    // Two readings in a row are needed to pinch or to let go, so one bad frame changes nothing.
    const wants = this.gap < (this.pinching ? PINCH_OFF : PINCH_ON);
    this.votes = wants === this.pinching ? 0 : this.votes + 1;
    if (this.votes >= 2) { this.pinching = wants; this.votes = 0; }
  }
}

export class HandReader {
  constructor() { this.hands = []; this.count = 0; }

  /** raw: [{points, world}] from the detector; now: when their picture was taken. toScreen maps a video position (0..1) to page pixels. */
  update(raw, now, toScreen) {
    const known = new Set(this.hands);
    for (const { points, world: shape } of raw) {
      // The detector knows the shape of a hand well but not its size, so the size is taken from an average palm.
      const grow = PALM / Math.max(0.02, gap(shape[WRIST], shape[MIDDLE_BASE], 1)), world = shape.map((p) => ({ x: p.x * grow, y: p.y * grow, z: p.z * grow }));
      const px = points.map((p) => toScreen(p.x, p.y));
      const [cx, cy, spread] = centreAndSpread(px);
      // Pixels per metre at the hand: grows as it comes closer, whatever way the hand is turned.
      const reach = spread / centreAndSpread(world.map((p) => [p.x, p.y]))[2];
      let hand = null, best = reach * 0.25;
      for (const h of known) {
        const d = Math.hypot(h.cx - cx, h.cy - cy);
        if (d < best) { best = d; hand = h; }
      }
      if (hand) known.delete(hand);
      else this.hands.push(hand = new Hand(++this.count, now));
      hand.see(px, world, [cx, cy], reach, now);
    }
    for (const hand of known) hand.missed = true;        // not found this time; it may be back in the next picture
    return this.seen(now);
  }

  seen(now) {
    this.hands = this.hands.filter((h) => now - h.seenAt < FORGET_MS);
    for (const h of this.hands) {            // finding a hand takes a moment; by now it has moved on by `lead`
      h.fresh = now - h.seenAt < LET_GO_MS;
      const late = Math.min(0.1, (now - h.seenAt) / 1000) * 0.8;
      h.lead = [h.vx * late, h.vy * late];
    }
    return this.hands;
  }
}

/** The coral's pose, moved by pinching hands or by a finger on the screen. */
export class Grip {
  constructor(yaw, pitch) {
    this.goal = { yaw, pitch, zoom: 1 };
    this.pose = { ...this.goal };
    this.holders = '';
  }

  /** unit: the short side of the screen in pixels. */
  hold(hands, unit) {
    const held = hands.filter((h) => h.pinching).slice(0, 2);
    const holders = held.map((h) => h.id).join();
    if (!held.length) { this.holders = ''; return; }
    const x = held.reduce((s, h) => s + h.x, 0) / held.length, y = held.reduce((s, h) => s + h.y, 0) / held.length;
    const two = held.length === 2;
    const size = two ? Math.hypot(held[0].x - held[1].x, held[0].y - held[1].y) : held[0].reach;
    if (holders !== this.holders) {
      this.holders = holders;
      this.from = { x, y, size, ...this.goal };
      return;
    }
    if (held.some((h) => h.gap > LOOSE)) return;      // about to let go: opening the hand must not move the coral
    const from = this.from;
    // One hand zooms by moving nearer or farther; the first 10 % is ignored because turning also shifts it a little.
    let grow = Math.log(size / from.size);
    if (!two) grow = Math.sign(grow) * Math.max(0, Math.abs(grow) - 0.1) * 1.4;
    this.#aim(from.yaw + (x - from.x) / unit * TURN, from.pitch + (y - from.y) / unit * TILT, from.zoom * Math.exp(grow));
  }

  drag(dx, dy, unit) { this.#aim(this.goal.yaw + dx / unit * TURN, this.goal.pitch + dy / unit * TILT, this.goal.zoom); }
  scale(factor) { this.#aim(this.goal.yaw, this.goal.pitch, this.goal.zoom * factor); }

  step(dt) {
    const mix = 1 - Math.exp(-dt / 0.07);
    for (const k of ['yaw', 'pitch', 'zoom']) this.pose[k] += (this.goal[k] - this.pose[k]) * mix;
    return this.pose;
  }

  #aim(yaw, pitch, zoom) {
    this.goal.yaw = yaw;
    this.goal.pitch = clamp(pitch, ...PITCH);
    this.goal.zoom = clamp(zoom, ...ZOOM);
  }
}
