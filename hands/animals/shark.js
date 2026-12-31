// 黑鰭礁鯊 Carcharhinus melanopterus: brown above, white below, black tips on the fins and a pale band under the tip of the back fin.
import { Shape, curve, dice, lerp, path, skin, trace } from './shape.js';

const LOW = -0.135, HIGH = 0.19;                 // height of the side picture
// distance behind the nose: top, bottom, half width
const body = curve([[0, .002, -.007, .009], [.010, .013, -.016, .028], [.028, .024, -.025, .042], [.060, .037, -.035, .052], [.10, .049, -.046, .059],
  [.16, .060, -.058, .063], [.22, .067, -.067, .064], [.30, .071, -.072, .063], [.38, .069, -.070, .059], [.48, .059, -.061, .050],
  [.58, .045, -.046, .038], [.66, .034, -.034, .027], [.725, .0235, -.0230, .0170], [.755, .0220, -.0215, .0120], [.80, .017, -.017, .003]]);

// fins on the middle line: where they sit on the body, and their outer edge from front to back
const FINS = [
  { side: 0, from: .325, to: .425, edge: [[.322, .066], [.352, .102], [.385, .143], [.415, .170], [.438, .180], [.446, .173], [.439, .145], [.434, .112], [.444, .088], [.470, .072]] },
  { side: 0, from: .635, to: .690, edge: [[.632, .034], [.655, .056], [.678, .073], [.691, .076], [.694, .070], [.688, .053], [.694, .041], [.724, .035]] },
  { side: 1, from: .628, to: .685, edge: [[.625, -.034], [.650, -.058], [.678, -.082], [.692, -.086], [.694, -.078], [.686, -.056], [.692, -.040], [.720, -.032]] },
].map((fin) => ({ ...fin, edge: path(fin.edge) }));
const TAIL = path([[.750, .024], [.790, .049], [.860, .088], [.930, .122], [.985, .143], [1, .146], [.994, .131], [.972, .112], [.968, .104], [.925, .072], [.880, .034],
  [.853, -.002], [.852, -.040], [.862, -.078], [.866, -.104], [.856, -.107], [.828, -.084], [.788, -.046], [.752, -.0235]]);

// paired fins: front edge and rear edge, as [back, out] from the front of their base
const BREAST = { u: .205, y: -.040, base: .058, droop: .34, front: path([[0, 0], [.040, .058], [.088, .118], [.142, .168], [.156, .176]]),
  rear: path([[.058, 0], [.078, .018], [.084, .052], [.104, .102], [.138, .154], [.156, .176]]) };
const BELLY = { u: .492, y: -.050, base: .040, droop: .5, front: path([[0, 0], [.020, .026], [.042, .046], [.050, .049]]),
  rear: path([[.040, 0], [.062, .010], [.060, .026], [.056, .042], [.050, .049]]) };
const CORNER = { x: 0, y: LOW, wide: .17, high: .07 };       // the breast fins are painted below the chin,
const EYE = { x: .035, y: .150, r: .030 };                   // the eye above the head

function shape() {
  const animal = new Shape();
  const side = (u, y, z, limb = 0) => [0.5 - u, y, z, u, (y - LOW) / (HIGH - LOW), limb];

  animal.body(44, 22, .80, body, (u, y, z) => side(u, y, z));

  // A fin is a thin wedge: two sheets that meet at the edge.
  const wedge = (rows, columns, root, edge, thick) => {
    for (const z of [1, -1]) animal.sheet(rows, columns, (t, s) => {
      const [u, y] = root(s), [x2, y2] = edge(s);
      return side(lerp(u, x2, t), lerp(y, y2, t), z * thick * (1 - t) * Math.sin(Math.PI * Math.min(1, s * 0.92 + 0.04)));
    });
  };
  for (const { side: which, from, to, edge } of FINS) wedge(5, 22, (s) => { const u = lerp(from, to, s); return [u, body(u)[which] * 0.9]; }, edge, .007);
  wedge(6, 44, (s) => [lerp(.752, .772, Math.sin(s * Math.PI)), lerp(.0225, -.0225, s)], TAIL, .009);

  for (const z of [1, -1]) {
    for (const fin of [BREAST, BELLY]) {
      const inside = body(fin.u + fin.base / 2)[2] * (fin === BREAST ? 0.80 : 0.55);
      animal.sheet(12, 6, (r, c) => {
        const front = fin.front(r), rear = fin.rear(r), back = lerp(front[0], rear[0], c), out = lerp(front[1], rear[1], c);
        return [0.5 - fin.u - back, fin.y - out * fin.droop, z * (inside + out), CORNER.x + CORNER.wide * (0.03 + 0.94 * r), (CORNER.high * (0.04 + 0.92 * c)) / (HIGH - LOW), 0];
      });
    }
    // eye: a low dome at the side of the head
    const u = .068, y = .009, flat = body(u)[2] * Math.sqrt(1 - ((y - (body(u)[0] + body(u)[1]) / 2) / ((body(u)[0] - body(u)[1]) / 2)) ** 2);
    animal.sheet(3, 12, (r, c) => {
      const a = c * Math.PI * 2, back = Math.cos(a) * r, up = Math.sin(a) * r;
      return [.5 - u - back * .0088, y + up * .0088, z * (flat - .0014 + .0036 * Math.sqrt(1.0001 - r * r)), EYE.x + back * EYE.r, (EYE.y + up * EYE.r - LOW) / (HIGH - LOW), 0];
    }, true);
  }
  return animal.geometry();
}

