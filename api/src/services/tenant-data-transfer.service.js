'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');
const { ObjectId } = require('mongodb');
const { TenantUriError, validateTenantMongoUri } = require('../utils/tenant-uri-crypto');

const IMPORT_BATCH_SIZE = 25;
const importJobs = new Map();

const ACTIVE_DEL_FILTER = { del_status: { $nin: [1, '1', true] } };
const SENSITIVE_KEYS = new Set([
  'password',
  'apikey',
  'sso_token',
  'sso_key',
  'sso_secret',
  'encrypted_mongodb_uri',
  'admin_password_hash',
  'encrypted_admin_password',
]);

function toObjectId(val) {
  if (!val) return null;
  if (val instanceof ObjectId) return val;
  const s =
    typeof val === 'object' && typeof val.toHexString === 'function'
      ? val.toHexString()
      : String(val);
  return ObjectId.isValid(s) ? new ObjectId(s) : null;
}

function stripSecrets(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const clean = {};
  for (const [k, v] of Object.entries(doc)) {
    if (SENSITIVE_KEYS.has(k)) continue;
    clean[k] = v;
  }
  return clean;
}

async function safeCount(db, colName, filter = {}) {
  try {
    return await db.collection(colName).countDocuments(filter);
  } catch {
    return 0;
  }
}

async function safeFind(db, colName, filter = {}) {
  try {
    return await db.collection(colName).find(filter).toArray();
  } catch {
    return [];
  }
}

async function inspectDatabaseUri(mongodbUri) {
  const parsed = validateTenantMongoUri(mongodbUri);
  const started = Date.now();
  let conn = null;
  try {
    conn = await mongoose
      .createConnection(parsed.normalized, {
        maxPoolSize: 1,
        serverSelectionTimeoutMS: 5000,
      })
      .asPromise();
    await conn.db.admin().ping();

    const db = conn.db;
    const [categories, products, items, customers, orders, sales, returns, expenses, suppliers] =
      await Promise.all([
        safeCount(db, 'categories', ACTIVE_DEL_FILTER),
        safeCount(db, 'products'),
        safeCount(db, 'items', ACTIVE_DEL_FILTER),
        safeCount(db, 'customers', ACTIVE_DEL_FILTER),
        safeCount(db, 'orders'),
        safeCount(db, 'sales', ACTIVE_DEL_FILTER),
        safeCount(db, 'returns'),
        safeCount(db, 'expenses', ACTIVE_DEL_FILTER),
        safeCount(db, 'suppliers', ACTIVE_DEL_FILTER),
      ]);

    const total =
      categories + products + items + customers + orders + sales + returns + expenses + suppliers;
    const hasData = total > 0;
    const hasLegacy = products > 0 || orders > 0 || returns > 0;
    const hasPosnic = items > 0 || sales > 0;

    let detectedSchema = 'empty';
    if (hasData) {
      if (hasLegacy && hasPosnic) detectedSchema = 'mixed';
      else if (hasLegacy) detectedSchema = 'legacy';
      else detectedSchema = 'posnic';
    }

    return {
      ok: true,
      dbName: parsed.dbName,
      latencyMs: Date.now() - started,
      detectedSchema,
      hasData,
      counts: {
        categories,
        products,
        items,
        customers,
        orders,
        sales,
        returns,
        expenses,
        suppliers,
        total,
      },
    };
  } catch (err) {
    if (err instanceof TenantUriError) throw err;
    throw new TenantUriError(
      'Could not connect to MongoDB URI. Check host, credentials, and network access.',
      'TENANT_CONNECTION_FAILED',
      400
    );
  } finally {
    if (conn && typeof conn.close === 'function') {
      await conn.close().catch(() => {});
    }
  }
}

function normalizeLegacyCategory(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  const resolvedName = clean.category_name || clean.name || clean.title || 'Uncategorized';
  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    category_name: resolvedName,
    name: clean.name || resolvedName,
    is_active: clean.is_active !== false && clean.status !== false,
    del_status: 0,
    status: clean.status !== undefined ? clean.status : true,
  };
}

