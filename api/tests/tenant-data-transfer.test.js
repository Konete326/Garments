'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('../node_modules/express');
const jwt = require('../node_modules/jsonwebtoken');
const mongoose = require('../node_modules/mongoose');
const { MongoMemoryServer } = require('../node_modules/mongodb-memory-server');

const { TenantRegistryService } = require('../src/services/tenant-registry.service');
const { TenantUriResolver } = require('../src/db/tenant-uri-resolver');
const { createSuperadminTenantsRouter } = require('../src/routes/superadmin-tenants.routes');

const TEST_JWT_SECRET = 'tenant-data-transfer-jwt-secret';
const TEST_ENC_KEY = 'tenant-data-transfer-enc-key-32!';

let centralServer;
let legacyServer;
let emptyServer;
let tenantAServer;
let tenantBServer;

let centralUri;
let legacyUri;
let emptyUri;
let tenantAUri;
let tenantBUri;

let server;
let baseUrl;
let resolver;
let registryService;
let platformToken;
let storeAdminToken;
let tenantAId;
let tenantBId;

async function reqJson(method, path, token, body) {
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

  [centralServer, legacyServer, emptyServer, tenantAServer, tenantBServer] = await Promise.all([
    MongoMemoryServer.create({ instance: { dbName: 'central_transfer_test' } }),
    MongoMemoryServer.create({ instance: { dbName: 'legacy_source_test' } }),
    MongoMemoryServer.create({ instance: { dbName: 'empty_db_test' } }),
    MongoMemoryServer.create({ instance: { dbName: 'tenant_a_transfer_test' } }),
    MongoMemoryServer.create({ instance: { dbName: 'tenant_b_transfer_test' } }),
  ]);

  centralUri = `${centralServer.getUri().replace(/\/$/, '')}/central_transfer_test`;
  legacyUri = `${legacyServer.getUri().replace(/\/$/, '')}/legacy_source_test`;
  emptyUri = `${emptyServer.getUri().replace(/\/$/, '')}/empty_db_test`;
  tenantAUri = `${tenantAServer.getUri().replace(/\/$/, '')}/tenant_a_transfer_test`;
  tenantBUri = `${tenantBServer.getUri().replace(/\/$/, '')}/tenant_b_transfer_test`;

  await mongoose.connect(centralUri);
  const BaseModel = require('../src/models/base.model');
  BaseModel.database = mongoose.connection.db;

  // Seed legacy source DB with legacy categories, products, customers, and orders
  const legacyConn = await mongoose.createConnection(legacyUri).asPromise();
  const catId = new mongoose.Types.ObjectId();
  await legacyConn.db.collection('categories').insertOne({
    _id: catId,
    name: 'Unstitched Lawn',
  });
  await legacyConn.db.collection('products').insertOne({
    _id: new mongoose.Types.ObjectId(),
    name: 'Embroidered 3-Piece',
    sku: 'LWN-001',
    barcode: '896400010001',
    price: 5500,
    cost_price: 3800,
    stock: 25,
    category_id: catId,
    category_name: 'Unstitched Lawn',
    image_url: '/uploads/garments/lawn1.png',
  });
  await legacyConn.db.collection('customers').insertOne({
    _id: new mongoose.Types.ObjectId(),
    name: 'Ayesha Malik',
    phone: '0300-1122334',
    due_amount: 1200,
  });
  await legacyConn.db.collection('orders').insertOne({
    _id: new mongoose.Types.ObjectId(),
    order_number: 'ORD-1001',
    grand_total: 5500,
    payment_method: 'JazzCash',
    items: [{ name: 'Embroidered 3-Piece', qty: 1, price: 5500 }],
  });
  await legacyConn.close();

  const { ObjectId } = mongoose.Types;
  const licenseId = new ObjectId();
  const branchId = new ObjectId();
  const platformAdminId = new ObjectId();
  const storeAdminId = new ObjectId();

  await mongoose.connection.db.collection('branches').insertOne({
    _id: branchId,
    license: licenseId,
    branch_name: 'Central Test Branch',
    status: '1',
  });
  await mongoose.connection.db.collection('users').insertMany([
    {
      _id: platformAdminId,
      firstname: 'Platform',
      lastname: 'Admin',
      email: 'platform@transfer.test',
      role: 'admin',
      usertype: 'super_admin',
      is_platform_super_admin: true,
      activate: true,
      license: licenseId,
      branch_access: [{ branch_id: branchId }],
    },
    {
      _id: storeAdminId,
      firstname: 'Store',
      lastname: 'Admin',
      email: 'store@transfer.test',
      role: 'admin',
      usertype: 'super_admin',
      is_platform_super_admin: false,
      activate: true,
      license: licenseId,
      branch_access: [{ branch_id: branchId }],
    },
  ]);

  platformToken = jwt.sign({ id: String(platformAdminId) }, TEST_JWT_SECRET, { expiresIn: '1h' });
  storeAdminToken = jwt.sign({ id: String(storeAdminId) }, TEST_JWT_SECRET, { expiresIn: '1h' });

  registryService = new TenantRegistryService({
    connection: mongoose.connection,
    encryptionKey: TEST_ENC_KEY,
  });
  resolver = new TenantUriResolver({
    maxConnections: 10,
    maxPoolSize: 3,
    serverSelectionTimeoutMS: 2000,
  });

  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use('/api/superadmin/tenants', createSuperadminTenantsRouter({ registryService, resolver }));

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  // Create Tenant A and Tenant B
  const resA = await reqJson('POST', '/api/superadmin/tenants', platformToken, {
    shop_name: 'Tenant A Shop',
    owner_name: 'Owner A',
    owner_email: 'ownera@transfer.test',
    password: 'Password@123',
    mongodb_uri: tenantAUri,
  });
  assert.equal(resA.status, 201);
  tenantAId = resA.body.data.tenant_id;

  const resB = await reqJson('POST', '/api/superadmin/tenants', platformToken, {
    shop_name: 'Tenant B Shop',
    owner_name: 'Owner B',
    owner_email: 'ownerb@transfer.test',
    password: 'Password@123',
    mongodb_uri: tenantBUri,
  });
  assert.equal(resB.status, 201);
  tenantBId = resB.body.data.tenant_id;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (resolver) await resolver.closeAll().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  await Promise.all([
    centralServer?.stop(),
    legacyServer?.stop(),
    emptyServer?.stop(),
    tenantAServer?.stop(),
    tenantBServer?.stop(),
  ]);
});