function paint(context) {
  const back = '#8a7d67', dark = '#6f6452', belly = '#f4f2ea', black = '#15130f', pale = '#d9d0bb', roll = dice(5);
  // Column by column, because the border between brown and white rises toward the tail.
  const border = curve([[0, -.004], [.05, -.012], [.12, -.018], [.22, -.020], [.32, -.012], [.42, .004], [.50, .012], [.58, .006], [.68, .000], [.80, .002], [1, .002]]);
  for (let i = 0; i < 1024; i++) {
    const u = i / 1024, y = border(u)[0], fade = context.createLinearGradient(0, HIGH, 0, LOW), at = (h, color) => fade.addColorStop((HIGH - h) / (HIGH - LOW), color);
    at(.07, dark); at(y + .034, back); at(y + .010, '#a1947c'); at(y - .006, '#ddd6c6'); at(y - .020, belly);
    context.fillStyle = fade;
    context.fillRect(u, LOW, 1 / 1024 + .0002, HIGH - LOW);
  }
  // fins: brown, a pale band, then a black tip
  const fill = (points, color) => trace(context, points, { fill: color, close: true });
  /** The space outside the body on one side of it (0: above, 1: below), from u to u2. */
  const beyond = (which, u, u2, color) => fill([...Array.from({ length: 12 }, (_, i) => { const x = lerp(u, u2, i / 11); return [x, body(x)[which] * 1.02]; }), [u2, which ? LOW : HIGH], [u, which ? LOW : HIGH]], color);
  beyond(0, .30, .50, '#8b7f69');
  const band = context.createLinearGradient(.40, .094, .42, .150);                         // slanted like the fin
  band.addColorStop(0, '#d9d0bb00'); band.addColorStop(.28, pale); band.addColorStop(.52, pale); band.addColorStop(.64, black);
  context.fillStyle = band;
  context.fillRect(.30, .078, .20, HIGH - .078);
  beyond(0, .60, .74, '#8b7f69');
  fill([[.645, .055], [.71, .050], [.71, .10], [.65, .10]], black);
  beyond(1, .61, .74, '#e4decf');
  fill([[.645, -.060], [.71, -.055], [.71, -.11], [.65, -.11]], black);
  const tail = context.createLinearGradient(.77, 0, .86, 0);
  tail.addColorStop(0, '#94876f00'); tail.addColorStop(1, '#94876f');
  context.fillStyle = tail;
  context.fillRect(.77, -.03, .3, .3);
  fill([[.775, -.022], [.84, .0], [.90, -.03], [.90, -.14], [.76, -.14]], '#c9c0ac');
  fill([[.80, -.066], [.90, -.054], [.90, -.14], [.80, -.14]], black);
  const edge = Array.from({ length: 60 }, (_, i) => TAIL(lerp(.40, .80, i / 59)));
  trace(context, edge, { stroke: black, width: .015 });
  fill([[.962, .160], [.955, .108], [1.02, .10], [1.02, .160]], black);
  trace(context, Array.from({ length: 30 }, (_, i) => TAIL(lerp(.02, .36, i / 29))), { stroke: dark, width: .007 });

  // skin: faint speckles, so it does not look like plastic
  for (let i = 0; i < 2600; i++) {
    context.globalAlpha = roll(.02, .07);
    context.fillStyle = roll() < .5 ? '#4c4334' : '#c9bda3';
    context.beginPath(); context.arc(roll(), roll(.0, .08), roll(.0005, .0017), 0, 7); context.fill();
  }
  context.globalAlpha = 1;

  for (let i = 0; i < 5; i++) {
    const u = .166 + i * .0125, top = .026 - i * .002, bottom = -.032 + i * .003;
    trace(context, [[u + .003, top], [u + .0075, (top + bottom) / 2], [u, bottom]], { stroke: '#4a4135', width: .0030, smooth: 12, alpha: .9 });
    trace(context, [[u + .0065, top], [u + .011, (top + bottom) / 2], [u + .0035, bottom]], { stroke: '#d8cfbd', width: .0022, smooth: 12, alpha: .45 });
  }
  trace(context, [[.046, -.040], [.054, -.0285], [.074, -.0270], [.092, -.0310]], { stroke: '#5a4c40', width: .0034, smooth: 16, alpha: .9 });    // mouth
  trace(context, [[.028, -.010], [.034, -.014]], { stroke: '#4a4034', width: .004 });                                                            // nostril
  const disc = (r, color, squeeze = 1, dx = 0, dy = 0) => {
    context.beginPath();
    context.ellipse(EYE.x + dx * EYE.r, EYE.y + dy * EYE.r, r * EYE.r * squeeze, r * EYE.r, 0, 0, 7);
    context.fillStyle = color;
    context.fill();
  };
  disc(1.15, '#6f6452'); disc(.90, '#2a261f'); disc(.80, '#a39c78'); disc(.66, '#0b0a09', .55); disc(.13, '#fff', 1, -.25, .30);

  // breast fins: front edge below, tip at the right
  const { wide, high } = CORNER, skinTone = context.createLinearGradient(0, 0, wide, 0);
  skinTone.addColorStop(0, '#877a64'); skinTone.addColorStop(.72, '#94876f'); skinTone.addColorStop(.80, '#3a342b'); skinTone.addColorStop(.86, black);
  context.fillStyle = skinTone;
  context.fillRect(0, LOW, wide, high);
  trace(context, [[0, LOW + high * .97], [wide, LOW + high * .97]], { stroke: '#2a251e', width: .005, alpha: .7 });
}

export const buildShark = () => ({ geometry: shape(), map: skin(1024, LOW, HIGH, paint) });
