// Four reef fish. Each is described by its outline seen from the side; the same side view is painted as its skin.
import { Shape, clamp, curve, lerp, path, skin, trace } from './shape.js';

const PATCH = 0.17;             // side of the picture's empty lower front corner, which holds the breast fin
const EYE = 0.045;              // half the side of the eye's place, below the streamer's in the upper front corner

/** The body's outline and the fins as functions, shared by the shape and the painting. */
function plan({ outline, fins, tail, view: [low, high] }) {
  const body = curve(outline), end = outline.at(-1)[0];
  const edge = Object.fromEntries(Object.entries(fins).map(([name, fin]) => [name, path(fin.edge)]));
  const rear = path(tail.edge), [topStart, bottomStart] = body(tail.at);
  /** A point on a fin: s along it, t from the body (0) to the outer edge (1). */
  const onFin = (name, s, t) => {
    const { from, to, side } = fins[name], u = lerp(from, to, s), root = body(u)[side === 'top' ? 0 : 1] * 0.94, [x, y] = edge[name](s);
    return [lerp(u, x, t), lerp(root, y, t)];
  };
  const onTail = (s, t) => {
    const [x, y] = rear(s);
    return [lerp(tail.at, x, t), lerp(lerp(topStart, bottomStart, s), y, t)];
  };
  return { body, end, low, high, onFin, onTail };
}

function shape(spec) {
  const { body, end, low, high, onFin, onTail } = plan(spec), { fins, breast, belly, eye, streamer } = spec, animal = new Shape();
  const picture = (u, y) => [u, (y - low) / (high - low)];
  const side = (u, y, z, limb) => [0.5 - u, y, z, ...picture(u, y), limb];
  const wide = (u, y) => {
    const [top, bottom, z] = body(u), k = clamp((y - (top + bottom) / 2) / ((top - bottom) / 2), -1, 1);
    return z * Math.sqrt(1 - k * k);
  };

  animal.body(26, 16, end, body, (u, y, z) => side(u, y, z));
  for (const name of Object.keys(fins)) animal.sheet(3, 18, (t, s) => side(...onFin(name, s, t), 0));
  animal.sheet(5, 18, (t, s) => side(...onTail(s, t), 0));

  if (streamer) {
    const along = path(streamer.points);
    animal.sheet(28, 1, (r, c) => {
      const [x, y] = along(r), half = lerp(streamer.wide, 0.0012, r ** 0.6) * Math.min(1, 0.1 + r / 0.14);
      return [0.5 - x, y + (c - 0.5) * 2 * half, 0, ...picture(0.03 + 0.1 * r, high - 0.02 - 0.02 * c)];
    });
  }

  for (const z of [1, -1]) {
    // breast fin: a fan that beats by itself
    const root = wide(breast.u, breast.y);
    animal.sheet(6, 8, (r, c) => {
      const across = (c - 0.5) * 2, long = breast.long * r * (1 - 0.16 * across * across);
      const up = across * breast.wide * (0.3 + 0.7 * r ** 0.7) * (r < 0.85 ? 1 : 1 - (r - 0.85) * 1.1) + breast.y - long * 0.12;
      return [0.5 - breast.u - long * 0.86, up, z * (root * 0.97 + long * 0.5), PATCH * (0.06 + 0.88 * r), (0.06 + 0.88 * c) * PATCH / (high - low), r];
    });
    // belly fin
    animal.sheet(3, 6, (t, s) => {
      const u = lerp(belly.from, belly.to, s), rootY = body(u)[1] * 0.9, [x, y] = belly.edge(s);
      return side(lerp(u, x, t), lerp(rootY, y, t), z * lerp(0.012, belly.apart, t));
    });
    // eye: a low dome
    const flat = wide(eye.u, eye.y);
    animal.sheet(4, 14, (r, c) => {
      const a = c * Math.PI * 2, back = Math.cos(a) * r, up = Math.sin(a) * r, [u, v] = picture(EYE * (1 + back * .94), high - .062 - EYE * (1 - up * .94));
      return [0.5 - eye.u - back * eye.r * 1.1, eye.y + up * eye.r * 1.1, z * (flat - eye.r * 0.12 + eye.r * 0.42 * Math.sqrt(1.0001 - r * r)), u, v];
    }, true);
  }
  return animal.geometry();
}

// ---------------------------------------------------------------- painting