test('1. test-uri distinguishes empty DB from populated legacy DB without writes', async () => {
  const emptyRes = await reqJson('POST', '/api/superadmin/tenants/test-uri', platformToken, {
    mongodb_uri: emptyUri,
  });
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.body.data.hasData, false);
  assert.equal(emptyRes.body.data.detectedSchema, 'empty');
  assert.equal(emptyRes.body.data.counts.total, 0);

  const legacyRes = await reqJson('POST', '/api/superadmin/tenants/test-uri', platformToken, {
    mongodb_uri: legacyUri,
  });
  assert.equal(legacyRes.status, 200);
  assert.equal(legacyRes.body.data.hasData, true);
  assert.equal(legacyRes.body.data.detectedSchema, 'legacy');
  assert.equal(legacyRes.body.data.counts.categories, 1);
  assert.equal(legacyRes.body.data.counts.products, 1);
  assert.equal(legacyRes.body.data.counts.customers, 1);
  assert.equal(legacyRes.body.data.counts.orders, 1);
  assert.equal(legacyRes.body.data.counts.total, 4);
});

test('2. URI dry-run previews exact counts; live import copies into Tenant A idempotently and leaves legacy DB untouched', async () => {
  const dryRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantAId}/import`,
    platformToken,
    {
      mode: 'uri',
      sourceUri: legacyUri,
      dryRun: true,
    }
  );
  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.body.data.dryRun, true);
  assert.equal(dryRes.body.data.totalToImport, 4);
  assert.equal(dryRes.body.data.willImport.categories, 1);
  assert.equal(dryRes.body.data.willImport.items, 1);
  assert.equal(dryRes.body.data.willImport.customers, 1);
  assert.equal(dryRes.body.data.willImport.sales, 1);

  const importRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantAId}/import`,
    platformToken,
    {
      mode: 'uri',
      sourceUri: legacyUri,
      dryRun: false,
    }
  );
  assert.equal(importRes.status, 200);
  assert.equal(importRes.body.data.dryRun, false);
  assert.equal(importRes.body.data.imported.total, 4);

  // Re-running import produces 0 duplicates
  const rerunRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantAId}/import`,
    platformToken,
    {
      mode: 'uri',
      sourceUri: legacyUri,
      dryRun: false,
    }
  );
  assert.equal(rerunRes.status, 200);
  assert.equal(rerunRes.body.data.imported.total, 0);
  assert.equal(rerunRes.body.data.skipped.total, 4);

  // Verify legacy source DB is 100% untouched
  const legacyConn = await mongoose.createConnection(legacyUri).asPromise();
  assert.equal(await legacyConn.db.collection('products').countDocuments({}), 1);
  assert.equal(await legacyConn.db.collection('orders').countDocuments({}), 1);
  await legacyConn.close();
});

test('3. Export from Tenant A produces elitedev-pos-bundle-v1 JSON (zero secrets) and imports cleanly into Tenant B', async () => {
  const expRes = await reqJson('GET', `/api/superadmin/tenants/${tenantAId}/export`, platformToken);
  assert.equal(expRes.status, 200);
  const bundle = expRes.body.data;
  assert.equal(bundle.format, 'elitedev-pos-bundle-v1');
  assert.equal(bundle.source_tenant_id, tenantAId);
  assert.equal(bundle.counts.total, 4);
  assert.equal(JSON.stringify(bundle).includes(tenantAUri), false);

  const impBRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantBId}/import`,
    platformToken,
    {
      mode: 'bundle',
      bundle,
      dryRun: false,
    }
  );
  assert.equal(impBRes.status, 200);
  assert.equal(impBRes.body.data.imported.total, 4);

  // Verify Tenant B DB has the imported items with Tenant B license_id
  const tenantBConn = await resolver.getConnection(tenantBUri);
  const tenantBMeta = await registryService.getTenantMetadata(tenantBId);
  const bItem = await tenantBConn.db.collection('items').findOne({ sku: 'LWN-001' });
  assert.ok(bItem);
  assert.equal(String(bItem.license), String(tenantBMeta.license_id));
  assert.equal(bItem.selling_price, 5500);
});

