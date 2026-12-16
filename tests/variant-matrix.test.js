'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const ItemService = require('../api/src/services/item.service');
const itemsController = require('../api/src/controllers/items.controller');

function matchesBranchScope(doc, branchId) {
  const inAccess = Array.isArray(doc.branch_access)
    ? doc.branch_access.some((b) => String(b.branch_id) === String(branchId))
    : false;
  const noAccess = !Array.isArray(doc.branch_access) || doc.branch_access.length === 0;
  return inAccess || (noAccess && String(doc.branch_id) === String(branchId));
}

function createFakeService(existingItems = [], addItemBehavior = null) {
  const added = [];
  const rolledBack = [];
  const svc = Object.create(ItemService.prototype);
  svc.repository = {
    collectionName: 'items',
    async getCollection() {
      return {
        async findOne(query) {
          return (
            existingItems.find((doc) => {
              if (doc.del_status === 1 || doc.del_status === '1' || doc.del_status === true) {
                return false;
              }
              if (String(doc.license) !== String(query.license)) return false;
              const branchId =
                query.$and &&
                query.$and[0] &&
                query.$and[0].$or &&
                query.$and[0].$or[0]['branch_access.branch_id'];
              if (branchId && !matchesBranchScope(doc, branchId)) return false;

              if (query.sku && query.sku.$in) {
                return query.sku.$in.includes(doc.sku);
              }
              if (query.$and && query.$and[1] && query.$and[1].$or) {
                const skuWanted = query.$and[1].$or
                  .flatMap((c) => (c.itemid && c.itemid.$in) || (c.sku && c.sku.$in) || []);
                return skuWanted.includes(doc.itemid) || skuWanted.includes(doc.sku);
              }
              if (query.$or) {
                const barcodeClause = query.$or.find((c) => c.barcode_id && c.barcode_id.$in);
                if (barcodeClause) {
                  const wanted = barcodeClause.barcode_id.$in;
                  const docCodes = [doc.barcode_id, ...(doc.barcodes || [])].filter(Boolean);
                  return docCodes.some((code) => wanted.includes(code));
                }
              }
              return false;
            }) || null
          );
        },
      };
    },
    async hardDeleteItems(ids, ctx) {
      rolledBack.push({ ids: ids.map(String), ctx });
      return { deleted: ids.length };
    },
  };
  svc.addItem = async (args) => {
    if (addItemBehavior) {
      const custom = await addItemBehavior(args, added.length);
      if (custom) return custom;
    }
    const id = new ObjectId();
    added.push({ id: String(id), ...args.data, branchId: args.branchId, licenseId: args.licenseId });
    return { status: true, data: { _id: id } };
  };
  return { svc, added, rolledBack };
}

test('createVariantMatrix creates Color x Size items with shared group and per-cell qty/prices', async () => {
  const { svc, added, rolledBack } = createFakeService();
  const res = await svc.createVariantMatrix({
    branchId: 'branch-1',
    licenseId: 'lic-1',
    user: { _id: 'u-1', username: 'owner' },
    data: {
      variant_parent_name: 'Oxford Shirt',
      colors: ['White', 'Navy'],
      sizes: ['S', 'M'],
      base: { selling_price: 2500, company_price: 1600, unit: 'pcs' },
      cells: [
        { color: 'White', size: 'S', sku: 'OX-W-S', barcode_id: '8901001', available_quantity: 5, selling_price: 2400 },
        { color: 'White', size: 'M', sku: 'OX-W-M', barcode_id: '8901002', available_quantity: 8 },
        { color: 'Navy', size: 'S', sku: 'OX-N-S', barcode_id: '8901003', available_quantity: 0 },
        { color: 'Navy', size: 'M', sku: 'OX-N-M', barcode_id: '8901004', available_quantity: 12, selling_price: 2650 },
      ],
    },
  });

  assert.equal(res.status, true);
  assert.equal(res.data.count, 4);
  assert.equal(res.data.variant_axis, 'Color / Size');
  assert.equal(added.length, 4);
  assert.equal(rolledBack.length, 0);

  const groupIds = new Set(added.map((a) => String(a.variant_group_id)));
  assert.equal(groupIds.size, 1);
  assert.equal(added[0].variant_value, 'White / S');
  assert.equal(added[0].available_quantity, 5);
  assert.equal(added[0].selling_price, 2400);
  assert.equal(added[1].selling_price, 2500); // inherited from base
  assert.equal(added[3].available_quantity, 12);
  assert.equal(added[3].selling_price, 2650);
});