function normalizeLegacyProductToItem(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  const sellingPrice = Number(clean.selling_price ?? clean.price ?? clean.sale_price ?? 0) || 0;
  const costPrice =
    Number(
      clean.company_price ?? clean.cost_price ?? clean.costPrice ?? clean.purchase_price ?? 0
    ) || 0;
  const stockQty =
    Number(clean.available_quantity ?? clean.qty ?? clean.quantity ?? clean.stock ?? 0) || 0;
  const itemCode = clean.item_code || clean.sku || clean.code || '';
  const barcodeVal = clean.barcode_id || clean.barcode || clean.ean || '';
  const mrpPrice = Number(clean.mrp_price ?? clean.mrp ?? sellingPrice) || sellingPrice;
  const imageVal =
    clean.image ||
    clean.image_url ||
    clean.thumbnail ||
    (Array.isArray(clean.images) && clean.images[0] ? String(clean.images[0]) : '');

  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    name: clean.name || clean.product_name || clean.title || 'Garment Item',
    itemid: clean.itemid || itemCode || (sourceId ? `IMP-${sourceId.slice(-6)}` : ''),
    item_code: itemCode,
    sku: clean.sku || itemCode,
    barcode_id: barcodeVal,
    barcode: clean.barcode || barcodeVal,
    selling_price: sellingPrice,
    mrp_price: mrpPrice,
    company_price: costPrice,
    cost_price: costPrice,
    available_quantity: stockQty,
    qty: stockQty,
    quantity: stockQty,
    track_inventory: clean.track_inventory !== false,
    unit: clean.unit || 'Pcs',
    image: imageVal,
    del_status: 0,
    is_active: clean.is_active !== false,
    category_name: clean.category_name || clean.categoryName || '',
    source_category_id: clean.category_id
      ? String(clean.category_id)
      : clean.category
        ? String(clean.category)
        : '',
  };
}

function normalizeCustomer(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    customer_name: clean.customer_name || clean.name || 'Customer',
    name: clean.name || clean.customer_name || 'Customer',
    customer_phone: clean.customer_phone || clean.phone || clean.mobile || '',
    phone: clean.phone || clean.customer_phone || clean.mobile || '',
    customer_email: clean.customer_email || clean.email || '',
    due_amount: Number(clean.due_amount ?? clean.balance ?? 0) || 0,
  };
}

function normalizeSupplier(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    supplier_name: clean.supplier_name || clean.name || 'Supplier',
    name: clean.name || clean.supplier_name || 'Supplier',
    supplier_phone: clean.supplier_phone || clean.phone || '',
    supplier_email: clean.supplier_email || clean.email || '',
  };
}

function normalizeLegacyOrderToSale(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  const rawLineItems = Array.isArray(clean.items)
    ? clean.items
    : Array.isArray(clean.products)
      ? clean.products
      : Array.isArray(clean.cart)
        ? clean.cart
        : [];
  const lineItems = rawLineItems.map((line) => {
    const l = line && typeof line === 'object' ? line : {};
    const itemPrice =
      Number(l.item_price ?? l.price ?? l.unit_price ?? l.unitPrice ?? l.selling_price ?? 0) || 0;
    const itemQty = Number(l.item_quantity ?? l.quantity ?? l.qty ?? 1) || 1;
    const lineTotal =
      Number(l.total_amount ?? l.totalAmount ?? l.subtotal ?? l.sub_total ?? itemPrice * itemQty) ||
      itemPrice * itemQty;
    return {
      ...l,
      item_id: l.item_id || l.product_id || l.product || l._id || null,
      item_name: l.item_name || l.name || l.product_name || l.title || 'Garment Item',
      item_price: itemPrice,
      price: itemPrice,
      item_quantity: itemQty,
      quantity: itemQty,
      qty: itemQty,
      item_unit: l.item_unit || l.unit || 'Pcs',
      total_amount: lineTotal,
    };
  });
  const lineItemsTotal = lineItems.reduce((sum, l) => sum + (Number(l.total_amount) || 0), 0);
  const rawSubTotal =
    Number(clean.sales_sub_total ?? clean.sub_total ?? clean.subtotal ?? clean.subTotal ?? 0) ||
    lineItemsTotal;
  const rawTotal =
    Number(
      clean.sales_total ??
        clean.total_amount ??
        clean.totalAmount ??
        clean.grand_total ??
        clean.grandTotal ??
        clean.final_total ??
        clean.finalTotal ??
        clean.net_total ??
        clean.netTotal ??
        clean.total ??
        0
    ) || 0;
  const totalAmount = rawTotal > 0 ? rawTotal : rawSubTotal > 0 ? rawSubTotal : lineItemsTotal;
  const subTotal = rawSubTotal || totalAmount;
  const numItems =
    lineItems.length > 0
      ? lineItems.reduce((sum, l) => sum + (Number(l.item_quantity) || 1), 0)
      : Number(clean.number_of_items ?? 0) || 0;
  const invoiceNo =
    clean.invoice_number ||
    clean.sales_id ||
    clean.order_number ||
    clean.receipt_no ||
    `IMP-${sourceId.slice(-6)}`;
  const rawDate =
    clean.sales_date ||
    clean.sale_date ||
    clean.date ||
    clean.created_date ||
    clean.createdAt ||
    new Date();
  const parsedDate = rawDate instanceof Date ? rawDate : new Date(rawDate);
  const saleDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    sales_id: clean.sales_id || invoiceNo,
    invoice_number: invoiceNo,
    sales_total: totalAmount,
    total_amount: totalAmount,
    grand_total: totalAmount,
    total: totalAmount,
    sales_sub_total: subTotal,
    sub_total: subTotal,
    items_total: totalAmount,
    sale_process: clean.sale_process || 'Add',
    payment_status: clean.payment_status || 'Paid',
    customer_name:
      clean.customer_name || clean.customerName || clean.customer?.name || 'Walk-in Customer',
    customer_phone: clean.customer_phone || clean.customerPhone || clean.customer?.phone || '',
    items: lineItems,
    number_of_items: numItems,
    payment_mode: clean.payment_mode || clean.payment_method || clean.paymentType || 'Cash',
    date: saleDate,
    sales_date: saleDate,
    sale_date: saleDate,
    created_date: clean.created_date ? new Date(clean.created_date) : saleDate,
    del_status: 0,
  };
}

