'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS: INSTALL_DEFAULTS } = require('../api/src/constants/install.constants');
const { DEFAULTS: BRANCH_DEFAULTS } = require('../api/src/constants/branches.constants');
const InstallService = require('../api/src/services/install.service');

test('install and branch constants share coherent Pakistan-first defaults', () => {
  assert.equal(INSTALL_DEFAULTS.COUNTRY, 'Pakistan');
  assert.equal(INSTALL_DEFAULTS.COUNTRY_ID, '166');
  assert.equal(INSTALL_DEFAULTS.STATE, 'Punjab');
  assert.equal(INSTALL_DEFAULTS.STATE_ID, '2728');
  assert.equal(INSTALL_DEFAULTS.CURRENCY_CODE, 'PKR');
  assert.equal(INSTALL_DEFAULTS.CURRENCY, '₨');
  assert.equal(INSTALL_DEFAULTS.CURRENCY_TEXT, 'Pakistan Rupee / PKR or ₨');
  assert.equal(INSTALL_DEFAULTS.CURRENCY_TYPE, '₨');
  assert.equal(INSTALL_DEFAULTS.TIME_ZONE, 'Asia/Karachi');
  assert.equal(INSTALL_DEFAULTS.BUSINESS_TYPE, 'garments');

  assert.equal(BRANCH_DEFAULTS.TIME_ZONE, INSTALL_DEFAULTS.TIME_ZONE);
  assert.equal(BRANCH_DEFAULTS.CURRENCY, INSTALL_DEFAULTS.CURRENCY_CODE);
  assert.equal(BRANCH_DEFAULTS.CURRENCY_TEXT, INSTALL_DEFAULTS.CURRENCY);
});

test('_currencyForCountry defaults to PKR when omitted and preserves explicit countries/currencies', () => {
  const svc = Object.create(InstallService.prototype);

  const omitted = svc._currencyForCountry('', '');
  assert.equal(omitted.currency, '₨');
  assert.equal(omitted.currency_text, 'Pakistan Rupee / PKR or ₨');
  assert.equal(omitted.currency_value[0].currency_text, 'PKR');
  assert.equal(omitted.currency_value[0].currency_sign, '₨');

  const pakistan = svc._currencyForCountry('Pakistan', '');
  assert.equal(pakistan.currency, '₨');
  assert.equal(pakistan.currency_value[0].currency_text, 'PKR');

  const india = svc._currencyForCountry('India', '');
  assert.equal(india.currency, '₹');
  assert.equal(india.currency_value[0].currency_text, 'INR');

  const usa = svc._currencyForCountry('United States', '');
  assert.equal(usa.currency, '$');
  assert.equal(usa.currency_value[0].currency_text, 'USD');

  const explicitOverride = svc._currencyForCountry('Pakistan', 'USD');
  assert.equal(explicitOverride.currency, '$');
  assert.equal(explicitOverride.currency_value[0].currency_text, 'USD');
});

test('_createBranch defaults omitted country/timezone/currency to Pakistan without overriding explicit installs', async () => {
  const captured = [];
  const svc = Object.create(InstallService.prototype);
  svc.repository = {
    async insertBranch(doc) {
      captured.push(doc);
      return 'branch-test-id';
    },
  };

  await svc._createBranch(
    {
      register_companyname: 'Default Garments',
      register_useremail: 'owner@garments.test',
    },
    'license-1',
    'user-1',
    new Date(),
    '',
    ''
  );

  const defaulted = captured[0];
  assert.equal(defaulted.country, 'Pakistan');
  assert.equal(defaulted.country_id, '166');
  assert.equal(defaulted.time_zone, 'Asia/Karachi');
  assert.equal(defaulted.currency, '₨');
  assert.equal(defaulted.currency_value[0].currency_text, 'PKR');

  await svc._createBranch(
    {
      register_companyname: 'Mumbai Shop',
      register_useremail: 'owner@mumbai.test',
      register_country: 'India',
      register_timezone: 'Asia/Kolkata',
      register_currency: 'INR',
    },
    'license-2',
    'user-2',
    new Date(),
    '',
    ''
  );

  const explicitIndia = captured[1];
  assert.equal(explicitIndia.country, 'India');
  assert.equal(explicitIndia.country_id, '');
  assert.equal(explicitIndia.time_zone, 'Asia/Kolkata');
  assert.equal(explicitIndia.currency, '₹');
  assert.equal(explicitIndia.currency_value[0].currency_text, 'INR');

  // Non-Pakistan single-timezone country with register_timezone omitted must resolve its own zone, never Asia/Karachi.
  await svc._createBranch(
    {
      register_companyname: 'Dubai Shop',
      register_useremail: 'owner@dubai.test',
      register_country: 'United Arab Emirates',
    },
    'license-3',
    'user-3',
    new Date(),
    '',
    ''
  );

  const uaeOmittedTz = captured[2];
  assert.equal(uaeOmittedTz.country, 'United Arab Emirates');
  assert.equal(uaeOmittedTz.country_id, '');
  assert.equal(uaeOmittedTz.time_zone, 'Asia/Dubai');
  assert.notEqual(uaeOmittedTz.time_zone, 'Asia/Karachi');

  // Multi-timezone country without explicit register_timezone must fail loudly instead of silently receiving Asia/Karachi.
  await assert.rejects(
    () =>
      svc._createBranch(
        {
          register_companyname: 'US Shop',
          register_useremail: 'owner@us.test',
          register_country: 'United States',
        },
        'license-4',
        'user-4',
        new Date(),
        '',
        ''
      ),
    /Timezone is required for "United States"/
  );
});
