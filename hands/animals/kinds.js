// The animals to choose from. Sizes are metres beside a 30 cm block of coral, chosen so that all of them can be seen well; they are not to scale.
import { buildChromis, buildClown, buildIdol, buildTang } from './reef-fish.js';
import { buildShark } from './shark.js';
import { HUBS, buildTurtle } from './turtle.js';
import { MOVES } from './shoal.js';

const { tailBeat, wingBeat } = MOVES;

export const KINDS = [
  { id: 'chromis', name: '藍綠光鰓雀鯛', latin: 'Chromis viridis', build: buildChromis, count: 26, size: .027, above: [.0255, .0885], shine: .4,
    move: tailBeat({ still: .012, sway: .13, wave: 4.5, fan: .03 }) },
  { id: 'tang', name: '黃高鰭刺尾鯛', latin: 'Zebrasoma flavescens', build: buildTang, count: 6, size: .046, above: [.020, .062], tour: .17, apart: .055, beat: .6,
    move: tailBeat({ still: .004, sway: .08, wave: 3.4, fan: .09 }) },
  { id: 'idol', name: '角蝶魚（角鐮魚）', latin: 'Zanclus cornutus', build: buildIdol, count: 3, size: .050, above: [.034, .080], tour: .15, way: -1, apart: .07, beat: .55,
    move: tailBeat({ still: .004, sway: .07, wave: 3.2, fan: .09 }) },
  { id: 'clown', name: '小丑魚（眼斑海葵魚）', latin: 'Amphiprion ocellaris', build: buildClown, count: 4, size: .031, above: [.014, .034], tour: .5, apart: .034, beat: .8,
    stay: { x: .42, z: .55, wide: [.016, .042] }, move: tailBeat({ still: .014, sway: .12, wave: 4.0, fan: .07 }) },
  { id: 'turtle', name: '綠蠵龜', latin: 'Chelonia mydas', build: buildTurtle, count: 1, size: .118, above: [.088, .088], shine: .55, way: -1,
    cruise: { beyond: -.012, speed: .034, agile: .75, beat: 2.5, glide: 9, dash: 3.2, bend: .06, lean: .5, room: .038, broad: .72 }, move: wingBeat(HUBS) },
  { id: 'shark', name: '黑鰭礁鯊', latin: 'Carcharhinus melanopterus', build: buildShark, count: 1, size: .172, above: [.030, .030], shine: .45,
    cruise: { beyond: .012, speed: .066, agile: 1.15, beat: 5.2, dash: 3.6, bend: .16, lean: .38, room: .024, broad: .16 },
    move: tailBeat({ still: .004, sway: .085, wave: 5.2, fan: 0 }) },
];
