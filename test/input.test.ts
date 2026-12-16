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
  assert.deepEqual(travel.bindings.map((b) => [b.source, b.label]), [['KEYBOARD', 'Shift+1'], ['JOYBUTTONS', 'J1 Btn 1 (A)']]);
  assert.equal(cs.find((c) => c.id === 'INPUT_STATE_ROLL_LEFT')!.bindings[0].label, 'J1 Axis RX −');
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

test('stick bindings: slots, buttons, hats and axes are labelled and edited the way X4 writes them', () => {
  const xml = `<inputmap>
  <action id="INPUT_ACTION_TOGGLE_TRAVEL_MODE" source="INPUT_SOURCE_JOYBUTTONS_2" code="INPUT_XBUTTON_14"/>
  <state id="INPUT_STATE_BOOST" source="INPUT_SOURCE_JOYBUTTONS" code="INPUT_XBUTTON_DPAD_UP"/>
  <state id="INPUT_STATE_ROLL_LEFT" source="INPUT_SOURCE_JOYAXES_3" code="INPUT_JOYAXIS_RX" sgn="-1"/>
</inputmap>`;
  const labels = readControls(xml, null).flatMap((c) => c.bindings.map((b) => b.label));
  assert.deepEqual(labels.sort(), ['J1 Hat ↑', 'J2 Btn 14', 'J3 Axis RX −']);
  // Change a stick button into another stick's button.
  const moved = applyKeyEdit(xml, { kind: 'action', id: 'INPUT_ACTION_TOGGLE_TRAVEL_MODE', oldSource: 'JOYBUTTONS_2', oldCode: 'INPUT_XBUTTON_14', source: 'JOYBUTTONS', newCode: 'INPUT_XBUTTON_A' });
  assert.match(moved, /<action id="INPUT_ACTION_TOGGLE_TRAVEL_MODE" source="INPUT_SOURCE_JOYBUTTONS" code="INPUT_XBUTTON_A"\/>/);
  // An axis direction on a state gets a sign; on a range it doesn't.
  const axis = applyKeyEdit(xml, { kind: 'state', id: 'INPUT_STATE_BOOST', oldCode: null, source: 'JOYAXES_2', newCode: 'INPUT_JOYAXIS_Z', sgn: '-1' });
  assert.match(axis, /source="INPUT_SOURCE_JOYAXES_2" code="INPUT_JOYAXIS_Z" sgn="-1"/);
  const range = applyKeyEdit(xml, { kind: 'range', id: 'INPUT_RANGE_THROTTLE', oldCode: null, source: 'JOYAXES', newCode: 'INPUT_JOYAXIS_Z', sgn: '1' });
  assert.match(range, /<range id="INPUT_RANGE_THROTTLE" source="INPUT_SOURCE_JOYAXES" code="INPUT_JOYAXIS_Z"\/>/);
  // Remove one axis direction, not the other.
  const gone = applyKeyEdit(xml, { kind: 'state', id: 'INPUT_STATE_ROLL_LEFT', oldSource: 'JOYAXES_3', oldCode: 'INPUT_JOYAXIS_RX', oldSgn: '-1', newCode: null });
  assert.doesNotMatch(gone, /ROLL_LEFT/);
  // Wrong pairs are refused: a key code on a stick, a button on an axis control, slot 9, a bad sign.
  assert.throws(() => applyKeyEdit(xml, { kind: 'action', id: 'INPUT_ACTION_X', oldCode: null, source: 'JOYBUTTONS', newCode: 'INPUT_KEYCODE_A' }));
  assert.throws(() => applyKeyEdit(xml, { kind: 'range', id: 'INPUT_RANGE_X', oldCode: null, source: 'JOYBUTTONS', newCode: 'INPUT_XBUTTON_A' }));
  assert.throws(() => applyKeyEdit(xml, { kind: 'action', id: 'INPUT_ACTION_X', oldCode: null, source: 'JOYBUTTONS_9', newCode: 'INPUT_XBUTTON_A' }));
  assert.throws(() => applyKeyEdit(xml, { kind: 'state', id: 'INPUT_STATE_X', oldCode: null, source: 'JOYAXES', newCode: 'INPUT_JOYAXIS_X', sgn: '2' }));
});

test('mouse bindings: buttons with Shift, wheel directions and axes', () => {
  const xml = `<inputmap>
  <state id="INPUT_STATE_FIRE_PRIMARY_WEAPON_AT_CURSOR" source="INPUT_SOURCE_MOUSEBUTTONS" code="INPUT_MOUSEBUTTON_MIDDLE_SHIFT"/>
  <action id="INPUT_ACTION_ZOOM_IN" source="INPUT_SOURCE_MOUSEAXES" code="INPUT_MOUSEAXIS_Z" sgn="1"/>
  <range id="INPUT_RANGE_STEERING_YAW" source="INPUT_SOURCE_MOUSEAXES" code="INPUT_MOUSEAXIS_X"/>
</inputmap>`;
  assert.deepEqual(readControls(xml, null).flatMap((c) => c.bindings.map((b) => b.label)).sort(), ['Mouse left-right', 'Shift+Mouse Middle', 'Wheel ↑']);
  const side = applyKeyEdit(xml, { kind: 'action', id: 'INPUT_ACTION_X', oldCode: null, source: 'MOUSEBUTTONS', newCode: 'INPUT_MOUSEBUTTON_SIDE1' });
  assert.match(side, /source="INPUT_SOURCE_MOUSEBUTTONS" code="INPUT_MOUSEBUTTON_SIDE1"\/>/);
  const wheel = applyKeyEdit(xml, { kind: 'action', id: 'INPUT_ACTION_ZOOM_IN', oldSource: 'MOUSEAXES', oldCode: 'INPUT_MOUSEAXIS_Z', oldSgn: '1', source: 'MOUSEAXES', newCode: 'INPUT_MOUSEAXIS_Z_SHIFT', sgn: '-1' });
  assert.match(wheel, /code="INPUT_MOUSEAXIS_Z_SHIFT" sgn="-1"/);
  assert.throws(() => applyKeyEdit(xml, { kind: 'action', id: 'INPUT_ACTION_X', oldCode: null, source: 'MOUSEBUTTONS', newCode: 'INPUT_MOUSEBUTTON_SIDE9' }));
  assert.throws(() => applyKeyEdit(xml, { kind: 'range', id: 'INPUT_RANGE_X', oldCode: null, source: 'MOUSEBUTTONS', newCode: 'INPUT_MOUSEBUTTON_LEFT' }));
  assert.throws(() => applyKeyEdit(xml, { kind: 'range', id: 'INPUT_RANGE_X', oldCode: null, source: 'KEYBOARD', newCode: 'INPUT_KEYCODE_A' }));
});
