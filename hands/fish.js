// A small school of blue-green reef fish that circles the coral and bolts from anything coming near.
import * as THREE from 'three';

const LENGTH = 0.027;                                    // metres, next to a 30 cm block
const CORAL = { x: 0.155, y: 0.034, z: 0.095 };          // half size of the space the fish keep out of
const NOSE = 0.5;                                        // the body lies along x, nose at +0.5, length 1

// distance from the nose, half height, half width
const PROFILE = [[0, .010, .008], [.05, .070, .045], [.15, .140, .080], [.32, .185, .098], [.50, .172, .086],
  [.66, .118, .056], [.76, .066, .030], [.84, .046, .016]];
const [BACK, FLANK, BELLY, FIN, EYE, PUPIL] = ['#17657f', '#45c4bb', '#e9f8ee', '#8fe0d6', '#f4f1df', '#0c1418'].map((c) => new THREE.Color(c));

function fishGeometry() {
  const position = [], color = [], index = [];
  const point = (x, y, z, c) => { position.push(x, y, z); color.push(c.r, c.g, c.b); return position.length / 3 - 1; };
  const ring = 12, smooth = THREE.MathUtils.smoothstep;

  PROFILE.forEach(([u, high, wide], r) => {
    for (let s = 0; s < ring; s++) {
      const a = s / ring * Math.PI * 2, up = (Math.cos(a) + 1) / 2;
      const shade = up < .5 ? BELLY.clone().lerp(FLANK, smooth(up, .08, .42)) : FLANK.clone().lerp(BACK, smooth(up, .6, .95));
      point(NOSE - u, Math.cos(a) * high, Math.sin(a) * wide, shade);
      if (r) {
        const a0 = (r - 1) * ring + s, a1 = (r - 1) * ring + (s + 1) % ring;
        index.push(a0, a1, a0 + ring, a1, a1 + ring, a0 + ring);
      }
    }
  });

  const fan = (points, c) => {
    const first = points.map(([x, y, z = 0]) => point(x, y, z, c))[0];
    for (let i = 1; i < points.length - 1; i++) index.push(first, first + i, first + i + 1);
  };
  fan([[-.33, .045], [-.60, .185], [-.46, 0], [-.60, -.185], [-.33, -.045]], FIN);     // tail
  fan([[.20, .165], [.06, .265], [-.10, .235], [-.24, .150], [-.25, .070]], FIN);      // back fin
  fan([[-.02, -.165], [-.12, -.250], [-.25, -.150], [-.25, -.065]], FIN);              // belly fin
  for (const side of [1, -1]) {
    fan([[.17, -.03, side * .092], [.01, -.02, side * .175], [.03, -.10, side * .150]], FIN);
    for (const [radius, out, c] of [[.040, .070, EYE], [.024, .076, PUPIL]]) {
      fan(Array.from({ length: 10 }, (_, i) => {
        const a = i / 10 * Math.PI * 2;
        return [.375 + Math.cos(a) * radius, .035 + Math.sin(a) * radius, side * out];
      }), c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const random = (lo, hi) => lo + Math.random() * (hi - lo);

export class School {
  constructor(count) {
    const geometry = fishGeometry();
    const perFish = (name) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    };
    this.beat = perFish('beat');
    this.bend = perFish('bend');
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = `attribute float beat;\nattribute float bend;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float along = 0.5 - position.x;
        transformed.z += (0.012 + 0.13 * along * along) * sin(beat - along * 4.5) + bend * along * along;`);
    };
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.frustumCulled = false;
    this.time = 0;
    this.fish = Array.from({ length: count }, (_, i) => {
      const angle = i / count * Math.PI * 2 + random(-.2, .2), wide = random(.09, .17);
      this.mesh.setColorAt(i, new THREE.Color().setHSL(0, 0, random(.82, 1)));
      return {
        angle, wide, deep: wide * .66, high: random(.052, .115), phase: random(0, 6.28), size: LENGTH * random(.82, 1.15), side: i % 2 ? 1 : -1, fear: 0,
        at: new THREE.Vector3(Math.cos(angle) * wide, .08, Math.sin(angle) * wide * .66), velocity: new THREE.Vector3(), nose: new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle)),
      };
    });
  }

  /**
   * threats: [{x, y, r, power}] in page pixels. clip: matrix from the school's space to clip space.
   * right, up, toward: the viewer's directions in the school's space.
   */
  update(dt, threats, { clip, width, height, right, up, toward }) {
    this.time += dt;
    const want = this.want ??= new THREE.Vector3(), away = this.away ??= new THREE.Vector3(), screen = this.screen ??= new THREE.Vector3();
    const lift = this.lift ??= new THREE.Vector3(), out = this.out ??= new THREE.Vector3(), matrix = this.matrix ??= new THREE.Matrix4();

    this.fish.forEach((f, i) => {
      // Swim along a slowly turning ring; hurry back when far from it, but not while frightened.
      const a = f.angle + this.time * 0.22;
      want.set(Math.cos(a) * f.wide, f.high + Math.sin(this.time * .8 + f.phase) * .006, Math.sin(a) * f.deep).sub(f.at);
      const far = want.length();
      want.multiplyScalar(Math.min(far * 1.4, .045 + .4 * Math.max(0, far - .08)) / Math.max(far, 1e-6) * (1 - f.fear));

      for (const other of this.fish) {
        if (other === f) continue;
        const d = f.at.distanceTo(other.at);
        if (d < .03 && d > 1e-6) want.addScaledVector(away.subVectors(f.at, other.at), (.03 - d) / d * 1.5);
      }

      screen.copy(f.at).applyMatrix4(clip);
      const x = (screen.x + 1) / 2 * width, y = (1 - screen.y) / 2 * height;
      for (const t of threats) {
        const dx = x - t.x, dy = y - t.y, d = Math.hypot(dx, dy) || 1;
        if (d >= t.r) continue;
        const near = 1 - d / t.r;
        f.fear = Math.max(f.fear, Math.min(1, near * 1.6) * t.power);
        away.copy(right).multiplyScalar(dx / d).addScaledVector(up, -dy / d).addScaledVector(toward, f.side * .35);
        want.addScaledVector(away, (.12 + .5 * near) * t.power);
      }

      f.velocity.lerp(want, 1 - Math.exp(-dt / (f.fear > .15 ? .07 : .35)));
      if (Math.abs(f.at.x) < CORAL.x && Math.abs(f.at.z) < CORAL.z && f.at.y < CORAL.y) f.velocity.y = Math.max(f.velocity.y, .05);
      f.at.addScaledVector(f.velocity, dt);
      f.fear *= Math.exp(-dt / 1.1);

      const speed = f.velocity.length();
      if (speed > .004) {
        away.copy(f.velocity).divideScalar(speed);
        away.y *= .6;
        const turn = f.nose.x * away.z - f.nose.z * away.x;
        f.nose.lerp(away, 1 - Math.exp(-dt / .11)).normalize();
        this.bend.array[i] += (THREE.MathUtils.clamp(-turn * .35, -.22, .22) - this.bend.array[i]) * (1 - Math.exp(-dt / .1));
      }
      this.beat.array[i] = (this.beat.array[i] + dt * Math.min(9 + speed * 170, 55)) % (Math.PI * 200);

      out.set(-f.nose.z, 0, f.nose.x).normalize();      // the fish's right-hand side
      lift.crossVectors(out, f.nose).normalize();
      matrix.makeBasis(f.nose, lift, out).scale(away.setScalar(f.size)).setPosition(f.at);
      this.mesh.setMatrixAt(i, matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = this.beat.needsUpdate = this.bend.needsUpdate = true;
  }
}
