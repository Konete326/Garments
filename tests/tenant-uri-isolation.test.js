'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('../api/node_modules/mongoose');
const { MongoMemoryServer } = require('../api/node_modules/mongodb-memory-server');

const {
  enableMultiTenant,
  isMultiTenant,
  currentDb,
  currentConnection,
} = require('../api/src/db/tenant-context');
const { TenantUriResolver } = require('../api/src/db/tenant-uri-resolver');
const { TenantRegistryService } = require('../api/src/services/tenant-registry.service');
const { getTenantRegistryModel } = require('../api/src/models/tenant-registry.model');
const {
  TenantUriError,
  validateTenantMongoUri,
  redactMongoUri,
  fingerprintTenantUri,
  encryptTenantUri,
  decryptTenantUri,
} = require('../api/src/utils/tenant-uri-crypto');

let centralServer;
let tenantAServer;
let tenantBServer;
let centralConn;
let centralUri;
let tenantAUri;
let tenantBUri;
let registryService;
let resolver;

const TEST_ENC_KEY = 'unit-test-only-32-byte-master-key!!';
const ALT_ENC_KEY = 'wrong-key-used-for-negative-tests!';

test.before(async () => {
  centralServer = await MongoMemoryServer.create({ instance: { dbName: 'central_control' } });
  tenantAServer = await MongoMemoryServer.create({ instance: { dbName: 'garments_tenant_a' } });
  tenantBServer = await MongoMemoryServer.create({ instance: { dbName: 'garments_tenant_b' } });

  centralUri = `${centralServer.getUri().replace(/\/$/, '')}/central_control`;
  tenantAUri = `${tenantAServer.getUri().replace(/\/$/, '')}/garments_tenant_a`;
  tenantBUri = `${tenantBServer.getUri().replace(/\/$/, '')}/garments_tenant_b`;

  centralConn = await mongoose.createConnection(centralUri, { maxPoolSize: 4 }).asPromise();
  registryService = new TenantRegistryService({
    connection: centralConn,
    encryptionKey: TEST_ENC_KEY,
  });
  resolver = new TenantUriResolver({
    maxConnections: 10,
    maxPoolSize: 3,
    serverSelectionTimeoutMS: 600,
  });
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
  if (tenantBServer) await tenantBServer.stop();
});

test('encrypts tenant URI at rest, redacts secrets, and validates multi-host Atlas URIs', () => {
  const sampleAtlasStyle =
    'mongodb://user_placeholder:secret_placeholder@host-a.example.net:27017,host-b.example.net:27017/shop_one?ssl=true&authSource=admin';
  const parsed = validateTenantMongoUri(sampleAtlasStyle);
  assert.equal(parsed.dbName, 'shop_one');
  assert.equal(
    redactMongoUri(sampleAtlasStyle),
    'mongodb://<redacted>@host-a.example.net:27017,host-b.example.net:27017/shop_one'
  );

  const cipher = encryptTenantUri(sampleAtlasStyle, TEST_ENC_KEY);
  assert.ok(cipher.startsWith('v1:'));
  assert.equal(cipher.includes('secret_placeholder'), false);
  assert.equal(decryptTenantUri(cipher, TEST_ENC_KEY), sampleAtlasStyle);

  assert.throws(
    () => decryptTenantUri(cipher, ALT_ENC_KEY),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_INVALID'
  );

  assert.throws(
    () => validateTenantMongoUri('mongodb://localhost:27017/admin'),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_INVALID'
  );
  assert.throws(
    () => validateTenantMongoUri('https://localhost:27017/garments'),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_INVALID'
  );
});