function normalizeExpense(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    expense_amount: Number(clean.expense_amount ?? clean.amount ?? 0) || 0,
    expense_title: clean.expense_title || clean.title || clean.description || 'Expense',
  };
}

function normalizePaymentField(doc) {
  const clean = stripSecrets(doc);
  const sourceId = String(clean._id || clean.id || clean.legacy_source_id || '');
  return {
    ...clean,
    legacy_source_id: clean.legacy_source_id || sourceId,
    payment_field: clean.payment_field || clean.payment_value || clean.name || 'Cash',
    payment_value: clean.payment_value || clean.payment_field || clean.name || 'Cash',
  };
}

async function readNormalizedCollectionsFromDb(db) {
  const [
    rawCats,
    rawItems,
    rawProducts,
    rawCustomers,
    rawSuppliers,
    rawSales,
    rawOrders,
    rawExpenses,
    rawPayments,
  ] = await Promise.all([
    safeFind(db, 'categories', ACTIVE_DEL_FILTER),
    safeFind(db, 'items', ACTIVE_DEL_FILTER),
    safeFind(db, 'products'),
    safeFind(db, 'customers', ACTIVE_DEL_FILTER),
    safeFind(db, 'suppliers', ACTIVE_DEL_FILTER),
    safeFind(db, 'sales', ACTIVE_DEL_FILTER),
    safeFind(db, 'orders'),
    safeFind(db, 'expenses', ACTIVE_DEL_FILTER),
    safeFind(db, 'payment_fields'),
  ]);

  const categories = rawCats.map(normalizeLegacyCategory);
  const itemSeenIds = new Set();
  const items = [];
  for (const doc of [...rawProducts, ...rawItems]) {
    const norm = normalizeLegacyProductToItem(doc);
    if (!itemSeenIds.has(norm.legacy_source_id)) {
      itemSeenIds.add(norm.legacy_source_id);
      items.push(norm);
    }
  }
  const customers = rawCustomers.map(normalizeCustomer);
  const suppliers = rawSuppliers.map(normalizeSupplier);
  const saleSeenIds = new Set();
  const sales = [];
  for (const doc of [...rawSales, ...rawOrders]) {
    const norm = normalizeLegacyOrderToSale(doc);
    if (!saleSeenIds.has(norm.legacy_source_id)) {
      saleSeenIds.add(norm.legacy_source_id);
      sales.push(norm);
    }
  }
  const expenses = rawExpenses.map(normalizeExpense);
  const payment_fields = rawPayments.map(normalizePaymentField);

  return {
    categories,
    items,
    customers,
    suppliers,
    sales,
    expenses,
    payment_fields,
  };
}

