// 綠蠵龜 Chelonia mydas: five scutes along the back, four on each side, a ring of small ones at the rim, and skin of dark plates with pale seams.
// The picture holds the shell from above (upper left), one front flipper, one rear flipper, the unrolled head, the belly, and the flippers' underside.
import { Shape, clamp, curve, dice, lerp, path, skin, trace } from './shape.js';

const FRONT = 0.225, LONG = 0.76;                          // the shell begins this far behind the nose, and is this long
// share of the shell's length: half width, dome above the rim, belly below it (all in shell lengths)
const shell = curve([[0, 0, 0, 0], [.010, .080, .014, .012], [.040, .168, .055, .034], [.10, .262, .112, .060], [.20, .342, .174, .078], [.32, .390, .216, .086],
  [.45, .404, .228, .086], [.58, .388, .210, .080], [.70, .338, .167, .066], [.80, .268, .117, .048], [.88, .190, .071, .032], [.94, .120, .036, .020], [.98, .058, .012, .008], [1, 0, 0, 0]]);
// distance behind the nose: top, bottom, half width
const head = curve([[0, .006, -.016, .010], [.007, .021, -.027, .022], [.028, .036, -.034, .037], [.060, .045, -.038, .046], [.10, .048, -.040, .049], [.14, .044, -.040, .046],
  [.18, .037, -.040, .044], [.24, .038, -.046, .052], [.30, .044, -.052, .062], [.34, .034, -.044, .056]]);

// flippers: middle line as [forward, out, up] from the joint; then width across
const FORE = { hub: [.500 - .345, -.012, .120], line: path([[0, 0, 0], [.040, .080, -.006], [.062, .170, -.014], [.040, .262, -.024], [-.022, .352, -.036], [-.100, .420, -.046], [-.162, .454, -.052]]),
  wide: curve([[0, .100], [.15, .108], [.35, .126], [.60, .116], [.80, .084], [.93, .048], [1, .010]]), thick: .046 };
const HIND = { hub: [.500 - .885, -.012, .085], line: path([[0, 0, 0], [-.045, .050, -.006], [-.105, .085, -.012], [-.165, .105, -.016]]),
  wide: curve([[0, .060], [.35, .088], [.70, .104], [.92, .070], [1, .016]]), thick: .020 };
export const HUBS = { fore: FORE.hub, hind: HIND.hub };

// places in the picture
const SHELL = (t, q) => [.005 + t * .77, .680 + q * .77];
const BELLY = (t, q) => [.365 + t * .625, .010 + Math.abs(q) * .46];
const HEAD = (u, k) => [.005 + u, .195 - k * .19];
const FLIPPER = (s, k) => [.010 + s * .515, .280 + k * .140];                 // k: -0.5 rear edge, 0.5 front edge
const PADDLE = (s, k) => [.545 + s * .220, .280 + k * .125];
const UNDER = (s, k) => [.890 + k * .195, .370 + s * .615];
const EYE = { x: .840, y: .280, r: .045 };

function shape() {
  const animal = new Shape();
  const ends = (r) => (1 - Math.cos(Math.PI * r)) / 2;                         // rows closer together at both ends
  for (const top of [true, false]) {
    animal.sheet(38, 34, (r, c) => {
      const t = ends(r), s = -Math.cos(Math.PI * c), [half, dome, belly] = shell(t), rim = .010 * (1 - t);
      const y = top ? dome * (1 - Math.abs(s) ** 2.2) ** .78 : -belly * (1 - Math.abs(s) ** 4) ** .7;
      return [.5 - FRONT - t * LONG, (rim + y) * LONG, s * half * LONG, ...(top ? SHELL : BELLY)(t, s * half), 0];
    });
  }
  animal.body(26, 20, .34, head, (u, y, z, a) => [.5 - u, .008 + y, z, ...HEAD(u, 1 - Math.abs(a / Math.PI - 1)), 0]);
  animal.sheet(6, 8, (r, c) => {                                               // tail
    const a = c * Math.PI * 2, thick = .022 * (1 - r) ** .7;
    return [.5 - .955 - r * .075, -.012 + Math.cos(a) * thick * .8, Math.sin(a) * thick, ...HEAD(.29 + .03 * r, .3 + .1 * Math.cos(a)), 0];
  }, true);

  for (const side of [1, -1]) {
    for (const flipper of [FORE, HIND]) {
      const { hub, line, wide, thick } = flipper, fore = flipper === FORE;
      for (const face of [1, -1]) {
        animal.sheet(22, 8, (r, c) => {
          const k = -Math.cos(Math.PI * c) / 2, here = line(r), next = line(Math.min(1, r + .01)), last = line(Math.max(0, r - .01));
          const dx = next[0] - last[0], dz = next[1] - last[1], long = Math.hypot(dx, dz), across = k * wide(r)[0];
          const height = thick * (1 - .85 * r ** .6) * Math.sqrt(Math.max(0, 1 - 4 * k * k)) * (.75 + .5 * k) * face * .5;
          return [hub[0] + here[0] + across * dz / long, hub[1] + here[2] + height, side * (hub[2] + here[1] - across * dx / long),
            ...(face > 0 ? (fore ? FLIPPER : PADDLE) : UNDER)(r, k), fore ? r : -r];
        });
      }
    }
    // eye: a low dome
    const u = .046, y = .018, [top, bottom, z] = head(u), k = (y - .008 - (top + bottom) / 2) / ((top - bottom) / 2), flat = z * Math.sqrt(1 - k * k);
    animal.sheet(4, 14, (r, c) => {
      const a = c * Math.PI * 2, back = Math.cos(a) * r, up = Math.sin(a) * r;
      return [.5 - u - back * .0145, y + up * .0115, side * (flat - .0025 - up * .002 + .0065 * Math.sqrt(1.0001 - r * r)), EYE.x + back * EYE.r, EYE.y + up * EYE.r, 0];
    }, true);
  }
  return animal.geometry();
}