test('createVariantMatrix auto-expands colors x sizes when cells are omitted', async () => {
  const { svc, added } = createFakeService();
  const res = await svc.createVariantMatrix({
    branchId: 'branch-1',
    licenseId: 'lic-1',
    user: { _id: 'u-1' },
    data: {
      variant_parent_name: 'Lawn Kurta',
      colors: ['Black', 'Green'],
      sizes: ['M', 'L'],
      base: { selling_price: 3200, available_quantity: 0 },
    },
  });

  assert.equal(res.status, true);
  assert.equal(added.length, 4);
  assert.deepEqual(
    added.map((a) => a.variant_value),
    ['Black / M', 'Black / L', 'Green / M', 'Green / L']
  );
});

test('createVariantMatrix rejects duplicate colors, sizes, combinations, SKUs, barcodes, and negative numbers', async () => {
  const { svc, added } = createFakeService();
  const ctx = { branchId: 'branch-1', licenseId: 'lic-1', user: {} };

  const dupColor = await svc.createVariantMatrix({
    ...ctx,
    data: { variant_parent_name: 'Shirt', colors: ['Red', 'red'], sizes: ['M'] },
  });
  assert.equal(dupColor.status, false);
  assert.equal(dupColor.conflict, true);

  const dupSize = await svc.createVariantMatrix({
    ...ctx,
    data: { variant_parent_name: 'Shirt', colors: ['Red'], sizes: ['M', ' m '] },
  });
  assert.equal(dupSize.status, false);
  assert.equal(dupSize.conflict, true);

  const dupCombo = await svc.createVariantMatrix({
    ...ctx,
    data: {
      variant_parent_name: 'Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [
        { color: 'Red', size: 'M' },
        { color: 'red', size: 'm' },
      ],
    },
  });
  assert.equal(dupCombo.status, false);
  assert.equal(dupCombo.conflict, true);

  const dupSku = await svc.createVariantMatrix({
    ...ctx,
    data: {
      variant_parent_name: 'Shirt',
      colors: ['Red', 'Blue'],
      sizes: ['M'],
      cells: [
        { color: 'Red', size: 'M', sku: 'SH-1' },
        { color: 'Blue', size: 'M', sku: 'sh-1' },
      ],
    },
  });
  assert.equal(dupSku.status, false);
  assert.equal(dupSku.conflict, true);

  const dupBarcode = await svc.createVariantMatrix({
    ...ctx,
    data: {
      variant_parent_name: 'Shirt',
      colors: ['Red', 'Blue'],
      sizes: ['M'],
      cells: [
        { color: 'Red', size: 'M', barcode_id: '111222' },
        { color: 'Blue', size: 'M', barcodes: ['111222'] },
      ],
    },
  });
  assert.equal(dupBarcode.status, false);
  assert.equal(dupBarcode.conflict, true);

  const negQty = await svc.createVariantMatrix({
    ...ctx,
    data: {
      variant_parent_name: 'Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [{ color: 'Red', size: 'M', available_quantity: -1 }],
    },
  });
  assert.equal(negQty.status, false);

  const negPrice = await svc.createVariantMatrix({
    ...ctx,
    data: {
      variant_parent_name: 'Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [{ color: 'Red', size: 'M', selling_price: -50 }],
    },
  });
  assert.equal(negPrice.status, false);
  assert.equal(added.length, 0);
});

test('createVariantMatrix enforces tenant/branch isolation for duplicates and scope', async () => {
  const existing = [
    {
      _id: 'existing-1',
      name: 'Old Shirt',
      license: 'lic-1',
      branch_id: 'branch-1',
      sku: 'SAME-SKU',
      barcode_id: '999888',
      del_status: 0,
    },
  ];
  const { svc, added } = createFakeService(existing);

  const missingScope = await svc.createVariantMatrix({
    branchId: null,
    licenseId: 'lic-1',
    data: { variant_parent_name: 'Shirt', colors: ['Red'], sizes: ['M'] },
  });
  assert.equal(missingScope.status, false);

  const sameBranchSku = await svc.createVariantMatrix({
    branchId: 'branch-1',
    licenseId: 'lic-1',
    data: {
      variant_parent_name: 'New Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [{ color: 'Red', size: 'M', sku: 'SAME-SKU' }],
    },
  });
  assert.equal(sameBranchSku.status, false);
  assert.equal(sameBranchSku.conflict, true);

  const sameBranchBarcode = await svc.createVariantMatrix({
    branchId: 'branch-1',
    licenseId: 'lic-1',
    data: {
      variant_parent_name: 'New Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [{ color: 'Red', size: 'M', barcode_id: '999888' }],
    },
  });
  assert.equal(sameBranchBarcode.status, false);
  assert.equal(sameBranchBarcode.conflict, true);

  // Different branch in same license is allowed to reuse SKU/barcode.
  const otherBranch = await svc.createVariantMatrix({
    branchId: 'branch-2',
    licenseId: 'lic-1',
    data: {
      variant_parent_name: 'New Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [{ color: 'Red', size: 'M', sku: 'SAME-SKU', barcode_id: '999888' }],
    },
  });
  assert.equal(otherBranch.status, true);

  // Different tenant license is allowed to reuse SKU/barcode.
  const otherTenant = await svc.createVariantMatrix({
    branchId: 'branch-1',
    licenseId: 'lic-2',
    data: {
      variant_parent_name: 'New Shirt',
      colors: ['Red'],
      sizes: ['M'],
      cells: [{ color: 'Red', size: 'M', sku: 'SAME-SKU', barcode_id: '999888' }],
    },
  });
  assert.equal(otherTenant.status, true);
  assert.equal(added.length, 2);
});

