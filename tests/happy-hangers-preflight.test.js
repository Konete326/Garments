'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { ObjectId, EJSON } = require('../api/node_modules/mongodb').BSON
  ? {
      ObjectId: require('../api/node_modules/mongodb').ObjectId,
      EJSON: require('../api/node_modules/mongodb').BSON.EJSON,
    }
  : require('../api/node_modules/mongodb');
const { MongoClient } = require('../api/node_modules/mongodb');
const { MongoMemoryServer } = require('../api/node_modules/mongodb-memory-server');

const {
  HappyHangersPreflightError,
  runHappyHangersPreflight,
} = require('../api/src/compatibility/happy-hangers-preflight');

let mongoServer;
let client;
let db;

const COLLECTIONS = ['users', 'categories', 'products', 'orders', 'returns', 'notifications'];

async function snapshotDb(targetDb) {
  const dump = {};
  for (const name of COLLECTIONS) {
    const docs = await targetDb.collection(name).find({}).sort({ _id: 1 }).toArray();
    dump[name] = EJSON.serialize(docs, { relaxed: false });
  }
  return crypto.createHash('sha256').update(JSON.stringify(dump)).digest('hex');
}

test.before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { dbName: 'hh_preflight_fixture' } });
  const uri = `${mongoServer.getUri().replace(/\/$/, '')}/hh_preflight_fixture`;
  client = new MongoClient(uri);
  await client.connect();
  db = client.db('hh_preflight_fixture');
});

test.beforeEach(async () => {
  for (const name of COLLECTIONS) {
    await db.collection(name).deleteMany({});
  }
});

test.after(async () => {
  if (client) await client.close().catch(() => {});
  if (mongoServer) await mongoServer.stop();
});

