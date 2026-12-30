// The 3D scene: the coral with its fish, light and shadow. It floats in front of the camera until a place for it is known,
// then flies there and stands on it. The camera sits at the origin and looks along -z; lengths are metres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { School } from './fish.js';

const CORAL = { url: '../model.glb', bytes: 4517996 };
const FISH = 26;
const ON_TABLE = 0.47;           // the 30 cm block stands 14 cm wide on the code
const WIDE = 0.16, HIGH = 0.12;  // metres it takes on the page then, with a little room around it
const FLIGHT_S = 0.5;            // seconds to fly onto the code

const spot = () => ({ at: new THREE.Vector3(), turn: new THREE.Quaternion(), size: 1 });
const UP = new THREE.Vector3(0, 1, 0);

function softShadow() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }), context = canvas.getContext('2d');
  const fade = context.createRadialGradient(64, 64, 20, 64, 64, 64);
  fade.addColorStop(0, '#000');
  fade.addColorStop(0.45, '#0009');
  fade.addColorStop(1, '#0000');
  context.fillStyle = fade;
  context.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.27).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, opacity: 0 }));
  return shadow;
}

export class Stage {
  constructor(canvas, onProgress, onFail) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(66, 1, 0.02, 20);
    this.block = new THREE.Group();              // coral, fish and shadow, centred on the coral
    this.light = new THREE.Group();              // turns with the table, so the light does not follow the phone
    this.school = new School(FISH);
    this.shadow = softShadow();
    this.half = 0.0265;                          // half the coral's height
    const sun = new THREE.DirectionalLight('#fff6e8', 1.6);
    sun.position.set(0.4, 1, 0.7);
    this.light.add(sun, new THREE.HemisphereLight('#ffffff', '#8ea3aa', 2.2));
    this.block.add(this.school.mesh, this.shadow);
    this.scene.add(this.light, this.block);
    Object.assign(this, { loaded: false, flown: 0, shown: 1, fits: 0, floating: spot(), standing: spot(), sight: {
      clip: new THREE.Matrix4(), right: new THREE.Vector3(), up: new THREE.Vector3(), toward: new THREE.Vector3() } });

    new GLTFLoader().load(CORAL.url, ({ scene: coral }) => {
      const box = new THREE.Box3().setFromObject(coral);
      coral.position.sub(box.getCenter(new THREE.Vector3()));
      this.half = (box.max.y - box.min.y) / 2;
      this.shadow.position.y = -this.half;
      coral.traverse((part) => { if (part.material?.map) part.material.map.anisotropy = 4; });
      this.block.add(coral);
      this.loaded = true;
      onProgress(1);
    }, ({ loaded }) => onProgress(Math.min(0.99, loaded / CORAL.bytes)), onFail);
  }

  /** focal: page pixels that one metre covers at a distance of one metre. */
  layout(view, focal) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(view.width, view.height, false);
    this.camera.aspect = view.width / view.height;
    this.camera.fov = 2 * Math.atan(view.height / 2 / focal) * 180 / Math.PI;
    this.camera.updateProjectionMatrix();
    this.floating.at.z = -focal * Math.max(0.42 / view.width, 0.36 / view.height);     // 30 cm of coral plus room for the fish
    this.view = view;
    this.focal = focal;
  }

  /**
   * pose: { R, t } of the code from anchor.js, or null to float; width: metres across the code; visible: false hides everything.
   */
  move(dt, { yaw, pitch, zoom }, held, { pose, width, visible }) {
    const { block, floating, standing } = this, swell = 1 + held * 0.05;        // swells a little when grabbed
    floating.turn.setFromEuler(new THREE.Euler(pitch, yaw, 0));
    floating.size = zoom * swell;
    if (pose) {
      // The code's own directions (right, down the page, into the table) become right, front and down for the coral.
      const [a, b, c, d, e, f, g, h, i] = pose.R, basis = new THREE.Matrix4().set(a, -c, b, 0, -d, f, -e, 0, -g, i, -h, 0, 0, 0, 0, 1);
      const table = new THREE.Quaternion().setFromRotationMatrix(basis);
      this.light.quaternion.slerp(table, this.flown > 0 ? 1 : 0.2);
      // Seen from very near, or on a screen where the code is far larger than in print, the coral starts only as large as fits
      // the page. It grows to its full size as the phone moves back, and never shrinks again.
      if (!this.flown) this.fits = 0;
      this.fits = Math.max(this.fits, Math.min(1, pose.t[2] * width / this.focal * Math.min(this.view.width / WIDE, this.view.height / HIGH)));
      standing.size = ON_TABLE * this.fits * zoom * swell;
      standing.turn.copy(table).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      standing.at.set(pose.t[0], -pose.t[1], -pose.t[2]).multiplyScalar(width).addScaledVector(UP.clone().applyQuaternion(table), this.half * standing.size);
      this.flown = Math.min(1, this.flown + dt / FLIGHT_S);
    } else if (visible) {
      if (this.shown < 0.05) this.flown = 0;                                    // comes back floating after having been hidden
      this.flown = Math.max(0, this.flown - dt / FLIGHT_S);
      this.light.quaternion.slerp(new THREE.Quaternion(), 0.1);
    }
    this.shown += ((visible ? 1 : 0) - this.shown) * (1 - Math.exp(-dt / 0.08));
    const k = THREE.MathUtils.smoothstep(this.flown, 0, 1);
    block.position.lerpVectors(floating.at, standing.at, k);
    block.quaternion.slerpQuaternions(floating.turn, standing.turn, k);
    block.scale.setScalar(Math.max(1e-4, THREE.MathUtils.lerp(floating.size, standing.size, k) * this.shown));
    block.visible = this.loaded && this.shown > 0.02;
    this.shadow.material.opacity = 0.5 * k;
  }

  /** Lets the fish swim. threats: what they flee from, in page pixels. */
  swim(dt, threats) {
    const { block, camera, sight, view } = this, undo = block.quaternion.clone().invert();
    block.updateMatrixWorld();
    sight.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(block.matrixWorld);
    sight.right.set(1, 0, 0).applyQuaternion(undo);
    sight.up.set(0, 1, 0).applyQuaternion(undo);
    sight.toward.set(0, 0, 1).applyQuaternion(undo);
    this.school.update(dt, threats, Object.assign(sight, { width: view.width, height: view.height }));
  }

  draw() { this.renderer.render(this.scene, this.camera); }
}
