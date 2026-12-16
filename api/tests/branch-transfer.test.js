'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('../node_modules/express');
const jwt = require('../node_modules/jsonwebtoken');
const mongoose = require('../node_modules/mongoose');
const { MongoMemoryServer } = require('../node_modules/mongodb-memory-server');

const branchesRoutes = require('../src/routes/branches.routes');
const { attachDb } = require('../src/db/request-db');
const { attachTenantContext } = require('../src/utils/tenant-context');

const TEST_JWT_SECRET = 'branch-transfer-test-jwt-secret';

let mongoServer;
let server;
let baseUrl;
let licenseId;
let mainBranchId;
let secondBranchId;
let adminId;
let adminToken;

async function reqJson(method, path, body, extraHeaders = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
      ...extraHeaders,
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
  mongoServer = await MongoMemoryServer.create({ instance: { dbName: 'branch_transfer_test' } });
  const uri = `${mongoServer.getUri().replace(/\/$/, '')}/branch_transfer_test`;
  await mongoose.connect(uri);

  const { ObjectId } = mongoose.Types;
  licenseId = new ObjectId();
  mainBranchId = new ObjectId();
  secondBranchId = new ObjectId();
  adminId = new ObjectId();

  const db = mongoose.connection.db;
  await db.collection('branches').insertOne({
    _id: mainBranchId,
    license: licenseId,
    branch_name: 'Main Branch',
    is_main: true,
    status: '1',
  });

  await db.collection('users').insertOne({
    _id: adminId,
    firstname: 'Shop',
    lastname: 'Owner',
    username: 'owner@branchtest.pk',
    email: 'owner@branchtest.pk',
    role: 'admin',
    usertype: 'super_admin',
    activate: true,
    license: licenseId,
    branch_access: [{ branch_id: mainBranchId, branch_name: 'Main Branch' }],
    access: {
      branch: { read: true, write: true, delete: true },
    },
  });

  await db.collection('items').insertOne({
    license: licenseId,
    branch_id: mainBranchId,
    branch_access: [{ branch_id: mainBranchId, branch_name: 'Main Branch' }],
    name: 'Kurta Lawn',
  });
  await db.collection('sales').insertOne({
    license: licenseId,
    branch_id: mainBranchId,
    total_amount: 3500,
  });
  await db.collection('customers').insertOne({
    license: licenseId,
    branch_id: mainBranchId,
    branch_access: [{ branch_id: mainBranchId, branch_name: 'Main Branch' }],
    name: 'Walk-in Customer',
  });

  adminToken = jwt.sign({ id: String(adminId) }, TEST_JWT_SECRET, { expiresIn: '1h' });

  const app = express();
  app.use(express.json());
  app.use(attachDb);
  app.use('/api/branches', branchesRoutes);

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect().catch(() => {});
  if (mongoServer) await mongoServer.stop();
});

test('1. Stale X-Branch-Id falls back cleanly to main accessible branch instead of 403', async () => {
  const staleBranchId = new mongoose.Types.ObjectId().toString();
  const fakeReq = {
    headers: { 'x-branch-id': staleBranchId },
    query: {},
    body: {},
  };
  const fakeUser = {
    _id: adminId,
    license: licenseId,
    branch_access: [{ branch_id: mainBranchId }],
  };
  const ctx = await attachTenantContext(fakeReq, fakeUser);
  assert.ok(ctx);
  assert.equal(String(ctx.branchId), String(mainBranchId));
});

test('2. Last/populated branch returns canDeleteDirectly: false and 409 Conflict on direct DELETE', async () => {
  const depRes = await reqJson('GET', `/api/branches/${mainBranchId}/dependencies`);
  assert.equal(depRes.status, 200);
  assert.equal(depRes.body.data.isMain, true);
  assert.equal(depRes.body.data.branchCount, 1);
  assert.equal(depRes.body.data.dependencies.items, 1);
  assert.equal(depRes.body.data.dependencies.sales, 1);
  assert.equal(depRes.body.data.dependencies.customers, 1);
  assert.equal(depRes.body.data.dependencies.staff, 1);
  assert.equal(depRes.body.data.canDeleteDirectly, false);

  const delRes = await reqJson('DELETE', `/api/branches/${mainBranchId}`);
  assert.equal(delRes.status, 409);
});

test('3. transfer-and-delete moves all dependent records, promotes target to Main, and deletes old branch', async () => {
  const db = mongoose.connection.db;
  await db.collection('branches').insertOne({
    _id: secondBranchId,
    license: licenseId,
    branch_name: 'Gulberg Outlet',
    is_main: false,
    status: '1',
  });

  // Still 409 on direct delete because mainBranchId has dependent items/sales/customers/staff
  const blockedDel = await reqJson('DELETE', `/api/branches/${mainBranchId}`);
  assert.equal(blockedDel.status, 409);

  const transferRes = await reqJson('POST', `/api/branches/${mainBranchId}/transfer-and-delete`, {
    targetBranchId: String(secondBranchId),
  });
  assert.equal(transferRes.status, 200);
  assert.equal(transferRes.body.data.deletedBranchId, String(mainBranchId));
  assert.equal(transferRes.body.data.targetBranchId, String(secondBranchId));
  assert.equal(transferRes.body.data.promotedToMain, true);

  const oldBranch = await db.collection('branches').findOne({ _id: mainBranchId });
  assert.equal(oldBranch, null);

  const promotedBranch = await db.collection('branches').findOne({ _id: secondBranchId });
  assert.equal(promotedBranch.is_main, true);

  const movedItems = await db.collection('items').countDocuments({ branch_id: secondBranchId });
  const movedSales = await db.collection('sales').countDocuments({ branch_id: secondBranchId });
  const movedCustomers = await db
    .collection('customers')
    .countDocuments({ branch_id: secondBranchId });
  const updatedUser = await db.collection('users').findOne({ _id: adminId });

  assert.equal(movedItems, 1);
  assert.equal(movedSales, 1);
  assert.equal(movedCustomers, 1);
  assert.equal(String(updatedUser.branch_access[0].branch_id), String(secondBranchId));
});