// ---------------------------------------------------------------- painting

/** Dark plates with pale seams, in a rectangle. size(px, py): how large the plates are there, in the picture's units. */
function plates(context, [left, low, right, high], { size, seam, dark, light, seed }) {
  const pixels = context.canvas.width, wide = Math.round((right - left) * pixels), tall = Math.round((high - low) * pixels), roll = dice(seed);
  const points = [];
  for (let tries = 0; tries < 4000 && points.length < 700; tries++) {                    // points that keep their distance
    const x = roll(left - .01, right + .01), y = roll(low - .01, high + .01), own = size((x - left) / (right - left), (y - low) / (high - low));
    if (points.every((p) => Math.hypot(p.x - x, (p.y - y) * 1.15) > (own + p.own) / 2)) points.push({ x, y, own, tone: roll() });
  }
  const CELL = .05, home = new Map(), key = (x, y) => Math.floor(x / CELL) * 1000 + Math.floor(y / CELL);     // plates by neighbourhood
  for (const p of points) for (const dx of [-CELL, 0, CELL]) for (const dy of [-CELL, 0, CELL]) {
    const at = key(p.x + dx, p.y + dy);
    if (!home.has(at)) home.set(at, []);
    home.get(at).push(p);
  }
  const image = context.createImageData(wide, tall), rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), [a, b, line] = [dark, light, seam].map(rgb);
  for (let j = 0; j < tall; j++) {
    for (let i = 0; i < wide; i++) {
      const x = left + (i + .5) / pixels, y = high - (j + .5) / pixels;
      let near = 9, second = 9, plate = points[0];
      for (const p of home.get(key(x, y)) ?? []) {
        const d = Math.sqrt((p.x - x) ** 2 + ((p.y - y) * 1.15) ** 2) / p.own;
        if (d < near) { second = near; near = d; plate = p; } else if (d < second) second = d;
      }
      const gap = clamp((second - near - .10) / .14, 0, 1), middle = clamp(1.15 - near * 1.1, 0, 1), at = (j * wide + i) * 4;
      for (let c = 0; c < 3; c++) image.data[at + c] = lerp(line[c], lerp(b[c], a[c], clamp(plate.tone * .5 + middle * .6, 0, 1)), gap);
      image.data[at + 3] = 255;
    }
  }
  context.putImageData(image, Math.round(left * pixels), Math.round((1 - high) * pixels));
}

/** One scute: brown with streaks that fan out from the place where it began to grow, and a pale seam. */
function scute(context, points, [cx, cy], roll) {
  const place = (point) => SHELL(...point), outline = points.map(place), [x0, y0] = place([cx, cy]);
  context.save();
  context.beginPath();
  outline.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
  context.closePath();
  context.clip();
  const reach = Math.max(...outline.map(([x, y]) => Math.hypot(x - x0, y - y0))), glow = context.createRadialGradient(x0, y0, 0, x0, y0, reach);
  glow.addColorStop(0, '#4a3a20'); glow.addColorStop(.55, '#6d5a30'); glow.addColorStop(1, '#5c4c28');
  context.fillStyle = glow;
  context.fillRect(0, 0, 1, 1);
  const tones = ['#c79a4a', '#d9b765', '#2c2213', '#3a2d18', '#94692c', '#7f7a3c', '#251c10'];
  for (let i = 0; i < 95; i++) {
    const a = roll(0, Math.PI * 2), from = reach * roll(.08, .62), to = Math.min(reach * 1.05, from + reach * roll(.10, .40)), sway = roll(-.05, .05);
    trace(context, [[x0 + Math.cos(a) * from, y0 + Math.sin(a) * from], [x0 + Math.cos(a + sway) * to, y0 + Math.sin(a + sway) * to]],
      { stroke: tones[Math.floor(roll(0, tones.length))], width: roll(.0014, .0052), alpha: roll(.35, .85) });
  }
  context.restore();
  trace(context, outline, { stroke: '#2b2112', width: .0066, close: true, alpha: .8 });
  trace(context, outline, { stroke: '#d8c48b', width: .0030, close: true, alpha: .95 });
}