test('isolates two old Happy Hangers customers with overlapping SKU/barcode/category keys and performs zero writes', async () => {
  const adminAId = new ObjectId();
  const empAId = new ObjectId();
  const adminBId = new ObjectId();
  const empBId = new ObjectId();

  const catAMainId = new ObjectId();
  const catASubId = new ObjectId();
  const catBMainId = new ObjectId();

  const prodA1Id = new ObjectId();
  const prodA2InactiveId = new ObjectId();
  const prodB1Id = new ObjectId();

  const orderA1Id = new ObjectId();
  const orderA2Id = new ObjectId();
  const orderB1Id = new ObjectId();

  const returnA1Id = new ObjectId();
  const returnB1Id = new ObjectId();

  const notifA1Id = new ObjectId();
  const notifB1Id = new ObjectId();

  await db.collection('users').insertMany([
    {
      _id: adminAId,
      name: 'Ayesha Store Owner',
      email: 'ayesha-owner@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordA',
      role: 'admin',
      permissions: [],
      dataVisibility: 'all',
      adminId: null,
      brandName: 'Ayesha Couture',
      brandLogo: 'https://res.cloudinary.com/demo/image/upload/v1/ayesha-logo.png',
      phoneNumber: '+92 300 1111111',
      websiteUrl: 'ayesha-couture.example.pk',
    },
    {
      _id: empAId,
      name: 'Bilal Cashier',
      email: 'bilal-cashier@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordEmpA',
      role: 'employee',
      permissions: ['pos', 'orders'],
      dataVisibility: 'own',
      adminId: adminAId,
      brandName: 'Ayesha Couture',
    },
    {
      _id: adminBId,
      name: 'Zainab Boutique Owner',
      email: 'zainab-owner@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordB',
      role: 'admin',
      permissions: [],
      dataVisibility: 'all',
      adminId: null,
      brandName: 'Zainab Apparels',
      brandLogo: 'https://res.cloudinary.com/demo/image/upload/v1/zainab-logo.png',
      phoneNumber: '+92 321 2222222',
      websiteUrl: 'zainab-apparels.example.pk',
    },
    {
      _id: empBId,
      name: 'Saad Cashier',
      email: 'saad-cashier@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordEmpB',
      role: 'employee',
      permissions: ['pos'],
      dataVisibility: 'all',
      adminId: adminBId,
      brandName: 'Zainab Apparels',
    },
  ]);

  // Overlapping category name "Kurtas" across customer A and customer B
  await db.collection('categories').insertMany([
    {
      _id: catAMainId,
      name: 'Kurtas',
      parent: null,
      image: 'https://res.cloudinary.com/demo/image/upload/v1/cat-kurtas-a.png',
      isActive: true,
      adminId: adminAId,
    },
    {
      _id: catASubId,
      name: 'Printed Lawn Kurtas',
      parent: catAMainId,
      image: null,
      isActive: true,
      adminId: adminAId,
    },
    {
      _id: catBMainId,
      name: 'Kurtas',
      parent: null,
      image: 'https://cdn.example.com/zainab-kurtas.jpg',
      isActive: true,
      adminId: adminBId,
    },
  ]);

  // Overlapping SKU/barcode ("HH-KURTA-01" / "8960001112223") across customer A and B
  await db.collection('products').insertMany([
    {
      _id: prodA1Id,
      name: 'Ayesha Embroidered Kurta',
      sku: 'HH-KURTA-01',
      barcode: '8960001112223',
      category: catAMainId,
      subCategory: catASubId,
      price: 3500,
      costPrice: 2100,
      stock: 4,
      minStockLevel: 5,
      images: ['https://res.cloudinary.com/demo/image/upload/v1/a1.jpg'],
      isActive: true,
      onSale: true,
      discountPrice: 3150,
      adminId: adminAId,
    },
    {
      _id: prodA2InactiveId,
      name: 'Ayesha Winter Shawl Old',
      sku: 'HH-SHAWL-99',
      barcode: null,
      category: catAMainId,
      subCategory: null,
      price: 5200,
      costPrice: 3400,
      stock: 0,
      minStockLevel: 3,
      images: ['https://res.cloudinary.com/demo/image/upload/v1/a2.jpg'],
      isActive: false,
      onSale: false,
      discountPrice: 0,
      adminId: adminAId,
    },
    {
      _id: prodB1Id,
      name: 'Zainab Classic Kurta',
      sku: 'HH-KURTA-01',
      barcode: '8960001112223',
      category: catBMainId,
      subCategory: null,
      price: 4100,
      costPrice: 2600,
      stock: 18,
      minStockLevel: 5,
      images: ['https://res.cloudinary.com/demo/image/upload/v1/b1.jpg'],
      isActive: true,
      onSale: false,
      discountPrice: 0,
      adminId: adminBId,
    },
  ]);

  await db.collection('orders').insertMany([
    {
      _id: orderA1Id,
      invoiceNo: 'INV-261215-AA01',
      items: [
        {
          product: prodA1Id,
          name: 'Ayesha Embroidered Kurta',
          sku: 'HH-KURTA-01',
          price: 3500,
          qty: 2,
          returnedQty: 1,
        },
      ],
      subtotal: 7000,
      tax: 0,
      discount: 0,
      grandTotal: 7000,
      status: 'Partially Returned',
      paymentMethod: 'Cash',
      amountRendered: 7000,
      changeReturned: 0,
      cashier: empAId,
    },
    {
      _id: orderA2Id,
      invoiceNo: 'INV-261215-AA02',
      items: [
        {
          product: prodA2InactiveId,
          name: 'Ayesha Winter Shawl Old',
          sku: 'HH-SHAWL-99',
          price: 5200,
          qty: 1,
          returnedQty: 0,
        },
      ],
      subtotal: 5200,
      tax: 0,
      discount: 0,
      grandTotal: 5200,
      status: 'Completed',
      paymentMethod: 'Card',
      cashier: adminAId,
    },
    {
      _id: orderB1Id,
      invoiceNo: 'INV-261215-BB01',
      items: [
        {
          product: prodB1Id,
          name: 'Zainab Classic Kurta',
          sku: 'HH-KURTA-01',
          price: 4100,
          qty: 3,
          returnedQty: 0,
        },
      ],
      subtotal: 12300,
      tax: 0,
      discount: 0,
      grandTotal: 12300,
      status: 'Completed',
      paymentMethod: 'Cash',
      cashier: empBId,
    },
  ]);

  await db.collection('returns').insertMany([
    {
      _id: returnA1Id,
      order: orderA1Id,
      items: [
        {
          product: prodA1Id,
          name: 'Ayesha Embroidered Kurta',
          qty: 1,
          price: 3500,
          subtotal: 3500,
        },
      ],
      refundAmount: 3500,
      reason: 'Size exchange',
      processedBy: empAId,
    },
    {
      _id: returnB1Id,
      order: orderB1Id,
      items: [
        {
          product: prodB1Id,
          name: 'Zainab Classic Kurta',
          qty: 1,
          price: 4100,
          subtotal: 4100,
        },
      ],
      refundAmount: 4100,
      reason: 'Customer changed color',
      processedBy: adminBId,
    },
  ]);

  await db.collection('notifications').insertMany([
    {
      _id: notifA1Id,
      type: 'low-stock',
      title: 'Low Stock Alert',
      message: 'Stock dropped below threshold.',
      product: prodA1Id,
      isRead: false,
      adminId: adminAId,
    },
    {
      _id: notifB1Id,
      type: 'system',
      title: 'System Ready',
      message: 'Store initialized.',
      product: prodB1Id,
      isRead: true,
      adminId: adminBId,
    },
  ]);

  const beforeHash = await snapshotDb(db);

  const reportA = await runHappyHangersPreflight({ db, adminId: adminAId });
  const reportB = await runHappyHangersPreflight({ db, adminId: adminBId });

  const afterHash = await snapshotDb(db);
  assert.equal(afterHash, beforeHash, 'Source database must remain byte-for-byte unmodified');

  // Verify Report A counts & zero cross-customer leakage
  assert.equal(reportA.readOnly, true);
  assert.equal(reportA.summary.readyForMigration, true);
  assert.equal(reportA.summary.blockers, 0);
  assert.equal(reportA.summary.warnings, 0);

  assert.deepEqual(reportA.counts.users, {
    total: 2,
    admins: 1,
    employees: 1,
    dataVisibilityAll: 0,
    dataVisibilityOwn: 1,
  });
  assert.equal(reportA.counts.categories.total, 2);
  assert.equal(reportA.counts.categories.main, 1);
  assert.equal(reportA.counts.categories.sub, 1);
  assert.equal(reportA.counts.products.total, 2);
  assert.equal(reportA.counts.products.active, 1);
  assert.equal(reportA.counts.products.inactive, 1);
  assert.equal(reportA.counts.orders.total, 2);
  assert.equal(reportA.counts.returns.total, 1);
  assert.equal(reportA.counts.notifications.total, 1);
  assert.equal(reportA.counts.notifications.unread, 1);

  assert.deepEqual(reportA.preservationPlan.historicalLinks, {
    categoryHierarchyEdges: 1,
    productCategoryLinks: 2,
    productSubCategoryLinks: 1,
    orderCashierLinks: 2,
    orderProductItemLinks: 2,
    returnOrderLinks: 1,
    returnProcessorLinks: 1,
    notificationProductLinks: 1,
  });
  assert.equal(reportA.preservationPlan.identifiers.softDeletedProductsPreserved, 1);
  assert.equal(reportA.preservationPlan.imageReferences.cloudinaryRefCount, 4); // brandLogo + cat + 2 products
  assert.equal(reportA.preservationPlan.imageReferences.externalRefCount, 0);

  // Redaction guarantee: report must not leak raw PII/passwords/product titles
  const reportAJson = JSON.stringify(reportA);
  for (const sensitive of [
    'ayesha-owner@hh-fixture.test',
    'zainab-owner@hh-fixture.test',
    'fakehashedpassword',
    '+92 300 1111111',
    'Ayesha Embroidered Kurta',
    'Zainab Classic Kurta',
    'ayesha-logo.png',
  ]) {
    assert.equal(reportAJson.includes(sensitive), false, `Report leaked sensitive string: ${sensitive}`);
  }

  // Verify Report B has its own exact counts and saw external image URL on its own category
  assert.equal(reportB.summary.readyForMigration, true);
  assert.equal(reportB.counts.users.total, 2);
  assert.equal(reportB.counts.categories.total, 1);
  assert.equal(reportB.counts.products.total, 1);
  assert.equal(reportB.counts.orders.total, 1);
  assert.equal(reportB.counts.returns.total, 1);
  assert.equal(reportB.counts.notifications.total, 1);
  assert.equal(reportB.preservationPlan.imageReferences.cloudinaryRefCount, 2);
  assert.equal(reportB.preservationPlan.imageReferences.externalRefCount, 1);
});

