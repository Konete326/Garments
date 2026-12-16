'use strict';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { getTenantRegistryModel } = require('../models/tenant-registry.model');
const {
  TenantUriError,
  validateTenantMongoUri,
  encryptTenantUri,
  decryptTenantUri,
  fingerprintTenantUri,
  encryptSecret,
  decryptSecret,
} = require('../utils/tenant-uri-crypto');

function normalizeProfileDefaults(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const str = (val, max = 240) => (typeof val === 'string' ? val.trim().slice(0, max) : '');
  return {
    phone: str(src.phone, 32),
    city: str(src.city, 80),
    address: str(src.address, 240),
    website: str(src.website, 180),
    receipt_footer: str(src.receipt_footer, 240),
    logo_url: str(src.logo_url, 500),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function computeTrialState(doc = {}) {
  const planType = doc.plan_type === 'trial' ? 'trial' : 'paid';
  if (planType !== 'trial') {
    return {
      plan_type: 'paid',
      trial_days: 0,
      trial_started_at: null,
      trial_ends_at: null,
      trial_days_remaining: null,
      is_trial_expired: false,
    };
  }
  const startedAt = doc.trial_started_at ? new Date(doc.trial_started_at) : null;
  const endsAt = doc.trial_ends_at ? new Date(doc.trial_ends_at) : null;
  const msRemaining = endsAt ? endsAt.getTime() - Date.now() : 0;
  const isExpired = Boolean(endsAt && msRemaining <= 0);
  const daysRemaining = endsAt ? Math.max(0, Math.ceil(msRemaining / DAY_MS)) : 0;
  return {
    plan_type: 'trial',
    trial_days: Number(doc.trial_days) || 0,
    trial_started_at: startedAt ? startedAt.toISOString() : null,
    trial_ends_at: endsAt ? endsAt.toISOString() : null,
    trial_days_remaining: daysRemaining,
    is_trial_expired: isExpired,
  };
}

function resolveTrialFields(input = {}, existing = null) {
  const requestedPlan =
    input.plan_type !== undefined ? String(input.plan_type).trim().toLowerCase() : null;
  const effectivePlan = requestedPlan || (existing && existing.plan_type) || 'paid';

  if (effectivePlan === 'paid') {
    return {
      plan_type: 'paid',
      trial_days: 0,
      trial_started_at: null,
      trial_ends_at: null,
    };
  }
  if (effectivePlan !== 'trial') {
    throw new TenantUriError(
      'Invalid plan_type. Must be trial or paid.',
      'TENANT_INVALID_INPUT',
      400
    );
  }

  const hasExplicitEnd =
    input.trial_ends_at !== undefined && input.trial_ends_at !== null && input.trial_ends_at !== '';
  if (hasExplicitEnd) {
    const endsAt = new Date(input.trial_ends_at);
    if (Number.isNaN(endsAt.getTime())) {
      throw new TenantUriError('Invalid trial_ends_at date.', 'TENANT_INVALID_INPUT', 400);
    }
    const startedAt = existing?.trial_started_at ? new Date(existing.trial_started_at) : new Date();
    const days = Math.max(1, Math.ceil((endsAt.getTime() - startedAt.getTime()) / DAY_MS));
    return {
      plan_type: 'trial',
      trial_days: Number(input.trial_days) > 0 ? Number(input.trial_days) : days,
      trial_started_at: startedAt,
      trial_ends_at: endsAt,
    };
  }

  const days = Math.max(1, Math.min(3650, Number(input.trial_days) || existing?.trial_days || 30));
  const startedAt = new Date();
  const endsAt = new Date(startedAt.getTime() + days * DAY_MS);
  return {
    plan_type: 'trial',
    trial_days: days,
    trial_started_at: startedAt,
    trial_ends_at: endsAt,
  };
}

function assertTrialNotExpired(doc) {
  if (doc && doc.plan_type === 'trial' && doc.trial_ends_at) {
    const endsAt = new Date(doc.trial_ends_at);
    if (!Number.isNaN(endsAt.getTime()) && endsAt.getTime() <= Date.now()) {
      throw new TenantUriError(
        'Your free trial has ended. Please contact Elite Dev Garments to activate your subscription.',
        'TENANT_TRIAL_EXPIRED',
        403
      );
    }
  }
}

class TenantRegistryService {
  constructor({ connection, encryptionKey } = {}) {
    // Always bind registry access to the central control-plane connection, never currentConnection()
    this._connection = connection || null;
    this._encryptionKey = encryptionKey;
  }

  _model() {
    const conn = this._connection || mongoose.connection;
    if (!conn || conn.readyState !== 1) {
      throw new TenantUriError(
        'Central tenant registry connection is not ready',
        'CENTRAL_REGISTRY_UNAVAILABLE',
        503
      );
    }
    return getTenantRegistryModel(conn);
  }

  _lookupQuery(tenantKey) {
    if (!tenantKey) {
      throw new TenantUriError('Tenant identifier is required', 'TENANT_NOT_FOUND', 404);
    }

    if (typeof tenantKey === 'object' && !Array.isArray(tenantKey)) {
      if (tenantKey.tenant_id) {
        return { tenant_id: String(tenantKey.tenant_id).trim().toLowerCase() };
      }
      if (tenantKey.license_id && mongoose.Types.ObjectId.isValid(tenantKey.license_id)) {
        return { license_id: new mongoose.Types.ObjectId(String(tenantKey.license_id)) };
      }
    }

    const raw = String(tenantKey).trim();
    if (!raw) {
      throw new TenantUriError('Tenant identifier is required', 'TENANT_NOT_FOUND', 404);
    }

    const normalized = raw.toLowerCase();
    if (mongoose.Types.ObjectId.isValid(raw)) {
      return {
        $or: [{ tenant_id: normalized }, { license_id: new mongoose.Types.ObjectId(raw) }],
      };
    }
    return { tenant_id: normalized };
  }

  sanitize(doc) {
    if (!doc) return null;
    const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
    const trial = computeTrialState(obj);
    return {
      tenant_id: obj.tenant_id,
      license_id: obj.license_id ? String(obj.license_id) : null,
      shop_name: obj.shop_name,
      owner_email: obj.owner_email || '',
      owner_name: obj.owner_name || '',
      status: obj.status || 'active',
      db_mode: obj.db_mode || 'dedicated_uri',
      ...trial,
      uri_fingerprint: obj.uri_fingerprint || '',
      cloudinary_folder: obj.cloudinary_folder || '',
      profile_defaults: normalizeProfileDefaults(obj.profile_defaults),
      metadata: obj.metadata || {},
      has_dedicated_uri: Boolean(obj.uri_fingerprint || obj.encrypted_mongodb_uri),
      created_at: obj.created_at || null,
      updated_at: obj.updated_at || null,
    };
  }

  async registerTenant({
    tenant_id,
    license_id = null,
    shop_name,
    owner_email = '',
    owner_name = '',
    password = '',
    admin_password_hash = '',
    profile_defaults = {},
    plan_type = 'paid',
    trial_days = 30,
    trial_ends_at = null,
    mongodb_uri = '',
    db_mode = 'dedicated_uri',
    status = 'active',
    cloudinary_folder = '',
    metadata = {},
  }) {
    const cleanTenantId = String(tenant_id || '')
      .trim()
      .toLowerCase();
    const cleanShopName = String(shop_name || '').trim();
    if (!cleanTenantId) {
      throw new TenantUriError('tenant_id is required', 'TENANT_INVALID_INPUT', 400);
    }
    if (!cleanShopName) {
      throw new TenantUriError('shop_name is required', 'TENANT_INVALID_INPUT', 400);
    }

    let encryptedUri = '';
    let uriFingerprint = '';
    if (db_mode === 'dedicated_uri') {
      if (!mongodb_uri || !String(mongodb_uri).trim()) {
        throw new TenantUriError(
          'Dedicated tenant MongoDB URI is required',
          'TENANT_URI_MISSING',
          400
        );
      }
      encryptedUri = encryptTenantUri(mongodb_uri, this._encryptionKey);
      uriFingerprint = fingerprintTenantUri(mongodb_uri);
    } else if (db_mode !== 'shared_legacy') {
      throw new TenantUriError('Unsupported tenant db_mode', 'TENANT_INVALID_INPUT', 400);
    }

    let normalizedLicenseId = null;
    if (license_id) {
      if (!mongoose.Types.ObjectId.isValid(license_id)) {
        throw new TenantUriError(
          'license_id must be a valid ObjectId',
          'TENANT_INVALID_INPUT',
          400
        );
      }
      normalizedLicenseId = new mongoose.Types.ObjectId(String(license_id));
    }

    let passwordHash = String(admin_password_hash || '').trim();
    let encryptedAdminPassword = '';
    if (password && String(password).length > 0) {
      if (!passwordHash) {
        passwordHash = await bcrypt.hash(String(password), 10);
      }
      encryptedAdminPassword = encryptSecret(String(password), this._encryptionKey);
    }

    const trialFields = resolveTrialFields({ plan_type, trial_days, trial_ends_at });

    const Model = this._model();
    const created = await Model.create({
      tenant_id: cleanTenantId,
      ...(normalizedLicenseId ? { license_id: normalizedLicenseId } : {}),
      shop_name: cleanShopName,
      owner_email: String(owner_email || '')
        .trim()
        .toLowerCase(),
      owner_name: String(owner_name || '').trim(),
      ...(passwordHash ? { admin_password_hash: passwordHash } : {}),
      ...(encryptedAdminPassword ? { encrypted_admin_password: encryptedAdminPassword } : {}),
      profile_defaults: normalizeProfileDefaults(profile_defaults),
      ...trialFields,
      status,
      db_mode,
      encrypted_mongodb_uri: encryptedUri,
      uri_fingerprint: uriFingerprint,
      cloudinary_folder: String(cloudinary_folder || `garments/tenants/${cleanTenantId}`).trim(),
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
    });

    return this.sanitize(created);
  }

  async updateTenantUri(tenantKey, newUri) {
    const encryptedUri = encryptTenantUri(newUri, this._encryptionKey);
    const nextFingerprint = fingerprintTenantUri(newUri);

    const Model = this._model();
    const query = this._lookupQuery(tenantKey);
    const existing = await Model.findOne(query).lean();
    if (!existing) {
      throw new TenantUriError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }

    const updated = await Model.findOneAndUpdate(
      { _id: existing._id },
      {
        $set: {
          db_mode: 'dedicated_uri',
          encrypted_mongodb_uri: encryptedUri,
          uri_fingerprint: nextFingerprint,
        },
      },
      { new: true }
    ).lean();

    return {
      tenant: this.sanitize(updated),
      previousFingerprint: existing.uri_fingerprint || '',
    };
  }

  async getTenantMetadata(tenantKey) {
    const Model = this._model();
    const doc = await Model.findOne(this._lookupQuery(tenantKey)).lean();
    return this.sanitize(doc);
  }

  async resolveDecryptedUri(tenantKey) {
    const Model = this._model();
    const doc = await Model.findOne(this._lookupQuery(tenantKey))
      .select('+encrypted_mongodb_uri')
      .lean();

    if (!doc) {
      throw new TenantUriError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }
    if (doc.status !== 'active') {
      throw new TenantUriError('Tenant is not active', 'TENANT_SUSPENDED', 403);
    }
    assertTrialNotExpired(doc);

    if (doc.db_mode === 'shared_legacy') {
      return {
        mode: 'shared_legacy',
        tenant: this.sanitize(doc),
      };
    }

    if (!doc.encrypted_mongodb_uri) {
      throw new TenantUriError('Tenant database URI is missing', 'TENANT_URI_MISSING', 503);
    }

    const uri = decryptTenantUri(doc.encrypted_mongodb_uri, this._encryptionKey);
    return {
      mode: 'dedicated_uri',
      uri,
      // Always compute canonical fingerprint from decrypted URI, never trust stale stored metadata
      uriFingerprint: fingerprintTenantUri(uri),
      tenant: this.sanitize(doc),
    };
  }
  async listTenants({ search = '', status = 'all', page = 1, limit = 10 } = {}) {
    const Model = this._model();
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 10));
    const filter = {};

    const cleanStatus = String(status || 'all')
      .trim()
      .toLowerCase();
    if (cleanStatus === 'active' || cleanStatus === 'suspended' || cleanStatus === 'provisioning') {
      filter.status = cleanStatus;
    }

    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      const escaped = cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { shop_name: regex },
        { owner_name: regex },
        { owner_email: regex },
        { tenant_id: regex },
      ];
    }

    const [docs, total, allSummaryCounts] = await Promise.all([
      Model.find(filter)
        .sort({ created_at: -1 })
        .skip((cleanPage - 1) * cleanLimit)
        .limit(cleanLimit)
        .lean(),
      Model.countDocuments(filter),
      Promise.all([
        Model.countDocuments({}),
        Model.countDocuments({ status: 'active' }),
        Model.countDocuments({ status: 'suspended' }),
        Model.countDocuments({ db_mode: 'dedicated_uri', uri_fingerprint: { $ne: '' } }),
      ]),
    ]);

    return {
      list: docs.map((d) => this.sanitize(d)),
      total,
      page: cleanPage,
      limit: cleanLimit,
      summary: {
        total: allSummaryCounts[0],
        active: allSummaryCounts[1],
        suspended: allSummaryCounts[2],
        dedicated: allSummaryCounts[3],
      },
    };
  }

  async updateTenant(tenantKey, patch = {}) {
    const Model = this._model();
    const existing = await Model.findOne(this._lookupQuery(tenantKey)).lean();
    if (!existing) {
      throw new TenantUriError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }

    const setFields = {};
    if (typeof patch.shop_name === 'string' && patch.shop_name.trim()) {
      setFields.shop_name = patch.shop_name.trim();
    }
    if (typeof patch.owner_name === 'string') {
      setFields.owner_name = patch.owner_name.trim();
    }
    if (typeof patch.owner_email === 'string' && patch.owner_email.trim()) {
      setFields.owner_email = patch.owner_email.trim().toLowerCase();
    }
    if (patch.status && ['active', 'suspended', 'provisioning'].includes(String(patch.status))) {
      setFields.status = String(patch.status);
    }
    if (patch.profile_defaults && typeof patch.profile_defaults === 'object') {
      setFields.profile_defaults = normalizeProfileDefaults({
        ...(existing.profile_defaults || {}),
        ...patch.profile_defaults,
      });
    }
    if (typeof patch.password === 'string' && patch.password.trim()) {
      if (patch.password.trim().length < 6) {
        throw new TenantUriError(
          'Password must be at least 6 characters',
          'TENANT_INVALID_INPUT',
          400
        );
      }
      const cleanPass = patch.password.trim();
      setFields.admin_password_hash = await bcrypt.hash(cleanPass, 10);
      setFields.encrypted_admin_password = encryptSecret(cleanPass, this._encryptionKey);
    }
    if (typeof patch.mongodb_uri === 'string' && patch.mongodb_uri.trim()) {
      setFields.db_mode = 'dedicated_uri';
      setFields.encrypted_mongodb_uri = encryptTenantUri(
        patch.mongodb_uri.trim(),
        this._encryptionKey
      );
      setFields.uri_fingerprint = fingerprintTenantUri(patch.mongodb_uri.trim());
    }
    if (
      patch.plan_type !== undefined ||
      patch.trial_days !== undefined ||
      patch.trial_ends_at !== undefined
    ) {
      Object.assign(setFields, resolveTrialFields(patch, existing));
    }

    if (Object.keys(setFields).length === 0) {
      return this.sanitize(existing);
    }

    const updated = await Model.findOneAndUpdate(
      { _id: existing._id },
      { $set: setFields },
      { new: true }
    ).lean();

    return this.sanitize(updated);
  }

  async getTenantCredentials(tenantKey) {
    const Model = this._model();
    const doc = await Model.findOne(this._lookupQuery(tenantKey))
      .select('+encrypted_mongodb_uri +encrypted_admin_password')
      .lean();
    if (!doc) {
      throw new TenantUriError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }
    const mongodbUri = doc.encrypted_mongodb_uri
      ? decryptTenantUri(doc.encrypted_mongodb_uri, this._encryptionKey)
      : '';
    const adminPassword = doc.encrypted_admin_password
      ? decryptSecret(doc.encrypted_admin_password, this._encryptionKey)
      : '';
    return {
      tenant_id: doc.tenant_id,
      owner_email: doc.owner_email || '',
      mongodb_uri: mongodbUri,
      admin_password: adminPassword,
    };
  }

  async deleteTenant(tenantKey) {
    const Model = this._model();
    const existing = await Model.findOne(this._lookupQuery(tenantKey)).lean();
    if (!existing) {
      throw new TenantUriError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }
    await Model.deleteOne({ _id: existing._id });
    return { deleted: true, tenant_id: existing.tenant_id };
  }

  async authenticateTenantAdmin(email, password) {
    const cleanEmail = String(email || '')
      .trim()
      .toLowerCase();
    const cleanPass = typeof password === 'string' ? password : '';
    if (!cleanEmail || !cleanPass) return null;

    const Model = this._model();
    const doc = await Model.findOne({ owner_email: cleanEmail })
      .select('+admin_password_hash +encrypted_mongodb_uri')
      .lean();
    if (!doc || !doc.admin_password_hash) {
      return null;
    }

    let valid = await bcrypt.compare(cleanPass, doc.admin_password_hash);
    if (!valid) {
      const base64Pass = Buffer.from(cleanPass).toString('base64');
      valid = await bcrypt.compare(base64Pass, doc.admin_password_hash);
    }
    if (!valid) {
      return null;
    }

    if (doc.status !== 'active') {
      throw new TenantUriError(
        'This store account is suspended. Please contact the platform administrator.',
        'TENANT_SUSPENDED',
        403
      );
    }
    assertTrialNotExpired(doc);

    return {
      tenant: this.sanitize(doc),
      hasUri: Boolean(doc.encrypted_mongodb_uri),
    };
  }

  async testMongoUri(mongodbUri) {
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
      return {
        ok: true,
        dbName: parsed.dbName,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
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
}

module.exports = {
  TenantRegistryService,
  normalizeProfileDefaults,
};
