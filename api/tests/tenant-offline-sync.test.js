'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('../node_modules/jsonwebtoken');
const mongoose = require('../node_modules/mongoose');
const { MongoMemoryServer } = require('../node_modules/mongodb-memory-server');

const { currentDb, enableMultiTenant } = require('../src/db/tenant-context');
const { TenantUriResolver } = require('../src/db/tenant-uri-resolver');
const { TenantRegistryService } = require('../src/services/tenant-registry.service');
const { createTenantRequestMiddleware } = require('../src/middleware/tenant-request.middleware');
const {
  getOfflineMirrorConnection,
  getTenantSyncStatus,
  triggerTenantSync,
  stopBackgroundSyncLoop,
} = require('../src/services/tenant-offline-sync.service');

const TEST_JWT_SECRET = 'offline-sync-test-jwt-secret';
const TEST_ENC_KEY = 'offline-sync-test-enc-key-32byte';

let centralServer;
let atlasServer;
let centralUri;
let atlasUri;
let atlasPort;
let registryService;
let resolver;
const tenantId = 'karachi-offline-test';
let tenantToken;

function makeMockRes() {
  const headers = {};
  const listeners = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) {
      headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    once(ev, fn) {
      listeners[ev] = listeners[ev] || [];
      listeners[ev].push(fn);
    },
    emit(ev) {
      for (const fn of listeners[ev] || []) fn();
    },
  };
}

test.before(async () => {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  process.env.ENCRYPTION_KEY = TEST_ENC_KEY;

  centralServer = await MongoMemoryServer.create({ instance: { dbName: 'central_offline_test' } });
  atlasServer = await MongoMemoryServer.create({ instance: { dbName: 'atlas_tenant_test' } });

  centralUri = `${centralServer.getUri().replace(/\/$/, '')}/central_offline_test`;
  atlasUri = `${atlasServer.getUri().replace(/\/$/, '')}/atlas_tenant_test`;
  atlasPort = atlasServer.instanceInfo?.port;

  await mongoose.connect(centralUri);

  registryService = new TenantRegistryService({
    connection: mongoose.connection,
    encryptionKey: TEST_ENC_KEY,
  });
  resolver = new TenantUriResolver({
    maxConnections: 10,
    maxPoolSize: 3,
    serverSelectionTimeoutMS: 500,
  });

  await registryService.registerTenant({
    tenant_id: tenantId,
    license_id: new mongoose.Types.ObjectId(),
    shop_name: 'Karachi Offline Store',
    owner_email: 'karachi@offline.pk',
    password: 'Password@123',
    mongodb_uri: atlasUri,
  });

  tenantToken = jwt.sign(
    {
      id: String(new mongoose.Types.ObjectId()),
      tenant_id: tenantId,
      db_mode: 'dedicated_uri',
      role: 'admin',
      usertype: 'super_admin',
    },
    TEST_JWT_SECRET,
    { expiresIn: '1h' }
  );
});

test.afterEach(() => {
  enableMultiTenant(false);
});

test.after(async () => {
  stopBackgroundSyncLoop();
  enableMultiTenant(false);
  if (resolver) await resolver.closeAll().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  if (centralServer) await centralServer.stop();
  if (atlasServer) await atlasServer.stop().catch(() => {});
});

test('1. Unreachable Atlas falls back to isolated offline mirror + journal without central DB writes, then auto-syncs idempotently on reconnect', async () => {
  // Simulate Atlas outage by stopping atlasServer and evicting cached connection
  await resolver.closeAll();
  await atlasServer.stop();

  const middleware = createTenantRequestMiddleware({ registryService, resolver });
  const req = {
    method: 'POST',
    originalUrl: '/api/sales/add',
    headers: { authorization: `Bearer ${tenantToken}` },
    cookies: {},
    body: { invoice_number: 'INV-OFFLINE-1', total_amount: 4200 },
  };
  const res = makeMockRes();

  enableMultiTenant(true);
  let writtenDbName = null;
  const offlineItemId = new mongoose.Types.ObjectId();

  await new Promise((resolve, reject) => {
    middleware(req, res, async (err) => {
      if (err) return reject(err);
      try {
        const db = currentDb();
        writtenDbName = db.databaseName;
        await db.collection('sales').insertOne({
          _id: offlineItemId,
          invoice_number: 'INV-OFFLINE-1',
          total_amount: 4200,
        });
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });

  res.emit('finish');
  await new Promise((r) => setTimeout(r, 100));

  assert.equal(res.headers['X-Sync-Mode'], 'offline-mirror');
  assert.equal(writtenDbName, `posnic_offline_${tenantId.replace(/-/g, '_')}`);

  // Zero writes to central DB
  const centralSales = await mongoose.connection.db
    .collection('sales')
    .countDocuments({ invoice_number: 'INV-OFFLINE-1' });
  assert.equal(centralSales, 0);

  // Journal recorded pending mutation
  const offlineStatus = await getTenantSyncStatus(tenantId);
  assert.equal(offlineStatus.state, 'offline');
  assert.equal(offlineStatus.mode, 'offline-mirror');
  assert.equal(offlineStatus.pendingCount, 1);

  // Restart Atlas on the same port & dbName to simulate reconnection
  atlasServer = await MongoMemoryServer.create({
    instance: { port: atlasPort, dbName: 'atlas_tenant_test' },
  });

  const syncedStatus = await triggerTenantSync(tenantId, { registryService, resolver });
  assert.equal(syncedStatus.state, 'synced');
  assert.equal(syncedStatus.mode, 'online');
  assert.equal(syncedStatus.pendingCount, 0);
  assert.ok(syncedStatus.lastSyncedAt);

  // Re-running sync is idempotent (0 duplicates)
  await triggerTenantSync(tenantId, { registryService, resolver });

  const atlasConn = await resolver.getConnection(atlasUri);
  const syncedCount = await atlasConn.db
    .collection('sales')
    .countDocuments({ _id: offlineItemId, invoice_number: 'INV-OFFLINE-1' });
  assert.equal(syncedCount, 1);

  // Verify mirror journal is marked synced
  const { db: mirrorDb } = getOfflineMirrorConnection(tenantId);
  const remainingPending = await mirrorDb
    .collection('offline_sync_journal')
    .countDocuments({ status: 'pending' });
  assert.equal(remainingPending, 0);
});

test('2. Suspended tenant still fails closed with 403 and does NOT use offline mirror', async () => {
  await registryService.updateTenant(tenantId, { status: 'suspended' });

  const middleware = createTenantRequestMiddleware({ registryService, resolver });
  const res = makeMockRes();
  let nextCalled = false;

  await middleware(
    {
      method: 'GET',
      originalUrl: '/api/items',
      headers: { authorization: `Bearer ${tenantToken}` },
      cookies: {},
    },
    res,
    () => {
      nextCalled = true;
    }
  );

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'TENANT_SUSPENDED');
});