test('central registry strips encrypted URI on metadata reads and isolates raw ciphertext', async () => {
  const licenseA = new mongoose.Types.ObjectId();
  const licenseB = new mongoose.Types.ObjectId();

  const metaA = await registryService.registerTenant({
    tenant_id: 'alpha-garments',
    license_id: licenseA,
    shop_name: 'Alpha Garments Lahore',
    owner_email: 'alpha@example.test',
    mongodb_uri: tenantAUri,
    cloudinary_folder: 'garments/alpha-garments',
  });
  const metaB = await registryService.registerTenant({
    tenant_id: 'beta-garments',
    license_id: licenseB,
    shop_name: 'Beta Garments Karachi',
    owner_email: 'beta@example.test',
    mongodb_uri: tenantBUri,
    cloudinary_folder: 'garments/beta-garments',
  });

  assert.equal(metaA.has_dedicated_uri, true);
  assert.equal(Object.prototype.hasOwnProperty.call(metaA, 'encrypted_mongodb_uri'), false);
  assert.equal(metaB.cloudinary_folder, 'garments/beta-garments');

  const fetched = await registryService.getTenantMetadata('alpha-garments');
  assert.equal(fetched.shop_name, 'Alpha Garments Lahore');
  assert.equal(Object.prototype.hasOwnProperty.call(fetched, 'encrypted_mongodb_uri'), false);

  const RegistryModel = getTenantRegistryModel(centralConn);
  const rawRow = await RegistryModel.findOne({ tenant_id: 'alpha-garments' })
    .select('+encrypted_mongodb_uri')
    .lean();
  assert.ok(rawRow.encrypted_mongodb_uri.startsWith('v1:'));
  assert.equal(rawRow.encrypted_mongodb_uri.includes(tenantAUri), false);
});

test('enforces strict data isolation between Tenant A, Tenant B, and Central DB', async () => {
  enableMultiTenant(true);
  assert.equal(isMultiTenant(), true);

  await resolver.runInTenantUriScope(
    'alpha-garments',
    async () => {
      const db = currentDb();
      const conn = currentConnection();
      assert.equal(db.databaseName, 'garments_tenant_a');
      assert.equal(conn.name, 'garments_tenant_a');
      await db.collection('items').insertOne({
        name: 'Alpha Lawn 3Pc Kurta',
        sku: 'ALPHA-S-01',
        selling_price: 4200,
      });
    },
    { registryService }
  );

  // Tenant B must see zero docs from Tenant A
  const betaCountBefore = await resolver.runInTenantUriScope(
    'beta-garments',
    async () => {
      const db = currentDb();
      assert.equal(db.databaseName, 'garments_tenant_b');
      return db.collection('items').countDocuments();
    },
    { registryService }
  );
  assert.equal(betaCountBefore, 0);

  await resolver.runInTenantUriScope(
    'beta-garments',
    async () => {
      await currentDb().collection('items').insertOne({
        name: 'Beta Cotton Trousers',
        sku: 'BETA-M-02',
        selling_price: 1950,
      });
    },
    { registryService }
  );

  // Concurrent interleaved reads must stay isolated per tenant context
  const [alphaDocs, betaDocs] = await Promise.all([
    resolver.runInTenantUriScope(
      'alpha-garments',
      async () => {
        await new Promise((r) => setTimeout(r, 15));
        return currentDb().collection('items').find({}).toArray();
      },
      { registryService }
    ),
    resolver.runInTenantUriScope(
      'beta-garments',
      async () => {
        await new Promise((r) => setTimeout(r, 5));
        return currentDb().collection('items').find({}).toArray();
      },
      { registryService }
    ),
  ]);

  assert.equal(alphaDocs.length, 1);
  assert.equal(alphaDocs[0].sku, 'ALPHA-S-01');
  assert.equal(betaDocs.length, 1);
  assert.equal(betaDocs[0].sku, 'BETA-M-02');

  // Central DB must have zero tenant business items
  const centralItemsCount = await centralConn.db.collection('items').countDocuments();
  assert.equal(centralItemsCount, 0);
});

