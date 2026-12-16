// X4's keyboard codes ("INPUT_KEYCODE_M_SHIFT") <-> keys: a label to show, the scan code to send,
// and the browser's KeyboardEvent.code for capturing a new key in the Keys tab.
//
// X4 names keys after DirectInput's DIK_ names, with _SHIFT, _CONTROL or _SHIFT_CONTROL added for modifiers.
// The names marked "seen" appear in the game's own input maps; the rest follow the DIK_ names and are unchecked.

export interface KeyInfo {
  /** X4's name without the INPUT_KEYCODE_ prefix or modifiers, e.g. "M", "NEXT". */
  name: string;
  /** What to show: "M", "Page Down". */
  label: string;
  /** Set 1 scan code. */
  scan: number;
  /** Needs the E0 prefix (arrows, Home, Insert, numpad divide…). */
  ext: boolean;
  /** KeyboardEvent.code for the same key. */
  code: string;
}

const K: Array<[string, string, number, boolean, string]> = [
  // name, label, scan, extended, browser code
  ['ESCAPE', 'Esc', 0x01, false, 'Escape'],
  ['1', '1', 0x02, false, 'Digit1'], ['2', '2', 0x03, false, 'Digit2'], ['3', '3', 0x04, false, 'Digit3'],
  ['4', '4', 0x05, false, 'Digit4'], ['5', '5', 0x06, false, 'Digit5'], ['6', '6', 0x07, false, 'Digit6'],
  ['7', '7', 0x08, false, 'Digit7'], ['8', '8', 0x09, false, 'Digit8'], ['9', '9', 0x0a, false, 'Digit9'],
  ['0', '0', 0x0b, false, 'Digit0'],
  ['MINUS', '-', 0x0c, false, 'Minus'], ['EQUALS', '=', 0x0d, false, 'Equal'],
  ['BACK', 'Backspace', 0x0e, false, 'Backspace'], ['TAB', 'Tab', 0x0f, false, 'Tab'],
  ['Q', 'Q', 0x10, false, 'KeyQ'], ['W', 'W', 0x11, false, 'KeyW'], ['E', 'E', 0x12, false, 'KeyE'], ['R', 'R', 0x13, false, 'KeyR'],
  ['T', 'T', 0x14, false, 'KeyT'], ['Y', 'Y', 0x15, false, 'KeyY'], ['U', 'U', 0x16, false, 'KeyU'], ['I', 'I', 0x17, false, 'KeyI'],
  ['O', 'O', 0x18, false, 'KeyO'], ['P', 'P', 0x19, false, 'KeyP'],
  ['LBRACKET', '[', 0x1a, false, 'BracketLeft'], ['RBRACKET', ']', 0x1b, false, 'BracketRight'],
  ['RETURN', 'Enter', 0x1c, false, 'Enter'], ['LCONTROL', 'Left Ctrl', 0x1d, false, 'ControlLeft'],
  ['A', 'A', 0x1e, false, 'KeyA'], ['S', 'S', 0x1f, false, 'KeyS'], ['D', 'D', 0x20, false, 'KeyD'], ['F', 'F', 0x21, false, 'KeyF'],
  ['G', 'G', 0x22, false, 'KeyG'], ['H', 'H', 0x23, false, 'KeyH'], ['J', 'J', 0x24, false, 'KeyJ'], ['K', 'K', 0x25, false, 'KeyK'],
  ['L', 'L', 0x26, false, 'KeyL'], ['SEMICOLON', ';', 0x27, false, 'Semicolon'], ['APOSTROPHE', "'", 0x28, false, 'Quote'],
  ['GRAVE', '`', 0x29, false, 'Backquote'], ['LSHIFT', 'Left Shift', 0x2a, false, 'ShiftLeft'], ['BACKSLASH', '\\', 0x2b, false, 'Backslash'],
  ['Z', 'Z', 0x2c, false, 'KeyZ'], ['X', 'X', 0x2d, false, 'KeyX'], ['C', 'C', 0x2e, false, 'KeyC'], ['V', 'V', 0x2f, false, 'KeyV'],
  ['B', 'B', 0x30, false, 'KeyB'], ['N', 'N', 0x31, false, 'KeyN'], ['M', 'M', 0x32, false, 'KeyM'],
  ['COMMA', ',', 0x33, false, 'Comma'], ['PERIOD', '.', 0x34, false, 'Period'], ['SLASH', '/', 0x35, false, 'Slash'],
  ['RSHIFT', 'Right Shift', 0x36, false, 'ShiftRight'], ['MULTIPLY', 'Num *', 0x37, false, 'NumpadMultiply'],
  ['LMENU', 'Left Alt', 0x38, false, 'AltLeft'], ['SPACE', 'Space', 0x39, false, 'Space'], ['CAPITAL', 'Caps Lock', 0x3a, false, 'CapsLock'],
  ['F1', 'F1', 0x3b, false, 'F1'], ['F2', 'F2', 0x3c, false, 'F2'], ['F3', 'F3', 0x3d, false, 'F3'], ['F4', 'F4', 0x3e, false, 'F4'],
  ['F5', 'F5', 0x3f, false, 'F5'], ['F6', 'F6', 0x40, false, 'F6'], ['F7', 'F7', 0x41, false, 'F7'], ['F8', 'F8', 0x42, false, 'F8'],
  ['F9', 'F9', 0x43, false, 'F9'], ['F10', 'F10', 0x44, false, 'F10'], ['NUMLOCK', 'Num Lock', 0x45, false, 'NumLock'],
  ['SCROLL', 'Scroll Lock', 0x46, false, 'ScrollLock'],
  ['NUMPAD7', 'Num 7', 0x47, false, 'Numpad7'], ['NUMPAD8', 'Num 8', 0x48, false, 'Numpad8'], ['NUMPAD9', 'Num 9', 0x49, false, 'Numpad9'],
  ['SUBTRACT', 'Num -', 0x4a, false, 'NumpadSubtract'],
  ['NUMPAD4', 'Num 4', 0x4b, false, 'Numpad4'], ['NUMPAD5', 'Num 5', 0x4c, false, 'Numpad5'], ['NUMPAD6', 'Num 6', 0x4d, false, 'Numpad6'],
  ['ADD', 'Num +', 0x4e, false, 'NumpadAdd'],
  ['NUMPAD1', 'Num 1', 0x4f, false, 'Numpad1'], ['NUMPAD2', 'Num 2', 0x50, false, 'Numpad2'], ['NUMPAD3', 'Num 3', 0x51, false, 'Numpad3'],
  ['NUMPAD0', 'Num 0', 0x52, false, 'Numpad0'], ['DECIMAL', 'Num .', 0x53, false, 'NumpadDecimal'],
  ['F11', 'F11', 0x57, false, 'F11'], ['F12', 'F12', 0x58, false, 'F12'], ['F13', 'F13', 0x64, false, 'F13'],
  ['NUMPADENTER', 'Num Enter', 0x1c, true, 'NumpadEnter'], ['RCONTROL', 'Right Ctrl', 0x1d, true, 'ControlRight'],
  ['DIVIDE', 'Num /', 0x35, true, 'NumpadDivide'], ['SYSRQ', 'Print Screen', 0x37, true, 'PrintScreen'],
  ['RMENU', 'Right Alt', 0x38, true, 'AltRight'], ['PAUSE', 'Pause', 0x45, true, 'Pause'],
  ['HOME', 'Home', 0x47, true, 'Home'], ['UP', 'Up', 0x48, true, 'ArrowUp'], ['PRIOR', 'Page Up', 0x49, true, 'PageUp'],
  ['LEFT', 'Left', 0x4b, true, 'ArrowLeft'], ['RIGHT', 'Right', 0x4d, true, 'ArrowRight'], ['END', 'End', 0x4f, true, 'End'],
  ['DOWN', 'Down', 0x50, true, 'ArrowDown'], ['NEXT', 'Page Down', 0x51, true, 'PageDown'], ['INSERT', 'Insert', 0x52, true, 'Insert'],
  ['DELETE', 'Delete', 0x53, true, 'Delete']
];

