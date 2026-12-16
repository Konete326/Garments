'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('../node_modules/jsonwebtoken');
const mongoose = require('../node_modules/mongoose');
const { MongoMemoryServer } = require('../node_modules/mongodb-memory-server');

const { currentDb, enableMultiTenant } = require('../src/db/tenant-context');
const { TenantUriResolver } = require('../src/db/tenant-uri-resolver');
const { TenantRegistryService } = require('../src/services/tenant-registry.service');
const { getTenantRegistryModel } = require('../src/models/tenant-registry.model');
const {
  createSuperadminTenantsController,
} = require('../src/controllers/superadmin-tenants.controller');
const { createTenantRequestMiddleware } = require('../src/middleware/tenant-request.middleware');

let centralServer;
let tenantAServer;
let centralConn;
let centralUri;
let tenantAUri;
let registryService;
let resolver;
let controller;
let platformAdminId;

const TEST_ENC_KEY = 'superadmin-tenants-test-key-32b!';
const TEST_JWT_SECRET = 'superadmin-tenants-jwt-secret-test';
const TEST_ADMIN_PASS = 'SuperAdmin@123';

function makeMockRes() {
  const listeners = {};
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    once(event, fn) {
      listeners[event] = listeners[event] || [];
      listeners[event].push(fn);
    },
    emit(event) {
      for (const fn of listeners[event] || []) fn();
    },
  };
}

test.before(async () => {
  process.env.ENCRYPTION_KEY = TEST_ENC_KEY;
  process.env.JWT_SECRET = TEST_JWT_SECRET;

  centralServer = await MongoMemoryServer.create({ instance: { dbName: 'central_platform_test' } });
  tenantAServer = await MongoMemoryServer.create({
    instance: { dbName: 'tenant_a_garments_test' },
  });

  centralUri = `${centralServer.getUri().replace(/\/$/, '')}/central_platform_test`;
  tenantAUri = `${tenantAServer.getUri().replace(/\/$/, '')}/tenant_a_garments_test`;

  centralConn = await mongoose.createConnection(centralUri, { maxPoolSize: 4 }).asPromise();
  const bcrypt = require('../node_modules/bcryptjs');
  platformAdminId = new mongoose.Types.ObjectId();
  const adminHash = await bcrypt.hash(Buffer.from(TEST_ADMIN_PASS).toString('base64'), 10);
  await centralConn.db.collection('users').insertOne({
    _id: platformAdminId,
    firstname: 'Platform',
    lastname: 'Admin',
    email: 'admin@gmail.com',
    username: 'admin@gmail.com',
    password: adminHash,
    role: 'admin',
    usertype: 'super_admin',
    is_platform_super_admin: true,
    activate: true,
  });

  registryService = new TenantRegistryService({
    connection: centralConn,
    encryptionKey: TEST_ENC_KEY,
  });
  resolver = new TenantUriResolver({
    maxConnections: 10,
    maxPoolSize: 3,
    serverSelectionTimeoutMS: 2000,
  });
  controller = createSuperadminTenantsController({ registryService, resolver });
});

test.afterEach(() => {
  enableMultiTenant(false);
});

test.after(async () => {
  enableMultiTenant(false);
  if (resolver) await resolver.closeAll().catch(() => {});
  if (centralConn) await centralConn.close().catch(() => {});
  if (centralServer) await centralServer.stop();
  if (tenantAServer) await tenantAServer.stop();
});

