// The 3D scene: the coral with its animals, light and shadow. It floats in front of the camera until a place for it is known,
// then flies there and stands on it. The camera sits at the origin and looks along -z; lengths are metres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KINDS } from './animals/kinds.js';
import { Shoal } from './animals/shoal.js';
import { Shade } from './shade.js';

const LONG = 0.30;               // every coral is shown with its longest side this long, in metres
const ON_TABLE = 0.47;           // and stands 14 cm long on the code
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
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, opacity: 0 }));
}

export class Stage {
  /** model: { url, bytes } of the coral. onProgress gets the share that has arrived, 0 to 1. */
  constructor(canvas, model, onProgress, onFail) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(66, 1, 0.02, 20);
    this.block = new THREE.Group();              // coral, animals and shadow, centred on the coral
    this.light = new THREE.Group();              // turns with the table, so the light does not follow the phone
    this.shoals = new Map();                     // animals by the id of their kind, made when they are first switched on
    this.shadow = softShadow();
    this.shade = new Shade();                    // shadows of the large animals
    this.room = { x: 0.15, y: 0.0265, z: 0.09 }; // half the coral's size
    const sun = new THREE.DirectionalLight('#fff6e8', 1.6);
    sun.position.set(0.4, 1, 0.7);
    this.light.add(sun, new THREE.HemisphereLight('#ffffff', '#8ea3aa', 2.2));
    this.block.add(this.shadow, this.shade.table);
    this.scene.add(this.light, this.block);
    Object.assign(this, { loaded: false, flown: 0, shown: 1, fits: 0, floating: spot(), standing: spot(), sight: {
      clip: new THREE.Matrix4(), right: new THREE.Vector3(), up: new THREE.Vector3(), toward: new THREE.Vector3() } });

    new GLTFLoader().load(model.url, ({ scene: coral }) => {
      const box = new THREE.Box3().setFromObject(coral), size = box.getSize(new THREE.Vector3()), scale = LONG / Math.max(size.x, size.y, size.z);
      coral.scale.setScalar(scale);
      coral.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
      this.room = { x: size.x * scale / 2, y: size.y * scale / 2, z: size.z * scale / 2 };
      this.shadow.position.y = this.shade.table.position.y = -this.room.y;
      this.shadow.scale.set(this.room.x * 2.8, 1, this.room.z * 2.8);
      for (const shoal of this.shoals.values()) shoal.settle(this.room);
      if (this.view) this.layout(this.view, this.focal);
      coral.traverse((part) => {
        if (!part.material) return;
        if (part.material.map) part.material.map.anisotropy = 4;
        this.shade.onto(part.material);
      });
      this.block.add(coral);
      this.loaded = true;
      onProgress(1);
    }, ({ loaded }) => onProgress(Math.min(0.99, loaded / model.bytes)), onFail);
  }

  /** Lets exactly the animals with these ids swim. */
  choose(ids) {
    for (const kind of KINDS) {
      const wanted = ids.includes(kind.id);
      if (wanted && !this.shoals.has(kind.id)) {
        const shoal = new Shoal(kind);
        shoal.settle(this.room);
        this.shoals.set(kind.id, shoal);
        this.block.add(shoal.mesh);
      }
      if (this.shoals.has(kind.id)) this.shoals.get(kind.id).on = wanted;
    }
  }

  /** focal: page pixels that one metre covers at a distance of one metre. */
  layout(view, focal) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(view.width, view.height, false);
    this.camera.aspect = view.width / view.height;
    this.camera.fov = 2 * Math.atan(view.height / 2 / focal) * 180 / Math.PI;
    this.camera.updateProjectionMatrix();
    const { room } = this, wide = 2 * Math.max(room.x, room.z) + 0.12, high = 2 * room.y + 0.31;       // the coral with room for the animals
    this.floating.at.z = -focal * Math.max(wide / view.width, high / view.height);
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
      const high = Math.max(HIGH, 2 * this.room.y * ON_TABLE + 0.07);
      this.fits = Math.max(this.fits, Math.min(1, pose.t[2] * width / this.focal * Math.min(this.view.width / WIDE, this.view.height / high)));
      standing.size = ON_TABLE * this.fits * zoom * swell;
      standing.turn.copy(table).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      standing.at.set(pose.t[0], -pose.t[1], -pose.t[2]).multiplyScalar(width).addScaledVector(UP.clone().applyQuaternion(table), this.room.y * standing.size);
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
    this.shade.table.material.opacity = k;
  }

  /** Moves the animals. threats: what they flee from, in page pixels. */
  swim(dt, threats) {
    const { block, camera, sight, view } = this, undo = block.quaternion.clone().invert();
    block.updateMatrixWorld();
    sight.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(block.matrixWorld);
    sight.right.set(1, 0, 0).applyQuaternion(undo);
    sight.up.set(0, 1, 0).applyQuaternion(undo);
    sight.toward.set(0, 0, 1).applyQuaternion(undo);
    Object.assign(sight, { width: view.width, height: view.height });
    const shoals = [...this.shoals.values()], giants = shoals.flatMap((shoal) => shoal.giants);
    for (const shoal of shoals) shoal.update(dt, threats, sight, giants);
    this.shade.cast(giants, block.matrixWorld);
  }

  draw() { this.renderer.render(this.scene, this.camera); }
}
