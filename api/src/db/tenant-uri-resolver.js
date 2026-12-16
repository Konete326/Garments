'use strict';

const mongoose = require('mongoose');
const { runWithTenant } = require('./tenant-context');
const {
  TenantUriError,
  validateTenantMongoUri,
  redactMongoUri,
  fingerprintTenantUri,
} = require('../utils/tenant-uri-crypto');

class TenantUriResolver {
  constructor({
    maxConnections = 25,
    maxPoolSize = 5,
    serverSelectionTimeoutMS = 8000,
    idleTtlMs = 15 * 60 * 1000,
  } = {}) {
    this.maxConnections = Math.max(1, Number(maxConnections) || 25);
    this.maxPoolSize = Math.max(1, Number(maxPoolSize) || 5);
    this.serverSelectionTimeoutMS = Math.max(200, Number(serverSelectionTimeoutMS) || 8000);
    this.idleTtlMs = Math.max(0, Number(idleTtlMs) || 0);
    this._entries = new Map();
    this._inFlight = new Map();
  }

  _touchEntry(key, entry) {
    entry.lastUsedAt = Date.now();
    this._entries.delete(key);
    this._entries.set(key, entry);
  }

  _closeHandle(connection) {
    if (!connection || typeof connection.close !== 'function') return Promise.resolve();
    return connection.close().catch(() => {});
  }

  _pruneIdleSync() {
    if (!this.idleTtlMs) return;
    const cutoff = Date.now() - this.idleTtlMs;
    for (const [k, entry] of this._entries.entries()) {
      if (entry.inUseCount <= 0 && entry.lastUsedAt < cutoff) {
        this._entries.delete(k);
        void this._closeHandle(entry.connection);
      }
    }
  }

  _ensureCapacityForNewSlot() {
    while (this._entries.size + this._inFlight.size >= this.maxConnections) {
      let candidateKey = null;
      for (const [k, entry] of this._entries.entries()) {
        if (entry.inUseCount <= 0) {
          candidateKey = k;
          break;
        }
      }
      if (!candidateKey) {
        throw new TenantUriError(
          'Tenant database connection pool is at capacity',
          'TENANT_POOL_AT_CAPACITY',
          503
        );
      }
      const evicted = this._entries.get(candidateKey);
      this._entries.delete(candidateKey);
      if (evicted?.connection) {
        void this._closeHandle(evicted.connection);
      }
    }
  }

  _acquire(key) {
    const entry = this._entries.get(key);
    if (!entry) return false;
    entry.inUseCount += 1;
    this._touchEntry(key, entry);
    return true;
  }

  _release(key) {
    const entry = this._entries.get(key);
    if (!entry) return;
    entry.inUseCount = Math.max(0, entry.inUseCount - 1);
    entry.lastUsedAt = Date.now();
  }

  async getConnection(uri, expectedFingerprintOrOpts) {
    const parsed = validateTenantMongoUri(uri);
    const canonicalKey = fingerprintTenantUri(parsed.normalized);

    let expectedFingerprint = null;
    let acquire = false;
    if (typeof expectedFingerprintOrOpts === 'string') {
      expectedFingerprint = expectedFingerprintOrOpts;
    } else if (expectedFingerprintOrOpts && typeof expectedFingerprintOrOpts === 'object') {
      expectedFingerprint = expectedFingerprintOrOpts.expectedFingerprint || null;
      acquire = Boolean(expectedFingerprintOrOpts.acquire);
    }

    if (expectedFingerprint && String(expectedFingerprint).trim() !== canonicalKey) {
      throw new TenantUriError('Tenant URI fingerprint mismatch', 'TENANT_URI_INVALID', 400);
    }

    this._pruneIdleSync();

    const cached = this._entries.get(canonicalKey);
    if (cached) {
      if (cached.connection && cached.connection.readyState === 1 && cached.connection.db) {
        if (acquire) {
          this._acquire(canonicalKey);
        } else {
          this._touchEntry(canonicalKey, cached);
        }
        return cached.connection;
      }
      if (cached.inUseCount <= 0) {
        this._entries.delete(canonicalKey);
        void this._closeHandle(cached.connection);
      }
    }

    if (this._inFlight.has(canonicalKey)) {
      const conn = await this._inFlight.get(canonicalKey);
      if (acquire) {
        this._acquire(canonicalKey);
      }
      return conn;
    }

    // Check & reserve capacity synchronously BEFORE storing _inFlight so concurrent connects
    // for distinct URIs cannot exceed maxConnections or evict in-use entries.
    this._ensureCapacityForNewSlot();

    const connectPromise = (async () => {
      let conn = null;
      try {
        conn = await mongoose
          .createConnection(parsed.normalized, {
            maxPoolSize: this.maxPoolSize,
            serverSelectionTimeoutMS: this.serverSelectionTimeoutMS,
          })
          .asPromise();

        if (!conn || conn.readyState !== 1 || !conn.db) {
          throw new Error('Connection did not open cleanly');
        }

        const entry = {
          connection: conn,
          lastUsedAt: Date.now(),
          inUseCount: acquire ? 1 : 0,
          dbName: parsed.dbName,
        };
        this._entries.set(canonicalKey, entry);
        return conn;
      } catch (err) {
        if (conn) {
          void this._closeHandle(conn);
        }
        if (err instanceof TenantUriError) throw err;
        throw new TenantUriError(
          `Failed to connect to tenant database (${redactMongoUri(parsed.normalized)})`,
          'TENANT_CONNECTION_FAILED',
          503
        );
      } finally {
        this._inFlight.delete(canonicalKey);
      }
    })();

    this._inFlight.set(canonicalKey, connectPromise);
    return await connectPromise;
  }

