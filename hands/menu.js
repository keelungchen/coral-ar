// The panel where the animals are switched on and off. The choice is remembered on this phone.
import { KINDS } from './animals/kinds.js';

const FIRST = ['chromis'];       // swims until something else is chosen

/**
 * button opens and closes the panel; touching `outside` closes it. wanted: ids asked for by the address or by the coral;
 * a choice made on this phone goes before it. onChange gets the ids of the animals that are on.
 */
export function animalMenu({ button, panel, outside, wanted, onChange }) {
  const known = (ids) => KINDS.map((kind) => kind.id).filter((id) => ids.includes(id));
  const first = known(Array.isArray(wanted) ? wanted : FIRST), key = `animals:${first.join()}`;      // another default is another memory
  let on = first;
  try { on = known(JSON.parse(localStorage.getItem(key)) ?? first); } catch { /* nothing stored, or not allowed to look */ }

  const tiles = KINDS.map((kind, i) => {
    const tile = document.createElement('button'), picture = document.createElement('i');
    tile.className = 'animal';
    tile.setAttribute('role', 'switch');
    tile.setAttribute('aria-label', kind.name);
    picture.style.backgroundPositionX = `${i / (KINDS.length - 1) * 100}%`;
    tile.append(picture, kind.name.replace(/（.*）/, ''));
    tile.addEventListener('click', () => {
      on = on.includes(kind.id) ? on.filter((id) => id !== kind.id) : [...on, kind.id];
      try { localStorage.setItem(key, JSON.stringify(on)); } catch { /* not allowed to store */ }
      note.textContent = `${kind.name}　${kind.latin}　${on.includes(kind.id) ? '開' : '關'}`;
      show();
    });
    return tile;
  });
  const note = document.createElement('p');
  note.textContent = '點一下開啟或關閉。大小不是真實比例';
  panel.append(...tiles, note);

  function show() {
    tiles.forEach((tile, i) => tile.setAttribute('aria-checked', on.includes(KINDS[i].id)));
    onChange(on);
  }
  function open(yes) {
    panel.hidden = !yes;
    button.setAttribute('aria-expanded', yes);
  }
  button.addEventListener('click', () => open(panel.hidden));
  outside.addEventListener('pointerdown', () => open(false));
  addEventListener('keydown', (event) => { if (event.key === 'Escape') open(false); });
  show();
}
