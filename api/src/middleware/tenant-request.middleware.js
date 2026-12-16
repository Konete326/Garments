'use strict';

const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { promisify } = require('util');
const config = require('../config/config');
const { currentTenant, currentSecret, runWithTenant } = require('../db/tenant-context');
const { createTenantUriResolver } = require('../db/tenant-uri-resolver');
const { TenantRegistryService } = require('../services/tenant-registry.service');
const {
  isTransientNetworkError,
  getOfflineMirrorConnection,
  setTenantSyncStatus,
  recordOfflineMutation,
  startBackgroundSyncLoop,
} = require('../services/tenant-offline-sync.service');

let defaultRegistryService = null;
let defaultResolver = null;

function getDefaultRegistryService() {
  if (!defaultRegistryService) {
    defaultRegistryService = new TenantRegistryService({ connection: mongoose.connection });
  }
  return defaultRegistryService;
}

function getDefaultResolver() {
  if (!defaultResolver) {
    defaultResolver = createTenantUriResolver({
      maxConnections: 30,
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 5000,
    });
  }
  return defaultResolver;
}

function extractJwtToken(req) {
  const authHeader = req.headers && req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && !token.startsWith('posnic_')) {
      return token;
    }
  }
  if (req.cookies && req.cookies.jwt) {
    return req.cookies.jwt;
  }
  return null;
}

function createTenantRequestMiddleware({ registryService, resolver } = {}) {
  return async function tenantRequestMiddleware(req, res, next) {
    const token = extractJwtToken(req);
    if (!token) {
      return next();
    }

    let decoded;
    try {
      const secret = currentTenant()
        ? currentSecret('JWT_SECRET', process.env.JWT_SECRET || config.jwt.secret)
        : process.env.JWT_SECRET || config.jwt.secret;
      decoded = await promisify(jwt.verify)(token, secret);
    } catch (_) {
      // Let route-level auth/protect return the standard 401 response
      return next();
    }

    if (!decoded || !decoded.tenant_id || decoded.db_mode !== 'dedicated_uri') {
      return next();
    }

    const activeRegistry = registryService || getDefaultRegistryService();
    const activeResolver = resolver || getDefaultResolver();

    let resolved;
    try {
      resolved = await activeResolver.resolveForTenant(decoded.tenant_id, {
        registryService: activeRegistry,
        strict: true,
        acquire: true,
      });
    } catch (err) {
      if (isTransientNetworkError(err) && mongoose.connection?.readyState === 1) {
        try {
          const mirror = getOfflineMirrorConnection(decoded.tenant_id);
          if (typeof res.setHeader === 'function') {
            res.setHeader('X-Sync-Mode', 'offline-mirror');
          }
          req.tenantOfflineMode = true;
          req.tenantTokenClaims = decoded;
          setTenantSyncStatus(decoded.tenant_id, {
            state: 'offline',
            mode: 'offline-mirror',
            lastError: err?.message || 'Atlas unreachable',
          });

          if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(req.method || '').toUpperCase())) {
            res.once('finish', () => {
              if ((res.statusCode || 200) < 400) {
                void recordOfflineMutation({
                  tenantId: decoded.tenant_id,
                  mirrorDb: mirror.db,
                  method: req.method,
                  path: req.originalUrl || req.url || '',
                  body: req.body,
                }).catch(() => {});
              }
            });
          }

          return runWithTenant(
            {
              db: mirror.db,
              connection: mirror.connection,
              tenantDb: mirror.dbName,
              tenantId: decoded.tenant_id,
              offlineMirror: true,
            },
            () => next()
          );
        } catch (_) {
          // Fall through to fail-closed error below if local mirror is also unavailable
        }
      }

      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 503;
      return res.status(status).json({
        type: 'error',
        status: 'error',
        code: err?.code || 'TENANT_UNAVAILABLE',
        message: err?.message || 'Tenant database is unavailable.',
        data: null,
      });
    }

    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Sync-Mode', 'online');
    }

    let released = false;
    const releaseOnce = () => {
      if (released) return;
      released = true;
      if (resolved.uriFingerprint && typeof activeResolver._release === 'function') {
        activeResolver._release(resolved.uriFingerprint);
      }
    };
    res.once('finish', releaseOnce);
    res.once('close', releaseOnce);

    req.tenantMeta = resolved.tenant;
    req.tenantTokenClaims = decoded;

    return runWithTenant(
      {
        db: resolved.db,
        connection: resolved.connection,
        tenantDb: resolved.connection?.name || '',
        tenantId: decoded.tenant_id,
      },
      () => next()
    );
  };
}

module.exports = {
  createTenantRequestMiddleware,
  tenantRequestMiddleware: createTenantRequestMiddleware(),
  getDefaultRegistryService,
  getDefaultResolver,
  startBackgroundSyncLoop,
};