async function exportTenantBundle({ targetDb, tenant }) {
  if (!targetDb) {
    throw new TenantUriError(
      'Target tenant database is unavailable',
      'TENANT_CONNECTION_FAILED',
      503
    );
  }
  const data = await readNormalizedCollectionsFromDb(targetDb);
  const counts = {
    categories: data.categories.length,
    items: data.items.length,
    customers: data.customers.length,
    suppliers: data.suppliers.length,
    sales: data.sales.length,
    expenses: data.expenses.length,
    payment_fields: data.payment_fields.length,
  };
  counts.total =
    counts.categories +
    counts.items +
    counts.customers +
    counts.suppliers +
    counts.sales +
    counts.expenses +
    counts.payment_fields;

  return {
    format: 'elitedev-pos-bundle-v1',
    exported_at: new Date().toISOString(),
    source_tenant_id: tenant.tenant_id,
    shop_name: tenant.shop_name,
    counts,
    data,
  };
}

async function importIntoTenant({
  targetDb,
  targetTenant,
  targetBranchId,
  mode,
  sourceUri = '',
  bundle = null,
  dryRun = false,
  onProgress = null,
}) {
  if (!targetDb) {
    throw new TenantUriError(
      'Target tenant database is unavailable',
      'TENANT_CONNECTION_FAILED',
      503
    );
  }

  const targetLicenseOid = toObjectId(targetTenant?.license_id);
  const targetBranchOid = toObjectId(targetBranchId);
  if (!targetLicenseOid || !targetBranchOid) {
    throw new TenantUriError(
      'Target tenant license and main branch are required',
      'TENANT_INVALID_INPUT',
      400
    );
  }

  let sourceData;
  let sourceTag = 'bundle';
  let sourceConn = null;

  try {
    if (mode === 'bundle') {
      if (
        !bundle ||
        bundle.format !== 'elitedev-pos-bundle-v1' ||
        !bundle.data ||
        typeof bundle.data !== 'object'
      ) {
        throw new TenantUriError(
          'Invalid backup bundle format. Expected elitedev-pos-bundle-v1 JSON.',
          'INVALID_IMPORT_BUNDLE',
          400
        );
      }
      sourceTag = bundle.source_tenant_id ? `bundle:${bundle.source_tenant_id}` : 'bundle';
      const raw = bundle.data;
      sourceData = {
        categories: Array.isArray(raw.categories)
          ? raw.categories.map(normalizeLegacyCategory)
          : [],
        items: Array.isArray(raw.items) ? raw.items.map(normalizeLegacyProductToItem) : [],
        customers: Array.isArray(raw.customers) ? raw.customers.map(normalizeCustomer) : [],
        suppliers: Array.isArray(raw.suppliers) ? raw.suppliers.map(normalizeSupplier) : [],
        sales: Array.isArray(raw.sales) ? raw.sales.map(normalizeLegacyOrderToSale) : [],
        expenses: Array.isArray(raw.expenses) ? raw.expenses.map(normalizeExpense) : [],
        payment_fields: Array.isArray(raw.payment_fields)
          ? raw.payment_fields.map(normalizePaymentField)
          : [],
      };
    } else if (mode === 'uri') {
      if (sourceUri && String(sourceUri).trim()) {
        const parsed = validateTenantMongoUri(sourceUri.trim());
        sourceConn = await mongoose
          .createConnection(parsed.normalized, {
            maxPoolSize: 2,
            serverSelectionTimeoutMS: 5000,
          })
          .asPromise();
        sourceData = await readNormalizedCollectionsFromDb(sourceConn.db);
        sourceTag = `uri:${parsed.dbName}`;
      } else {
        sourceData = await readNormalizedCollectionsFromDb(targetDb);
        sourceTag = `in-place:${targetDb.databaseName || 'tenant'}`;
      }
    } else {
      throw new TenantUriError(
        'Invalid import mode. Use "uri" or "bundle".',
        'TENANT_INVALID_INPUT',
        400
      );
    }

    const keys = [
      'categories',
      'items',
      'customers',
      'suppliers',
      'sales',
      'expenses',
      'payment_fields',
    ];
    const willImport = {};
    const alreadyPresent = {};

    // Check existing legacy_source_id + natural key fallbacks in targetDb for idempotent deduplication
    const existingIdsByCol = {};
    const naturalMapByCol = {};
    const ownIdsByCol = {};
    const existingDocByIdByCol = {};
    for (const k of keys) {
      const colFilter =
        k === 'categories'
          ? {
              $or: [
                { license: targetLicenseOid },
                { license: { $exists: false } },
                { license: null },
              ],
            }
          : { license: targetLicenseOid };
      const existingDocs = await targetDb
        .collection(k)
        .find(colFilter, {
          projection: {
            _id: 1,
            legacy_source_id: 1,
            category_name: 1,
            name: 1,
            slug: 1,
            sku: 1,
            item_code: 1,
            barcode: 1,
            customer_phone: 1,
            phone: 1,
            customer_email: 1,
            email: 1,
            invoice_number: 1,
            invoice_no: 1,
            sales_total: 1,
            sales_sub_total: 1,
            items_total: 1,
            total: 1,
            total_amount: 1,
            grand_total: 1,
            items: 1,
          },
        })
        .toArray();
      existingIdsByCol[k] = new Map();
      naturalMapByCol[k] = new Map();
      ownIdsByCol[k] = new Set();
      existingDocByIdByCol[k] = new Map();

      for (const d of existingDocs) {
        ownIdsByCol[k].add(String(d._id));
        existingDocByIdByCol[k].set(String(d._id), d);
        if (d.legacy_source_id) {
          existingIdsByCol[k].set(String(d.legacy_source_id), d);
        }
        const addNatural = (val) => {
          const norm = typeof val === 'string' ? val.trim().toLowerCase() : '';
          if (norm) naturalMapByCol[k].set(norm, d);
        };
        if (k === 'categories') {
          addNatural(d.name);
          addNatural(d.category_name);
          addNatural(d.slug);
        } else if (k === 'items') {
          addNatural(d.sku);
          addNatural(d.item_code);
          addNatural(d.barcode);
        } else if (k === 'customers') {
          addNatural(d.customer_phone);
          addNatural(d.phone);
          addNatural(d.customer_email);
          addNatural(d.email);
        } else if (k === 'sales') {
          addNatural(d.invoice_number);
          addNatural(d.invoice_no);
        }
      }
    }

    const findNaturalMatch = (col, doc) => {
      const map = naturalMapByCol[col];
      if (!map) return null;
      const candidates =
        col === 'categories'
          ? [doc.name, doc.category_name, doc.slug]
          : col === 'items'
            ? [doc.sku, doc.item_code, doc.barcode]
            : col === 'customers'
              ? [doc.customer_phone, doc.phone, doc.customer_email, doc.email]
              : col === 'sales'
                ? [doc.invoice_number, doc.invoice_no]
                : [];
      for (const val of candidates) {
        const norm = typeof val === 'string' ? val.trim().toLowerCase() : '';
        if (norm && map.has(norm)) return map.get(norm);
      }
      return null;
    };

    const categoryIdMap = new Map();
    const categoryNameById = new Map();
    for (const [sid, existingCat] of existingIdsByCol.categories.entries()) {
      categoryIdMap.set(sid, existingCat._id);
    }
    for (const [idStr, existingCat] of existingDocByIdByCol.categories.entries()) {
      categoryIdMap.set(idStr, existingCat._id);
      if (existingCat.legacy_source_id) {
        categoryIdMap.set(String(existingCat.legacy_source_id), existingCat._id);
      }
      const catLabel = existingCat.name || existingCat.category_name || '';
      if (catLabel) categoryNameById.set(idStr, catLabel);
    }

    const toInsertByCol = {};
    const toBackfillByCol = { categories: [], items: [], sales: [] };
    for (const k of keys) {
      const toInsert = [];
      let skipped = 0;
      for (const doc of sourceData[k]) {
        const sid = String(doc.legacy_source_id || doc._id || '');
        if (!sid) {
          skipped += 1;
          continue;
        }
        const existingSidDoc = existingIdsByCol[k].get(sid);
        const existingOwnMatch = doc._id && ownIdsByCol[k].has(String(doc._id)) ? doc._id : null;
        const naturalMatch = findNaturalMatch(k, doc);
        if (existingSidDoc || existingOwnMatch || naturalMatch) {
          const matchedId = existingSidDoc?._id || naturalMatch?._id || existingOwnMatch;
          if (k === 'categories' && matchedId) {
            categoryIdMap.set(sid, matchedId);
          }
          if (matchedId && (k === 'categories' || k === 'items' || k === 'sales')) {
            toBackfillByCol[k].push({ targetId: matchedId, doc });
          }
          skipped += 1;
          continue;
        }
        toInsert.push(doc);
      }
      toInsertByCol[k] = toInsert;
      willImport[k] = toInsert.length;
      alreadyPresent[k] = skipped;
    }

    const sumCounts = (obj) => keys.reduce((acc, k) => acc + (obj[k] || 0), 0);
    willImport.total = sumCounts(willImport);
    alreadyPresent.total = sumCounts(alreadyPresent);

    if (dryRun) {
      return {
        dryRun: true,
        willImport,
        alreadyPresent,
        totalToImport: willImport.total,
        totalAlreadyPresent: alreadyPresent.total,
      };
    }

    const now = new Date();
    const totalRecords = willImport.total;
    let processed = 0;
    const actualImported = keys.reduce((acc, k) => ({ ...acc, [k]: 0 }), { total: 0 });
    const actualSkipped = keys.reduce((acc, k) => ({ ...acc, [k]: alreadyPresent[k] || 0 }), {
      total: alreadyPresent.total,
    });

    const phaseLabels = {
      categories: 'Importing categories...',
      items: 'Importing products...',
      customers: 'Importing customers...',
      suppliers: 'Importing suppliers...',
      sales: 'Importing sales...',
      expenses: 'Importing expenses...',
      payment_fields: 'Importing payment methods...',
    };

    const insertChunkedSafe = async (colName, docs, mapFn) => {
      if (!docs.length) return;
      for (let i = 0; i < docs.length; i += IMPORT_BATCH_SIZE) {
        const batch = docs.slice(i, i + IMPORT_BATCH_SIZE).map(mapFn);
        let insertedInBatch = batch.length;
        let dupInBatch = 0;
        try {
          await targetDb.collection(colName).insertMany(batch, { ordered: false });
        } catch (err) {
          const writeErrors = Array.isArray(err?.writeErrors) ? err.writeErrors : null;
          const allDuplicate =
            (err?.code === 11000 && !writeErrors) ||
            (writeErrors && writeErrors.length > 0 && writeErrors.every((we) => we.code === 11000));
          if (!allDuplicate) {
            throw err;
          }
          dupInBatch = writeErrors ? writeErrors.length : 1;
          insertedInBatch = Math.max(0, batch.length - dupInBatch);
        }
        actualImported[colName] += insertedInBatch;
        actualImported.total += insertedInBatch;
        actualSkipped[colName] += dupInBatch;
        actualSkipped.total += dupInBatch;
        processed += batch.length;
        if (typeof onProgress === 'function') {
          const percent =
            totalRecords > 0 ? Math.min(100, Math.round((processed / totalRecords) * 100)) : 100;
          onProgress({
            phase: phaseLabels[colName] || 'Importing records...',
            processed,
            total: totalRecords,
            percent,
            imported: { ...actualImported },
            skipped: { ...actualSkipped },
          });
        }
      }
    };

    // 1) Insert categories first so items can link to remapped category_id
    await insertChunkedSafe('categories', toInsertByCol.categories, (c) => {
      const newId = new ObjectId();
      categoryIdMap.set(String(c.legacy_source_id), newId);
      categoryNameById.set(String(newId), c.name || c.category_name || 'Uncategorized');
      const { _id, ...rest } = c;
      return {
        ...rest,
        _id: newId,
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        branch_access: [{ branch_id: targetBranchOid }],
        imported_from: sourceTag,
        created_date: c.created_date || now,
        updated_date: now,
      };
    });

    await insertChunkedSafe('items', toInsertByCol.items, (item) => {
      const { _id, source_category_id, ...rest } = item;
      const mappedCatId = source_category_id ? categoryIdMap.get(String(source_category_id)) : null;
      const resolvedCatName =
        (mappedCatId && categoryNameById.get(String(mappedCatId))) || item.category_name || '';
      return {
        ...rest,
        _id: new ObjectId(),
        ...(mappedCatId ? { category_id: toObjectId(mappedCatId) || mappedCatId } : {}),
        ...(resolvedCatName ? { category_name: resolvedCatName } : {}),
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        branch_access: [{ branch_id: targetBranchOid }],
        imported_from: sourceTag,
        created_date: item.created_date || now,
        updated_date: now,
      };
    });

    await insertChunkedSafe('customers', toInsertByCol.customers, (c) => {
      const { _id, ...rest } = c;
      return {
        ...rest,
        _id: new ObjectId(),
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        branch_access: [{ branch_id: targetBranchOid }],
        imported_from: sourceTag,
        created_date: c.created_date || now,
        updated_date: now,
      };
    });

    await insertChunkedSafe('suppliers', toInsertByCol.suppliers, (s) => {
      const { _id, ...rest } = s;
      return {
        ...rest,
        _id: new ObjectId(),
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        branch_access: [{ branch_id: targetBranchOid }],
        imported_from: sourceTag,
        created_date: s.created_date || now,
        updated_date: now,
      };
    });

    await insertChunkedSafe('sales', toInsertByCol.sales, (s) => {
      const { _id, ...rest } = s;
      return {
        ...rest,
        _id: new ObjectId(),
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        imported_from: sourceTag,
        created_date: s.created_date || now,
        updated_date: now,
      };
    });

    await insertChunkedSafe('expenses', toInsertByCol.expenses, (e) => {
      const { _id, ...rest } = e;
      return {
        ...rest,
        _id: new ObjectId(),
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        imported_from: sourceTag,
        created_date: e.created_date || now,
        updated_date: now,
      };
    });

    await insertChunkedSafe('payment_fields', toInsertByCol.payment_fields, (p) => {
      const { _id, ...rest } = p;
      return {
        ...rest,
        _id: new ObjectId(),
        license: targetLicenseOid,
        branch_id: targetBranchOid,
        imported_from: sourceTag,
        created_date: p.created_date || now,
        updated_date: now,
      };
    });

    // 3) Non-destructive backfill pass for pre-imported/in-place categories, items, and sales missing canonical Posnic fields
    if (toBackfillByCol.categories.length > 0) {
      const ops = toBackfillByCol.categories.map(({ targetId, doc }) => {
        categoryNameById.set(String(targetId), doc.name || doc.category_name || 'Uncategorized');
        return {
          updateOne: {
            filter: { _id: toObjectId(targetId) || targetId },
            update: {
              $set: {
                name: doc.name,
                category_name: doc.category_name,
                is_active: true,
                del_status: 0,
                status: true,
                license: targetLicenseOid,
                branch_id: targetBranchOid,
                branch_access: [{ branch_id: targetBranchOid }],
                updated_date: now,
              },
            },
          },
        };
      });
      await targetDb
        .collection('categories')
        .bulkWrite(ops, { ordered: false })
        .catch(() => {});
    }

    if (toBackfillByCol.items.length > 0) {
      const ops = toBackfillByCol.items.map(({ targetId, doc }) => {
        const mappedCatId = toObjectId(
          (doc.source_category_id && categoryIdMap.get(String(doc.source_category_id))) ||
            doc.source_category_id ||
            doc.category_id
        );
        const resolvedCatName =
          (mappedCatId && categoryNameById.get(String(mappedCatId))) || doc.category_name || '';
        return {
          updateOne: {
            filter: { _id: toObjectId(targetId) || targetId, license: targetLicenseOid },
            update: {
              $set: {
                name: doc.name,
                ...(mappedCatId ? { category_id: mappedCatId } : {}),
                ...(resolvedCatName ? { category_name: resolvedCatName } : {}),
                available_quantity: doc.available_quantity,
                qty: doc.qty,
                quantity: doc.quantity,
                track_inventory: doc.track_inventory,
                itemid: doc.itemid,
                barcode_id: doc.barcode_id,
                selling_price: doc.selling_price,
                mrp_price: doc.mrp_price,
                company_price: doc.company_price,
                unit: doc.unit,
                image: doc.image,
                del_status: 0,
                is_active: doc.is_active,
                branch_id: targetBranchOid,
                branch_access: [{ branch_id: targetBranchOid }],
                updated_date: now,
              },
            },
          },
        };
      });
      await targetDb
        .collection('items')
        .bulkWrite(ops, { ordered: false })
        .catch(() => {});
    }

    if (toBackfillByCol.sales.length > 0) {
      const ops = [];
      for (const { targetId, doc } of toBackfillByCol.sales) {
        const existingTarget = existingDocByIdByCol.sales.get(String(targetId)) || {};
        const needsTotalRepair = !(Number(existingTarget.sales_total) > 0);
        const needsItemsRepair =
          Array.isArray(existingTarget.items) &&
          existingTarget.items.some((l) => l && l.item_quantity === undefined);
        const repaired =
          needsTotalRepair || needsItemsRepair
            ? normalizeLegacyOrderToSale({ ...existingTarget, ...doc })
            : doc;
        ops.push({
          updateOne: {
            filter: { _id: toObjectId(targetId) || targetId, license: targetLicenseOid },
            update: {
              $set: {
                sales_id: repaired.sales_id,
                invoice_number: repaired.invoice_number,
                sales_total: repaired.sales_total,
                total_amount: repaired.total_amount,
                grand_total: repaired.grand_total,
                total: repaired.total,
                sales_sub_total: repaired.sales_sub_total,
                sub_total: repaired.sub_total,
                items_total: repaired.items_total,
                sale_process: repaired.sale_process,
                payment_status: repaired.payment_status,
                customer_name: repaired.customer_name,
                customer_phone: repaired.customer_phone,
                items: repaired.items,
                number_of_items: repaired.number_of_items,
                date: repaired.date,
                sales_date: repaired.sales_date,
                del_status: 0,
                branch_id: targetBranchOid,
                updated_date: now,
              },
            },
          },
        });
      }
      if (ops.length > 0) {
        await targetDb
          .collection('sales')
          .bulkWrite(ops, { ordered: false })
          .catch(() => {});
      }
    }

    return {
      dryRun: false,
      imported: actualImported,
      skipped: actualSkipped,
    };
  } finally {
    if (sourceConn && typeof sourceConn.close === 'function') {
      await sourceConn.close().catch(() => {});
    }
  }
}