test('createVariantMatrix rolls back already-created items if a later cell fails', async () => {
  const { svc, added, rolledBack } = createFakeService([], (_args, index) => {
    if (index === 2) return { status: false, message: 'DB write failed' };
    return null;
  });

  const res = await svc.createVariantMatrix({
    branchId: 'branch-1',
    licenseId: 'lic-1',
    data: {
      variant_parent_name: 'Kurta',
      colors: ['Black', 'White'],
      sizes: ['S', 'M'],
    },
  });

  assert.equal(res.status, false);
  assert.equal(res.data.rolled_back, 2);
  assert.equal(rolledBack.length, 1);
  assert.deepEqual(
    rolledBack[0].ids,
    added.map((a) => a.id)
  );
  assert.deepEqual(rolledBack[0].ctx, { licenseId: 'lic-1' });
});

test('itemsController.createMatrix enforces deny-by-default item.write permission (missing, false, true)', async () => {
  const callWith = async (user) => {
    let statusCode = null;
    let body = null;
    let serviceCalled = false;
    const origEnsure = itemsController.ensureContext;
    const origService = itemsController.service;
    itemsController.ensureContext = async () => {};
    itemsController.model = { branchId: 'branch-1', licenseId: 'lic-1' };
    itemsController.service = {
      async createVariantMatrix() {
        serviceCalled = true;
        return { status: true, data: { count: 1 }, message: 'ok' };
      },
    };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      },
    };
    try {
      await itemsController.createMatrix({ user, body: {} }, res);
    } finally {
      itemsController.ensureContext = origEnsure;
      itemsController.service = origService;
    }
    return { statusCode, body, serviceCalled };
  };

  for (const deniedUser of [undefined, {}, { access: {} }, { access: { item: {} } }, { access: { item: { write: false } } }]) {
    const out = await callWith(deniedUser);
    assert.equal(out.statusCode, 403);
    assert.equal(out.body.type, 'error');
    assert.equal(out.serviceCalled, false);
  }

  const allowed = await callWith({ access: { item: { write: true } } });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.serviceCalled, true);
});

test('createVariantMatrix reports rollbackFailed instead of claiming nothing was kept when rollback throws, is partial, or fails stocklogs', async () => {
  const cases = [
    {
      name: 'hardDeleteItems throws',
      hardDelete: async () => {
        throw new Error('disk full');
      },
      expectedStatus: 'failed',
    },
    {
      name: 'partial item deletion',
      hardDelete: async () => ({ deleted: 1, stocklogs_deleted: 1, stocklogs_failed: false }),
      expectedStatus: 'incomplete',
    },
    {
      name: 'stocklog cleanup failed',
      hardDelete: async () => ({ deleted: 2, stocklogs_deleted: 0, stocklogs_failed: true }),
      expectedStatus: 'incomplete',
    },
  ];

  for (const tc of cases) {
    const { svc } = createFakeService([], (_args, index) => {
      if (index === 2) return { status: false, message: 'insert failed' };
      return null;
    });
    svc.repository.hardDeleteItems = tc.hardDelete;

    const res = await svc.createVariantMatrix({
      branchId: 'branch-1',
      licenseId: 'lic-1',
      data: { variant_parent_name: 'Kurta', colors: ['Black', 'White'], sizes: ['S', 'M'] },
    });

    assert.equal(res.status, false, tc.name);
    assert.equal(res.rollbackFailed, true, tc.name);
    assert.equal(res.data.rollback_status, tc.expectedStatus, tc.name);
    assert.equal(/nothing was kept/i.test(res.message), false, tc.name);
  }
});