/** What all four share: rays in the fins, gill cover, mouth and eye. ink: {ray, line, mouth, iris, breast, breastEdge}. */
function details(context, spec, ink) {
  const { body, onFin, onTail } = plan(spec), { belly } = spec, [low, high] = spec.view;
  const ray = (at, n) => {
    for (let i = 1; i < n; i++) trace(context, [at(i / n, 0.05), at(i / n, 0.5), at(i / n, 0.98)], { stroke: ink.ray, width: 0.0022, alpha: ink.rays ?? 0.4 });
  };
  for (const name of Object.keys(spec.fins)) ray((s, t) => onFin(name, s, t), 26);
  ray(onTail, 24);
  ray((s, t) => {
    const u = lerp(belly.from, belly.to, s), [x, y] = belly.edge(s);
    return [lerp(u, x, t), lerp(body(u)[1] * 0.9, y, t)];
  }, 9);

  trace(context, spec.gill, { stroke: ink.line, width: 0.005, smooth: 20, alpha: 0.55 });
  trace(context, spec.mouth, { stroke: ink.mouth ?? ink.line, width: 0.005, smooth: 10, alpha: 0.8 });

  const disc = (r, fill, dx = 0, dy = 0) => {
    context.beginPath();
    context.arc(EYE * (1 + dx), high - 0.062 - EYE * (1 - dy), EYE * r, 0, 7);
    context.fillStyle = fill;
    context.fill();
  };
  disc(1.35, ink.rim);
  disc(0.84, ink.iris);
  disc(0.56, '#07090b');
  disc(0.17, '#fff', -0.24, 0.26);

  // the breast fin lies in the lower front corner
  context.fillStyle = ink.breast;
  context.fillRect(0, low, PATCH, PATCH);
  for (let i = 0; i <= 14; i++) {
    const y = low + PATCH * (0.06 + 0.88 * i / 14);
    trace(context, [[0, y], [PATCH, y]], { stroke: ink.ray, width: 0.0022, alpha: 0.5 });
  }
  if (ink.breastEdge) { context.fillStyle = ink.breastEdge; context.fillRect(PATCH * 0.87, low, PATCH * 0.13, PATCH); }
}

/** Runs draw() with everything outside the body masked off. */
function onBody(context, { outline }, draw) {
  context.save();
  context.beginPath();
  for (const [u, top] of outline) context.lineTo(u, top);
  for (const [u, , bottom] of outline.toReversed()) context.lineTo(u, bottom);
  context.clip();
  draw();
  context.restore();
}

/** Rows of small curved scales over the body, barely lighter or darker than the skin. */
function scales(context, { from, to, low, high, size, light, dark, alpha }) {
  for (let u = from, row = 0; u < to; u += size * 0.72, row++) {
    for (let y = low + (row % 2) * size / 2; y < high; y += size) {
      const arc = (shift, color) => {
        context.beginPath();
        context.arc(u + shift, y, size * 0.52, -1.15, 1.15);
        context.strokeStyle = color; context.lineWidth = size * 0.16; context.globalAlpha = alpha; context.stroke();
      };
      arc(0, dark);
      arc(-size * 0.2, light);
    }
  }
  context.globalAlpha = 1;
}

/** Fills everything with colours from top to bottom: rows of [y, colour]. */
function shade(context, { view: [low, high] }, rows) {
  const fade = context.createLinearGradient(0, high, 0, low);
  for (const [y, color] of rows) fade.addColorStop(clamp((high - y) / (high - low), 0, 1), color);
  context.fillStyle = fade;
  context.fillRect(-1, low - 1, 3, high - low + 2);
}

const bellyFin = (from, to, edge, apart) => ({ from, to, edge: path(edge), apart });

// ---------------------------------------------------------------- 藍綠光鰓雀鯛 Chromis viridis

