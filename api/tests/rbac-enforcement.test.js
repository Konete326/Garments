'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('../node_modules/express');
const jwt = require('../node_modules/jsonwebtoken');
const mongoose = require('../node_modules/mongoose');
const { MongoMemoryServer } = require('../node_modules/mongodb-memory-server');

const { TenantRegistryService } = require('../src/services/tenant-registry.service');
const { createSuperadminTenantsRouter } = require('../src/routes/superadmin-tenants.routes');
const usersRoutes = require('../src/routes/users.routes');
const branchesRoutes = require('../src/routes/branches.routes');
const settingsRoutes = require('../src/routes/settings.routes');
const salesRoutes = require('../src/routes/sales.routes');
const { attachDb } = require('../src/db/request-db');

const TEST_JWT_SECRET = 'rbac-enforcement-test-jwt-secret';
const TEST_ENC_KEY = 'rbac-enforcement-test-enc-key-32';

let mongoServer;
let server;
let baseUrl;
let licenseId;
let branchId;
let cashierId;
let storeAdminId;
let platformAdminId;

function signJwt(id) {
  return jwt.sign({ id: String(id) }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

async function requestJson(method, path, token, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let payload;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  return { status: res.status, body: payload };
}

test.before(async () => {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  process.env.ENCRYPTION_KEY = TEST_ENC_KEY;

  mongoServer = await MongoMemoryServer.create({ instance: { dbName: 'rbac_test_db' } });
  const uri = `${mongoServer.getUri().replace(/\/$/, '')}/rbac_test_db`;
  await mongoose.connect(uri);

  const { ObjectId } = mongoose.Types;
  licenseId = new ObjectId();
  branchId = new ObjectId();
  cashierId = new ObjectId();
  storeAdminId = new ObjectId();
  platformAdminId = new ObjectId();

  const db = mongoose.connection.db;
  await db.collection('branches').insertOne({
    _id: branchId,
    license: licenseId,
    branch_name: 'Main Branch',
    status: '1',
  });

  const bcrypt = require('../node_modules/bcryptjs');
  const adminPasswordHash = await bcrypt.hash(Buffer.from('AdminPass@123').toString('base64'), 10);
  const cashierPasswordHash = await bcrypt.hash(
    Buffer.from('CashierPass@123').toString('base64'),
    10
  );

  await db.collection('users').insertMany([
    {
      _id: cashierId,
      firstname: 'Ali',
      lastname: 'Cashier',
      username: 'cashier@shop.pk',
      email: 'cashier@shop.pk',
      password: cashierPasswordHash,
      role: 'cashier',
      usertype: 'cashier',
      is_platform_super_admin: false,
      activate: true,
      license: licenseId,
      branch_access: [{ branch_id: branchId }],
      access: {
        pos: { read: true, write: true },
        sales: { read: true, write: true, delete: false },
      },
    },
    {
      _id: storeAdminId,
      firstname: 'Usman',
      lastname: 'Owner',
      username: 'owner@shop.pk',
      email: 'owner@shop.pk',
      password: adminPasswordHash,
      role: 'admin',
      usertype: 'super_admin',
      is_platform_super_admin: false,
      activate: true,
      license: licenseId,
      branch_access: [{ branch_id: branchId }],
      access: {
        user: { read: true, write: true, delete: true },
        branch: { read: true, write: true, delete: true },
        sales: { read: true, write: true, delete: true },
      },
    },
    {
      _id: platformAdminId,
      firstname: 'System',
      lastname: 'Administrator',
      username: 'admin@gmail.com',
      email: 'admin@gmail.com',
      role: 'admin',
      usertype: 'super_admin',
      is_platform_super_admin: true,
      activate: true,
      license: licenseId,
      branch_access: [{ branch_id: branchId }],
      access: {
        user: { read: true, write: true, delete: true },
        branch: { read: true, write: true, delete: true },
      },
    },
  ]);

  const registryService = new TenantRegistryService({
    connection: mongoose.connection,
    encryptionKey: TEST_ENC_KEY,
  });

  const app = express();
  app.use(express.json());
  app.use(attachDb);
  app.use('/api/superadmin/tenants', createSuperadminTenantsRouter({ registryService }));
  app.use('/api/users', usersRoutes);
  app.use('/api/branches', branchesRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/sales', salesRoutes);

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect().catch(() => {});
  if (mongoServer) await mongoServer.stop();
});

test('1. Cashier receives 403 on superadmin tenants, user create/delete, branch create, and payment/general settings writes', async () => {
  const cashierToken = signJwt(cashierId);

  const rSuper = await requestJson('GET', '/api/superadmin/tenants', cashierToken);
  assert.equal(rSuper.status, 403);

  const rCreds = await requestJson(
    'GET',
    '/api/superadmin/tenants/any-tenant/credentials',
    cashierToken
  );
  assert.equal(rCreds.status, 403);

  const rUserAdd = await requestJson('POST', '/api/users', cashierToken, {
    firstname: 'Rogue',
    email: 'rogue@shop.pk',
  });
  assert.equal(rUserAdd.status, 403);

  const rUserDel = await requestJson('DELETE', `/api/users/${storeAdminId}`, cashierToken);
  assert.equal(rUserDel.status, 403);

  const rBranchAdd = await requestJson('POST', '/api/branches', cashierToken, {
    branch_name: 'Unauthorized Outlet',
  });
  assert.equal(rBranchAdd.status, 403);

  const rPayAdd = await requestJson('POST', '/api/settings/addPaymentData', cashierToken, {
    payment_value: 'Unauthorized Tender',
  });
  assert.equal(rPayAdd.status, 403);

  const rGeneral = await requestJson('PUT', '/api/settings/general', cashierToken, {
    store_name: 'Hacked Name',
  });
  assert.equal(rGeneral.status, 403);
});

test('2. Store Admin (is_platform_super_admin: false) receives 403 on /api/superadmin/tenants', async () => {
  const storeAdminToken = signJwt(storeAdminId);

  const rList = await requestJson('GET', '/api/superadmin/tenants', storeAdminToken);
  assert.equal(rList.status, 403);

  const rCreds = await requestJson(
    'GET',
    '/api/superadmin/tenants/any-tenant/credentials',
    storeAdminToken
  );
  assert.equal(rCreds.status, 403);

  const rCreate = await requestJson('POST', '/api/superadmin/tenants', storeAdminToken, {
    shop_name: 'Unauthorized Tenant',
    owner_name: 'Test',
    owner_email: 'test@tenant.pk',
    password: 'Password123',
    mongodb_uri: 'mongodb://localhost:27017/unauth',
  });
  assert.equal(rCreate.status, 403);
});

test('3. Platform Super Admin (is_platform_super_admin: true) succeeds on /api/superadmin/tenants', async () => {
  const platformToken = signJwt(platformAdminId);

  const rList = await requestJson('GET', '/api/superadmin/tenants', platformToken);
  assert.equal(rList.status, 200);
  assert.equal(rList.body.type, 'success');
  assert.ok(Array.isArray(rList.body.data.list));
});

test('4. Admin-only password-verified sale delete: cashier gets 403, wrong password gets 403, valid admin password soft-deletes & hides from /api/sales', async () => {
  const db = mongoose.connection.db;
  const BaseModel = require('../src/models/base.model');
  BaseModel.database = db;

  const saleId = new mongoose.Types.ObjectId();
  await db.collection('sales').insertOne({
    _id: saleId,
    license: licenseId,
    branch_id: branchId,
    sales_id: 'INV-RBAC-1',
    invoice_number: 'INV-RBAC-1',
    sales_total: 2500,
    sale_process: 'Add',
    payment_status: 'Paid',
    status: 'Completed',
    del_status: 0,
    date: new Date(),
  });

  const cashierToken = signJwt(cashierId);
  const storeAdminToken = signJwt(storeAdminId);

  // 1) Cashier gets 403 even with their own valid password
  const cashierDel = await requestJson('POST', `/api/sales/${saleId}/admin-delete`, cashierToken, {
    password: 'CashierPass@123',
  });
  assert.equal(cashierDel.status, 403);

  // 2) Store Admin with wrong password gets 403 on both verify-password and admin-delete
  const badVerify = await requestJson('POST', '/api/users/verify-password', storeAdminToken, {
    password: 'WrongPassword',
  });
  assert.equal(badVerify.status, 403);

  const badDel = await requestJson('POST', `/api/sales/${saleId}/admin-delete`, storeAdminToken, {
    password: 'WrongPassword',
  });
  assert.equal(badDel.status, 403);

  // 3) Store Admin with real sign-in password verifies and soft-deletes sale
  const okVerify = await requestJson('POST', '/api/users/verify-password', storeAdminToken, {
    password: 'AdminPass@123',
  });
  assert.equal(okVerify.status, 200);
  assert.equal(okVerify.body.data.verified, true);

  const okDel = await requestJson('POST', `/api/sales/${saleId}/admin-delete`, storeAdminToken, {
    password: 'AdminPass@123',
  });
  assert.equal(okDel.status, 200);

  const updatedSale = await db.collection('sales').findOne({ _id: saleId });
  assert.equal(updatedSale.del_status, 1);
  assert.equal(updatedSale.payment_status, 'Cancelled');

  // Verify GET /api/sales excludes the soft-deleted sale
  const listRes = await requestJson('GET', '/api/sales?page=1&limit=10', storeAdminToken);
  assert.equal(listRes.status, 200);
  const rows = listRes.body.data?.sales || listRes.body.data?.docs || listRes.body.data?.list || [];
  assert.equal(
    rows.some((r) => String(r._id) === String(saleId)),
    false
  );
});
