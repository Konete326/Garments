'use strict';

const mongoose = require('mongoose');
const { ObjectId } = require('mongodb');
const { TenantUriError } = require('../utils/tenant-uri-crypto');

const SYNC_COLLECTIONS = [
  'categories',
  'items',
  'customers',
  'suppliers',
  'sales',
  'expenses',
  'receivings',
  'purchase_orders',
  'branches',
  'payment_fields',
  'users',
];

const CHUNK_SIZE = 20;
const statusByTenant = new Map();
const inFlightSync = new Map();
let backgroundTimer = null;

function safeMirrorDbName(tenantId) {
  const slug = String(tenantId || 'default')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 40);
  return `posnic_offline_${slug || 'default'}`;
}

function getOfflineMirrorConnection(tenantId, baseConnection = mongoose.connection) {
  if (
    !baseConnection ||
    baseConnection.readyState !== 1 ||
    typeof baseConnection.useDb !== 'function'
  ) {
    throw new TenantUriError(
      'Local offline mirror database is unavailable',
      'OFFLINE_MIRROR_UNAVAILABLE',
      503
    );
  }
  const dbName = safeMirrorDbName(tenantId);
  const mirrorConn = baseConnection.useDb(dbName, { useCache: true });
  return {
    connection: mirrorConn,
    db: mirrorConn.db,
    dbName,
  };
}

function getOrInitStatus(tenantId) {
  const key = String(tenantId || '')
    .trim()
    .toLowerCase();
  if (!key) {
    return {
      state: 'synced',
      pendingCount: 0,
      lastSyncedAt: null,
      lastError: null,
      mode: 'online',
    };
  }
  if (!statusByTenant.has(key)) {
    statusByTenant.set(key, {
      state: 'synced',
      pendingCount: 0,
      lastSyncedAt: null,
      lastError: null,
      mode: 'online',
    });
  }
  return statusByTenant.get(key);
}

function setTenantSyncStatus(tenantId, patch = {}) {
  const key = String(tenantId || '')
    .trim()
    .toLowerCase();
  if (!key) return getOrInitStatus('');
  const next = {
    ...getOrInitStatus(key),
    ...patch,
  };
  statusByTenant.set(key, next);
  return next;
}

async function getTenantSyncStatus(tenantId, baseConnection = mongoose.connection) {
  const key = String(tenantId || '')
    .trim()
    .toLowerCase();
  if (!key) {
    return {
      state: 'synced',
      pendingCount: 0,
      lastSyncedAt: null,
      lastError: null,
      mode: 'online',
    };
  }
  const current = getOrInitStatus(key);
  try {
    if (baseConnection && baseConnection.readyState === 1) {
      const { db } = getOfflineMirrorConnection(key, baseConnection);
      const pendingCount = await db
        .collection('offline_sync_journal')
        .countDocuments({ status: 'pending' });
      const nextState =
        current.state === 'syncing'
          ? 'syncing'
          : pendingCount > 0 && current.state !== 'offline'
            ? 'pending'
            : current.state;
      return setTenantSyncStatus(key, { pendingCount, state: nextState });
    }
  } catch {
    // Return in-memory status if mirror check fails
  }
  return { ...current };
}

function isTransientNetworkError(err) {
  if (!err) return false;
  const nonTransientCodes = new Set([
    'TENANT_SUSPENDED',
    'TENANT_TRIAL_EXPIRED',
    'TENANT_NOT_FOUND',
    'TENANT_URI_INVALID',
    'TENANT_URI_MISSING',
    'TENANT_URI_REQUIRED',
  ]);
  if (err instanceof TenantUriError && nonTransientCodes.has(err.code)) {
    return false;
  }
  if (err.code === 'TENANT_CONNECTION_FAILED') return true;
  const msg = String(err.message || '').toLowerCase();
  const name = String(err.name || '');
  return (
    name === 'MongoNetworkError' ||
    name === 'MongoServerSelectionError' ||
    msg.includes('failed to connect') ||
    msg.includes('timed out') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again')
  );
}

function inferCollectionFromPath(reqPath) {
  const p = String(reqPath || '').toLowerCase();
  for (const col of SYNC_COLLECTIONS) {
    if (p.includes(col)) return col;
  }
  if (p.includes('product')) return 'items';
  if (p.includes('order')) return 'sales';
  return 'general';
}