const chromis = {
  view: [-0.27, 0.27],
  outline: [[0, .004, -.006, .004], [.03, .045, -.036, .028], [.08, .088, -.068, .045], [.16, .128, -.106, .058], [.28, .155, -.140, .066],
    [.42, .150, -.142, .062], [.56, .112, -.108, .046], [.68, .062, -.060, .026], [.77, .042, -.042, .013], [.805, .037, -.037, .007], [.825, .024, -.024, .003], [.832, .001, -.001, .001]],
  fins: {
    back: { side: 'top', from: .25, to: .69, edge: [[.24, .15], [.30, .208], [.42, .214], [.52, .186], [.60, .184], [.735, .132], [.715, .062]] },
    under: { side: 'bottom', from: .50, to: .69, edge: [[.49, -.13], [.535, -.196], [.61, -.182], [.725, -.124], [.71, -.058]] },
  },
  tail: { at: .785, edge: [[1, .175], [.945, .105], [.90, .045], [.885, 0], [.90, -.045], [.945, -.105], [1, -.175]] },
  breast: { u: .245, y: -.022, long: .15, wide: .042 },
  belly: bellyFin(.27, .32, [[.45, -.222], [.42, -.182], [.38, -.150]], .035),
  eye: { u: .098, y: .034, r: .034 },
  gill: [[.185, .070], [.212, .010], [.200, -.060], [.170, -.092]],
  mouth: [[.002, .002], [.022, -.010], [.040, -.022]],
  paint(context) {
    shade(context, this, [[.21, '#2f8fa8'], [.13, '#2c9c9c'], [.05, '#46c2ae'], [-.04, '#7fdcc4'], [-.10, '#cdf1e4'], [-.15, '#e4f7f1'], [-.2, '#9fdce0']]);
    onBody(context, this, () => scales(context, { from: .19, to: .82, low: -.13, high: .15, size: .026, light: '#c5fff0', dark: '#14727e', alpha: .17 }));
    trace(context, [[.004, .010], [.035, .030], [.066, .040]], { stroke: '#2f7fd6', width: .008, smooth: 10, alpha: .8 });
    details(context, this, { ray: '#1c7f96', line: '#1d7f86', iris: '#d3e9dd', rim: '#2b7f86', breast: '#a9e2dc' });
  },
};

// ---------------------------------------------------------------- 黃高鰭刺尾鯛 Zebrasoma flavescens

const tang = {
  view: [-0.34, 0.36],
  outline: [[0, -.056, -.070, .006], [.035, -.026, -.092, .016], [.08, .014, -.108, .030], [.115, .108, -.132, .042], [.155, .170, -.158, .050],
    [.24, .206, -.205, .060], [.36, .222, -.222, .064], [.50, .212, -.216, .058], [.62, .162, -.172, .044], [.70, .095, -.106, .028],
    [.755, .036, -.036, .014], [.790, .031, -.031, .007], [.812, .020, -.020, .003], [.820, .001, -.001, .001]],
  fins: {
    back: { side: 'top', from: .165, to: .757, edge: [[.165, .185], [.24, .272], [.34, .313], [.46, .333], [.57, .326], [.66, .286], [.735, .200], [.787, .052]] },
    under: { side: 'bottom', from: .37, to: .757, edge: [[.37, -.222], [.46, -.252], [.58, -.264], [.69, -.254], [.752, -.200], [.797, -.090], [.785, -.040]] },
  },
  tail: { at: .785, edge: [[1, .118], [.982, .060], [.972, 0], [.982, -.060], [1, -.118]] },
  breast: { u: .245, y: -.075, long: .16, wide: .045 },
  belly: bellyFin(.24, .29, [[.41, -.285], [.38, -.268], [.33, -.235]], .02),
  eye: { u: .138, y: .082, r: .026 },
  gill: [[.200, .060], [.232, -.010], [.222, -.080], [.180, -.128]],
  mouth: [[.000, -.062], [.016, -.066], [.030, -.064]],
  paint(context) {
    shade(context, this, [[.34, '#f3cb1e'], [.24, '#ffdd30'], [.18, '#fbd51a'], [.05, '#ffdf20'], [-.10, '#ffe330'], [-.20, '#ffdc28'], [-.27, '#ffd930']]);
    for (let i = 0; i < 22; i++) {
      const y = -.2 + i * .0185;
      trace(context, [[.20, y * .86 - .01], [.45, y], [.74, y * .16]], { stroke: '#e3b409', width: .003, smooth: 14, alpha: .28 });
    }
    details(context, this, { ray: '#c89705', line: '#b98a08', iris: '#e9c93a', rim: '#7d6409', breast: '#ffe465' });
    trace(context, [[.732, .003], [.746, .005], [.764, .003]], { stroke: '#fffdf0', width: .0075, smooth: 8 });      // the blade beside the tail
  },
};

// ---------------------------------------------------------------- 角蝶魚 Zanclus cornutus