  async resolveForTenant(tenantKey, { registryService, strict = true, acquire = false } = {}) {
    if (!registryService || typeof registryService.resolveDecryptedUri !== 'function') {
      throw new TenantUriError(
        'Central tenant registry service is required',
        'CENTRAL_REGISTRY_UNAVAILABLE',
        503
      );
    }

    const resolved = await registryService.resolveDecryptedUri(tenantKey);
    if (resolved.mode === 'shared_legacy') {
      if (strict) {
        throw new TenantUriError(
          'Dedicated tenant MongoDB URI is required in strict mode',
          'TENANT_URI_REQUIRED',
          503
        );
      }
      return {
        mode: 'shared_legacy',
        tenant: resolved.tenant,
      };
    }

    const canonicalKey = fingerprintTenantUri(resolved.uri);
    const connection = await this.getConnection(resolved.uri, {
      expectedFingerprint: canonicalKey,
      acquire,
    });
    return {
      mode: 'dedicated_uri',
      connection,
      db: connection.db,
      tenant: resolved.tenant,
      uriFingerprint: canonicalKey,
    };
  }

  async runInTenantUriScope(
    tenantKey,
    fn,
    { registryService, secrets, strict = true, sharedConnection = null } = {}
  ) {
    if (typeof fn !== 'function') {
      throw new Error('runInTenantUriScope requires a callback function');
    }

    const resolved = await this.resolveForTenant(tenantKey, {
      registryService,
      strict,
      acquire: true,
    });
    if (resolved.mode === 'shared_legacy') {
      if (!sharedConnection || !sharedConnection.db) {
        throw new TenantUriError(
          'Shared fallback connection is not ready',
          'TENANT_CONNECTION_FAILED',
          503
        );
      }
      return runWithTenant(
        {
          db: sharedConnection.db,
          connection: sharedConnection,
          tenantDb: sharedConnection.name,
          tenantId: resolved.tenant.tenant_id,
          secrets,
        },
        fn
      );
    }

    try {
      return await runWithTenant(
        {
          db: resolved.db,
          connection: resolved.connection,
          tenantDb: resolved.connection.name,
          tenantId: resolved.tenant.tenant_id,
          secrets,
        },
        fn
      );
    } finally {
      this._release(resolved.uriFingerprint);
    }
  }

  async evict(uriFingerprint) {
    const key = String(uriFingerprint || '').trim();
    if (!key) return false;
    const entry = this._entries.get(key);
    if (!entry) return false;
    if (entry.inUseCount > 0) {
      return false;
    }
    this._entries.delete(key);
    await this._closeHandle(entry.connection);
    return true;
  }

  stats() {
    return {
      activeCount: this._entries.size,
      maxConnections: this.maxConnections,
      inFlightCount: this._inFlight.size,
    };
  }

  async closeAll() {
    const closing = [];
    for (const entry of this._entries.values()) {
      closing.push(this._closeHandle(entry.connection));
    }
    this._entries.clear();
    this._inFlight.clear();
    await Promise.all(closing);
  }
}

function createTenantUriResolver(options) {
  return new TenantUriResolver(options);
}

module.exports = {
  TenantUriResolver,
  createTenantUriResolver,
};