async function recordOfflineMutation({ tenantId, mirrorDb, method, path, body, collectionHint }) {
  if (!mirrorDb || !tenantId) return null;
  const entry = {
    _id: new ObjectId(),
    tenant_id: String(tenantId).toLowerCase(),
    method: String(method || 'POST').toUpperCase(),
    path: String(path || ''),
    collection_hint: collectionHint || inferCollectionFromPath(path),
    body: body && typeof body === 'object' ? body : {},
    status: 'pending',
    created_at: new Date(),
  };
  await mirrorDb.collection('offline_sync_journal').insertOne(entry);
  const pendingCount = await mirrorDb
    .collection('offline_sync_journal')
    .countDocuments({ status: 'pending' });
  setTenantSyncStatus(tenantId, {
    state: 'offline',
    mode: 'offline-mirror',
    pendingCount,
  });
  return entry;
}

async function syncOfflineCollectionsToAtlas({ mirrorDb, atlasDb, tenantId }) {
  if (!mirrorDb || !atlasDb) {
    throw new Error('Both mirrorDb and atlasDb are required for sync');
  }

  let syncedDocs = 0;
  for (const colName of SYNC_COLLECTIONS) {
    const docs = await mirrorDb.collection(colName).find({}).toArray();
    for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
      const chunk = docs.slice(i, i + CHUNK_SIZE);
      const ops = chunk.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id },
          update: { $set: doc },
          upsert: true,
        },
      }));
      if (ops.length > 0) {
        await atlasDb.collection(colName).bulkWrite(ops, { ordered: false });
        syncedDocs += ops.length;
      }
    }
  }

  await mirrorDb
    .collection('offline_sync_journal')
    .updateMany({ status: 'pending' }, { $set: { status: 'synced', synced_at: new Date() } });

  const nowIso = new Date().toISOString();
  const status = setTenantSyncStatus(tenantId, {
    state: 'synced',
    pendingCount: 0,
    lastSyncedAt: nowIso,
    lastError: null,
    mode: 'online',
  });

  return { syncedDocs, status };
}

async function triggerTenantSync(tenantId, { registryService, resolver, baseConnection } = {}) {
  const key = String(tenantId || '')
    .trim()
    .toLowerCase();
  if (!key) {
    return getOrInitStatus('');
  }
  if (inFlightSync.has(key)) {
    return inFlightSync.get(key);
  }

  const run = (async () => {
    const conn = baseConnection || mongoose.connection;
    const { db: mirrorDb } = getOfflineMirrorConnection(key, conn);
    setTenantSyncStatus(key, { state: 'syncing', lastError: null });

    let resolved = null;
    try {
      const activeRegistry = registryService;
      const activeResolver = resolver;
      if (!activeRegistry || !activeResolver) {
        throw new TenantUriError('Sync resolver unavailable', 'TENANT_CONNECTION_FAILED', 503);
      }

      resolved = await activeResolver.resolveForTenant(key, {
        registryService: activeRegistry,
        strict: true,
        acquire: true,
      });

      const { status } = await syncOfflineCollectionsToAtlas({
        mirrorDb,
        atlasDb: resolved.db,
        tenantId: key,
      });
      return status;
    } catch (err) {
      const pendingCount = await mirrorDb
        .collection('offline_sync_journal')
        .countDocuments({ status: 'pending' })
        .catch(() => getOrInitStatus(key).pendingCount);
      return setTenantSyncStatus(key, {
        state: 'offline',
        mode: 'offline-mirror',
        pendingCount,
        lastError: err?.message || 'Sync failed',
      });
    } finally {
      if (resolved?.uriFingerprint && resolver && typeof resolver._release === 'function') {
        resolver._release(resolved.uriFingerprint);
      }
      inFlightSync.delete(key);
    }
  })();

  inFlightSync.set(key, run);
  return run;
}

function startBackgroundSyncLoop({ registryService, resolver, intervalMs = 30000 } = {}) {
  if (backgroundTimer) return backgroundTimer;
  backgroundTimer = setInterval(
    () => {
      for (const [tenantId, st] of statusByTenant.entries()) {
        if (st.pendingCount > 0 || st.state === 'offline' || st.state === 'pending') {
          void triggerTenantSync(tenantId, { registryService, resolver }).catch(() => {});
        }
      }
    },
    Math.max(5000, Number(intervalMs) || 30000)
  );
  if (typeof backgroundTimer.unref === 'function') {
    backgroundTimer.unref();
  }
  return backgroundTimer;
}

function stopBackgroundSyncLoop() {
  if (backgroundTimer) {
    clearInterval(backgroundTimer);
    backgroundTimer = null;
  }
}

module.exports = {
  SYNC_COLLECTIONS,
  CHUNK_SIZE,
  safeMirrorDbName,
  getOfflineMirrorConnection,
  getTenantSyncStatus,
  setTenantSyncStatus,
  isTransientNetworkError,
  recordOfflineMutation,
  syncOfflineCollectionsToAtlas,
  triggerTenantSync,
  startBackgroundSyncLoop,
  stopBackgroundSyncLoop,
};