const idol = {
  view: [-0.34, 0.46],
  outline: [[0, .005, -.013, .006], [.042, .032, -.030, .013], [.125, .048, -.050, .023], [.171, .086, -.100, .034], [.203, .146, -.155, .044],
    [.24, .186, -.198, .052], [.30, .242, -.236, .060], [.40, .285, -.256, .062], [.50, .270, -.246, .054], [.60, .196, -.190, .040],
    [.70, .092, -.092, .022], [.757, .046, -.046, .012], [.790, .040, -.040, .007], [.812, .026, -.026, .003], [.820, .001, -.001, .001]],
  fins: {
    back: { side: 'top', from: .34, to: .757, edge: [[.345, .270], [.45, .343], [.56, .380], [.675, .402], [.662, .330], [.676, .250], [.718, .150], [.768, .050]] },
    under: { side: 'bottom', from: .42, to: .757, edge: [[.42, -.257], [.53, -.279], [.62, -.292], [.722, -.314], [.698, -.250], [.706, -.150], [.760, -.050]] },
  },
  tail: { at: .785, edge: [[1, .132], [.940, .078], [.912, 0], [.940, -.078], [1, -.132]] },
  streamer: { points: [[.52, .358], [.69, .398], [.84, .412], [1.08, .410], [1.33, .380]], wide: .014 },
  breast: { u: .372, y: -.035, long: .15, wide: .040 },
  belly: bellyFin(.31, .37, [[.52, -.322], [.48, -.300], [.43, -.265]], .02),
  eye: { u: .273, y: .104, r: .026 },
  gill: [[.262, -.020], [.244, -.085], [.262, -.150]],
  mouth: [[.000, -.004], [.022, -.007], [.040, -.010]],
  paint(context) {
    const black = '#17130f', white = '#f4f3ee', yellow = '#f6cf3c';
    const band = (points, fill) => trace(context, points, { fill, close: true });
    shade(context, this, [[.4, white], [-.4, white]]);
    // white in front runs into yellow behind it
    const fade = context.createLinearGradient(.43, 0, .52, 0);
    fade.addColorStop(0, white); fade.addColorStop(1, yellow);
    context.fillStyle = fade;
    context.fillRect(.43, -.225, .6, .60);
    trace(context, [[.40, .335], [.56, .385], [.72, .405]], { stroke: white, width: .034, smooth: 16 });      // upper edge
    trace(context, [[.40, -.262], [.53, -.283], [.72, -.312]], { stroke: white, width: .020, smooth: 12 });
    // front band, from the eye to the belly fins
    band([[.150, -.40], [.185, -.150], [.176, -.080], [.222, .020], [.246, .110], [.240, .200], [.262, .30], [.40, .50], [.418, .28], [.416, .10], [.408, -.05], [.420, -.20], [.437, -.262], [.53, -.40]], black);
    // rear band
    band([[.565, .368], [.655, .350], [.640, .250], [.700, .120], [.716, .040], [.716, -.040], [.700, -.150], [.692, -.262], [.722, -.330],
      [.60, -.290], [.560, -.230], [.590, -.100], [.600, .020], [.585, .150], [.566, .260]], black);
    trace(context, [[.655, .300], [.690, .180], [.712, .100], [.7185, .010], [.712, -.080], [.702, -.180], [.708, -.292]], { stroke: '#dfeaf6', width: .007, smooth: 30 });
    band([[.775, -.2], [.775, .2], [1.2, .2], [1.2, -.2]], black);                     // tail
    trace(context, [[.772, .06], [.772, -.06]], { stroke: '#e8eef4', width: .008 });
    trace(context, [[1, .132], [.940, .078], [.912, 0], [.940, -.078], [1, -.132]], { stroke: '#e2edf3', width: .014, smooth: 24 });
    trace(context, [[.232, .060], [.205, .000], [.196, -.080], [.214, -.150]], { stroke: '#b9d3ec', width: .0045, smooth: 20, alpha: .75 });
    // black-rimmed orange saddle on the snout, dark lips
    band([[.075, .070], [.088, .010], [.108, -.012], [.142, .012], [.160, .090]], black);
    band([[.092, .060], [.100, .018], [.110, .003], [.134, .020], [.148, .080]], '#f2a01e');
    band([[-.02, .03], [.030, .040], [.022, -.002], [.052, -.016], [.060, -.05], [-.02, -.05]], black);
    details(context, this, { ray: '#8f8a74', rays: .20, line: '#7d94ab', mouth: '#d8d6cc', iris: '#5a4326', rim: '#0c0a08', breast: '#d9d5c4' });
    // the streamer lies in the upper front corner
    context.fillStyle = '#fbfbf8';
    context.fillRect(0, this.view[1] - .06, .18, .06);
  },
};

