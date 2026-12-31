// All animals of one kind: how they move their bodies, where they swim, and how they keep clear of hands, of the coral and of each other.
import * as THREE from 'three';
import { clamp, lerp } from './shape.js';

const TURN = Math.PI * 2;
const APPEAR_S = 0.35;           // time constant for growing when switched on, and for vanishing

// ---------------------------------------------------------------- how a body moves (runs on the graphics card)
// pose, for each animal: x: beat of the tail or wings, y: bend of the body in a turn, z: strength of the beat

/** Fish and sharks: a wave that grows toward the tail. The breast fins (limb) fan. */
const tailBeat = ({ still, sway, wave, fan }) => ({
  bones: `float along = 0.5 - position.x, reach = ${still.toFixed(4)} + ${sway.toFixed(4)} * along * along, phase = pose.x - along * ${wave.toFixed(2)};`,
  normal: `objectNormal.x += objectNormal.z * (pose.z * (${(2 * sway).toFixed(4)} * along * sin(phase) - reach * ${wave.toFixed(2)} * cos(phase)) + 2. * pose.y * along);`,
  place: `transformed.z += pose.z * reach * sin(phase) + pose.y * along * along + sign(position.z) * limb * ${fan.toFixed(4)} * (0.4 + 0.6 * sin(pose.x * 0.7));`,
});

/** Sea turtles fly: the front flippers beat like wings and twist, the rear ones steer. limb: 0 to 1 along a front flipper, 0 to -1 along a rear one. */
const wingBeat = ({ fore, hind }) => ({
  bones: `
    float side = sign(position.z), s = abs(limb), phase = pose.x - 1.0 * s;
    vec3 hub = limb > 0. ? vec3(${fore.map((v) => v.toFixed(4))}) : vec3(${hind.map((v) => v.toFixed(4))});
    float lift = limb > 0. ? pose.z * 0.60 * sin(phase) - 0.06 : 0.16 * pose.z * sin(phase + 2.2) - 0.05;
    float twist = limb > 0. ? pose.z * 0.42 * cos(phase) * smoothstep(0., .3, s) : 0., sweep = limb > 0. ? pose.z * 0.26 * sin(phase + 0.5) + 0.08 : -pose.y * side * 2.2;
    if (limb == 0.) { lift = twist = sweep = 0.; }`,
  normal: `
    objectNormal.y += objectNormal.x * twist;
    objectNormal.yz = vec2(objectNormal.y * cos(lift) + objectNormal.z * side * sin(lift), objectNormal.z * cos(lift) - side * objectNormal.y * sin(lift));`,
  place: `
    if (limb != 0.) {
      vec3 arm = vec3(transformed.xy - hub.xy, transformed.z * side - hub.z);
      arm.y += arm.x * twist;
      arm.x += arm.z * sweep;
      arm.yz = vec2(arm.y * cos(lift) + arm.z * sin(lift), arm.z * cos(lift) - arm.y * sin(lift));
      transformed = vec3(arm.xy + hub.xy, (arm.z + hub.z) * side);
    }
    transformed.y -= 0.018 * pose.z * sin(pose.x - 0.5);
    float neck = max(0., position.x - 0.26);
    transformed.z += pose.y * neck * 3.0;
    transformed.y += neck * 0.10 * sin(pose.x * 0.31);`,
});

export const MOVES = { tailBeat, wingBeat };

function material(map, move, roughness) {
  const skin = new THREE.MeshStandardMaterial({ map, roughness, side: THREE.DoubleSide });
  skin.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float limb;\nattribute vec3 pose;\n${shader.vertexShader}`
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${move.bones}\n${move.normal}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${move.place}`);
  };
  skin.customProgramCacheKey = () => move.bones + move.normal + move.place;       // the program differs only by this text
  return skin;
}

// ---------------------------------------------------------------- where they swim

const random = (lo, hi) => lo + Math.random() * (hi - lo);

/** A ring around or above the coral. room: half the coral's size. k: 0 inner to 1 outer; above: metres above a low coral. */
function ring(room, k, above) {
  if (room.y < 0.07) return { wide: Math.max(room.x, .10) * lerp(.58, 1.1, k), deep: Math.max(room.z, .07) * lerp(.63, 1.18, k), high: room.y + above };
  return { square: true, wide: room.x + lerp(.03, .075, k), deep: room.z + lerp(.03, .075, k), high: lerp(-.2 * room.y, room.y + .04, clamp(above / .1, 0, 1)) };    // tall: around it
}