test('1. Super Admin tests URI, creates Tenant A with profile defaults, and never leaks URI or password hash', async () => {
  const pingRes = makeMockRes();
  await controller.testUri({ body: { mongodb_uri: tenantAUri } }, pingRes);
  assert.equal(pingRes.statusCode, 200);
  assert.equal(pingRes.body.data.ok, true);
  assert.equal(pingRes.body.data.dbName, 'tenant_a_garments_test');

  const createRes = makeMockRes();
  await controller.createTenant(
    {
      body: {
        shop_name: 'Lahore Silk House',
        owner_name: 'Bilal Ahmed',
        owner_email: 'bilal@lahoresilk.pk',
        password: 'Password@123',
        mongodb_uri: tenantAUri,
        profile_defaults: {
          phone: '+92 300 1234567',
          city: 'Lahore',
          address: 'Liberty Market, Gulberg III',
          website: 'https://lahoresilk.pk',
          receipt_footer: 'Thank you for shopping at Lahore Silk House!',
        },
      },
    },
    createRes
  );

  assert.equal(createRes.statusCode, 201);
  const created = createRes.body.data;
  assert.equal(created.shop_name, 'Lahore Silk House');
  assert.equal(created.owner_email, 'bilal@lahoresilk.pk');
  assert.equal(created.has_dedicated_uri, true);
  assert.equal(created.profile_defaults.city, 'Lahore');
  assert.equal(Object.prototype.hasOwnProperty.call(created, 'encrypted_mongodb_uri'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(created, 'mongodb_uri'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(created, 'admin_password_hash'), false);

  const listRes = makeMockRes();
  await controller.listTenants({ query: { search: 'Lahore', page: 1, limit: 10 } }, listRes);
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.data.total, 1);
  assert.equal(listRes.body.data.summary.dedicated, 1);
  assert.equal(
    Object.prototype.hasOwnProperty.call(listRes.body.data.list[0], 'encrypted_mongodb_uri'),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(listRes.body.data.list[0], 'admin_password_hash'),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(listRes.body.data.list[0], 'encrypted_admin_password'),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(listRes.body.data.list[0], 'admin_password'),
    false
  );

  const credsRes = makeMockRes();
  credsRes.headers = {};
  credsRes.set = function (k, v) {
    this.headers[k] = v;
  };
  await controller.getTenantCredentials({ params: { tenantId: created.tenant_id } }, credsRes);
  assert.equal(credsRes.statusCode, 200);
  assert.equal(credsRes.headers['Cache-Control'], 'no-store');
  assert.equal(credsRes.body.data.tenant_id, created.tenant_id);
  assert.equal(credsRes.body.data.owner_email, 'bilal@lahoresilk.pk');
  assert.equal(credsRes.body.data.mongodb_uri, tenantAUri);
  assert.equal(credsRes.body.data.admin_password, 'Password@123');
});

test('2. Tenant A authenticates via central registry and receives profile_defaults + tenant_id', async () => {
  const auth = await registryService.authenticateTenantAdmin('bilal@lahoresilk.pk', 'Password@123');
  assert.ok(auth);
  assert.equal(auth.tenant.owner_email, 'bilal@lahoresilk.pk');
  assert.equal(auth.tenant.profile_defaults.phone, '+92 300 1234567');
  assert.equal(auth.tenant.profile_defaults.city, 'Lahore');

  const badAuth = await registryService.authenticateTenantAdmin('bilal@lahoresilk.pk', 'WrongPass');
  assert.equal(badAuth, null);
});

test('3. Business data written under Tenant A routes to Tenant A dedicated DB, NOT central DB, and suspended tenants fail closed', async () => {
  const RegistryModel = getTenantRegistryModel(centralConn);
  const row = await RegistryModel.findOne({ owner_email: 'bilal@lahoresilk.pk' }).lean();
  assert.ok(row);

  const token = jwt.sign(
    {
      id: String(row.license_id),
      tenant_id: row.tenant_id,
      db_mode: 'dedicated_uri',
      role: 'admin',
      usertype: 'super_admin',
    },
    TEST_JWT_SECRET,
    { expiresIn: '1h' }
  );

  const middleware = createTenantRequestMiddleware({ registryService, resolver });
  const req = { headers: { authorization: `Bearer ${token}` }, cookies: {} };
  const res = makeMockRes();

  enableMultiTenant(true);
  let routedDbName = null;
  await new Promise((resolve, reject) => {
    middleware(req, res, async (err) => {
      if (err) return reject(err);
      try {
        const db = currentDb();
        routedDbName = db.databaseName;
        await db.collection('items').insertOne({ name: 'Lawn 3-Piece Suit', selling_price: 4500 });
        resolve();
      } catch (innerErr) {
        reject(innerErr);
      }
    });
  });
  res.emit('finish');

  assert.equal(routedDbName, 'tenant_a_garments_test');

  const tenantItemsCount = await (
    await resolver.getConnection(tenantAUri)
  ).db
    .collection('items')
    .countDocuments({ name: 'Lawn 3-Piece Suit' });
  const centralItemsCount = await centralConn.db
    .collection('items')
    .countDocuments({ name: 'Lawn 3-Piece Suit' });

  assert.equal(tenantItemsCount, 1);
  assert.equal(centralItemsCount, 0);

  // Suspend Tenant A and verify fail-closed 403 without central DB fallback
  const suspendRes = makeMockRes();
  await controller.updateTenant(
    { params: { tenantId: row.tenant_id }, body: { status: 'suspended' } },
    suspendRes
  );
  assert.equal(suspendRes.statusCode, 200);
  assert.equal(suspendRes.body.data.status, 'suspended');

  const blockedRes = makeMockRes();
  let nextCalled = false;
  await middleware(
    { headers: { authorization: `Bearer ${token}` }, cookies: {} },
    blockedRes,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, false);
  assert.equal(blockedRes.statusCode, 403);
  assert.equal(blockedRes.body.code, 'TENANT_SUSPENDED');

  // Delete Tenant A without password or with wrong password -> 403
  const noPwRes = makeMockRes();
  await controller.deleteTenant(
    {
      params: { tenantId: row.tenant_id },
      user: { _id: platformAdminId, email: 'admin@gmail.com' },
      body: {},
    },
    noPwRes
  );
  assert.equal(noPwRes.statusCode, 403);

  const wrongPwRes = makeMockRes();
  await controller.deleteTenant(
    {
      params: { tenantId: row.tenant_id },
      user: { _id: platformAdminId, email: 'admin@gmail.com' },
      body: { password: 'WrongPassword!' },
    },
    wrongPwRes
  );
  assert.equal(wrongPwRes.statusCode, 403);

  // Delete Tenant A from central registry with valid Super Admin password -> 200
  const delRes = makeMockRes();
  await controller.deleteTenant(
    {
      params: { tenantId: row.tenant_id },
      user: { _id: platformAdminId, email: 'admin@gmail.com' },
      body: { password: TEST_ADMIN_PASS },
    },
    delRes
  );
  assert.equal(delRes.statusCode, 200);
  assert.equal(delRes.body.data.deleted, true);
});

test('4. Trial plans: 30d/60d trial creation, active trial login, expired trial 403 block, and upgrade to paid', async () => {
  // Create 30-day trial tenant
  const createTrialRes = makeMockRes();
  await controller.createTenant(
    {
      body: {
        shop_name: 'Karachi Pret Trial',
        owner_name: 'Sara Khan',
        owner_email: 'sara@karachipret.pk',
        password: 'TrialPassword@1',
        mongodb_uri: tenantAUri,
        plan_type: 'trial',
        trial_days: 30,
      },
    },
    createTrialRes
  );
  assert.equal(createTrialRes.statusCode, 201);
  const trialTenant = createTrialRes.body.data;
  assert.equal(trialTenant.plan_type, 'trial');
  assert.equal(trialTenant.trial_days, 30);
  assert.equal(trialTenant.is_trial_expired, false);
  assert.ok(trialTenant.trial_days_remaining >= 29 && trialTenant.trial_days_remaining <= 31);

  // Active trial login succeeds
  const activeAuth = await registryService.authenticateTenantAdmin(
    'sara@karachipret.pk',
    'TrialPassword@1'
  );
  assert.ok(activeAuth);
  assert.equal(activeAuth.tenant.plan_type, 'trial');

  // Extend to 60 days (2 months)
  const extendRes = makeMockRes();
  await controller.updateTenant(
    {
      params: { tenantId: trialTenant.tenant_id },
      body: { plan_type: 'trial', trial_days: 60 },
    },
    extendRes
  );
  assert.equal(extendRes.statusCode, 200);
  assert.equal(extendRes.body.data.trial_days, 60);
  assert.ok(extendRes.body.data.trial_days_remaining >= 59);

  // Force trial expiry in past and verify 403 fail-closed on BOTH login and request middleware
  const RegistryModel = getTenantRegistryModel(centralConn);
  await RegistryModel.updateOne(
    { tenant_id: trialTenant.tenant_id },
    { $set: { trial_ends_at: new Date(Date.now() - 60 * 60 * 1000) } }
  );

  await assert.rejects(
    () => registryService.authenticateTenantAdmin('sara@karachipret.pk', 'TrialPassword@1'),
    (err) => err.code === 'TENANT_TRIAL_EXPIRED' && err.statusCode === 403
  );

  const token = jwt.sign(
    {
      id: String(trialTenant.license_id),
      tenant_id: trialTenant.tenant_id,
      db_mode: 'dedicated_uri',
      role: 'admin',
      usertype: 'super_admin',
    },
    TEST_JWT_SECRET,
    { expiresIn: '1h' }
  );
  const middleware = createTenantRequestMiddleware({ registryService, resolver });
  const expiredReqRes = makeMockRes();
  let passedThrough = false;
  await middleware(
    { headers: { authorization: `Bearer ${token}` }, cookies: {} },
    expiredReqRes,
    () => {
      passedThrough = true;
    }
  );
  assert.equal(passedThrough, false);
  assert.equal(expiredReqRes.statusCode, 403);
  assert.equal(expiredReqRes.body.code, 'TENANT_TRIAL_EXPIRED');

  // Upgrade to Paid plan -> login & request succeed again
  const upgradeRes = makeMockRes();
  await controller.updateTenant(
    { params: { tenantId: trialTenant.tenant_id }, body: { plan_type: 'paid' } },
    upgradeRes
  );
  assert.equal(upgradeRes.statusCode, 200);
  assert.equal(upgradeRes.body.data.plan_type, 'paid');
  assert.equal(upgradeRes.body.data.is_trial_expired, false);

  const paidAuth = await registryService.authenticateTenantAdmin(
    'sara@karachipret.pk',
    'TrialPassword@1'
  );
  assert.ok(paidAuth);
  assert.equal(paidAuth.tenant.plan_type, 'paid');

  let paidPassed = false;
  const paidRes = makeMockRes();
  await middleware({ headers: { authorization: `Bearer ${token}` }, cookies: {} }, paidRes, () => {
    paidPassed = true;
  });
  paidRes.emit('finish');
  assert.equal(paidPassed, true);

  // Clean up
  await controller.deleteTenant(
    {
      params: { tenantId: trialTenant.tenant_id },
      user: { _id: platformAdminId, email: 'admin@gmail.com' },
      body: { password: TEST_ADMIN_PASS },
    },
    makeMockRes()
  );
});

test('5. End-to-end dedicated-URI tenant login (/users/verify & /auth/login) + protected GET /api/users/me', async () => {
  const http = require('node:http');
  const express = require('../node_modules/express');
  const cookieParser = require('../node_modules/cookie-parser');
  const { createSuperadminTenantsRouter } = require('../src/routes/superadmin-tenants.routes');
  const authRoutes = require('../src/routes/auth.routes');
  const usersRoutes = require('../src/routes/users.routes');
  const { attachDb } = require('../src/db/request-db');

  await mongoose.connect(centralUri);

  // Create Tenant E2E in central registry via mongoose.connection
  const centralRegistry = new TenantRegistryService({
    connection: mongoose.connection,
    encryptionKey: TEST_ENC_KEY,
  });
  const e2eController = createSuperadminTenantsController({
    registryService: centralRegistry,
    resolver,
  });

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(createTenantRequestMiddleware({ registryService: centralRegistry, resolver }));
  app.use(attachDb);
  app.use(
    '/api/superadmin/tenants',
    createSuperadminTenantsRouter({ registryService: centralRegistry, resolver })
  );
  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);

  let srv;
  let url;
  await new Promise((resolve) => {
    srv = http.createServer(app);
    srv.listen(0, '127.0.0.1', () => {
      url = `http://127.0.0.1:${srv.address().port}`;
      resolve();
    });
  });

  try {
    const createRes = makeMockRes();
    await e2eController.createTenant(
      {
        body: {
          shop_name: 'Islamabad Loom',
          owner_name: 'Zainab Tariq',
          owner_email: 'zainab@isbloom.pk',
          password: 'LoomPassword@1',
          mongodb_uri: tenantAUri,
          profile_defaults: { city: 'Islamabad', phone: '+92 300 7654321' },
        },
      },
      createRes
    );
    assert.equal(createRes.statusCode, 201);
    const createdTenant = createRes.body.data;

    // 1) Login via POST /api/users/verify
    const verifyRes = await fetch(`${url}/api/users/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'zainab@isbloom.pk', password: 'LoomPassword@1' }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.ok(verifyJson.token);
    assert.equal(verifyJson.data.user.email, 'zainab@isbloom.pk');
    assert.equal(verifyJson.data.user.tenant_id, createdTenant.tenant_id);
    assert.equal(verifyJson.data.user.profile_defaults.city, 'Islamabad');

    // 2) Call protected GET /api/users/me with that JWT -> resolves from Tenant A dedicated DB!
    const meRes = await fetch(`${url}/api/users/me`, {
      headers: { Authorization: `Bearer ${verifyJson.token}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.data.email, 'zainab@isbloom.pk');
    assert.equal(meJson.data.tenant_id, createdTenant.tenant_id);
    assert.equal(meJson.data.is_platform_super_admin, false);

    // 3) Login via POST /api/auth/login also succeeds and calls /api/users/me
    const authLoginRes = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'zainab@isbloom.pk', password: 'LoomPassword@1' }),
    });
    assert.equal(authLoginRes.status, 200);
    const authJson = await authLoginRes.json();
    assert.ok(authJson.token);

    const meRes2 = await fetch(`${url}/api/users/me`, {
      headers: { Authorization: `Bearer ${authJson.token}` },
    });
    assert.equal(meRes2.status, 200);

    await e2eController.deleteTenant(
      {
        params: { tenantId: createdTenant.tenant_id },
        user: { _id: platformAdminId, email: 'admin@gmail.com' },
        body: { password: TEST_ADMIN_PASS },
      },
      makeMockRes()
    );
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    await mongoose.disconnect().catch(() => {});
  }
});
