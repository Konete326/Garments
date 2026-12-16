'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ajaxSrc = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'static', 'script', 'js', 'core', 'ajax.js'),
  'utf8'
);

test('PosnicPro.request does not throw when callback is omitted or not a function and still stores CSRF token', () => {
  let doneHandler = null;
  const PosnicPro = {
    local: { get: () => '' },
    csrfToken: null,
  };
  const sandbox = {
    PosnicPro,
    API_URL: 'http://localhost:5055/api/',
    window: {
      location: { hash: '#/items/new', pathname: '/dashboard.html' },
      addEventListener() {},
      crypto: { getRandomValues: (arr) => arr.fill(1) },
    },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { userAgent: 'Mozilla/5.0' },
    document: { createElement: () => ({}) },
    setTimeout: () => 0,
    $: Object.assign(() => ({ remove() {} }), {
      ajax() {
        return {
          done(fn) {
            doneHandler = fn;
          },
          fail() {},
        };
      },
    }),
    console,
    Date,
    Array,
    Uint8Array,
    RegExp,
    String,
    Object,
    JSON,
  };

  vm.runInNewContext(ajaxSrc, sandbox);

  // 1) Missing callback must NOT throw TypeError
  PosnicPro.request({ url: 'search', method: 'POST', data: '{}' });
  assert.doesNotThrow(() => {
    doneHandler(
      { ok: true },
      'success',
      { getResponseHeader: (name) => (name === 'X-CSRF-TOKEN' ? 'tok-123' : null) }
    );
  });
  assert.equal(PosnicPro.csrfToken, 'tok-123');

  // 2) Explicit non-function callback (null) must NOT throw
  PosnicPro.request({ url: 'search', method: 'POST', data: '{}' }, null);
  assert.doesNotThrow(() => {
    doneHandler(
      { ok: true },
      'success',
      { getResponseHeader: () => 'tok-456' }
    );
  });
  assert.equal(PosnicPro.csrfToken, 'tok-456');

  // 3) Valid callback must still be invoked with response data
  let received = null;
  PosnicPro.request({ url: 'items/pricePreview', method: 'POST', data: '{}' }, (d) => {
    received = d;
  });
  doneHandler(
    { type: 'success', data: { total: 2500 } },
    'success',
    { getResponseHeader: () => null }
  );
  assert.deepEqual(received, { type: 'success', data: { total: 2500 } });
});