// ---------------------------------------------------------------- 小丑魚 Amphiprion ocellaris

const clown = {
  view: [-0.31, 0.32],
  outline: [[0, .010, -.022, .012], [.023, .055, -.062, .032], [.089, .118, -.114, .054], [.154, .150, -.142, .066], [.25, .176, -.160, .076],
    [.37, .184, -.163, .078], [.50, .170, -.156, .066], [.62, .143, -.142, .050], [.72, .112, -.114, .034], [.80, .090, -.090, .017], [.840, .078, -.078, .008], [.868, .045, -.045, .003], [.876, .001, -.001, .001]],
  fins: {
    back: { side: 'top', from: .19, to: .785, edge: [[.18, .158], [.245, .226], [.323, .272], [.388, .292], [.466, .268], [.512, .240], [.609, .238], [.70, .244], [.768, .222], [.806, .165], [.795, .096]] },
    under: { side: 'bottom', from: .53, to: .785, edge: [[.52, -.155], [.583, -.202], [.65, -.215], [.72, -.203], [.778, -.160], [.795, -.096]] },
  },
  tail: { at: .815, edge: [[.835, .098], [.90, .130], [.962, .112], [.997, .050], [1, 0], [.997, -.050], [.962, -.112], [.90, -.130], [.835, -.098]] },
  breast: { u: .262, y: -.030, long: .18, wide: .066 },
  belly: bellyFin(.25, .33, [[.42, -.296], [.44, -.262], [.44, -.215], [.40, -.170]], .035),
  eye: { u: .112, y: .060, r: .029 },
  gill: [[.205, .080], [.232, .010], [.222, -.070], [.185, -.120]],
  mouth: [[.001, -.010], [.020, -.022], [.036, -.036]],
  paint(context) {
    const black = '#140d0a', white = '#fdfaf4';
    shade(context, this, [[.28, '#e8610c'], [.10, '#f7760f'], [-.05, '#ff861a'], [-.16, '#ff9a34'], [-.24, '#f98a1e']]);
    onBody(context, this, () => scales(context, { from: .24, to: .84, low: -.15, high: .17, size: .026, light: '#ffc27a', dark: '#c74d05', alpha: .16 }));
    // black margins of the fins, under the white bars
    const { onFin, onTail } = plan(this), rim = (at, width = .030) => trace(context, Array.from({ length: 40 }, (_, i) => at(i / 39)), { stroke: black, width });
    rim((s) => onFin('back', s, .97));
    rim((s) => onFin('under', s, .97));
    rim((s) => this.belly.edge(s));
    rim((s) => onTail(s, .95), .036);
    const bar = (points) => { trace(context, points, { fill: white, stroke: black, width: .013, close: true }); };
    const smooth = (points) => { const through = path(points); return Array.from({ length: 25 }, (_, i) => through(i / 24)); };
    bar([...smooth([[.150, .22], [.165, .110], [.186, .020], [.172, -.060], [.118, -.150]]), ...smooth([[.165, -.20], [.232, -.090], [.247, .000], [.236, .090], [.215, .22]])]);
    bar([...smooth([[.480, .33], [.474, .190], [.440, .110], [.402, .030], [.436, -.060], [.462, -.130], [.456, -.24]]), ...smooth([[.540, -.24], [.548, -.120], [.556, .000], [.556, .110], [.575, .33]])]);
    onBody(context, this, () => bar([...smooth([[.768, .14], [.780, .060], [.780, -.060], [.768, -.14]]), ...smooth([[.822, -.14], [.834, -.050], [.834, .050], [.822, .14]])]));
    trace(context, Array.from({ length: 40 }, (_, i) => onTail(i / 39, 1)), { stroke: '#fff3e2', width: .010 });
    details(context, this, { ray: '#a84404', rays: .28, line: '#b5560d', iris: '#e07d22', rim: '#2a1509', breast: '#ff9e2c', breastEdge: black });
  },
};

const make = (spec, pixels) => () => ({ geometry: shape(spec), map: skin(pixels, ...spec.view, (context) => spec.paint(context)) });
export const buildChromis = make(chromis, 512), buildTang = make(tang, 512), buildIdol = make(idol, 768), buildClown = make(clown, 512);