test('createVariantMatrix serializes simultaneous in-process requests so only one wins a duplicate SKU/barcode', async () => {
  const store = [];
  const { svc } = createFakeService(store);
  svc.addItem = async (args) => {
    await new Promise((r) => setTimeout(r, 15));
    const doc = {
      _id: new ObjectId(),
      license: args.licenseId,
      branch_id: args.branchId,
      del_status: 0,
      ...args.data,
    };
    store.push(doc);
    return { status: true, data: { _id: doc._id } };
  };

  const payload = {
    branchId: 'branch-1',
    licenseId: 'lic-1',
    data: {
      variant_parent_name: 'Denim Jacket',
      colors: ['Blue'],
      sizes: ['L'],
      cells: [{ color: 'Blue', size: 'L', sku: 'DJ-B-L', barcode_id: '777666' }],
    },
  };

  const [r1, r2] = await Promise.all([
    svc.createVariantMatrix(payload),
    svc.createVariantMatrix(payload),
  ]);

  const results = [r1, r2];
  assert.equal(results.filter((r) => r.status === true).length, 1);
  assert.equal(results.filter((r) => r.status === false && r.conflict === true).length, 1);
  assert.equal(store.length, 1);
});

test('createVariantMatrix completes without deadlocking when addItem/upsertItem re-enters withWriteLock', async () => {
  const itemBarcodes = require('../api/src/utils/item-barcodes');
  const store = [];
  const { svc } = createFakeService(store);
  let nestedCalls = 0;

  // Simulate real repository.upsertItem() re-acquiring itemBarcodes.withWriteLock
  // with the exact same licenseId while createVariantMatrix holds the outer lock.
  svc.addItem = async (args) =>
    itemBarcodes.withWriteLock({ licenseId: args.licenseId }, async () => {
      nestedCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      const doc = {
        _id: new ObjectId(),
        license: args.licenseId,
        branch_id: args.branchId,
        del_status: 0,
        ...args.data,
      };
      store.push(doc);
      return { status: true, data: { _id: doc._id } };
    });

  const payload = {
    branchId: 'branch-1',
    licenseId: new ObjectId().toString(),
    data: {
      variant_parent_name: 'Nested Lock Kurta',
      colors: ['White', 'Black'],
      sizes: ['S', 'M'],
    },
  };

  const withTimeout = (promise, ms) =>
    Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Timed out after ${ms}ms (deadlock?)`)), ms)
      ),
    ]);

  // First: single matrix with 4 nested withWriteLock re-entries must finish fast.
  const single = await withTimeout(svc.createVariantMatrix(payload), 1000);
  assert.equal(single.status, true);
  assert.equal(single.data.count, 4);
  assert.equal(nestedCalls, 4);

  // Second: two simultaneous matrix requests sharing the same SKU/barcode through
  // nested withWriteLock must serialize cleanly with exactly 1 winner and 1 conflict.
  const concurrentPayload = {
    branchId: 'branch-1',
    licenseId: payload.licenseId,
    data: {
      variant_parent_name: 'Race Jacket',
      colors: ['Navy'],
      sizes: ['L'],
      cells: [{ color: 'Navy', size: 'L', sku: 'RJ-N-L', barcode_id: '555444' }],
    },
  };
  const [r1, r2] = await withTimeout(
    Promise.all([
      svc.createVariantMatrix(concurrentPayload),
      svc.createVariantMatrix(concurrentPayload),
    ]),
    1000
  );
  const outcomes = [r1, r2];
  assert.equal(outcomes.filter((r) => r.status === true).length, 1);
  assert.equal(outcomes.filter((r) => r.status === false && r.conflict === true).length, 1);
});

test('hardDeleteItems scopes stocklogs deletion by license and matches ObjectId or string view_item_id', async () => {
  const ItemRepository = require('../api/src/repositories/item.repository');
  const repo = Object.create(ItemRepository.prototype);
  repo.collectionName = 'items';
  const calls = [];
  repo.getCollection = async (name) => ({
    async deleteMany(filter) {
      calls.push({ name, filter });
      return { deletedCount: 2 };
    },
  });

  const id1 = new ObjectId();
  const id2 = new ObjectId();
  const lic = new ObjectId();
  const res = await repo.hardDeleteItems([id1, id2], { licenseId: lic });

  assert.equal(res.deleted, 2);
  assert.equal(res.stocklogs_deleted, 2);
  assert.equal(res.stocklogs_failed, false);

  const logCall = calls.find((c) => c.name === 'stocklogs');
  assert.ok(logCall, 'stocklogs deleteMany must be called');
  assert.equal(String(logCall.filter.license), String(lic));
  assert.equal(logCall.filter.view_item_id.$in.length, 4); // 2 ObjectIds + 2 string forms
});