/** The place on a ring at this angle. Over a low coral the ring is an ellipse; around a tall one it goes round the corners. */
function onRing(place, { wide, deep, square }, angle, high) {
  const c = Math.cos(angle), s = Math.sin(angle), k = square ? (c ** 4 + s ** 4) ** -.25 : 1;
  return place.set(c * k * wide, high, s * k * deep);
}

/** The shortest way out of the block that the coral takes up, or null outside of it. margin: metres kept clear around it. */
function wayOut(at, room, margin) {
  const x = room.x + margin - Math.abs(at.x), y = room.y + margin - at.y, z = room.z + margin - Math.abs(at.z);
  if (x <= 0 || y <= 0 || z <= 0) return null;
  const depth = Math.min(x, y, z), axis = depth === y ? 'y' : depth === x ? 'x' : 'z';
  return { axis, depth, sign: axis === 'y' ? 1 : Math.sign(at[axis]) || 1 };
}

const want = new THREE.Vector3(), away = new THREE.Vector3(), screen = new THREE.Vector3(), lift = new THREE.Vector3(), out = new THREE.Vector3(), matrix = new THREE.Matrix4();

export class Shoal {
  /** kind: an entry of KINDS. */
  constructor(kind) {
    const { geometry, map } = kind.build();
    this.kind = kind;
    this.pose = new THREE.InstancedBufferAttribute(new Float32Array(kind.count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('pose', this.pose);
    this.mesh = new THREE.InstancedMesh(geometry, material(map, kind.move, kind.shine ?? .5), kind.count);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.time = random(0, 100);
    this.on = false;
    this.shown = 0;
    this.swimmers = null;
  }

  /** Puts everyone on the ring that suits this coral. */
  settle(room) {
    const { kind } = this, { count, size, above, stay, way = 1 } = kind;
    this.room = room;
    this.swimmers = Array.from({ length: count }, (_, i) => {
      const angle = i / count * TURN + random(-.2, .2), k = kind.cruise ? random(.65, .95) : Math.random(), path = ring(room, k, random(...above)), middle = new THREE.Vector3();
      if (stay) {                                                // lives in one place instead of touring the coral
        middle.set(stay.x * room.x, 0, stay.z * room.z);
        Object.assign(path, { square: false, wide: random(...stay.wide), deep: random(...stay.wide), high: room.y + random(...above) });
      }
      if (kind.cruise) Object.assign(path, { wide: path.wide + kind.cruise.beyond, deep: path.deep + kind.cruise.beyond });
      const swimmer = {
        ...path, middle, angle, phase: random(0, TURN), size: size * random(...(count > 1 ? [.84, 1.14] : [1, 1])), side: i % 2 ? 1 : -1, fear: 0, roll: 0, beat: random(0, TURN), bend: 0, effort: 1, pace: 1,
        at: onRing(new THREE.Vector3(), path, angle, path.high).add(middle),
        nose: new THREE.Vector3(-Math.sin(angle) * way, 0, Math.cos(angle) * way), velocity: new THREE.Vector3(),
      };
      if (count > 1) this.mesh.setColorAt(i, new THREE.Color().setHSL(0, 0, random(.84, 1)));
      return swimmer;
    });
  }

  /** Large animals: what the small ones keep clear of, and what casts a shadow. */
  get giants() {
    if (!this.kind.cruise || this.shown < .02) return [];
    return this.swimmers.map((s) => ({ at: s.at, nose: s.nose, r: s.size * .5 + .02, long: s.size * this.shown, broad: this.kind.cruise.broad, of: this }));
  }

  /**
   * threats: [{x, y, r, power}] in page pixels. sight: { clip: matrix from the animals' space to clip space, width, height of the page,
   * right, up, toward: the viewer's directions in the animals' space }. giants: large animals, all kinds together.
   */
  update(dt, threats, sight, giants) {
    this.shown += ((this.on ? 1 : 0) - this.shown) * (1 - Math.exp(-dt / APPEAR_S));
    this.mesh.visible = this.shown > .02;
    if (!this.mesh.visible) return;
    this.time += dt;
    this.swimmers.forEach((s, i) => {
      const scare = this.#scare(s, threats, sight);
      if (this.kind.cruise) this.#cruise(s, dt, scare, giants);
      else this.#flit(s, dt, scare, giants);
      this.pose.setXYZ(i, s.beat, s.bend, s.effort);

      out.set(-s.nose.z, 0, s.nose.x).normalize();               // the animal's right-hand side
      lift.crossVectors(out, s.nose).normalize();
      if (s.roll) {
        const c = Math.cos(s.roll), d = Math.sin(s.roll);
        away.copy(lift);
        lift.multiplyScalar(c).addScaledVector(out, d);
        out.multiplyScalar(c).addScaledVector(away, -d);
      }
      matrix.makeBasis(s.nose, lift, out).scale(away.setScalar(s.size * this.shown)).setPosition(s.at);
      this.mesh.setMatrixAt(i, matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = this.pose.needsUpdate = true;
  }

  /** Adds up in `flight` which way to flee, and raises the animal's fear. Returns how near the worst threat is, 0 to 1. */
  flight = new THREE.Vector3();
  #scare(s, threats, { clip, width, height, right, up, toward }) {
    this.flight.set(0, 0, 0);
    if (!threats.length) return 0;
    screen.copy(s.at).applyMatrix4(clip);
    const x = (screen.x + 1) / 2 * width, y = (1 - screen.y) / 2 * height;
    let worst = 0;
    for (const t of threats) {
      const dx = x - t.x, dy = y - t.y, d = Math.hypot(dx, dy) || 1;
      if (d >= t.r) continue;
      const near = 1 - d / t.r;
      worst = Math.max(worst, near);
      s.fear = Math.max(s.fear, Math.min(1, near * 1.6) * t.power);
      away.copy(right).multiplyScalar(dx / d).addScaledVector(up, -dy / d).addScaledVector(toward, s.side * .35);
      this.flight.addScaledVector(away, (.12 + .5 * near) * t.power);
    }
    return worst;
  }

  /** Small fish: each follows its own point on the ring, darts off when frightened, and swings back. */
  #flit(s, dt, scare, giants) {
    const { room, time, kind } = this, { way = 1, tour = .22, apart = .03 } = kind;
    const a = s.angle + time * tour * way;
    onRing(want, s, a, s.high + Math.sin(time * .8 + s.phase) * .006).add(s.middle).sub(s.at);
    const far = want.length();
    want.multiplyScalar(Math.min(far * 1.4, .045 + .4 * Math.max(0, far - .08)) / Math.max(far, 1e-6) * (1 - s.fear));

    for (const other of this.swimmers) {
      if (other === s) continue;
      const d = s.at.distanceTo(other.at);
      if (d < apart && d > 1e-6) want.addScaledVector(away.subVectors(s.at, other.at), (apart - d) / d * 1.5);
    }
    for (const giant of giants) {
      const d = s.at.distanceTo(giant.at);
      if (d < giant.r && d > 1e-6) want.addScaledVector(away.subVectors(s.at, giant.at), (giant.r - d) / d * 2.4);
    }
    if (scare) want.add(this.flight);

    s.velocity.lerp(want, 1 - Math.exp(-dt / (s.fear > .15 ? .07 : .35)));
    const exit = wayOut(s.at, room, .012);
    if (exit) s.velocity[exit.axis] = exit.sign * Math.max(exit.sign * s.velocity[exit.axis], 6 * exit.depth);
    s.velocity.y = Math.max(s.velocity.y, (.012 - room.y - s.at.y) * 4);                  // not through the table
    s.at.addScaledVector(s.velocity, dt);
    s.fear *= Math.exp(-dt / 1.1);

    const speed = s.velocity.length();
    if (speed > .004) {
      away.copy(s.velocity).divideScalar(speed);
      away.y *= .6;
      const turn = s.nose.x * away.z - s.nose.z * away.x;                                  // positive: to its right
      s.nose.lerp(away, 1 - Math.exp(-dt / .11)).normalize();
      s.bend += (clamp(turn * .35, -.22, .22) - s.bend) * (1 - Math.exp(-dt / .1));
    }
    const quick = kind.beat ?? 1;
    s.beat = (s.beat + dt * quick * Math.min(9 + speed * 170, 55)) % (Math.PI * 200);
  }

  /** Large animals: always swim forward, steer in wide curves along the ring, and lean into the turn. */
  #cruise(s, dt, scare, giants) {
    const { room, time, kind } = this, { speed, agile, beat, glide, room: clear } = kind.cruise, { way = 1 } = kind;
    const a = Math.atan2(s.at.z / s.deep, s.at.x / s.wide) + way * .6, swell = 1 + .10 * Math.sin(time * .13 + s.phase);
    onRing(want, s, a, s.high + .012 * Math.sin(time * .29 + s.phase));
    want.x *= swell;
    want.z *= swell;
    want.sub(s.at).normalize();
    if (scare) want.multiplyScalar(1 - s.fear * .8).add(this.flight.normalize().multiplyScalar(2 * s.fear));
    for (const giant of giants) {
      if (giant.of === this) continue;
      const d = s.at.distanceTo(giant.at), near = giant.r + s.size * .5;
      if (d >= near || d < 1e-6) continue;
      away.subVectors(s.at, giant.at).divideScalar(d);
      away.y += Math.sign(away.y) * .7;                          // one passes above the other
      want.addScaledVector(away, (1 - d / near) * (3 + 3 * s.fear));
    }
    want.normalize();
    // However frightened: not through the coral, not through the table, and never far away.
    const { at } = s, exit = wayOut(at, room, clear), far = Math.hypot(at.x, at.z) || 1, rim = Math.max(s.wide, s.deep) * 1.1 + .04;
    if (exit && exit.axis !== 'y') want[exit.axis] = exit.sign * Math.max(exit.sign * want[exit.axis], Math.min(1, exit.depth * 30));
    const back = Math.min(0, clamp((rim - far) * 5, -1, 1) - (want.x * at.x + want.z * at.z) / far);
    want.x += at.x / far * back;
    want.z += at.z / far * back;
    const lowest = clamp(((exit?.axis === 'y' ? room.y : -room.y) + clear - at.y) * 12, -.5, .5), highest = Math.max(lowest, clamp((s.high + .05 - at.y) * 12, -.5, .5));
    want.y = clamp(want.y, lowest, highest);
    const flat = Math.sqrt(1 - want.y * want.y) / (Math.hypot(want.x, want.z) || 1);
    want.x *= flat;
    want.z *= flat;

    if (s.nose.dot(want) < -.9) want.set(-s.nose.z, 0, s.nose.x).multiplyScalar(s.side).normalize();      // straight behind: turn to its usual side
    const turn = s.nose.x * want.z - s.nose.z * want.x, apart = Math.acos(clamp(s.nose.dot(want), -1, 1)), quick = agile * (1 + 2.5 * s.fear) * dt;
    if (apart > 1e-3) {
      const step = Math.min(quick, apart * (1 - Math.exp(-quick * 2.2)));
      s.nose.multiplyScalar(Math.sin(apart - step)).addScaledVector(want, Math.sin(step)).normalize();
    }
    s.nose.y += (clamp(s.nose.y, lowest, highest) - s.nose.y) * (1 - Math.exp(-dt * 8));
    s.nose.normalize();
    const lean = clamp(turn, -1, 1);
    s.bend += (lean * kind.cruise.bend - s.bend) * (1 - Math.exp(-dt / .5));
    s.roll += (lean * kind.cruise.lean - s.roll) * (1 - Math.exp(-dt / .7));

    // Turtles take a few strokes, then glide.
    const resting = glide && s.fear < .1 && Math.sin(time * TURN / glide + s.phase) < -.35;
    s.effort += ((resting ? .10 : Math.min(1, .72 + s.fear)) - s.effort) * (1 - Math.exp(-dt / .45));
    s.pace += ((1 + kind.cruise.dash * s.fear) * (resting ? .8 : 1) + Math.max(0, far - rim) * 6 - s.pace) * (1 - Math.exp(-dt / .3));
    at.addScaledVector(s.nose, speed * s.pace * dt);
    at.y = Math.max(at.y, clear * .6 - room.y);
    const stuck = wayOut(at, room, 0);
    if (stuck) at[stuck.axis] += stuck.sign * stuck.depth * (1 - Math.exp(-dt * 6));
    s.beat = (s.beat + dt * beat * (resting ? .7 : .55 + .45 * s.pace)) % (Math.PI * 200);
    s.fear *= Math.exp(-dt / 1.3);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.map.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
