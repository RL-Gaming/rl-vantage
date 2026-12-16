// The player's key bindings: X4 keeps them in <profile>/inputmap.xml, one line per binding:
//   <action id="INPUT_ACTION_TOGGLE_TRAVEL_MODE" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_1_SHIFT"/>
//   <state  id="INPUT_STATE_BOOST" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_TAB"/>
//   <range  id="INPUT_RANGE_STEERING_PITCH" source="INPUT_SOURCE_JOYAXES" code="INPUT_JOYAXIS_RY"/>
// Actions fire once, states are held (boost, fire), ranges are axes.
// X4 reads the file when it starts and writes it back when it closes, so edits only stick while it isn't running.

import { keyLabel } from './keys.ts';
import type { Catalog } from '../gamedata/catalog.ts';
import type { GameText } from '../gamedata/names.ts';

export type ControlKind = 'action' | 'state' | 'range';

export interface Binding {
  /** KEYBOARD, MOUSEBUTTONS, JOYBUTTONS, JOYAXES… (INPUT_SOURCE_ dropped). */
  source: string;
  /** X4's code, e.g. INPUT_KEYCODE_M_SHIFT; '' when the slot is empty. */
  code: string;
  /** "Shift+M", "J1 Btn 14", "J2 Axis Z +". */
  label: string;
  /** Axis direction for actions and states bound to an axis: '1' or '-1'. */
  sgn?: string;
}

export interface Control {
  kind: ControlKind;
  id: string;
  name: string;
  section: string;
  bindings: Binding[];
}

interface Element { kind: ControlKind; attrs: Record<string, string>; start: number; end: number }

const ELEMENT = /<(action|state|range)\s+([^>]*?)\/>/g;
const ATTR = /(\w+)="([^"]*)"/g;

