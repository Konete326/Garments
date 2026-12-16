'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'static', 'script', 'js', 'core', 'command-palette.js'),
  'utf8'
);

// Extract and evaluate the exact onPaletteShortcut handler function from source
// so this test tracks real production logic directly.
function loadShortcutHandler(toggleFn) {
  const match = src.match(/function onPaletteShortcut\(e\) \{[\s\S]*?\n  \}/);
  assert.ok(match, 'onPaletteShortcut must exist in command-palette.js');
  const factory = new Function('PosnicPro', `${match[0]}; return onPaletteShortcut;`);
  return factory({ palette: { toggle: toggleFn } });
}

function makeEvent(overrides = {}) {
  const state = { prevented: false, stopped: false };
  return {
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 0,
    preventDefault() {
      state.prevented = true;
    },
    stopPropagation() {
      state.stopped = true;
    },
    ...overrides,
    get prevented() {
      return state.prevented;
    },
    get stopped() {
      return state.stopped;
    },
  };
}

test('command-palette registers Ctrl/Cmd+K in capture phase on window', () => {
  assert.match(src, /window\.addEventListener\('keydown',\s*onPaletteShortcut,\s*true\)/);
  assert.match(src, /if \(e\.isComposing \|\| e\.keyCode === 229\) return;\s*\n\s*if \(e\.key === 'Enter'\)/);
});

test('onPaletteShortcut handles open, repeat guard, toggle close, and preserves normal typing', () => {
  let open = false;
  let toggles = 0;
  const handler = loadShortcutHandler(() => {
    toggles += 1;
    open = !open;
  });

  // 1) Normal typing "k" must not trigger shortcut
  const plainK = makeEvent({ key: 'k', code: 'KeyK' });
  handler(plainK);
  assert.equal(toggles, 0);
  assert.equal(plainK.prevented, false);

  // 2) Ctrl+Alt+K (AltGr) and Ctrl+Shift+K must not trigger shortcut
  handler(makeEvent({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true }));
  handler(makeEvent({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }));
  handler(makeEvent({ key: 'k', code: 'KeyK', ctrlKey: true, isComposing: true }));
  handler(makeEvent({ key: 'k', code: 'KeyK', ctrlKey: true, keyCode: 229 }));
  assert.equal(toggles, 0);

  // 3) Ctrl+K opens palette
  const openEv = makeEvent({ key: 'k', code: 'KeyK', ctrlKey: true });
  handler(openEv);
  assert.equal(open, true);
  assert.equal(toggles, 1);
  assert.equal(openEv.prevented, true);
  assert.equal(openEv.stopped, true);

  // 4) Held key repeat does NOT flicker closed
  const repeatEv = makeEvent({ key: 'k', code: 'KeyK', ctrlKey: true, repeat: true });
  handler(repeatEv);
  assert.equal(open, true);
  assert.equal(toggles, 1);
  assert.equal(repeatEv.prevented, true);

  // 5) Second Ctrl+K toggles closed
  const closeEv = makeEvent({ key: 'K', code: 'KeyK', ctrlKey: true });
  handler(closeEv);
  assert.equal(open, false);
  assert.equal(toggles, 2);

  // 6) Non-Latin layout reporting e.code === 'KeyK' with Cmd+K still opens
  const metaCodeEv = makeEvent({ key: 'л', code: 'KeyK', metaKey: true });
  handler(metaCodeEv);
  assert.equal(open, true);
  assert.equal(toggles, 3);
});
