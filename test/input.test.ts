import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyLabel, keycodeFromBrowser, parseKeycode } from '../src/input/keys.ts';
import { applyKeyEdit, humanName, keyboardCodes, readControls } from '../src/input/inputmap.ts';

const MAP = `<?xml version="1.0" encoding="UTF-8"?>
<inputmap version="196">
  <config>
    <param name="deadzone" value="50"/>
  </config>
  <action id="INPUT_ACTION_TOGGLE_TRAVEL_MODE" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_1_SHIFT"/>
  <action id="INPUT_ACTION_TOGGLE_TRAVEL_MODE" source="INPUT_SOURCE_JOYBUTTONS" code="INPUT_XBUTTON_A"/>
  <action id="INPUT_ACTION_WIDGET_BACK" source="INPUT_SOURCE_OCULUS_TOUCH_BUTTONS"/>
  <state id="INPUT_STATE_BOOST" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_TAB"/>
  <state id="INPUT_STATE_ROLL_LEFT" source="INPUT_SOURCE_JOYAXES" code="INPUT_JOYAXIS_RX" sgn="-1"/>
  <action id="INPUT_ACTION_DEBUG_1" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_1"/>
</inputmap>
`;

test('key codes: modifiers peel off the end, labels read like keys', () => {
  const c = parseKeycode('INPUT_KEYCODE_LEFT_SHIFT_CONTROL')!;
  assert.deepEqual([c.key.name, c.shift, c.ctrl, c.key.ext], ['LEFT', true, true, true]);
  assert.equal(parseKeycode('INPUT_KEYCODE_LSHIFT')!.key.name, 'LSHIFT');
  assert.equal(keyLabel('INPUT_KEYCODE_1_SHIFT'), 'Shift+1');
  assert.equal(keyLabel('INPUT_KEYCODE_NEXT'), 'Page Down');
  assert.equal(keyLabel('INPUT_KEYCODE_SPACE_CONTROL'), 'Ctrl+Space');
  assert.equal(parseKeycode('INPUT_KEYCODE_NOPE'), null);
  assert.equal(keycodeFromBrowser('KeyM', true, false), 'INPUT_KEYCODE_M_SHIFT');
  assert.equal(keycodeFromBrowser('ArrowLeft', true, true), 'INPUT_KEYCODE_LEFT_SHIFT_CONTROL');
  assert.equal(keycodeFromBrowser('ShiftLeft', true, false), 'INPUT_KEYCODE_LSHIFT');
  assert.equal(keycodeFromBrowser('MediaPlay', false, false), null);
});

test('controls: keyboard, stick and pad bindings; VR and debug left out', () => {
  const cs = readControls(MAP, null);
  const travel = cs.find((c) => c.id === 'INPUT_ACTION_TOGGLE_TRAVEL_MODE')!;
  assert.equal(travel.name, 'Toggle travel mode');
  assert.deepEqual(travel.bindings.map((b) => [b.source, b.label]), [['KEYBOARD', 'Shift+1'], ['JOYBUTTONS', 'Pad A']]);
  assert.equal(cs.find((c) => c.id === 'INPUT_STATE_ROLL_LEFT')!.bindings[0].label, 'Axis RX −');
  assert.equal(cs.some((c) => c.id.includes('DEBUG')), false);
  assert.equal(humanName('INPUT_ACTION_TOGGLE_LONGRANGE_SCAN_MODE'), 'Toggle long range scan mode');
  assert.equal(humanName('INPUT_STATE_LOOTMAGNET'), 'Loot magnet');
});

test('edits change one line: replace, add after the same control, remove', () => {
  const replaced = applyKeyEdit(MAP, { kind: 'state', id: 'INPUT_STATE_BOOST', oldCode: 'INPUT_KEYCODE_TAB', newCode: 'INPUT_KEYCODE_B' });
  assert.deepEqual(keyboardCodes(replaced, 'state', 'INPUT_STATE_BOOST'), ['INPUT_KEYCODE_B']);
  assert.equal(replaced.split('\n').length, MAP.split('\n').length);

  const added = applyKeyEdit(MAP, { kind: 'action', id: 'INPUT_ACTION_TOGGLE_TRAVEL_MODE', oldCode: null, newCode: 'INPUT_KEYCODE_F2' });
  assert.deepEqual(keyboardCodes(added, 'action', 'INPUT_ACTION_TOGGLE_TRAVEL_MODE'), ['INPUT_KEYCODE_1_SHIFT', 'INPUT_KEYCODE_F2']);
  assert.match(added, /code="INPUT_XBUTTON_A"\/>\n  <action id="INPUT_ACTION_TOGGLE_TRAVEL_MODE" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_F2"\/>\n/);

  const fresh = applyKeyEdit(MAP, { kind: 'action', id: 'INPUT_ACTION_QUICKSAVE', oldCode: null, newCode: 'INPUT_KEYCODE_F5' });
  assert.match(fresh, /  <action id="INPUT_ACTION_QUICKSAVE" source="INPUT_SOURCE_KEYBOARD" code="INPUT_KEYCODE_F5"\/>\n<\/inputmap>/);

  const removed = applyKeyEdit(MAP, { kind: 'action', id: 'INPUT_ACTION_TOGGLE_TRAVEL_MODE', oldCode: 'INPUT_KEYCODE_1_SHIFT', newCode: null });
  assert.deepEqual(keyboardCodes(removed, 'action', 'INPUT_ACTION_TOGGLE_TRAVEL_MODE'), []);
  assert.equal(removed.split('\n').length, MAP.split('\n').length - 1);

  assert.throws(() => applyKeyEdit(MAP, { kind: 'state', id: 'INPUT_STATE_BOOST', oldCode: 'INPUT_KEYCODE_Q', newCode: 'INPUT_KEYCODE_B' }));
  assert.throws(() => applyKeyEdit(MAP, { kind: 'state', id: 'INPUT_STATE_BOOST"/><x', oldCode: null, newCode: 'INPUT_KEYCODE_B' }));
  assert.throws(() => applyKeyEdit(MAP, { kind: 'state', id: 'INPUT_STATE_BOOST', oldCode: null, newCode: 'INPUT_KEYCODE_B" evil="1' }));
});
