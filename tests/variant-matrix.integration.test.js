'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');

const apiRequire = (mod) => require(require.resolve(mod, { paths: [path.join(__dirname, '..', 'api')] }));

test('POST /api/items/createMatrix end-to-end over real HTTP + Express + MongoDB', async (t) => {
  const { MongoMemoryServer } = apiRequire('mongodb-memory-server');
  const express = apiRequire('express');
  const mongoose = apiRequire('mongoose');
  const jwt = apiRequire('jsonwebtoken');
  const { ObjectId } = apiRequire('mongodb');

  // Isolated ephemeral MongoDB (never touches api/.local-db or any existing shop).
  const mongod = await MongoMemoryServer.create({
    instance: { dbName: 'posnic_matrix_it' },
  });
  const uri = mongod.getUri('posnic_matrix_it');

  const rand = () => crypto.randomBytes(32).toString('hex');
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = uri;
  process.env.JWT_SECRET = rand();
  process.env.SESSION_SECRET = rand();
  process.env.ENCRYPTION_KEY = rand().slice(0, 32);
  process.env.ENCRYPTION_IV = rand().slice(0, 16);
  process.env.JWT_EXPIRE = '1h';

  await mongoose.connect(uri);

  const itemsRouter = require('../api/src/routes/items.routes');
  const itemsController = require('../api/src/controllers/items.controller');
  const BaseModel = require('../api/src/models/base.model');
  const db = mongoose.connection.db;
  BaseModel.database = db;

  // Seed two isolated tenants (licA, licB), three branches, and writer/reader users.
  const licA = new ObjectId();
  const licB = new ObjectId();
  const branchA1 = new ObjectId();
  const branchA2 = new ObjectId();
  const branchB1 = new ObjectId();
  const writerA1Id = new ObjectId();
  const writerA2Id = new ObjectId();
  const readerA1Id = new ObjectId();
  const writerB1Id = new ObjectId();

  await db.collection('branches').insertMany([
    { _id: branchA1, branch_name: 'Branch A1', license: licA, stock_management_log: true, currency_value: [{ currency_text: 'PKR', currency_sign: '₨' }] },
    { _id: branchA2, branch_name: 'Branch A2', license: licA, stock_management_log: true, currency_value: [{ currency_text: 'PKR', currency_sign: '₨' }] },
    { _id: branchB1, branch_name: 'Branch B1', license: licB, stock_management_log: true, currency_value: [{ currency_text: 'PKR', currency_sign: '₨' }] },
  ]);

  const userDoc = (id, username, license, branchId, branchName, itemWrite) => ({
    _id: id,
    username,
    email: `${username}@matrix.test`,
    password: 'hashed-not-used-for-jwt',
    user_type: itemWrite ? 'admin' : 'user',
    license,
    branch_id: branchId,
    branch_access: [{ branch_id: branchId, branch_name: branchName }],
    access: { item: { read: true, write: itemWrite, delete: false } },
    auth_version: 1,
    active: true,
    status: 'active',
  });

  await db.collection('users').insertMany([
    userDoc(writerA1Id, 'writer_a1', licA, branchA1, 'Branch A1', true),
    userDoc(writerA2Id, 'writer_a2', licA, branchA2, 'Branch A2', true),
    userDoc(readerA1Id, 'reader_a1', licA, branchA1, 'Branch A1', false),
    userDoc(writerB1Id, 'writer_b1', licB, branchB1, 'Branch B1', true),
  ]);

  const makeToken = (userId, branchId) =>
    jwt.sign({ id: String(userId), branch_id: String(branchId), av: 1 }, process.env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const app = express();
  app.use(express.json());
  app.use('/api/items', itemsRouter);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ type: 'error', message: err.message });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/items/createMatrix`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect().catch(() => {});
    if (BaseModel.client && typeof BaseModel.client.close === 'function') {
      await BaseModel.client.close().catch(() => {});
    }
    await mongod.stop();
  });

  const postMatrix = async (token, branchId, body) => {
    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-branch-id': String(branchId),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };

  // 1) Authenticated user WITHOUT item.write is denied (403) and writes nothing.
  const denied = await postMatrix(makeToken(readerA1Id, branchA1), branchA1, {
    variant_parent_name: 'Denied Shirt',
    colors: ['White'],
    sizes: ['M'],
  });
  assert.equal(denied.status, 403);
  assert.equal(await db.collection('items').countDocuments({}), 0);

  // 2) Authenticated user WITH item.write creates 2x2 matrix + real items & stocklogs (no deadlock!).
  const created = await postMatrix(makeToken(writerA1Id, branchA1), branchA1, {
    variant_parent_name: 'Oxford Shirt',
    colors: ['White', 'Navy'],
    sizes: ['S', 'M'],
    base: { selling_price: 2500, company_price: 1600, unit: 'pcs', track_inventory: true },
    cells: [
      { color: 'White', size: 'S', sku: 'OX-W-S', barcode_id: '8901001', available_quantity: 5, selling_price: 2400 },
      { color: 'White', size: 'M', sku: 'OX-W-M', barcode_id: '8901002', available_quantity: 8 },
      { color: 'Navy', size: 'S', sku: 'OX-N-S', barcode_id: '8901003', available_quantity: 0 },
      { color: 'Navy', size: 'M', sku: 'OX-N-M', barcode_id: '8901004', available_quantity: 12, selling_price: 2650 },
    ],
  });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  assert.equal(created.json.data.count, 4);

  const insertedItems = await db
    .collection('items')
    .find({ license: licA, branch_id: branchA1 })
    .toArray();
  assert.equal(insertedItems.length, 4);
  const groupIds = new Set(insertedItems.map((d) => String(d.variant_group_id)));
  assert.equal(groupIds.size, 1);

  const whiteS = insertedItems.find((d) => d.itemid === 'OX-W-S');
  assert.ok(whiteS, `Expected itemid OX-W-S in ${JSON.stringify(insertedItems.map((d) => d.itemid))}`);
  assert.equal(whiteS.variant_value, 'White / S');
  assert.equal(whiteS.track_inventory, true);
  assert.equal(Number(whiteS.selling_price), 2400);
  assert.equal(Number(whiteS.available_quantity), 5);

  const stocklogsForMatrix = await db
    .collection('stocklogs')
    .find({ view_item_id: { $in: insertedItems.map((d) => d._id) } })
    .toArray();
  assert.ok(
    stocklogsForMatrix.length >= 3,
    `Expected stocklogs for the 3 positive-qty tracked variants, got ${stocklogsForMatrix.length}`
  );

  // 3) Duplicate SKU and barcode in SAME branch/tenant are rejected with 409.
  const dupSku = await postMatrix(makeToken(writerA1Id, branchA1), branchA1, {
    variant_parent_name: 'Dup SKU Shirt',
    colors: ['Red'],
    sizes: ['L'],
    cells: [{ color: 'Red', size: 'L', sku: 'OX-W-S' }],
  });
  assert.equal(dupSku.status, 409);

  const dupBarcode = await postMatrix(makeToken(writerA1Id, branchA1), branchA1, {
    variant_parent_name: 'Dup Barcode Shirt',
    colors: ['Red'],
    sizes: ['L'],
    cells: [{ color: 'Red', size: 'L', barcode_id: '8901001' }],
  });
  assert.equal(dupBarcode.status, 409);

  // 4) Two concurrent HTTP POST requests with same new SKU/barcode in SAME branch:
  //    real withWriteLock serializes them -> 1 succeeds (200), 1 conflicts (409), 1 doc saved.
  const racePayload = {
    variant_parent_name: 'Race Jacket',
    colors: ['Black'],
    sizes: ['L'],
    cells: [{ color: 'Black', size: 'L', sku: 'RACE-BLK-L', barcode_id: '9001112' }],
  };
  const [race1, race2] = await Promise.all([
    postMatrix(makeToken(writerA1Id, branchA1), branchA1, racePayload),
    postMatrix(makeToken(writerA1Id, branchA1), branchA1, racePayload),
  ]);
  const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
  assert.deepEqual(raceStatuses, [200, 409], JSON.stringify([race1, race2]));
  assert.equal(
    await db.collection('items').countDocuments({ license: licA, branch_id: branchA1, itemid: 'RACE-BLK-L' }),
    1
  );

  // 5) Branch isolation (branchA2 under licA) and tenant isolation (branchB1 under licB):
  //    same SKU/barcode is allowed in another branch and another tenant.
  const otherBranch = await postMatrix(makeToken(writerA2Id, branchA2), branchA2, racePayload);
  assert.equal(otherBranch.status, 200, JSON.stringify(otherBranch.json));

  const otherTenant = await postMatrix(makeToken(writerB1Id, branchB1), branchB1, racePayload);
  assert.equal(otherTenant.status, 200, JSON.stringify(otherTenant.json));

  // 6) Induced mid-batch failure AFTER real inserts -> real hardDeleteItems removes items & stocklogs.
  const origAddItem = itemsController.service.addItem.bind(itemsController.service);
  let callIndex = 0;
  itemsController.service.addItem = async (args) => {
    callIndex += 1;
    if (callIndex === 3) {
      return { status: false, message: 'induced failure on cell 3' };
    }
    return origAddItem(args);
  };
  const beforeCount = await db.collection('items').countDocuments({ license: licA, branch_id: branchA1 });
  const beforeLogs = await db.collection('stocklogs').countDocuments({});
  try {
    const failed = await postMatrix(makeToken(writerA1Id, branchA1), branchA1, {
      variant_parent_name: 'Rollback Kurta',
      colors: ['Green', 'Beige'],
      sizes: ['S', 'M'],
      base: { selling_price: 3000, available_quantity: 4, track_inventory: true },
    });
    assert.equal(failed.status, 400, JSON.stringify(failed.json));
    const rollbackInfo = failed.json.data || failed.json.errors;
    assert.ok(rollbackInfo, `Expected rollback details in ${JSON.stringify(failed.json)}`);
    assert.equal(rollbackInfo.rollback_status, 'complete');
    assert.equal(rollbackInfo.rolled_back, 2);
  } finally {
    itemsController.service.addItem = origAddItem;
  }
  const afterCount = await db.collection('items').countDocuments({ license: licA, branch_id: branchA1 });
  const afterLogs = await db.collection('stocklogs').countDocuments({});
  assert.equal(afterCount, beforeCount, 'real rollback must remove all inserted items');
  assert.equal(afterLogs, beforeLogs, 'real rollback must remove all created stocklogs');
});