function paint(context) {
  const roll = dice(11);
  context.fillStyle = '#5c4c28';
  context.fillRect(0, 0, 1, 1);

  // ring of small scutes at the rim, then four large ones on each side, then five along the back
  const rim = (t, inward) => { const [half] = shell(t); return [lerp(t, .47, inward * .9), Math.max(0, half - (half > .06 ? inward * .55 : inward * .3))]; };
  const stops = [0, .018, .062, .125, .205, .295, .390, .485, .580, .670, .755, .838, .925, 1];
  for (const side of [1, -1]) {
    const flip = (points) => points.map(([t, q]) => [t, q * side]);
    for (let i = 0; i < stops.length - 1; i++) {
      const [a, b] = [stops[i], stops[i + 1]], out = [0, .25, .5, .75, 1].map((k) => rim(lerp(a, b, k), -.02)), inner = [1, .75, .5, .25, 0].map((k) => rim(lerp(a, b, k), .11));
      scute(context, flip([...out, ...inner]), [lerp(a, b, .75), side * rim(lerp(a, b, .7), .03)[1]], roll);
    }
    const inside = (from, to) => [0, .2, .4, .6, .8, 1].map((k) => rim(lerp(from, to, k), .11));
    const large = [
      { points: [[.115, .118], ...inside(.090, .330), [.330, .128], [.238, .084]], from: [.255, .200] },
      { points: [[.330, .128], ...inside(.330, .560), [.515, .122], [.424, .084]], from: [.450, .220] },
      { points: [[.515, .122], ...inside(.560, .750), [.685, .108], [.604, .080]], from: [.630, .200] },
      { points: [[.685, .108], ...inside(.750, .880), [.842, .090], [.768, .068]], from: [.775, .150] },
    ];
    for (const { points, from } of large) scute(context, flip(points), [from[0], from[1] * side], roll);
  }
  const both = (half) => [...half, ...half.slice().reverse().map(([t, q]) => [t, -q])];
  const back = [[[.052, .060], [.115, .118], [.238, .084]], [[.238, .084], [.330, .128], [.424, .084]], [[.424, .084], [.515, .122], [.604, .080]],
    [[.604, .080], [.685, .108], [.768, .068]], [[.768, .068], [.842, .090], [.925, .046]]];
  back.forEach((half, i) => scute(context, both(half), [lerp(half[0][0], half[2][0], .62), i % 2 ? .012 : -.012], roll));

  const seams = { seam: '#cdb98a', dark: '#2d2119', light: '#5e4630' };
  plates(context, [0, .206, .535, .354], { ...seams, seed: 3, size: (s, k) => lerp(.030, .040, Math.sin(Math.PI * k)) * lerp(.72, 1.25, s) });     // front flipper
  plates(context, [.540, .206, .775, .354], { ...seams, seed: 4, size: () => .026 });                                                             // rear flipper
  // head: large plates in front, small ones on the neck
  plates(context, [0, 0, .350, .200], { ...seams, seed: 8, size: (u) => lerp(.044, .015, clamp((u - .25) / .25, 0, 1)) });
  const throat = context.createLinearGradient(0, .085, 0, 0);
  throat.addColorStop(0, '#d9c99a00'); throat.addColorStop(.6, '#dccd9f');
  context.fillStyle = throat;
  context.fillRect(0, 0, .350, .085);
  trace(context, [HEAD(.000, .60), HEAD(.024, .60), HEAD(.050, .64)], { stroke: '#33271c', width: .0045, smooth: 10 });                            // beak
  const disc = (r, color, dx = 0, dy = 0) => {
    context.beginPath();
    context.arc(EYE.x + dx * EYE.r, EYE.y + dy * EYE.r, r * EYE.r, 0, 7);
    context.fillStyle = color;
    context.fill();
  };
  disc(1.4, '#8f7a57'); disc(.84, '#1a1410'); disc(.72, '#3a2a1a'); disc(.55, '#080706'); disc(.13, '#fff', -.24, .28);

  // belly: pale yellow with faint seams
  const [left] = BELLY(0, 0);
  context.fillStyle = '#e9dcae';
  context.fillRect(left - .01, 0, 1 - left + .01, .204);
  for (const t of [.17, .33, .50, .66, .82]) trace(context, [BELLY(t, 0), BELLY(t + .02, .12), BELLY(t - .01, .24)], { stroke: '#b9a673', width: .003, smooth: 8, alpha: .7 });
  trace(context, [BELLY(0, .003), BELLY(1, .003)], { stroke: '#b9a673', width: .004, alpha: .7 });
  trace(context, [BELLY(.08, .20), BELLY(.4, .27), BELLY(.75, .20)], { stroke: '#b9a673', width: .003, smooth: 12, alpha: .7 });

  // underside of the flippers: pale, with a dark patch toward the tip
  const pale = context.createLinearGradient(0, .36, 0, 1);
  pale.addColorStop(0, '#e6d8aa'); pale.addColorStop(.55, '#d9c794'); pale.addColorStop(.80, '#7c654a'); pale.addColorStop(1, '#4b3a2b');
  context.fillStyle = pale;
  context.fillRect(.788, .36, .212, .64);
}

export const buildTurtle = () => ({ geometry: shape(), map: skin(1024, 0, 1, paint) });
