'use strict';

const crypto = require('crypto');
const { ObjectId } = require('../../node_modules/mongodb');

const LEGACY_COLLECTIONS = Object.freeze({
  users: 'users',
  categories: 'categories',
  products: 'products',
  orders: 'orders',
  returns: 'returns',
  notifications: 'notifications',
});

const VALID_ROLES = new Set(['admin', 'employee']);
const VALID_VISIBILITY = new Set(['all', 'own']);
const VALID_ORDER_STATUS = new Set(['Completed', 'Partially Returned', 'Returned']);
const VALID_PAYMENT_METHODS = new Set(['Cash', 'Card']);
const VALID_NOTIFICATION_TYPES = new Set(['low-stock', 'system']);
const BRAND_FIELDS = Object.freeze(['brandName', 'brandLogo', 'phoneNumber', 'websiteUrl']);

class HappyHangersPreflightError extends Error {
  constructor(message, code = 'PREFLIGHT_ERROR', statusCode = 400) {
    super(message);
    this.name = 'HappyHangersPreflightError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function idHex(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim().toLowerCase();
  if (typeof value.toHexString === 'function') return value.toHexString().toLowerCase();
  if (value._id && value._id !== value) return idHex(value._id);
  return String(value).trim().toLowerCase();
}

function toObjectId(value) {
  const hex = idHex(value);
  if (!/^[a-f\d]{24}$/i.test(hex)) return null;
  return new ObjectId(hex);
}

function hashId(value) {
  const hex = idHex(value);
  if (!hex) return 'missing';
  return crypto.createHash('sha256').update(hex, 'utf8').digest('hex').slice(0, 12);
}

function pushSampleHash(bucket, rawId) {
  if (!bucket || bucket.length >= 5) return;
  const hashed = hashId(rawId);
  if (!bucket.includes(hashed)) bucket.push(hashed);
}

function normalizeKeySet(values) {
  const set = new Set();
  if (!values) return set;
  for (const val of values) {
    const clean = String(val || '')
      .trim()
      .toLowerCase();
    if (clean) set.add(clean);
  }
  return set;
}

function parseUrlHost(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

function isCloudinaryUrl(value) {
  const host = parseUrlHost(value);
  return Boolean(host && (host === 'res.cloudinary.com' || host.endsWith('.cloudinary.com')));
}

function isNonNegativeNumber(val) {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function isFiniteNumber(val) {
  return typeof val === 'number' && Number.isFinite(val);
}

/**
 * Runs a strictly read-only compatibility preflight against a Happy Hangers MongoDB source
 * for one explicitly selected legacy admin account.
 */
async function runHappyHangersPreflight({
  db = null,
  connection = null,
  adminId = '',
  targetExistingKeys = {},
} = {}) {
  const sourceDb = db || connection?.db || null;
  if (!sourceDb || typeof sourceDb.collection !== 'function') {
    throw new HappyHangersPreflightError(
      'Source MongoDB handle is required for preflight',
      'SOURCE_DB_REQUIRED',
      500
    );
  }

  const adminObjectId = toObjectId(adminId);
  if (!adminObjectId) {
    throw new HappyHangersPreflightError(
      'A valid 24-character admin ObjectId is required',
      'INVALID_ADMIN_ID',
      400
    );
  }

  const usersCol = sourceDb.collection(LEGACY_COLLECTIONS.users);
  const categoriesCol = sourceDb.collection(LEGACY_COLLECTIONS.categories);
  const productsCol = sourceDb.collection(LEGACY_COLLECTIONS.products);
  const ordersCol = sourceDb.collection(LEGACY_COLLECTIONS.orders);
  const returnsCol = sourceDb.collection(LEGACY_COLLECTIONS.returns);
  const notificationsCol = sourceDb.collection(LEGACY_COLLECTIONS.notifications);

  // Never project user passwords or raw credentials
  const userProjection = {
    _id: 1,
    email: 1,
    role: 1,
    permissions: 1,
    dataVisibility: 1,
    adminId: 1,
    brandName: 1,
    brandLogo: 1,
    phoneNumber: 1,
    websiteUrl: 1,
  };

  const selectedAdminDoc = await usersCol.findOne(
    { _id: adminObjectId },
    { projection: userProjection }
  );

  if (!selectedAdminDoc) {
    throw new HappyHangersPreflightError(
      'Selected legacy admin account was not found in source database',
      'ADMIN_NOT_FOUND',
      404
    );
  }

  if (selectedAdminDoc.role !== 'admin') {
    throw new HappyHangersPreflightError(
      'Selected account does not have role "admin"',
      'AMBIGUOUS_ADMIN_ROLE',
      400
    );
  }

  const [employees, categories, products, notifications] = await Promise.all([
    usersCol.find({ adminId: adminObjectId }, { projection: userProjection }).toArray(),
    categoriesCol
      .find(
        { adminId: adminObjectId },
        { projection: { _id: 1, name: 1, parent: 1, image: 1, isActive: 1, adminId: 1 } }
      )
      .toArray(),
    productsCol
      .find(
        { adminId: adminObjectId },
        {
          projection: {
            _id: 1,
            name: 1,
            sku: 1,
            barcode: 1,
            category: 1,
            subCategory: 1,
            price: 1,
            costPrice: 1,
            stock: 1,
            minStockLevel: 1,
            images: 1,
            isActive: 1,
            onSale: 1,
            discountPrice: 1,
            adminId: 1,
          },
        }
      )
      .toArray(),
    notificationsCol
      .find(
        { adminId: adminObjectId },
        { projection: { _id: 1, type: 1, title: 1, message: 1, product: 1, isRead: 1, adminId: 1 } }
      )
      .toArray(),
  ]);

  const tenantUsers = [selectedAdminDoc, ...employees];
  const tenantUserIds = tenantUsers.map((u) => u._id);
  const tenantUserIdSet = new Set(tenantUserIds.map(idHex));
  const tenantProductIds = products.map((p) => p._id);

  const orders = await ordersCol
    .find(
      { cashier: { $in: tenantUserIds } },
      {
        projection: {
          _id: 1,
          invoiceNo: 1,
          items: 1,
          subtotal: 1,
          tax: 1,
          discount: 1,
          grandTotal: 1,
          status: 1,
          paymentMethod: 1,
          amountRendered: 1,
          changeReturned: 1,
          cashier: 1,
        },
      }
    )
    .toArray();

  const tenantOrderIds = orders.map((o) => o._id);
  const tenantOrderIdSet = new Set(tenantOrderIds.map(idHex));

  const candidateProductOrders =
    tenantProductIds.length > 0
      ? await ordersCol
          .find(
            {
              cashier: { $ne: null, $nin: tenantUserIds },
              'items.product': { $in: tenantProductIds },
            },
            { projection: { _id: 1, cashier: 1 } }
          )
          .toArray()
      : [];

  let deletedCashierOrders = [];
  let crossTenantCashierOrders = [];
  if (candidateProductOrders.length > 0) {
    const candidateCashierIds = [];
    const seenCashierHex = new Set();
    for (const o of candidateProductOrders) {
      const hex = idHex(o.cashier);
      if (hex && !seenCashierHex.has(hex)) {
        seenCashierHex.add(hex);
        candidateCashierIds.push(o.cashier);
      }
    }
    const existingCashiers =
      candidateCashierIds.length > 0
        ? await usersCol
            .find({ _id: { $in: candidateCashierIds } }, { projection: { _id: 1 } })
            .toArray()
        : [];
    const existingCashierSet = new Set(existingCashiers.map((u) => idHex(u._id)));
    deletedCashierOrders = candidateProductOrders.filter(
      (o) => !existingCashierSet.has(idHex(o.cashier))
    );
    crossTenantCashierOrders = candidateProductOrders.filter((o) =>
      existingCashierSet.has(idHex(o.cashier))
    );
  }

  const evidenceOrderIds = [...tenantOrderIds, ...deletedCashierOrders.map((o) => o._id)];
  const returnEvidenceClauses = [];
  if (evidenceOrderIds.length > 0) {
    returnEvidenceClauses.push({ order: { $in: evidenceOrderIds } });
  }
  if (tenantProductIds.length > 0) {
    returnEvidenceClauses.push({ 'items.product': { $in: tenantProductIds } });
  }

  const [returnsByTenantUsers, candidateEvidenceReturns] = await Promise.all([
    returnsCol
      .find(
        { processedBy: { $in: tenantUserIds } },
        { projection: { _id: 1, order: 1, items: 1, refundAmount: 1, reason: 1, processedBy: 1 } }
      )
      .toArray(),
    returnEvidenceClauses.length > 0
      ? returnsCol
          .find(
            {
              processedBy: { $ne: null, $nin: tenantUserIds },
              $or: returnEvidenceClauses,
            },
            { projection: { _id: 1, order: 1, processedBy: 1 } }
          )
          .toArray()
      : Promise.resolve([]),
  ]);

  let deletedProcessorReturns = [];
  let crossTenantProcessorReturns = [];
  if (candidateEvidenceReturns.length > 0) {
    const candidateProcessorIds = [];
    const seenProcessorHex = new Set();
    for (const r of candidateEvidenceReturns) {
      const hex = idHex(r.processedBy);
      if (hex && !seenProcessorHex.has(hex)) {
        seenProcessorHex.add(hex);
        candidateProcessorIds.push(r.processedBy);
      }
    }
    const existingProcessors =
      candidateProcessorIds.length > 0
        ? await usersCol
            .find({ _id: { $in: candidateProcessorIds } }, { projection: { _id: 1 } })
            .toArray()
        : [];
    const existingProcessorSet = new Set(existingProcessors.map((u) => idHex(u._id)));
    deletedProcessorReturns = candidateEvidenceReturns.filter(
      (r) => !existingProcessorSet.has(idHex(r.processedBy))
    );
    crossTenantProcessorReturns = candidateEvidenceReturns.filter((r) =>
      existingProcessorSet.has(idHex(r.processedBy))
    );
  }

  const countDanglingActorRows = async (col, actorField) => {
    const agg = await col
      .aggregate([
        { $match: { [actorField]: { $ne: null } } },
        {
          $lookup: {
            from: LEGACY_COLLECTIONS.users,
            localField: actorField,
            foreignField: '_id',
            as: '_actor',
          },
        },
        { $match: { _actor: { $size: 0 } } },
        { $count: 'n' },
      ])
      .toArray();
    return agg[0]?.n || 0;
  };

  // Count-only checks for orphaned / unowned or source-wide dangling-actor records (never reads other admins' docs)
  const [
    unownedEmployeesCount,
    unownedCategoriesCount,
    unownedProductsCount,
    unownedOrdersCount,
    unownedReturnsCount,
    unownedNotificationsCount,
    sourceWideDeletedCashierOrders,
    sourceWideDeletedProcessorReturns,
  ] = await Promise.all([
    usersCol.countDocuments({
      role: 'employee',
      $or: [{ adminId: null }, { adminId: { $exists: false } }],
    }),
    categoriesCol.countDocuments({ $or: [{ adminId: null }, { adminId: { $exists: false } }] }),
    productsCol.countDocuments({ $or: [{ adminId: null }, { adminId: { $exists: false } }] }),
    ordersCol.countDocuments({ $or: [{ cashier: null }, { cashier: { $exists: false } }] }),
    returnsCol.countDocuments({
      $or: [{ processedBy: null }, { processedBy: { $exists: false } }],
    }),
    notificationsCol.countDocuments({
      $or: [{ adminId: null }, { adminId: { $exists: false } }],
    }),
    countDanglingActorRows(ordersCol, 'cashier'),
    countDanglingActorRows(returnsCol, 'processedBy'),
  ]);

  const findings = [];
  const addFinding = ({ severity, code, collection, count, message, sampleIdHashes = [] }) => {
    if (!count || count <= 0) return;
    findings.push({
      severity,
      code,
      collection,
      count,
      message,
      sampleIdHashes: sampleIdHashes.slice(0, 5),
    });
  };

  // 1. Missing Ownership (source DB has unowned records)
  const unownedEntries = [
    ['users', unownedEmployeesCount, 'Employee accounts missing adminId'],
    ['categories', unownedCategoriesCount, 'Categories missing adminId'],
    ['products', unownedProductsCount, 'Products missing adminId'],
    ['orders', unownedOrdersCount, 'Orders missing cashier'],
    ['returns', unownedReturnsCount, 'Returns missing processedBy'],
    ['notifications', unownedNotificationsCount, 'Notifications missing adminId'],
  ];
  for (const [collection, count, msg] of unownedEntries) {
    if (count > 0) {
      addFinding({
        severity: 'warning',
        code: 'MISSING_OWNERSHIP',
        collection,
        count,
        message: `${msg} exist in source DB and will be excluded from scoped tenant reads.`,
      });
    }
  }

  // 2. Ambiguous Ownership within selected admin scope
  if (selectedAdminDoc.adminId != null) {
    addFinding({
      severity: 'blocker',
      code: 'AMBIGUOUS_OWNERSHIP',
      collection: 'users',
      count: 1,
      message: 'Selected admin unexpectedly has a non-null adminId.',
      sampleIdHashes: [hashId(selectedAdminDoc._id)],
    });
  }

  const badRoleEmployees = employees.filter((e) => e.role !== 'employee');
  if (badRoleEmployees.length > 0) {
    addFinding({
      severity: 'blocker',
      code: 'AMBIGUOUS_OWNERSHIP',
      collection: 'users',
      count: badRoleEmployees.length,
      message: 'Users pointing to selected adminId do not have role "employee".',
      sampleIdHashes: badRoleEmployees.map((e) => hashId(e._id)),
    });
  }

  if (deletedCashierOrders.length > 0) {
    addFinding({
      severity: 'blocker',
      code: 'DELETED_CASHIER_ORDER',
      collection: 'orders',
      count: deletedCashierOrders.length,
      message:
        'Orders referencing selected tenant products have a cashier ObjectId that no longer exists in users (likely hard-deleted employee); ownership must be reconciled before migration.',
      sampleIdHashes: deletedCashierOrders.map((o) => hashId(o._id)),
    });
  }

  if (crossTenantCashierOrders.length > 0) {
    addFinding({
      severity: 'blocker',
      code: 'AMBIGUOUS_OWNERSHIP',
      collection: 'orders',
      count: crossTenantCashierOrders.length,
      message:
        'Orders referencing selected tenant products were billed by a user outside this admin team.',
      sampleIdHashes: crossTenantCashierOrders.map((o) => hashId(o._id)),
    });
  }

  if (deletedProcessorReturns.length > 0) {
    addFinding({
      severity: 'blocker',
      code: 'DELETED_PROCESSOR_RETURN',
      collection: 'returns',
      count: deletedProcessorReturns.length,
      message:
        'Returns linked to selected tenant orders/products have a processedBy ObjectId that no longer exists in users (likely hard-deleted employee); ownership must be reconciled before migration.',
      sampleIdHashes: deletedProcessorReturns.map((r) => hashId(r._id)),
    });
  }

  if (crossTenantProcessorReturns.length > 0) {
    addFinding({
      severity: 'blocker',
      code: 'AMBIGUOUS_OWNERSHIP',
      collection: 'returns',
      count: crossTenantProcessorReturns.length,
      message:
        'Returns linked to selected tenant orders/products were processed by a user outside this admin team.',
      sampleIdHashes: crossTenantProcessorReturns.map((r) => hashId(r._id)),
    });
  }

  const returnsPointingOutsideOrders = returnsByTenantUsers.filter(
    (r) => r.order && !tenantOrderIdSet.has(idHex(r.order))
  );

  // 3. Key Collisions (within tenant + against targetExistingKeys)
  const targetSkus = normalizeKeySet(targetExistingKeys.skus);
  const targetBarcodes = normalizeKeySet(targetExistingKeys.barcodes);
  const targetInvoices = normalizeKeySet(targetExistingKeys.invoiceNos);
  const targetCategories = normalizeKeySet(targetExistingKeys.categoryNames);

  const trackDuplicates = (docs, keyExtractor, existingTargetSet, code, collection, label) => {
    const firstSeen = new Map();
    const collisionSamples = [];
    let collisionCount = 0;

    for (const doc of docs) {
      const rawKey = keyExtractor(doc);
      const normKey = typeof rawKey === 'string' ? rawKey.trim().toLowerCase() : '';
      if (!normKey) continue;

      let collided = false;
      if (firstSeen.has(normKey)) {
        collided = true;
      } else {
        firstSeen.set(normKey, doc._id);
      }

      if (existingTargetSet.has(normKey)) {
        collided = true;
      }

      if (collided) {
        collisionCount += 1;
        pushSampleHash(collisionSamples, doc._id);
      }
    }

    if (collisionCount > 0) {
      addFinding({
        severity: 'blocker',
        code,
        collection,
        count: collisionCount,
        message: `${label} key collision detected (duplicate within tenant or already present in target).`,
        sampleIdHashes: collisionSamples,
      });
    }
  };

  trackDuplicates(
    tenantUsers,
    (u) => u.email,
    new Set(),
    'DUPLICATE_USER_EMAIL',
    'users',
    'User email'
  );
  trackDuplicates(
    categories,
    (c) => c.name,
    targetCategories,
    'DUPLICATE_CATEGORY_NAME',
    'categories',
    'Category name'
  );
  trackDuplicates(
    products,
    (p) => p.sku,
    targetSkus,
    'DUPLICATE_PRODUCT_SKU',
    'products',
    'Product SKU'
  );
  trackDuplicates(
    products,
    (p) => p.barcode,
    targetBarcodes,
    'DUPLICATE_PRODUCT_BARCODE',
    'products',
    'Product barcode'
  );
  trackDuplicates(
    orders,
    (o) => o.invoiceNo,
    targetInvoices,
    'DUPLICATE_INVOICE_NO',
    'orders',
    'Order invoiceNo'
  );

  // 4. Schema Compatibility Checks
  const recordSchemaIssue = (bucket, doc) => {
    bucket.count += 1;
    pushSampleHash(bucket.samples, doc._id);
  };

  const userSchemaIssues = { count: 0, samples: [] };
  for (const u of tenantUsers) {
    if (
      typeof u.email !== 'string' ||
      !u.email.trim() ||
      !VALID_ROLES.has(u.role) ||
      (u.dataVisibility != null && !VALID_VISIBILITY.has(u.dataVisibility)) ||
      (u.permissions != null && !Array.isArray(u.permissions))
    ) {
      recordSchemaIssue(userSchemaIssues, u);
    }
  }
  addFinding({
    severity: 'blocker',
    code: 'INCOMPATIBLE_SCHEMA',
    collection: 'users',
    count: userSchemaIssues.count,
    message: 'User records have missing email, invalid role/visibility, or non-array permissions.',
    sampleIdHashes: userSchemaIssues.samples,
  });

  const categorySchemaIssues = { count: 0, samples: [] };
  for (const c of categories) {
    if (typeof c.name !== 'string' || !c.name.trim()) {
      recordSchemaIssue(categorySchemaIssues, c);
    }
  }
  addFinding({
    severity: 'blocker',
    code: 'INCOMPATIBLE_SCHEMA',
    collection: 'categories',
    count: categorySchemaIssues.count,
    message: 'Category records are missing a non-empty name.',
    sampleIdHashes: categorySchemaIssues.samples,
  });

  const productSchemaIssues = { count: 0, samples: [] };
  for (const p of products) {
    if (
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      typeof p.sku !== 'string' ||
      !p.sku.trim() ||
      !isNonNegativeNumber(p.price) ||
      !isNonNegativeNumber(p.costPrice) ||
      !isFiniteNumber(p.stock) ||
      (p.images != null && !Array.isArray(p.images))
    ) {
      recordSchemaIssue(productSchemaIssues, p);
    }
  }
  addFinding({
    severity: 'blocker',
    code: 'INCOMPATIBLE_SCHEMA',
    collection: 'products',
    count: productSchemaIssues.count,
    message:
      'Product records have invalid name/SKU, negative/non-numeric pricing, invalid stock, or invalid images.',
    sampleIdHashes: productSchemaIssues.samples,
  });

  const orderSchemaIssues = { count: 0, samples: [] };
  for (const o of orders) {
    const validItems =
      Array.isArray(o.items) &&
      o.items.length > 0 &&
      o.items.every(
        (it) =>
          it &&
          typeof it.name === 'string' &&
          it.name.trim() &&
          isNonNegativeNumber(it.price) &&
          typeof it.qty === 'number' &&
          it.qty > 0
      );
    if (
      !validItems ||
      !isNonNegativeNumber(o.grandTotal) ||
      !VALID_PAYMENT_METHODS.has(o.paymentMethod) ||
      (o.status != null && !VALID_ORDER_STATUS.has(o.status))
    ) {
      recordSchemaIssue(orderSchemaIssues, o);
    }
  }
  addFinding({
    severity: 'blocker',
    code: 'INCOMPATIBLE_SCHEMA',
    collection: 'orders',
    count: orderSchemaIssues.count,
    message:
      'Order records have empty/invalid items, negative total, or unsupported status/paymentMethod.',
    sampleIdHashes: orderSchemaIssues.samples,
  });

  const returnSchemaIssues = { count: 0, samples: [] };
  for (const r of returnsByTenantUsers) {
    const validItems =
      Array.isArray(r.items) &&
      r.items.length > 0 &&
      r.items.every(
        (it) =>
          it &&
          typeof it.name === 'string' &&
          it.name.trim() &&
          isNonNegativeNumber(it.price) &&
          typeof it.qty === 'number' &&
          it.qty > 0
      );
    if (!validItems || !isNonNegativeNumber(r.refundAmount)) {
      recordSchemaIssue(returnSchemaIssues, r);
    }
  }
  addFinding({
    severity: 'blocker',
    code: 'INCOMPATIBLE_SCHEMA',
    collection: 'returns',
    count: returnSchemaIssues.count,
    message: 'Return records have empty/invalid items or invalid refundAmount.',
    sampleIdHashes: returnSchemaIssues.samples,
  });

  const notificationSchemaIssues = { count: 0, samples: [] };
  for (const n of notifications) {
    if (
      typeof n.title !== 'string' ||
      !n.title.trim() ||
      typeof n.message !== 'string' ||
      !n.message.trim() ||
      (n.type != null && !VALID_NOTIFICATION_TYPES.has(n.type))
    ) {
      recordSchemaIssue(notificationSchemaIssues, n);
    }
  }
  addFinding({
    severity: 'warning',
    code: 'INCOMPATIBLE_SCHEMA',
    collection: 'notifications',
    count: notificationSchemaIssues.count,
    message: 'Notification records have missing title/message or unexpected type.',
    sampleIdHashes: notificationSchemaIssues.samples,
  });

  // 5. Dangling Reference Checks & Valid Historical Edge Counts
  const categoryIdSet = new Set(categories.map((c) => idHex(c._id)));
  const productIdSet = new Set(products.map((p) => idHex(p._id)));

  let categoryHierarchyEdges = 0;
  const danglingCatParents = [];
  for (const c of categories) {
    if (c.parent == null) continue;
    const parentHex = idHex(c.parent);
    if (!categoryIdSet.has(parentHex) || parentHex === idHex(c._id)) {
      pushSampleHash(danglingCatParents, c._id);
    } else {
      categoryHierarchyEdges += 1;
    }
  }
  let danglingCatParentCount = 0;
  for (const c of categories) {
    if (c.parent == null) continue;
    const parentHex = idHex(c.parent);
    if (!categoryIdSet.has(parentHex) || parentHex === idHex(c._id)) {
      danglingCatParentCount += 1;
    }
  }
  addFinding({
    severity: 'warning',
    code: 'DANGLING_CATEGORY_PARENT',
    collection: 'categories',
    count: danglingCatParentCount,
    message:
      'Sub-categories reference missing, cross-tenant, or self-referential parent categories.',
    sampleIdHashes: danglingCatParents,
  });

  let productCategoryLinks = 0;
  let productSubCategoryLinks = 0;
  let danglingProductCatCount = 0;
  let danglingProductSubCount = 0;
  const danglingProductCatSamples = [];
  const danglingProductSubSamples = [];

  for (const p of products) {
    const catHex = idHex(p.category);
    if (!catHex || !categoryIdSet.has(catHex)) {
      danglingProductCatCount += 1;
      pushSampleHash(danglingProductCatSamples, p._id);
    } else {
      productCategoryLinks += 1;
    }
    if (p.subCategory != null) {
      const subHex = idHex(p.subCategory);
      if (!subHex || !categoryIdSet.has(subHex)) {
        danglingProductSubCount += 1;
        pushSampleHash(danglingProductSubSamples, p._id);
      } else {
        productSubCategoryLinks += 1;
      }
    }
  }

  addFinding({
    severity: 'blocker',
    code: 'DANGLING_PRODUCT_CATEGORY',
    collection: 'products',
    count: danglingProductCatCount,
    message: 'Products reference a missing or cross-tenant primary category.',
    sampleIdHashes: danglingProductCatSamples,
  });
  addFinding({
    severity: 'warning',
    code: 'DANGLING_PRODUCT_SUBCATEGORY',
    collection: 'products',
    count: danglingProductSubCount,
    message: 'Products reference a missing or cross-tenant subCategory.',
    sampleIdHashes: danglingProductSubSamples,
  });

  let orderCashierLinks = 0;
  let orderProductItemLinks = 0;
  let totalOrderLineItems = 0;
  let danglingOrderProductCount = 0;
  const danglingOrderProductSamples = [];

  for (const o of orders) {
    if (tenantUserIdSet.has(idHex(o.cashier))) {
      orderCashierLinks += 1;
    }
    if (Array.isArray(o.items)) {
      for (const item of o.items) {
        totalOrderLineItems += 1;
        if (item?.product && productIdSet.has(idHex(item.product))) {
          orderProductItemLinks += 1;
        } else {
          danglingOrderProductCount += 1;
          pushSampleHash(danglingOrderProductSamples, o._id);
        }
      }
    }
  }

  addFinding({
    severity: 'warning',
    code: 'DANGLING_ORDER_PRODUCT',
    collection: 'orders',
    count: danglingOrderProductCount,
    message:
      'Order line items reference products absent from the tenant catalogue (snapshot name/SKU remains intact).',
    sampleIdHashes: danglingOrderProductSamples,
  });

  let returnOrderLinks = 0;
  let returnProcessorLinks = 0;
  let danglingReturnOrderCount = 0;
  let danglingReturnProductCount = 0;
  const danglingReturnOrderSamples = [];
  const danglingReturnProductSamples = [];

  for (const r of returnsByTenantUsers) {
    if (tenantUserIdSet.has(idHex(r.processedBy))) {
      returnProcessorLinks += 1;
    }
    if (r.order && tenantOrderIdSet.has(idHex(r.order))) {
      returnOrderLinks += 1;
    } else {
      danglingReturnOrderCount += 1;
      pushSampleHash(danglingReturnOrderSamples, r._id);
    }
    if (Array.isArray(r.items)) {
      for (const item of r.items) {
        if (!item?.product || !productIdSet.has(idHex(item.product))) {
          danglingReturnProductCount += 1;
          pushSampleHash(danglingReturnProductSamples, r._id);
        }
      }
    }
  }

  if (returnsPointingOutsideOrders.length > 0 && danglingReturnOrderCount > 0) {
    addFinding({
      severity: 'blocker',
      code: 'DANGLING_RETURN_ORDER',
      collection: 'returns',
      count: danglingReturnOrderCount,
      message: 'Returns processed by tenant users point to missing or cross-tenant orders.',
      sampleIdHashes: danglingReturnOrderSamples,
    });
  } else if (danglingReturnOrderCount > 0) {
    addFinding({
      severity: 'blocker',
      code: 'DANGLING_RETURN_ORDER',
      collection: 'returns',
      count: danglingReturnOrderCount,
      message: 'Returns are missing a valid order reference.',
      sampleIdHashes: danglingReturnOrderSamples,
    });
  }

  addFinding({
    severity: 'warning',
    code: 'DANGLING_RETURN_PRODUCT',
    collection: 'returns',
    count: danglingReturnProductCount,
    message: 'Return items reference products absent from the tenant catalogue.',
    sampleIdHashes: danglingReturnProductSamples,
  });

  let notificationProductLinks = 0;
  let danglingNotificationProductCount = 0;
  const danglingNotificationProductSamples = [];
  for (const n of notifications) {
    if (n.product == null) continue;
    if (productIdSet.has(idHex(n.product))) {
      notificationProductLinks += 1;
    } else {
      danglingNotificationProductCount += 1;
      pushSampleHash(danglingNotificationProductSamples, n._id);
    }
  }
  addFinding({
    severity: 'warning',
    code: 'DANGLING_NOTIFICATION_PRODUCT',
    collection: 'notifications',
    count: danglingNotificationProductCount,
    message: 'Notifications reference a missing or cross-tenant product.',
    sampleIdHashes: danglingNotificationProductSamples,
  });

  // 6. Redacted Stats, Image Refs & Preservation Plan
  const activeProducts = products.filter((p) => p.isActive !== false);
  const inactiveProducts = products.filter((p) => p.isActive === false);
  const mainCategories = categories.filter((c) => c.parent == null);
  const subCategories = categories.filter((c) => c.parent != null);

  let categoryImageCount = 0;
  let productImageRefCount = 0;
  let cloudinaryRefCount = 0;
  let externalRefCount = 0;

  const inspectImageRef = (url) => {
    if (typeof url !== 'string' || !url.trim()) return false;
    if (isCloudinaryUrl(url)) cloudinaryRefCount += 1;
    else externalRefCount += 1;
    return true;
  };

  const hasBrandLogo = inspectImageRef(selectedAdminDoc.brandLogo);
  for (const c of categories) {
    if (inspectImageRef(c.image)) categoryImageCount += 1;
  }
  for (const p of products) {
    if (!Array.isArray(p.images)) continue;
    for (const img of p.images) {
      if (inspectImageRef(img)) productImageRefCount += 1;
    }
  }

  const orderStatusCounts = {
    completed: orders.filter((o) => (o.status || 'Completed') === 'Completed').length,
    partiallyReturned: orders.filter((o) => o.status === 'Partially Returned').length,
    returned: orders.filter((o) => o.status === 'Returned').length,
  };

  const blockers = findings.filter((f) => f.severity === 'blocker').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const infos = findings.filter((f) => f.severity === 'info').length;

  return {
    source: 'happy-hangers',
    mode: 'read-only-preflight',
    readOnly: true,
    checkedAt: new Date().toISOString(),
    selectedAdmin: {
      adminIdHash: hashId(selectedAdminDoc._id),
      hasBrandName: Boolean(String(selectedAdminDoc.brandName || '').trim()),
      hasBrandLogo,
      brandLogoHost: parseUrlHost(selectedAdminDoc.brandLogo),
      hasPhoneNumber: Boolean(String(selectedAdminDoc.phoneNumber || '').trim()),
      hasWebsiteUrl: Boolean(String(selectedAdminDoc.websiteUrl || '').trim()),
    },
    counts: {
      users: {
        total: tenantUsers.length,
        admins: 1,
        employees: employees.length,
        dataVisibilityAll: employees.filter((e) => (e.dataVisibility || 'all') === 'all').length,
        dataVisibilityOwn: employees.filter((e) => e.dataVisibility === 'own').length,
      },
      categories: {
        total: categories.length,
        main: mainCategories.length,
        sub: subCategories.length,
        active: categories.filter((c) => c.isActive !== false).length,
        inactive: categories.filter((c) => c.isActive === false).length,
      },
      products: {
        total: products.length,
        active: activeProducts.length,
        inactive: inactiveProducts.length,
        onSale: products.filter((p) => p.onSale === true).length,
        withBarcode: products.filter((p) => typeof p.barcode === 'string' && p.barcode.trim())
          .length,
        withImages: products.filter((p) => Array.isArray(p.images) && p.images.length > 0).length,
        totalImageRefs: productImageRefCount,
      },
      orders: {
        total: orders.length,
        ...orderStatusCounts,
        totalLineItems: totalOrderLineItems,
      },
      returns: {
        total: returnsByTenantUsers.length,
        totalLineItems: returnsByTenantUsers.reduce(
          (sum, r) => sum + (Array.isArray(r.items) ? r.items.length : 0),
          0
        ),
      },
      notifications: {
        total: notifications.length,
        unread: notifications.filter((n) => n.isRead === false).length,
        read: notifications.filter((n) => n.isRead === true).length,
      },
    },
    sourceWideUnassignable: {
      scope: 'source-database-count-only',
      unownedEmployees: unownedEmployeesCount,
      unownedCategories: unownedCategoriesCount,
      unownedProducts: unownedProductsCount,
      unownedOrdersNullCashier: unownedOrdersCount,
      unownedReturnsNullProcessor: unownedReturnsCount,
      unownedNotifications: unownedNotificationsCount,
      ordersWithDeletedCashier: sourceWideDeletedCashierOrders,
      returnsWithDeletedProcessor: sourceWideDeletedProcessorReturns,
    },
    preservationPlan: {
      identifiers: {
        preserveObjectIds: true,
        preserveSkus: products.filter((p) => typeof p.sku === 'string' && p.sku.trim()).length,
        preserveBarcodes: products.filter((p) => typeof p.barcode === 'string' && p.barcode.trim())
          .length,
        preserveInvoiceNos: orders.filter(
          (o) => typeof o.invoiceNo === 'string' && o.invoiceNo.trim()
        ).length,
        softDeletedProductsPreserved: inactiveProducts.length,
      },
      historicalLinks: {
        categoryHierarchyEdges,
        productCategoryLinks,
        productSubCategoryLinks,
        orderCashierLinks,
        orderProductItemLinks,
        returnOrderLinks,
        returnProcessorLinks,
        notificationProductLinks,
      },
      branding: {
        preserveFields: [...BRAND_FIELDS],
        presentFields: BRAND_FIELDS.filter((k) =>
          Boolean(String(selectedAdminDoc[k] || '').trim())
        ),
        targetMapping: {
          brandName: 'branches.store_name / tenant_registry.shop_name',
          brandLogo: 'branches.logo / tenant_registry.metadata.brandLogo',
          phoneNumber: 'branches.store_telephone',
          websiteUrl: 'branches.website_url / settings.receipt_website',
        },
      },
      imageReferences: {
        brandLogoPresent: hasBrandLogo,
        categoryImageCount,
        productImageRefCount,
        cloudinaryRefCount,
        externalRefCount,
        strategy: 'preserve-existing-urls-without-reupload-in-preflight',
      },
    },
    findings,
    summary: {
      blockers,
      warnings,
      infos,
      readyForMigration: blockers === 0,
    },
  };
}

module.exports = {
  LEGACY_COLLECTIONS,
  HappyHangersPreflightError,
  runHappyHangersPreflight,
};