test('fails closed on missing, invalid, suspended, or unreachable tenant URIs without Central fallback', async () => {
  enableMultiTenant(true);

  assert.throws(() => currentDb(centralConn.db), /no shop in context/);

  await assert.rejects(
    () => resolver.resolveForTenant('unknown-shop', { registryService }),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_NOT_FOUND'
  );

  const RegistryModel = getTenantRegistryModel(centralConn);
  await RegistryModel.create({
    tenant_id: 'missing-uri-shop',
    shop_name: 'Missing URI Shop',
    status: 'active',
    db_mode: 'dedicated_uri',
    encrypted_mongodb_uri: '',
  });
  await assert.rejects(
    () => resolver.resolveForTenant('missing-uri-shop', { registryService }),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_MISSING'
  );

  await RegistryModel.create({
    tenant_id: 'corrupt-uri-shop',
    shop_name: 'Corrupt URI Shop',
    status: 'active',
    db_mode: 'dedicated_uri',
    encrypted_mongodb_uri: 'v1:tampered:ciphertext:payload',
  });
  await assert.rejects(
    () => resolver.resolveForTenant('corrupt-uri-shop', { registryService }),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_INVALID'
  );

  await RegistryModel.create({
    tenant_id: 'suspended-shop',
    shop_name: 'Suspended Shop',
    status: 'suspended',
    db_mode: 'dedicated_uri',
    encrypted_mongodb_uri: encryptTenantUri(tenantAUri, TEST_ENC_KEY),
  });
  await assert.rejects(
    () => resolver.resolveForTenant('suspended-shop', { registryService }),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_SUSPENDED'
  );

  const unreachableSecretUri =
    'mongodb://test_user:super_secret_pw@127.0.0.1:29999/unreachable_shop?serverSelectionTimeoutMS=300';
  await registryService.registerTenant({
    tenant_id: 'unreachable-shop',
    shop_name: 'Unreachable Shop',
    mongodb_uri: unreachableSecretUri,
  });

  const beforeStats = resolver.stats();
  let caughtErr = null;
  try {
    await resolver.runInTenantUriScope('unreachable-shop', async () => {}, { registryService });
  } catch (err) {
    caughtErr = err;
  }
  assert.ok(caughtErr instanceof TenantUriError);
  assert.equal(caughtErr.code, 'TENANT_CONNECTION_FAILED');
  assert.equal(caughtErr.message.includes('super_secret_pw'), false);
  assert.equal(resolver.stats().activeCount, beforeStats.activeCount);
});

test('bounds per-URI connections with LRU eviction and preserves legacy standalone behavior', async () => {
  const boundedResolver = new TenantUriResolver({
    maxConnections: 1,
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 600,
  });

  try {
    await boundedResolver.runInTenantUriScope(
      'alpha-garments',
      async () => {
        const docs = await currentDb().collection('items').find({}).toArray();
        assert.equal(docs.length, 1);
      },
      { registryService }
    );
    assert.equal(boundedResolver.stats().activeCount, 1);

    await boundedResolver.runInTenantUriScope(
      'beta-garments',
      async () => {
        const docs = await currentDb().collection('items').find({}).toArray();
        assert.equal(docs.length, 1);
      },
      { registryService }
    );
    assert.equal(boundedResolver.stats().activeCount, 1);

    // Re-resolving Tenant A cleanly reconnects after eviction
    await boundedResolver.runInTenantUriScope(
      'alpha-garments',
      async () => {
        const docs = await currentDb().collection('items').find({}).toArray();
        assert.equal(docs[0].sku, 'ALPHA-S-01');
      },
      { registryService }
    );
    assert.equal(boundedResolver.stats().activeCount, 1);
  } finally {
    await boundedResolver.closeAll();
  }

  // Legacy standalone mode & shared_legacy compatibility
  enableMultiTenant(false);
  assert.equal(currentDb(centralConn.db), centralConn.db);

  await registryService.registerTenant({
    tenant_id: 'legacy-local-shop',
    shop_name: 'Legacy Local Dev Shop',
    db_mode: 'shared_legacy',
  });
  await assert.rejects(
    () => resolver.resolveForTenant('legacy-local-shop', { registryService, strict: true }),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_REQUIRED'
  );
  const nonStrict = await resolver.resolveForTenant('legacy-local-shop', {
    registryService,
    strict: false,
  });
  assert.equal(nonStrict.mode, 'shared_legacy');
});