test('4. Non-super-admin (Store Admin) gets 403 on /export and /import', async () => {
  const expDenied = await reqJson(
    'GET',
    `/api/superadmin/tenants/${tenantAId}/export`,
    storeAdminToken
  );
  assert.equal(expDenied.status, 403);

  const impDenied = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantAId}/import`,
    storeAdminToken,
    {
      mode: 'uri',
      sourceUri: legacyUri,
      dryRun: true,
    }
  );
  assert.equal(impDenied.status, 403);
});

test('5. Unique indexes on categories.name and items.sku never throw E11000 during import, and /import/start + /import/progress/:jobId completes at 100%', async () => {
  const tenantBConn = await resolver.getConnection(tenantBUri);
  await tenantBConn.db.collection('categories').createIndex({ name: 1 }, { unique: true });
  await tenantBConn.db.collection('items').createIndex({ sku: 1 }, { unique: true });

  // Build a bundle with 30 items (one colliding SKU 'LWN-001', 29 new SKUs) + colliding category 'Unstitched Lawn'
  const extraItems = Array.from({ length: 29 }, (_, idx) => ({
    _id: `extra-item-${idx + 1}`,
    name: `Kurta Design ${idx + 1}`,
    sku: `KRT-${String(idx + 1).padStart(3, '0')}`,
    selling_price: 2500 + idx * 50,
    qty: 10,
  }));
  const bundleWithDups = {
    format: 'elitedev-pos-bundle-v1',
    exported_at: new Date().toISOString(),
    source_tenant_id: 'dup-test-src',
    shop_name: 'Dup Test',
    data: {
      categories: [{ _id: 'cat-dup-1', name: 'Unstitched Lawn' }],
      items: [
        {
          _id: 'item-dup-1',
          name: 'Duplicate SKU Item',
          sku: 'LWN-001',
          selling_price: 5500,
          qty: 5,
        },
        ...extraItems,
      ],
      customers: [],
      suppliers: [],
      sales: [],
      expenses: [],
      payment_fields: [],
    },
  };

  const startRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantBId}/import/start`,
    platformToken,
    { mode: 'bundle', bundle: bundleWithDups }
  );
  assert.equal(startRes.status, 200);
  const { jobId, total } = startRes.body.data;
  assert.ok(jobId);
  assert.equal(total, 29);

  let progress = null;
  for (let i = 0; i < 40; i += 1) {
    const progRes = await reqJson(
      'GET',
      `/api/superadmin/tenants/${tenantBId}/import/progress/${jobId}`,
      platformToken
    );
    assert.equal(progRes.status, 200);
    progress = progRes.body.data;
    if (progress.status === 'completed' || progress.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 40));
  }

  assert.equal(progress.status, 'completed');
  assert.equal(progress.percent, 100);
  assert.equal(progress.processed, 29);
  assert.equal(progress.total, 29);
  assert.equal(progress.imported.items, 29);
  assert.equal(progress.skipped.categories, 1);
  assert.equal(progress.skipped.items, 1);
});