export const KEYS: KeyInfo[] = K.map(([name, label, scan, ext, code]) => ({ name, label, scan, ext, code }));
const byName = new Map(KEYS.map((k) => [k.name, k]));
const byCode = new Map(KEYS.map((k) => [k.code, k]));

export const SHIFT_SCAN = 0x2a;
export const CTRL_SCAN = 0x1d;

export interface KeyChord {
  key: KeyInfo;
  shift: boolean;
  ctrl: boolean;
}

/** "INPUT_KEYCODE_M_SHIFT" or "M_SHIFT" -> M with Shift. Null for codes this table doesn't know. */
export function parseKeycode(code: string): KeyChord | null {
  let rest = code.replace(/^INPUT_KEYCODE_/, '');
  let shift = false, ctrl = false;
  // Peel modifiers off the end one at a time: "LEFT_SHIFT_CONTROL" -> LEFT with Shift and Ctrl.
  for (;;) {
    const m = /^(.+?)_(SHIFT|CONTROL)$/.exec(rest);
    if (!m || byName.has(rest)) break;
    if (m[2] === 'SHIFT') shift = true; else ctrl = true;
    rest = m[1];
  }
  const key = byName.get(rest);
  return key ? { key, shift, ctrl } : null;
}

/** "Shift+1", "Ctrl+Space", "Page Down"; unknown codes show X4's own name. */
export function keyLabel(code: string): string {
  const c = parseKeycode(code);
  if (!c) return code.replace(/^INPUT_KEYCODE_/, '');
  return [c.ctrl ? 'Ctrl' : '', c.shift ? 'Shift' : '', c.key.label].filter(Boolean).join('+');
}

/** A browser key press -> X4's code, e.g. ("KeyM", shift) -> "INPUT_KEYCODE_M_SHIFT". Null for keys X4 can't bind here. */
export function keycodeFromBrowser(code: string, shift: boolean, ctrl: boolean): string | null {
  const k = byCode.get(code);
  if (!k) return null;
  // The modifier keys themselves are bound bare.
  const isMod = /SHIFT|CONTROL|MENU/.test(k.name);
  return `INPUT_KEYCODE_${k.name}${!isMod && shift ? '_SHIFT' : ''}${!isMod && ctrl ? '_CONTROL' : ''}`;
}
