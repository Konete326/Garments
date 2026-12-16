'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'static', 'script', 'js', 'core', 'command-palette.js'),
  'utf8'
);

test('command-palette PAGES keeps unique items/new hash for Add Item', () => {
  const pagesMatch = src.match(/var PAGES = \[([\s\S]*?)\];/);
  assert.ok(pagesMatch, 'PAGES array should exist');
  const pagesBlock = pagesMatch[1];

  const itemsNewEntries = pagesBlock.match(/['"]items\/new['"]/g) || [];
  assert.equal(itemsNewEntries.length, 1, 'items/new must appear only once in PAGES');
  assert.match(pagesBlock, /\['Add Item',\s*'items\/new',\s*\['item',\s*'write'\]/);
  assert.doesNotMatch(pagesBlock, /Color × Size Matrix/);
});

test('command-palette registers Color × Size Matrix as a distinct permitted action under Inventory', () => {
  assert.match(src, /name:\s*'Color × Size Matrix'/);
  assert.match(src, /group:\s*'Inventory'/);
  assert.match(src, /group:\s*action\.group\s*\|\|\s*'Settings'/);
  assert.match(src, /visible:\s*function\s*\(\)\s*\{\s*return\s+aclCan\('item',\s*'write'\);\s*\}/);
  assert.match(src, /function\s+openVariantMatrix\(\)/);
  assert.match(src, /hasher\.setHash\('items\/new'\)/);
  assert.match(src, /PosnicPro\.variantMatrix\.open\(\)/);
  assert.doesNotMatch(src, /openVariantMatrix[\s\S]*createMatrix/);
});