function elements(xml: string): Element[] {
  const out: Element[] = [];
  for (const m of xml.matchAll(ELEMENT)) {
    const attrs: Record<string, string> = {};
    for (const a of m[2].matchAll(ATTR)) attrs[a[1]] = a[2];
    out.push({ kind: m[1] as ControlKind, attrs, start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

/** Sources Vantage shows: keyboard, mouse and sticks. VR controllers and the compass menu are left out. */
const SHOWN = /^(KEYBOARD|MOUSEBUTTONS|MOUSEAXES|JOYBUTTONS(_[2-8])?|JOYAXES(_[2-8])?)$/;

/**
 * Joystick buttons as X4 writes them: button 1-11 use the Xbox names (text page 1009: A, B, X, Y, LB, RB, Back,
 * Start, LS, RS, Big Button), 12 and up are numbered. Sticks are slots 1-8: JOYBUTTONS, JOYBUTTONS_2 … _8.
 */
export const XBUTTON_NAMES = ['A', 'B', 'X', 'Y', 'LEFT_SHOULDER', 'RIGHT_SHOULDER', 'BACK', 'START', 'LEFT_THUMB', 'RIGHT_THUMB', 'BIGBUTTON'];
const XBUTTON_SHORT: Record<string, string> = { A: 'A', B: 'B', X: 'X', Y: 'Y', LEFT_SHOULDER: 'LB', RIGHT_SHOULDER: 'RB', BACK: 'Back', START: 'Start', LEFT_THUMB: 'LS', RIGHT_THUMB: 'RS', BIGBUTTON: 'Guide' };
const HAT: Record<string, string> = { UP: '↑', DOWN: '↓', LEFT: '←', RIGHT: '→', UP_LEFT: '↖', UP_RIGHT: '↗', DOWN_LEFT: '↙', DOWN_RIGHT: '↘' };
export const JOY_AXES = ['X', 'Y', 'Z', 'RX', 'RY', 'RZ', 'SLIDER1', 'SLIDER2'];

/** The stick's slot (1-8) from a source such as JOYBUTTONS_2; 0 for other sources. */
export const joySlot = (source: string) => (/^JOY(BUTTONS|AXES)(?:_(\d))?$/.exec(source) ? Number(/_(\d)$/.exec(source)?.[1] ?? 1) : 0);

function bindingLabel(source: string, code: string, sgn?: string): string {
  if (!code) return '';
  if (source === 'KEYBOARD') return keyLabel(code);
  const slot = joySlot(source);
  if (slot) {
    const dir = sgn === '-1' ? ' −' : sgn === '1' ? ' +' : '';
    const x = /^INPUT_XBUTTON_(\w+)$/.exec(code)?.[1];
    if (x && /^\d+$/.test(x)) return `J${slot} Btn ${x}`;
    if (x && x.startsWith('DPAD_')) return `J${slot} Hat ${HAT[x.slice(5)] ?? x.slice(5)}`;
    if (x && XBUTTON_NAMES.includes(x)) return `J${slot} Btn ${XBUTTON_NAMES.indexOf(x) + 1} (${XBUTTON_SHORT[x]})`;
    const ax = /^INPUT_JOYAXIS_(\w+)$/.exec(code)?.[1];
    if (ax) return `J${slot} Axis ${ax.replace('SLIDER', 'Slider ')}${dir}`;
  }
  const mb = /^INPUT_MOUSEBUTTON_([A-Z0-9]+(?:_RIGHT)?)((?:_SHIFT)?(?:_CONTROL)?)$/.exec(code);
  const mods = (m: string) => `${m.includes('_SHIFT') ? 'Shift+' : ''}${m.includes('_CONTROL') ? 'Ctrl+' : ''}`;
  if (source === 'MOUSEBUTTONS' && mb) {
    const names: Record<string, string> = { LEFT: 'Left', RIGHT: 'Right', MIDDLE: 'Middle', SIDE1: 'Side 1', SIDE2: 'Side 2', LEFT_RIGHT: 'Left+Right' };
    return `${mods(mb[2])}Mouse ${names[mb[1]] ?? mb[1]}`;
  }
  const ma = /^INPUT_MOUSEAXIS_([XYZ])((?:_SHIFT)?(?:_CONTROL)?)$/.exec(code);
  if (source === 'MOUSEAXES' && ma) {
    if (ma[1] === 'Z') return `${mods(ma[2])}Wheel${sgn === '1' ? ' ↑' : sgn === '-1' ? ' ↓' : ''}`;
    return `${mods(ma[2])}Mouse ${ma[1] === 'X' ? 'left-right' : 'up-down'}${sgn === '-1' ? ' −' : sgn === '1' ? ' +' : ''}`;
  }
  const dir = sgn === '-1' ? ' −' : sgn === '1' ? ' +' : '';
  return code.replace(/^INPUT_(XBUTTON|JOYAXIS|JOYBUTTON|MOUSEAXIS|MOUSEBUTTON|KEYCODE)_/, (_, k: string) =>
    ({ XBUTTON: 'Pad ', JOYAXIS: 'Axis ', JOYBUTTON: 'Button ', MOUSEAXIS: 'Mouse ', MOUSEBUTTON: 'Mouse ', KEYCODE: '' })[k] ?? '') + dir;
}

/** Plain words from an id: INPUT_ACTION_TOGGLE_LONGRANGE_SCAN_MODE -> "Toggle long range scan mode". */
export function humanName(id: string): string {
  let s = id.replace(/^INPUT_(ACTION|STATE|RANGE)_/, '').replace(/^ADDON_DETAILMONITOR_/, 'Map: ').replace(/^ADDON_/, '');
  s = s.replace(/LONGRANGE/g, 'LONG_RANGE').replace(/WEAPONGROUP/g, 'WEAPON_GROUP').replace(/LOOTMAGNET/g, 'LOOT_MAGNET')
    .replace(/MOUSESTEERING/g, 'MOUSE_STEERING').replace(/TOGGLE(?=[A-Z])/g, 'TOGGLE_').replace(/^FP_/, 'ON_FOOT_').replace(/_FP_/g, '_ON_FOOT_');
  const words = s.split('_').filter(Boolean).map((w) => (/^(HUD|SETA|VR|AI|UI)$/.test(w) ? w : w.toLowerCase()));
  const t = words.join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Which part of the game a control belongs to, from the first context in contexts.xml that lists it. */
const SECTION_OF_CONTEXT: Array<[RegExp, string]> = [
  [/DEBUG|VR_|CUTSCENE|EXTRO|GAMESTART|LOADINGSCREEN/, ''],
  [/FIRST_PERSON/, 'On foot'],
  [/MAP|DETAILMONITOR/, 'Map and menus'],
  [/CAMERA/, 'Camera'],
  [/WIDGET|MENUS|DIALOG|COMPASS|CONVERSATION|CHATWINDOW|HELPTEXT|INTERACTMENU|NOTIFICATION|CONTROLLERMOUSE/, 'Menus'],
  [/TARGET/, 'Targeting'],
  [/SPACE|FLIGHT|SHIP|MOUSESTEERING|PLAYER|SCAN_ACTION|UNDOCK_ACTION|INFO_ACTION|COMM_ACTION|TELEPORT|GET_UP|TOGGLED_HUD/, 'Flight'],
  [/BASE/, 'General']
];

function sectionFor(id: string, contexts: string[]): string {
  // Weapons get their own section, whatever context lists them.
  if (/WEAPON|FIRE_|MISSILE|TURRET|COUNTERMEASURE|DEPLOY/.test(id)) return 'Weapons';
  if (/TARGET/.test(id) && !/MAP|DETAILMONITOR|CAMERA/.test(id)) return 'Targeting';
  if (/QUICKSAVE|QUICKLOAD|SAVEGAMEMENU|LOADGAMEMENU|PAUSE|SCREENSHOT/.test(id)) return 'General';
  for (const c of contexts) for (const [re, name] of SECTION_OF_CONTEXT) if (re.test(c)) return name;
  return 'Other';
}

/** What the game knows about controls: which contexts list each, and names from its text where they can be matched. */
export interface ControlCatalog {
  contextsOf: Map<string, string[]>;
  names: Map<string, string>;
}

export async function loadControlCatalog(cat: Catalog, text?: GameText): Promise<ControlCatalog> {
  const contextsOf = new Map<string, string[]>();
  const names = new Map<string, string>();
  const xml = (await cat.readAny('libraries/contexts.xml'))?.toString('utf8') ?? '';
  let context = '';
  for (const m of xml.matchAll(/<context id="([A-Z0-9_]+)"|<(action|state|range) id="(INPUT_[A-Z0-9_]+)"\s*(\/?)>(\s*<feedback id="[^"]+" text="(\d+)")?/g)) {
    if (m[1]) { context = m[1]; continue; }
    const id = m[3];
    const list = contextsOf.get(id) ?? [];
    if (!list.includes(context)) list.push(context);
    contextsOf.set(id, list);
    // Feedback text ids are 10NNNxx for action NNN; the action's own name is text page 1005, id NNN.
    if (text && m[2] === 'action' && m[6] && !names.has(id)) {
      const n = Math.floor((Number(m[6]) - 1000000) / 100);
      const name = text.raw(1005, n);
      if (name) names.set(id, text.resolve(name));
    }
  }
  return { contextsOf, names };
}

/** Every control with its bindings, sorted by section and name. Debug and VR-only controls are left out. */
export function readControls(xml: string, game: ControlCatalog | null): Control[] {
  const byKey = new Map<string, Control>();
  const add = (kind: ControlKind, id: string) => {
    const key = `${kind}|${id}`;
    let c = byKey.get(key);
    if (!c) {
      const section = sectionFor(id, game?.contextsOf.get(id) ?? []);
      c = { kind, id, name: game?.names.get(id) ?? humanName(id), section, bindings: [] };
      byKey.set(key, c);
    }
    return c;
  };
  for (const e of elements(xml)) {
    const source = (e.attrs.source ?? '').replace(/^INPUT_SOURCE_/, '');
    if (!e.attrs.id || !SHOWN.test(source)) continue;
    const c = add(e.kind, e.attrs.id);
    const code = e.attrs.code ?? '';
    if (code) c.bindings.push({ source, code, label: bindingLabel(source, code, e.attrs.sgn), ...(e.attrs.sgn ? { sgn: e.attrs.sgn } : {}) });
  }
  // Controls the game knows that the file doesn't bind yet.
  if (game) for (const id of game.contextsOf.keys()) {
    const kind = id.startsWith('INPUT_ACTION_') ? 'action' : id.startsWith('INPUT_STATE_') ? 'state' : 'range';
    add(kind, id);
  }
  return [...byKey.values()].filter((c) => c.section !== '' && !/DEBUG|_VR_|^INPUT_ACTION_VR/.test(c.id))
    .sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name));
}

export interface KeyEdit {
  kind: ControlKind;
  id: string;
  /** The code to replace, or null to add one. */
  oldCode: string | null;
  /** Its source without INPUT_SOURCE_ (KEYBOARD, JOYBUTTONS_2…); keyboard if left out. */
  oldSource?: string;
  /** Its axis direction ('1' / '-1'), when it's an axis bound to an action or state. */
  oldSgn?: string | null;
  /** The new code, or null to remove oldCode. */
  newCode: string | null;
  source?: string;
  sgn?: string | null;
}

/** The code that may go with each source: keys on the keyboard, buttons and hats on sticks, axes on axes. */
function checkBinding(source: string, code: string, sgn: string | null | undefined, kind: ControlKind): void {
  const ok = source === 'KEYBOARD' ? /^INPUT_KEYCODE_[A-Z0-9_]+$/.test(code)
    : /^JOYBUTTONS(_[2-8])?$/.test(source) ? /^INPUT_XBUTTON_([A-Z_]+|\d{1,3})$/.test(code)
      : /^JOYAXES(_[2-8])?$/.test(source) ? /^INPUT_JOYAXIS_(X|Y|Z|RX|RY|RZ|SLIDER1|SLIDER2)$/.test(code)
        : source === 'MOUSEBUTTONS' ? /^INPUT_MOUSEBUTTON_(LEFT|RIGHT|MIDDLE|SIDE1|SIDE2|LEFT_RIGHT)(_SHIFT)?$/.test(code)
          : source === 'MOUSEAXES' ? /^INPUT_MOUSEAXIS_(X|Y|Z)(_SHIFT)?$/.test(code) : false;
  if (!ok) throw new Error('bad key code');
  if (sgn != null && sgn !== '1' && sgn !== '-1') throw new Error('bad axis direction');
  if (kind === 'range' && !/^(JOY|MOUSE)AXES/.test(source)) throw new Error('an axis control needs an axis');
}

/** Applies one keyboard edit to the file's text, touching only that line. Throws if oldCode isn't bound. */
export function applyKeyEdit(xml: string, edit: KeyEdit): string {
  if (!/^INPUT_(ACTION|STATE|RANGE)_[A-Z0-9_]+$/.test(edit.id)) throw new Error('bad control id');
  const source = edit.source ?? 'KEYBOARD', oldSource = edit.oldSource ?? 'KEYBOARD';
  // An axis direction only means something for an action or state bound to an axis.
  const sgn = /AXES/.test(source) && edit.kind !== 'range' ? (edit.sgn ?? '1') : null;
  if (edit.newCode !== null) checkBinding(source, edit.newCode, sgn, edit.kind);
  const all = elements(xml);
  const same = all.filter((e) => e.kind === edit.kind && e.attrs.id === edit.id);
  const newAttrs = edit.newCode === null ? '' : `source="INPUT_SOURCE_${source}" code="${edit.newCode}"${sgn ? ` sgn="${sgn}"` : ''}`;
  if (edit.oldCode) {
    const hit = same.find((e) => e.attrs.source === `INPUT_SOURCE_${oldSource}` && e.attrs.code === edit.oldCode && (edit.oldSgn == null || e.attrs.sgn === edit.oldSgn));
    if (!hit) throw new Error(`${edit.id} is not bound to ${edit.oldCode}`);
    if (edit.newCode === null) {
      // Remove the whole line, with its indent and line break.
      const lineStart = xml.lastIndexOf('\n', hit.start) + 1;
      const lineEnd = xml.indexOf('\n', hit.end);
      return xml.slice(0, lineStart) + xml.slice(lineEnd < 0 ? hit.end : lineEnd + 1);
    }
    return xml.slice(0, hit.start) + `<${edit.kind} id="${edit.id}" ${newAttrs}/>` + xml.slice(hit.end);
  }
  if (edit.newCode === null) return xml;
  const line = `<${edit.kind} id="${edit.id}" ${newAttrs}/>`;
  const after = same.at(-1);
  if (after) {
    const lineStart = xml.lastIndexOf('\n', after.start) + 1;
    const indent = xml.slice(lineStart, after.start);
    return xml.slice(0, after.end) + '\n' + indent + line + xml.slice(after.end);
  }
  const close = xml.lastIndexOf('</inputmap>');
  if (close < 0) throw new Error('not an inputmap file');
  return xml.slice(0, close) + '  ' + line + '\n' + xml.slice(close);
}

/** Keyboard codes bound to a control, first one first. */
export function keyboardCodes(xml: string, kind: ControlKind, id: string): string[] {
  return elements(xml).filter((e) => e.kind === kind && e.attrs.id === id && e.attrs.source === 'INPUT_SOURCE_KEYBOARD' && e.attrs.code).map((e) => e.attrs.code);
}