test('6. Dedicated-connection modelFor() works with isMultiTenant()=false and backfill repairs pre-imported items/categories/sales', async () => {
  const { enableMultiTenant, isMultiTenant, runWithTenant } = require('../src/db/tenant-context');
  const Branch = require('../src/models/branch.model');
  const ItemRepository = require('../src/repositories/item.repository');

  enableMultiTenant(false);
  assert.equal(isMultiTenant(), false);

  const tenantAConn = await resolver.getConnection(tenantAUri);
  const tenantAMeta = await registryService.getTenantMetadata(tenantAId);
  const mainBranch = await tenantAConn.db
    .collection('branches')
    .findOne({ license: new mongoose.Types.ObjectId(tenantAMeta.license_id) });
  assert.ok(mainBranch);

  // Verify canonical Posnic fields on imported items, categories, and sales in Tenant A
  const importedItem = await tenantAConn.db.collection('items').findOne({ sku: 'LWN-001' });
  assert.equal(importedItem.available_quantity, 25);
  assert.equal(importedItem.selling_price, 5500);
  assert.equal(importedItem.itemid, 'LWN-001');
  assert.equal(importedItem.barcode_id, '896400010001');

  const importedCat = await tenantAConn.db
    .collection('categories')
    .findOne({ name: 'Unstitched Lawn' });
  assert.equal(importedCat.is_active, true);
  assert.equal(importedCat.del_status, 0);

  const importedSale = await tenantAConn.db
    .collection('sales')
    .findOne({ invoice_number: 'ORD-1001' });
  assert.equal(importedSale.sale_process, 'Add');
  assert.equal(importedSale.sales_total, 5500);

  // Corrupt/strip canonical fields on pre-imported item to simulate older import, then re-import to verify backfill
  await tenantAConn.db
    .collection('items')
    .updateOne(
      { _id: importedItem._id },
      { $unset: { available_quantity: '', itemid: '', barcode_id: '' } }
    );
  const repairRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantAId}/import`,
    platformToken,
    {
      mode: 'uri',
      sourceUri: legacyUri,
      dryRun: false,
    }
  );
  assert.equal(repairRes.status, 200);
  const repairedItem = await tenantAConn.db.collection('items').findOne({ _id: importedItem._id });
  assert.equal(repairedItem.available_quantity, 25);
  assert.equal(repairedItem.itemid, 'LWN-001');
  assert.equal(repairedItem.barcode_id, '896400010001');

  // Verify Branch.findOne & ItemRepository.findPage resolve to Tenant A's dedicated DB even when isMultiTenant() === false
  await runWithTenant(
    {
      db: tenantAConn.db,
      connection: tenantAConn,
      tenantDb: tenantAConn.name,
      tenantId: tenantAId,
    },
    async () => {
      const branchDoc = await Branch.findOne({ _id: mainBranch._id }).lean();
      assert.ok(branchDoc);
      assert.equal(String(branchDoc._id), String(mainBranch._id));

      const itemRepo = new ItemRepository();
      const page = await itemRepo.findPage({
        branchId: mainBranch._id,
        licenseId: tenantAMeta.license_id,
        filters: {},
        page: 1,
        limit: 10,
      });
      const rows = page.items || page.list || page.docs || [];
      assert.ok(rows.length >= 1);
      assert.equal(rows[0].itemid, 'LWN-001');
      assert.equal(rows[0].available_quantity, 25);
      assert.equal(rows[0].selling_price, 5500);
    }
  );
});

test('7. In-place legacy categories without license/branch_id get stamped + sales Rs 0 / item_quantity backfill repairs', async () => {
  const { runWithTenant } = require('../src/db/tenant-context');
  const Category = require('../src/models/category.model');

  const tenantAConn = await resolver.getConnection(tenantAUri);
  const tenantAMeta = await registryService.getTenantMetadata(tenantAId);
  const licenseOid = new mongoose.Types.ObjectId(tenantAMeta.license_id);
  const mainBranch = await tenantAConn.db.collection('branches').findOne({ license: licenseOid });
  assert.ok(mainBranch);

  // Insert an un-scoped in-place legacy category (no license, no branch_id) + matching product
  const inPlaceCatId = new mongoose.Types.ObjectId();
  await tenantAConn.db.collection('categories').insertOne({
    _id: inPlaceCatId,
    name: 'Winter Shawls',
  });
  await tenantAConn.db.collection('products').insertOne({
    _id: new mongoose.Types.ObjectId(),
    name: 'Pashmina Shawl',
    sku: 'SHW-001',
    price: 4200,
    stock: 12,
    category_id: inPlaceCatId,
  });

  // Insert a pre-imported sale with sales_total: 0, sales_sub_total: 500, and line item without item_quantity
  const brokenSaleId = new mongoose.Types.ObjectId();
  await tenantAConn.db.collection('sales').insertOne({
    _id: brokenSaleId,
    license: licenseOid,
    branch_id: mainBranch._id,
    invoice_number: 'INP-500',
    legacy_source_id: 'legacy-order-500',
    sales_total: 0,
    sales_sub_total: 500,
    items: [{ name: 'Pashmina Shawl', price: 500, qty: 2 }],
  });
  await tenantAConn.db.collection('orders').insertOne({
    _id: new mongoose.Types.ObjectId(),
    legacy_source_id: 'legacy-order-500',
    order_number: 'INP-500',
    subtotal: 500,
    items: [{ name: 'Pashmina Shawl', price: 250, quantity: 2 }],
  });

  // Run in-place import (mode: 'uri', no sourceUri)
  const inPlaceRes = await reqJson(
    'POST',
    `/api/superadmin/tenants/${tenantAId}/import`,
    platformToken,
    {
      mode: 'uri',
      dryRun: false,
    }
  );
  assert.equal(inPlaceRes.status, 200);

  // 1) In-place legacy category was stamped and is visible via Mongoose Category.find()
  await runWithTenant(
    {
      db: tenantAConn.db,
      connection: tenantAConn,
      tenantDb: tenantAConn.name,
      tenantId: tenantAId,
    },
    async () => {
      const cats = await Category.find({ license: licenseOid, del_status: 0 }).lean();
      const shawlCat = cats.find((c) => c.name === 'Winter Shawls');
      assert.ok(shawlCat);
      assert.equal(String(shawlCat.license), String(licenseOid));
      assert.equal(String(shawlCat.branch_id), String(mainBranch._id));
    }
  );

  // 2) Imported item from products got category_name populated from stamped category
  const shawlItem = await tenantAConn.db.collection('items').findOne({ sku: 'SHW-001' });
  assert.ok(shawlItem);
  assert.equal(shawlItem.category_name, 'Winter Shawls');

  // 3) Broken pre-imported sale had sales_total and items[].item_quantity repaired
  const repairedSale = await tenantAConn.db.collection('sales').findOne({ _id: brokenSaleId });
  assert.equal(repairedSale.sales_total, 500);
  assert.equal(repairedSale.number_of_items, 2);
  assert.equal(repairedSale.items[0].item_quantity, 2);
});
