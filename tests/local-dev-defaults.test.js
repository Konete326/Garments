'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLocalInstallPayload } = require('../api/scripts/local-dev');
const { getDemoDataByType } = require('../api/utils/demoData');
const { datasetKeyFor } = require('../api/src/services/demo-dataset');
const countries = require('../api/src/json/countries.json').countries;
const states = require('../api/src/json/states.json').states;
const currencies = require('../api/src/json/currency.json').currency;

test('local-dev defaults to Pakistan / PKR / Asia/Karachi / garments', () => {
  const payload = buildLocalInstallPayload({});

  assert.equal(payload.register_country, 'Pakistan');
  assert.equal(payload.register_countryid, '166');
  assert.equal(payload.register_state, 'Punjab');
  assert.equal(payload.register_stateid, '2728');
  assert.equal(payload.register_currency, 'PKR');
  assert.equal(payload.register_timezone, 'Asia/Karachi');
  assert.equal(payload.register_demo, 'yes');
  assert.equal(payload.businessType, 'garments');
});

test('local-dev defaults match bundled country, state, and currency tables', () => {
  const payload = buildLocalInstallPayload({});

  const country = countries.find((c) => c.id === payload.register_countryid);
  assert.ok(country, 'country id should exist in countries.json');
  assert.equal(country.value, payload.register_country);
  assert.equal(country.sortname, 'PK');

  const state = states.find(
    (s) =>
      String(s.id) === payload.register_stateid &&
      String(s.country_id) === payload.register_countryid
  );
  assert.ok(state, 'state id should belong to Pakistan in states.json');
  assert.equal(state.name, payload.register_state);

  const currency = currencies.find((c) => c.text === payload.register_currency);
  assert.ok(currency, 'currency code should exist in currency.json');
  assert.equal(currency.symbol, '₨');
});

test('local-dev payload respects explicit locale and businessType overrides', () => {
  const payload = buildLocalInstallPayload({
    LOCAL_SHOP_COUNTRY: 'United Arab Emirates',
    LOCAL_SHOP_COUNTRY_ID: '229',
    LOCAL_SHOP_STATE: 'Dubai',
    LOCAL_SHOP_STATE_ID: '3391',
    LOCAL_SHOP_CURRENCY: 'AED',
    LOCAL_SHOP_TIMEZONE: 'Asia/Dubai',
    LOCAL_SHOP_BUSINESS_TYPE: 'supermarket',
    LOCAL_SHOP_DEMO: 'no',
  });

  assert.equal(payload.register_country, 'United Arab Emirates');
  assert.equal(payload.register_countryid, '229');
  assert.equal(payload.register_state, 'Dubai');
  assert.equal(payload.register_stateid, '3391');
  assert.equal(payload.register_currency, 'AED');
  assert.equal(payload.register_timezone, 'Asia/Dubai');
  assert.equal(payload.businessType, 'supermarket');
  assert.equal(payload.register_demo, 'no');
});

test('garment and garments resolve to the textile demo pack instead of supermarket', () => {
  assert.equal(datasetKeyFor('garment'), 'textile');
  assert.equal(datasetKeyFor('garments'), 'textile');

  const garmentsPack = getDemoDataByType('garments');
  const textilePack = getDemoDataByType('textile');
  assert.ok(garmentsPack && Array.isArray(garmentsPack.categories));
  assert.deepEqual(
    garmentsPack.categories.map((c) => c.name),
    textilePack.categories.map((c) => c.name)
  );
});