test('never evicts in-use entries, enforces concurrent in-flight cap, and fails closed at capacity', async () => {
  enableMultiTenant(true);
  const busyResolver = new TenantUriResolver({
    maxConnections: 1,
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 600,
  });

  try {
    let releaseAlphaGate;
    const alphaGate = new Promise((resolve) => {
      releaseAlphaGate = resolve;
    });
    let alphaEnteredResolve;
    const alphaEntered = new Promise((resolve) => {
      alphaEnteredResolve = resolve;
    });

    const alphaWork = busyResolver.runInTenantUriScope(
      'alpha-garments',
      async () => {
        alphaEnteredResolve();
        await alphaGate;
        const docs = await currentDb().collection('items').find({}).toArray();
        assert.equal(docs.length, 1);
        assert.equal(docs[0].sku, 'ALPHA-S-01');
      },
      { registryService }
    );

    await alphaEntered;

    // While Tenant A is actively in-use, Tenant B must fail closed (never evict A!)
    await assert.rejects(
      () => busyResolver.runInTenantUriScope('beta-garments', async () => {}, { registryService }),
      (err) =>
        err instanceof TenantUriError &&
        err.code === 'TENANT_POOL_AT_CAPACITY' &&
        err.statusCode === 503
    );

    releaseAlphaGate();
    await alphaWork;

    // Once Tenant A releases, idle eviction allows Tenant B to connect cleanly
    await busyResolver.runInTenantUriScope(
      'beta-garments',
      async () => {
        const docs = await currentDb().collection('items').find({}).toArray();
        assert.equal(docs[0].sku, 'BETA-M-02');
      },
      { registryService }
    );
  } finally {
    await busyResolver.closeAll();
  }

  // Simultaneous in-flight connects for distinct URIs must respect maxConnections: 1
  const flightResolver = new TenantUriResolver({
    maxConnections: 1,
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 600,
  });
  try {
    const results = await Promise.allSettled([
      flightResolver.getConnection(tenantAUri),
      flightResolver.getConnection(tenantBUri),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof TenantUriError);
    assert.equal(rejected[0].reason.code, 'TENANT_POOL_AT_CAPACITY');
    assert.equal(flightResolver.stats().activeCount, 1);
  } finally {
    await flightResolver.closeAll();
  }
});

test('prevents fingerprint aliasing and never returns stale connection after URI rotation', async () => {
  enableMultiTenant(true);

  await assert.rejects(
    () => resolver.getConnection(tenantBUri, fingerprintTenantUri(tenantAUri)),
    (err) => err instanceof TenantUriError && err.code === 'TENANT_URI_INVALID'
  );

  await registryService.registerTenant({
    tenant_id: 'rotatable-garments',
    shop_name: 'Rotatable Garments',
    mongodb_uri: tenantAUri,
  });

  const before = await resolver.runInTenantUriScope(
    'rotatable-garments',
    async () => {
      const db = currentDb();
      const docs = await db.collection('items').find({}).toArray();
      return { dbName: db.databaseName, sku: docs[0]?.sku };
    },
    { registryService }
  );
  assert.equal(before.dbName, 'garments_tenant_a');
  assert.equal(before.sku, 'ALPHA-S-01');

  // Rotate URI in central registry without calling evict() first
  const { previousFingerprint } = await registryService.updateTenantUri(
    'rotatable-garments',
    tenantBUri
  );

  const after = await resolver.runInTenantUriScope(
    'rotatable-garments',
    async () => {
      const db = currentDb();
      const docs = await db.collection('items').find({}).toArray();
      return { dbName: db.databaseName, sku: docs[0]?.sku };
    },
    { registryService }
  );
  assert.equal(after.dbName, 'garments_tenant_b');
  assert.equal(after.sku, 'BETA-M-02');

  const evictedOld = await resolver.evict(previousFingerprint);
  assert.equal(typeof evictedOld, 'boolean');
});