test('detects missing/ambiguous ownership, key collisions, incompatible schemas, and dangling references', async () => {
  const adminCId = new ObjectId();
  const rogueUserId = new ObjectId();
  const missingCatId = new ObjectId();
  const missingProdId = new ObjectId();
  const missingOrderId = new ObjectId();

  const catCId = new ObjectId();
  const catBadParentId = new ObjectId();
  const prodValidId = new ObjectId();
  const orderValidId = new ObjectId();

  await db.collection('users').insertMany([
    {
      _id: adminCId,
      name: 'Anomaly Owner',
      email: 'anomaly@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordC',
      role: 'admin',
      adminId: null,
    },
    {
      _id: new ObjectId(),
      name: 'Wrong Role Employee',
      email: 'anomaly@hh-fixture.test', // duplicate email
      password: '$2b$12$fakehashedpasswordC2',
      role: 'admin', // ambiguous ownership under adminCId
      dataVisibility: 'invalid-vis', // incompatible schema
      adminId: adminCId,
    },
    {
      _id: new ObjectId(),
      name: 'Orphan Employee',
      email: 'orphan-emp@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordOrph',
      role: 'employee',
      adminId: null, // missing ownership in source DB
    },
    {
      _id: rogueUserId,
      name: 'Other Admin User',
      email: 'rogue@hh-fixture.test',
      password: '$2b$12$fakehashedpasswordRogue',
      role: 'admin',
      adminId: null,
    },
  ]);

  await db.collection('categories').insertMany([
    { _id: catCId, name: 'Shawls', parent: null, adminId: adminCId },
    { _id: catBadParentId, name: 'Shawls', parent: missingCatId, adminId: adminCId }, // dup name + dangling parent
    { _id: new ObjectId(), name: 'Orphan Category', parent: null, adminId: null }, // missing ownership
  ]);

  await db.collection('products').insertMany([
    {
      _id: prodValidId,
      name: 'Silk Dupatta',
      sku: 'DUP-01',
      barcode: '8965550001112',
      category: catCId,
      subCategory: missingCatId, // dangling subCategory
      price: 1500,
      costPrice: 900,
      stock: 10,
      adminId: adminCId,
    },
    {
      _id: new ObjectId(),
      name: 'Broken Price Product',
      sku: 'DUP-01', // duplicate SKU + collision against targetExistingKeys
      barcode: '8965550001112', // duplicate barcode
      category: missingCatId, // dangling category
      price: -100, // incompatible schema
      costPrice: 500,
      stock: 'NaN-stock', // incompatible schema
      adminId: adminCId,
    },
    {
      _id: new ObjectId(),
      name: 'Orphan Product',
      sku: 'ORPH-1',
      category: catCId,
      price: 100,
      costPrice: 50,
      stock: 1,
      adminId: null,
    },
  ]);

  await db.collection('orders').insertMany([
    {
      _id: orderValidId,
      invoiceNo: 'INV-DUP-01',
      items: [{ product: missingProdId, name: 'Deleted Garment', price: 1200, qty: 1 }],
      grandTotal: 1200,
      paymentMethod: 'Cash',
      status: 'Completed',
      cashier: adminCId,
    },
    {
      _id: new ObjectId(),
      invoiceNo: 'INV-DUP-01', // duplicate invoice
      items: [], // empty items (schema issue)
      grandTotal: -50, // negative grandTotal
      paymentMethod: 'Crypto', // invalid paymentMethod
      cashier: adminCId,
    },
    {
      _id: new ObjectId(),
      invoiceNo: 'INV-ORPHAN',
      items: [{ product: prodValidId, name: 'Silk Dupatta', price: 1500, qty: 1 }],
      grandTotal: 1500,
      paymentMethod: 'Cash',
      cashier: null,
    },
  ]);

  await db.collection('returns').insertMany([
    {
      _id: new ObjectId(),
      order: missingOrderId, // dangling return order
      items: [{ product: missingProdId, name: 'Ghost Product', qty: 1, price: 500, subtotal: 500 }],
      refundAmount: 500,
      processedBy: adminCId,
    },
    {
      _id: new ObjectId(),
      order: orderValidId, // tenant order processed by non-tenant user (ambiguous ownership)
      items: [{ product: prodValidId, name: 'Silk Dupatta', qty: 1, price: 1500, subtotal: 1500 }],
      refundAmount: 1500,
      processedBy: rogueUserId,
    },
  ]);

  await db.collection('notifications').insertMany([
    {
      _id: new ObjectId(),
      type: 'low-stock',
      title: 'Dangling Alert',
      message: 'Product missing.',
      product: missingProdId,
      isRead: false,
      adminId: adminCId,
    },
  ]);

  const beforeHash = await snapshotDb(db);
  const report = await runHappyHangersPreflight({
    db,
    adminId: adminCId,
    targetExistingKeys: {
      skus: ['DUP-01'],
    },
  });
  const afterHash = await snapshotDb(db);

  assert.equal(afterHash, beforeHash);
  assert.equal(report.summary.readyForMigration, false);
  assert.ok(report.summary.blockers > 0);
  assert.ok(report.summary.warnings > 0);

  const codes = new Set(report.findings.map((f) => f.code));
  for (const expectedCode of [
    'MISSING_OWNERSHIP',
    'AMBIGUOUS_OWNERSHIP',
    'DUPLICATE_USER_EMAIL',
    'DUPLICATE_CATEGORY_NAME',
    'DUPLICATE_PRODUCT_SKU',
    'DUPLICATE_PRODUCT_BARCODE',
    'DUPLICATE_INVOICE_NO',
    'INCOMPATIBLE_SCHEMA',
    'DANGLING_CATEGORY_PARENT',
    'DANGLING_PRODUCT_CATEGORY',
    'DANGLING_PRODUCT_SUBCATEGORY',
    'DANGLING_ORDER_PRODUCT',
    'DANGLING_RETURN_ORDER',
    'DANGLING_RETURN_PRODUCT',
    'DANGLING_NOTIFICATION_PRODUCT',
  ]) {
    assert.ok(codes.has(expectedCode), `Expected finding code ${expectedCode}`);
  }
});