function emptyCounts() {
  return {
    categories: 0,
    items: 0,
    customers: 0,
    suppliers: 0,
    sales: 0,
    expenses: 0,
    payment_fields: 0,
    total: 0,
  };
}

async function startImportJob({
  targetDb,
  targetTenant,
  targetBranchId,
  mode,
  sourceUri = '',
  bundle = null,
  onFinish = null,
}) {
  const preview = await importIntoTenant({
    targetDb,
    targetTenant,
    targetBranchId,
    mode,
    sourceUri,
    bundle,
    dryRun: true,
  });

  const jobId = crypto.randomBytes(12).toString('hex');
  const total = preview.totalToImport || 0;
  const job = {
    jobId,
    tenantId: targetTenant.tenant_id,
    status: 'running',
    phase: total > 0 ? 'Starting import...' : 'Finalizing...',
    processed: 0,
    total,
    percent: total > 0 ? 0 : 100,
    imported: emptyCounts(),
    skipped: { ...preview.alreadyPresent },
    error: null,
    createdAt: Date.now(),
  };
  importJobs.set(jobId, job);

  // Prune old jobs (> 1 hour)
  for (const [k, v] of importJobs.entries()) {
    if (Date.now() - v.createdAt > 60 * 60 * 1000) importJobs.delete(k);
  }

  void (async () => {
    try {
      const result = await importIntoTenant({
        targetDb,
        targetTenant,
        targetBranchId,
        mode,
        sourceUri,
        bundle,
        dryRun: false,
        onProgress: (prog) => {
          Object.assign(job, {
            phase: prog.phase,
            processed: prog.processed,
            total: prog.total,
            percent: prog.percent,
            imported: prog.imported,
            skipped: prog.skipped,
          });
        },
      });
      Object.assign(job, {
        status: 'completed',
        phase: 'Import complete',
        processed: job.total,
        percent: 100,
        imported: result.imported,
        skipped: result.skipped,
      });
    } catch (err) {
      Object.assign(job, {
        status: 'failed',
        phase: 'Import failed',
        error: err?.message || 'Import failed',
      });
    } finally {
      if (typeof onFinish === 'function') {
        onFinish();
      }
    }
  })();

  return { jobId, total };
}

function getImportJobProgress(jobId, tenantId = null) {
  const job = importJobs.get(String(jobId || ''));
  if (!job) return null;
  if (tenantId && job.tenantId !== String(tenantId).trim().toLowerCase()) {
    return null;
  }
  return {
    jobId: job.jobId,
    status: job.status,
    phase: job.phase,
    processed: job.processed,
    total: job.total,
    percent: job.percent,
    imported: job.imported,
    skipped: job.skipped,
    ...(job.error ? { error: job.error } : {}),
  };
}

module.exports = {
  inspectDatabaseUri,
  exportTenantBundle,
  importIntoTenant,
  startImportJob,
  getImportJobProgress,
  IMPORT_BATCH_SIZE,
};
