'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { ObjectId } = require('mongodb');
const {
  DEFAULT_ACCESS,
  USER_TYPES,
  REGISTER_STATUS,
  DEFAULTS,
} = require('../constants/install.constants');
const { TenantUriError } = require('../utils/tenant-uri-crypto');
const {
  getDefaultRegistryService,
  getDefaultResolver,
} = require('../middleware/tenant-request.middleware');
const {
  inspectDatabaseUri,
  exportTenantBundle,
  importIntoTenant,
  startImportJob,
  getImportJobProgress,
} = require('../services/tenant-data-transfer.service');

function slugifyTenantId(shopName) {
  const base = String(shopName || 'tenant')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'store'}-${suffix}`;
}

async function bootstrapDedicatedTenantDb({ tenant, password, registryService, resolver }) {
  const resolved = await resolver.resolveForTenant(tenant.tenant_id, {
    registryService,
    strict: true,
    acquire: true,
  });

  try {
    const db = resolved.db;
    const now = new Date();
    const oneYearLater = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    const licenseOid = new ObjectId(tenant.license_id);
    const branchOid = new ObjectId();
    const userOid = new ObjectId(tenant.license_id);

    const branchesCol = db.collection('branches');
    const usersCol = db.collection('users');

    const existingBranch = await branchesCol.findOne({ license: licenseOid });
    const branchId = existingBranch?._id || branchOid;
    const defaults = tenant.profile_defaults || {};

    if (!existingBranch) {
      await branchesCol.insertOne({
        _id: branchId,
        license: licenseOid,
        branch_name: tenant.shop_name,
        store_name: tenant.shop_name,
        is_main: true,
        store_email: tenant.owner_email,
        store_telephone: defaults.phone || '',
        store_address: defaults.address || '',
        city: defaults.city || '',
        website: defaults.website || '',
        receipt_footer: defaults.receipt_footer || '',
        logo_url: defaults.logo_url || '',
        country: DEFAULTS.COUNTRY || 'Pakistan',
        country_id: DEFAULTS.COUNTRY_ID || '167',
        currency_code: DEFAULTS.CURRENCY_CODE || 'PKR',
        currency_symbol: 'Rs',
        time_zone: DEFAULTS.TIME_ZONE || 'Asia/Karachi',
        business_type: DEFAULTS.BUSINESS_TYPE || 'garments',
        status: '1',
        created_date: now,
        updated_date: now,
      });
    }

    const existingUser = await usersCol.findOne({ email: tenant.owner_email });
    if (!existingUser) {
      const nameParts = String(tenant.owner_name || tenant.shop_name || 'Store Admin')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const firstname = nameParts[0] || 'Store';
      const lastname = nameParts.slice(1).join(' ') || 'Admin';
      const base64Pass = Buffer.from(String(password)).toString('base64');
      const hashedPassword = await bcrypt.hash(base64Pass, 10);

      await usersCol.insertOne({
        _id: userOid,
        firstname,
        lastname,
        name: tenant.owner_name || tenant.shop_name,
        username: tenant.owner_email,
        email: tenant.owner_email,
        phone: defaults.phone || '',
        password: hashedPassword,
        role: 'admin',
        usertype: USER_TYPES.SUPER_ADMIN || 'super_admin',
        is_platform_super_admin: false,
        activate: true,
        apikey: '',
        access: DEFAULT_ACCESS,
        branch_access: [{ branch_id: branchId }],
        printing_design: '',
        image: defaults.logo_url || DEFAULTS.IMAGE || '',
        register_status: REGISTER_STATUS.CLOSED || 'Closed',
        license: licenseOid,
        plan: {
          name: DEFAULTS.PLAN_NAME,
          read: true,
          max_sales: DEFAULTS.MAX_SALES,
          plan_expire: oneYearLater,
        },
        plan_access: [],
        created_date: now,
        updated_date: now,
        expired_date: oneYearLater,
      });
    }

    return {
      branchId: String(branchId),
      userId: String(existingUser?._id || userOid),
    };
  } finally {
    if (resolved.uriFingerprint && typeof resolver._release === 'function') {
      resolver._release(resolved.uriFingerprint);
    }
  }
}

function handleControllerError(res, err, fallbackMessage, { isTenantCreate = false } = {}) {
  if (err instanceof TenantUriError) {
    return res.status(err.statusCode || 400).json({
      type: 'error',
      message: err.message,
      code: err.code,
      data: null,
    });
  }
  if (isTenantCreate && err && err.code === 11000) {
    return res.status(409).json({
      type: 'error',
      message: 'A tenant with this identifier or email already exists.',
      data: null,
    });
  }
  return res.status(500).json({
    type: 'error',
    message: (err && err.message) || fallbackMessage,
    data: null,
  });
}

function createSuperadminTenantsController({ registryService, resolver } = {}) {
  const getRegistry = () => registryService || getDefaultRegistryService();
  const getResolver = () => resolver || getDefaultResolver();

  return {
    async listTenants(req, res) {
      try {
        const result = await getRegistry().listTenants({
          search: req.query?.search,
          status: req.query?.status,
          page: req.query?.page,
          limit: req.query?.limit,
        });
        return res.status(200).json({
          type: 'success',
          message: 'Tenants loaded',
          data: result,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to load tenants.');
      }
    },

    async testUri(req, res) {
      try {
        const mongodbUri = String(req.body?.mongodb_uri || '').trim();
        if (!mongodbUri) {
          return res.status(400).json({
            type: 'error',
            message: 'MongoDB URI is required.',
            data: null,
          });
        }
        const result = await inspectDatabaseUri(mongodbUri);
        const summaryMsg = result.hasData
          ? `Connected to ${result.dbName} (${result.latencyMs}ms) — ${result.counts.total} records found`
          : `Connected to ${result.dbName} (${result.latencyMs}ms) — empty database`;
        return res.status(200).json({
          type: 'success',
          message: summaryMsg,
          data: result,
        });
      } catch (err) {
        return handleControllerError(res, err, 'MongoDB connection test failed.');
      }
    },

    async createTenant(req, res) {
      const registry = getRegistry();
      const activeResolver = getResolver();
      let createdTenant = null;

      try {
        const body = req.body || {};
        const shopName = String(body.shop_name || '').trim();
        const ownerName = String(body.owner_name || '').trim();
        const ownerEmail = String(body.owner_email || '')
          .trim()
          .toLowerCase();
        const password = typeof body.password === 'string' ? body.password : '';
        const mongodbUri = String(body.mongodb_uri || '').trim();
        const profileDefaults =
          body.profile_defaults && typeof body.profile_defaults === 'object'
            ? body.profile_defaults
            : {};
        const planType = body.plan_type === 'trial' ? 'trial' : 'paid';
        const trialDays = body.trial_days !== undefined ? Number(body.trial_days) : 30;
        const trialEndsAt = body.trial_ends_at || null;

        if (!shopName || !ownerName || !ownerEmail || !password || !mongodbUri) {
          return res.status(400).json({
            type: 'error',
            message: 'shop_name, owner_name, owner_email, password, and mongodb_uri are required.',
            data: null,
          });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ownerEmail)) {
          return res.status(400).json({
            type: 'error',
            message: 'Enter a valid admin email address.',
            data: null,
          });
        }
        if (password.length < 6) {
          return res.status(400).json({
            type: 'error',
            message: 'Password must be at least 6 characters.',
            data: null,
          });
        }

        const existingByEmail = await registry._model().findOne({ owner_email: ownerEmail }).lean();
        if (existingByEmail) {
          return res.status(409).json({
            type: 'error',
            message: 'A store admin with this email already exists.',
            data: null,
          });
        }

        const tenantId = body.tenant_id
          ? String(body.tenant_id).trim().toLowerCase()
          : slugifyTenantId(shopName);
        const licenseId = new mongoose.Types.ObjectId();

        createdTenant = await registry.registerTenant({
          tenant_id: tenantId,
          license_id: licenseId,
          shop_name: shopName,
          owner_name: ownerName,
          owner_email: ownerEmail,
          password,
          profile_defaults: profileDefaults,
          plan_type: planType,
          trial_days: trialDays,
          trial_ends_at: trialEndsAt,
          mongodb_uri: mongodbUri,
          db_mode: 'dedicated_uri',
          status: 'active',
        });

        await bootstrapDedicatedTenantDb({
          tenant: createdTenant,
          password,
          registryService: registry,
          resolver: activeResolver,
        });

        return res.status(201).json({
          type: 'success',
          message: `${shopName} created with dedicated database`,
          data: createdTenant,
        });
      } catch (err) {
        if (createdTenant?.tenant_id) {
          await registry.deleteTenant(createdTenant.tenant_id).catch(() => {});
        }
        return handleControllerError(res, err, 'Failed to create store tenant.', {
          isTenantCreate: true,
        });
      }
    },

    async updateTenant(req, res) {
      try {
        const tenantId = req.params.tenantId;
        const body = req.body || {};
        const updated = await getRegistry().updateTenant(tenantId, body);

        // Sync password or profile updates to the tenant's dedicated DB when active
        if (
          updated.status === 'active' &&
          updated.db_mode === 'dedicated_uri' &&
          (body.password || body.profile_defaults || body.shop_name || body.owner_name)
        ) {
          try {
            const activeResolver = getResolver();
            const resolved = await activeResolver.resolveForTenant(updated.tenant_id, {
              registryService: getRegistry(),
              strict: true,
              acquire: true,
            });
            try {
              const db = resolved.db;
              const now = new Date();
              if (typeof body.password === 'string' && body.password.trim()) {
                const base64Pass = Buffer.from(body.password.trim()).toString('base64');
                const hashedPassword = await bcrypt.hash(base64Pass, 10);
                await db
                  .collection('users')
                  .updateOne(
                    { email: updated.owner_email },
                    { $set: { password: hashedPassword, updated_date: now } }
                  );
              }
              if (body.profile_defaults || body.shop_name) {
                const defaults = updated.profile_defaults || {};
                await db.collection('branches').updateMany(
                  {},
                  {
                    $set: {
                      branch_name: updated.shop_name,
                      store_name: updated.shop_name,
                      store_telephone: defaults.phone || '',
                      store_address: defaults.address || '',
                      city: defaults.city || '',
                      website: defaults.website || '',
                      receipt_footer: defaults.receipt_footer || '',
                      logo_url: defaults.logo_url || '',
                      updated_date: now,
                    },
                  }
                );
              }
            } finally {
              if (resolved.uriFingerprint && typeof activeResolver._release === 'function') {
                activeResolver._release(resolved.uriFingerprint);
              }
            }
          } catch (_) {
            // Central registry update already succeeded; dedicated DB sync is best-effort if URI is temporarily offline
          }
        }

        return res.status(200).json({
          type: 'success',
          message: 'Store tenant updated',
          data: updated,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to update store tenant.');
      }
    },

    async getTenantCredentials(req, res) {
      try {
        res.set('Cache-Control', 'no-store');
        const creds = await getRegistry().getTenantCredentials(req.params.tenantId);
        return res.status(200).json({
          type: 'success',
          message: 'Tenant credentials loaded',
          data: creds,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to load tenant credentials.');
      }
    },

    async exportTenantData(req, res) {
      const registry = getRegistry();
      const activeResolver = getResolver();
      let resolved = null;
      try {
        resolved = await activeResolver.resolveForTenant(req.params.tenantId, {
          registryService: registry,
          strict: true,
          acquire: true,
        });
        const bundle = await exportTenantBundle({
          targetDb: resolved.db,
          tenant: resolved.tenant,
        });
        res.set('Cache-Control', 'no-store');
        res.set(
          'Content-Disposition',
          `attachment; filename="${resolved.tenant.tenant_id}-backup.json"`
        );
        return res.status(200).json({
          type: 'success',
          message: 'Store data exported',
          data: bundle,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to export store data.');
      } finally {
        if (resolved?.uriFingerprint && typeof activeResolver._release === 'function') {
          activeResolver._release(resolved.uriFingerprint);
        }
      }
    },

    async importTenantData(req, res) {
      const registry = getRegistry();
      const activeResolver = getResolver();
      let resolved = null;
      try {
        const body = req.body || {};
        const mode = String(body.mode || '')
          .trim()
          .toLowerCase();
        const dryRun = Boolean(body.dryRun);
        const sourceUri = typeof body.sourceUri === 'string' ? body.sourceUri.trim() : '';
        const bundle = body.bundle || null;

        resolved = await activeResolver.resolveForTenant(req.params.tenantId, {
          registryService: registry,
          strict: true,
          acquire: true,
        });

        const branchesCol = resolved.db.collection('branches');
        const mainBranch =
          (await branchesCol.findOne({ is_main: true })) || (await branchesCol.findOne({}));
        if (!mainBranch) {
          return res.status(400).json({
            type: 'error',
            message: 'Target store has no branch initialized yet.',
            data: null,
          });
        }

        const result = await importIntoTenant({
          targetDb: resolved.db,
          targetTenant: resolved.tenant,
          targetBranchId: mainBranch._id,
          mode,
          sourceUri,
          bundle,
          dryRun,
        });

        return res.status(200).json({
          type: 'success',
          message: dryRun ? 'Import preview ready' : 'Store data imported successfully',
          data: result,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to import store data.');
      } finally {
        if (resolved?.uriFingerprint && typeof activeResolver._release === 'function') {
          activeResolver._release(resolved.uriFingerprint);
        }
      }
    },

    async startImportJobHandler(req, res) {
      const registry = getRegistry();
      const activeResolver = getResolver();
      let resolved = null;
      let handedOffToJob = false;
      try {
        const body = req.body || {};
        const mode = String(body.mode || '')
          .trim()
          .toLowerCase();
        const sourceUri = typeof body.sourceUri === 'string' ? body.sourceUri.trim() : '';
        const bundle = body.bundle || null;

        resolved = await activeResolver.resolveForTenant(req.params.tenantId, {
          registryService: registry,
          strict: true,
          acquire: true,
        });

        const branchesCol = resolved.db.collection('branches');
        const mainBranch =
          (await branchesCol.findOne({ is_main: true })) || (await branchesCol.findOne({}));
        if (!mainBranch) {
          return res.status(400).json({
            type: 'error',
            message: 'Target store has no branch initialized yet.',
            data: null,
          });
        }

        const releaseOnce = () => {
          if (resolved?.uriFingerprint && typeof activeResolver._release === 'function') {
            activeResolver._release(resolved.uriFingerprint);
          }
        };

        const job = await startImportJob({
          targetDb: resolved.db,
          targetTenant: resolved.tenant,
          targetBranchId: mainBranch._id,
          mode,
          sourceUri,
          bundle,
          onFinish: releaseOnce,
        });
        handedOffToJob = true;

        return res.status(200).json({
          type: 'success',
          message: 'Import job started',
          data: job,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to start store data import.');
      } finally {
        if (
          !handedOffToJob &&
          resolved?.uriFingerprint &&
          typeof activeResolver._release === 'function'
        ) {
          activeResolver._release(resolved.uriFingerprint);
        }
      }
    },

    async getImportProgressHandler(req, res) {
      try {
        res.set('Cache-Control', 'no-store');
        const progress = getImportJobProgress(req.params.jobId, req.params.tenantId);
        if (!progress) {
          return res.status(404).json({
            type: 'error',
            message: 'Import job not found',
            data: null,
          });
        }
        return res.status(200).json({
          type: 'success',
          message: 'Import progress loaded',
          data: progress,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to read import progress.');
      }
    },

    async deleteTenant(req, res) {
      try {
        const password =
          typeof req.body?.password === 'string'
            ? req.body.password
            : typeof req.headers?.['x-confirm-password'] === 'string'
              ? req.headers['x-confirm-password']
              : '';
        if (!password) {
          return res.status(403).json({
            type: 'error',
            message: 'Incorrect password. Please enter your Super Admin sign-in password.',
            data: null,
          });
        }

        const registry = getRegistry();
        const centralConn = registry._connection || mongoose.connection;
        const centralDb = centralConn && centralConn.readyState === 1 ? centralConn.db : null;
        if (!centralDb) {
          return res.status(503).json({
            type: 'error',
            message: 'Central database unavailable.',
            data: null,
          });
        }

        const rawUid = req.user?._id || req.user?.id;
        const uid = ObjectId.isValid(rawUid) ? new ObjectId(String(rawUid)) : rawUid;
        let adminDoc = null;
        if (uid) {
          adminDoc = await centralDb
            .collection('users')
            .findOne({ _id: uid }, { projection: { password: 1 } });
        }
        if (!adminDoc && req.user?.email) {
          adminDoc = await centralDb
            .collection('users')
            .findOne(
              { email: String(req.user.email).trim().toLowerCase() },
              { projection: { password: 1 } }
            );
        }

        const { passwordMatches } = require('../utils/password-match');
        const pwOk =
          adminDoc && adminDoc.password && (await passwordMatches(password, adminDoc.password));
        if (!pwOk) {
          return res.status(403).json({
            type: 'error',
            message: 'Incorrect password. Please enter your Super Admin sign-in password.',
            data: null,
          });
        }

        const tenantId = req.params.tenantId;
        const result = await registry.deleteTenant(tenantId);
        return res.status(200).json({
          type: 'success',
          message: 'Store tenant removed from registry',
          data: result,
        });
      } catch (err) {
        return handleControllerError(res, err, 'Failed to remove store tenant.');
      }
    },
  };
}

module.exports = {
  createSuperadminTenantsController,
  bootstrapDedicatedTenantDb,
};