test('fails closed on missing DB handle, invalid adminId, unknown admin, or non-admin user', async () => {
  await assert.rejects(
    () => runHappyHangersPreflight({ adminId: new ObjectId().toHexString() }),
    (err) => err instanceof HappyHangersPreflightError && err.code === 'SOURCE_DB_REQUIRED'
  );

  await assert.rejects(
    () => runHappyHangersPreflight({ db, adminId: 'not-an-object-id' }),
    (err) => err instanceof HappyHangersPreflightError && err.code === 'INVALID_ADMIN_ID'
  );

  await assert.rejects(
    () => runHappyHangersPreflight({ db, adminId: new ObjectId().toHexString() }),
    (err) => err instanceof HappyHangersPreflightError && err.code === 'ADMIN_NOT_FOUND'
  );

  const empId = new ObjectId();
  await db.collection('users').insertOne({
    _id: empId,
    name: 'Employee Account',
    email: 'emp-only@hh-fixture.test',
    role: 'employee',
    adminId: new ObjectId(),
  });

  await assert.rejects(
    () => runHappyHangersPreflight({ db, adminId: empId }),
    (err) => err instanceof HappyHangersPreflightError && err.code === 'AMBIGUOUS_ADMIN_ROLE'
  );
});

test('detects deleted-cashier orders and deleted-processor returns per tenant without leaking unrelated tenant gaps', async () => {
  const adminAId = new ObjectId();
  const adminBId = new ObjectId();
  const deletedEmpAId = new ObjectId(); // valid ObjectId, no longer present in users
  const deletedEmpBId = new ObjectId(); // valid ObjectId, no longer present in users

  const catAId = new ObjectId();
  const catBId = new ObjectId();
  const prodAId = new ObjectId();
  const prodBId = new ObjectId();
  const activeOrderAId = new ObjectId();
  const activeOrderBId = new ObjectId();
  const deletedCashierOrderAId = new ObjectId();
  const deletedCashierOrderBId = new ObjectId();
  const deletedProcReturnAId = new ObjectId();
  const deletedProcReturnBId = new ObjectId();

  // Case 1: Clean Admin A + unrelated Admin B having deleted-cashier order & deleted-processor return
  await db.collection('users').insertMany([
    {
      _id: adminAId,
      name: 'Clean Admin A',
      email: 'clean-a@hh-fixture.test',
      password: '$2b$12$fakehashedCleanA',
      role: 'admin',
      adminId: null,
    },
    {
      _id: adminBId,
      name: 'Admin B With Deleted Staff',
      email: 'dirty-b@hh-fixture.test',
      password: '$2b$12$fakehashedDirtyB',
      role: 'admin',
      adminId: null,
    },
  ]);

  await db.collection('categories').insertMany([
    { _id: catAId, name: 'Kurtas', parent: null, adminId: adminAId },
    { _id: catBId, name: 'Trousers', parent: null, adminId: adminBId },
  ]);

  await db.collection('products').insertMany([
    {
      _id: prodAId,
      name: 'Admin A Clean Kurta',
      sku: 'CLEAN-A-01',
      category: catAId,
      price: 2500,
      costPrice: 1500,
      stock: 10,
      adminId: adminAId,
    },
    {
      _id: prodBId,
      name: 'Admin B Trouser',
      sku: 'DIRTY-B-01',
      category: catBId,
      price: 1800,
      costPrice: 1000,
      stock: 12,
      adminId: adminBId,
    },
  ]);

  await db.collection('orders').insertMany([
    {
      _id: activeOrderAId,
      invoiceNo: 'INV-A-OK-1',
      items: [{ product: prodAId, name: 'Admin A Clean Kurta', price: 2500, qty: 1 }],
      grandTotal: 2500,
      paymentMethod: 'Cash',
      status: 'Completed',
      cashier: adminAId,
    },
    {
      _id: activeOrderBId,
      invoiceNo: 'INV-B-OK-1',
      items: [{ product: prodBId, name: 'Admin B Trouser', price: 1800, qty: 2 }],
      grandTotal: 3600,
      paymentMethod: 'Cash',
      status: 'Partially Returned',
      cashier: adminBId,
    },
    {
      _id: deletedCashierOrderBId,
      invoiceNo: 'INV-B-DEL-2',
      items: [{ product: prodBId, name: 'Admin B Trouser', price: 1800, qty: 1 }],
      grandTotal: 1800,
      paymentMethod: 'Card',
      status: 'Completed',
      cashier: deletedEmpBId, // deleted employee ObjectId (non-null!) referencing Admin B product
    },
  ]);

  await db.collection('returns').insertMany([
    {
      _id: deletedProcReturnBId,
      order: activeOrderBId, // Admin B order
      items: [{ product: prodBId, name: 'Admin B Trouser', qty: 1, price: 1800, subtotal: 1800 }],
      refundAmount: 1800,
      processedBy: deletedEmpBId, // deleted employee ObjectId (non-null!)
    },
  ]);

  const snap1 = await snapshotDb(db);
  const cleanAReport = await runHappyHangersPreflight({ db, adminId: adminAId });
  const dirtyBReport = await runHappyHangersPreflight({ db, adminId: adminBId });
  assert.equal(await snapshotDb(db), snap1);

  // Admin A must stay completely clean & unblocked despite Admin B having deleted-actor records
  assert.equal(cleanAReport.summary.readyForMigration, true);
  assert.equal(cleanAReport.summary.blockers, 0);
  assert.equal(cleanAReport.counts.orders.total, 1);
  assert.equal(cleanAReport.counts.returns.total, 0);
  assert.equal(cleanAReport.findings.some((f) => f.code === 'DELETED_CASHIER_ORDER'), false);
  assert.equal(cleanAReport.findings.some((f) => f.code === 'DELETED_PROCESSOR_RETURN'), false);
  // Global count-only reconciliation reflects source-wide dangling actors strictly separate from tenant counts
  assert.equal(cleanAReport.sourceWideUnassignable.ordersWithDeletedCashier, 1);
  assert.equal(cleanAReport.sourceWideUnassignable.returnsWithDeletedProcessor, 1);
  assert.equal(JSON.stringify(cleanAReport).includes('Admin B Trouser'), false);
  assert.equal(JSON.stringify(cleanAReport).includes('INV-B-DEL-2'), false);

  // Admin B MUST detect both its deleted-cashier order and deleted-processor return as blockers
  assert.equal(dirtyBReport.summary.readyForMigration, false);
  assert.equal(dirtyBReport.counts.orders.total, 1); // never inferred ownership into confirmed orders
  assert.equal(dirtyBReport.counts.returns.total, 0); // never inferred ownership into confirmed returns
  const delCashierB = dirtyBReport.findings.find((f) => f.code === 'DELETED_CASHIER_ORDER');
  const delProcB = dirtyBReport.findings.find((f) => f.code === 'DELETED_PROCESSOR_RETURN');
  assert.equal(delCashierB?.severity, 'blocker');
  assert.equal(delCashierB?.count, 1);
  assert.equal(delProcB?.severity, 'blocker');
  assert.equal(delProcB?.count, 1);

  // Case 2: Add deleted-cashier order & deleted-processor return for Admin A as well
  await db.collection('orders').insertOne({
    _id: deletedCashierOrderAId,
    invoiceNo: 'INV-A-DEL-2',
    items: [{ product: prodAId, name: 'Admin A Clean Kurta', price: 2500, qty: 1 }],
    grandTotal: 2500,
    paymentMethod: 'Cash',
    status: 'Completed',
    cashier: deletedEmpAId,
  });
  await db.collection('returns').insertOne({
    _id: deletedProcReturnAId,
    order: activeOrderAId,
    items: [{ product: prodAId, name: 'Admin A Clean Kurta', qty: 1, price: 2500, subtotal: 2500 }],
    refundAmount: 2500,
    processedBy: deletedEmpAId,
  });

  const snap2 = await snapshotDb(db);
  const reportAWithDeleted = await runHappyHangersPreflight({ db, adminId: adminAId });
  assert.equal(await snapshotDb(db), snap2);

  assert.equal(reportAWithDeleted.summary.readyForMigration, false);
  assert.equal(reportAWithDeleted.counts.orders.total, 1); // unresolved order stays excluded from confirmed count
  assert.equal(reportAWithDeleted.counts.returns.total, 0);
  assert.equal(
    reportAWithDeleted.findings.find((f) => f.code === 'DELETED_CASHIER_ORDER')?.count,
    1
  );
  assert.equal(
    reportAWithDeleted.findings.find((f) => f.code === 'DELETED_PROCESSOR_RETURN')?.count,
    1
  );
  assert.equal(reportAWithDeleted.sourceWideUnassignable.ordersWithDeletedCashier, 2);
  assert.equal(reportAWithDeleted.sourceWideUnassignable.returnsWithDeletedProcessor, 2);
});
