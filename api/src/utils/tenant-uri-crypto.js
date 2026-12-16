'use strict';

const crypto = require('crypto');

const VALID_DB_NAME = /^[A-Za-z0-9_-]{1,63}$/;
const RESERVED_DB_NAMES = new Set(['admin', 'local', 'config']);

function assertUsableDbName(name) {
  const text = String(name == null ? '' : name);
  if (!VALID_DB_NAME.test(text) || RESERVED_DB_NAMES.has(text.toLowerCase())) {
    throw new Error('Reserved or invalid database name');
  }
  return text;
}

class TenantUriError extends Error {
  constructor(message, code = 'TENANT_URI_INVALID', statusCode = 400) {
    super(message);
    this.name = 'TenantUriError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function resolveMasterKey(overrideKey) {
  const raw =
    overrideKey !== undefined && overrideKey !== null
      ? String(overrideKey).trim()
      : String(process.env.TENANT_URI_ENCRYPTION_KEY || process.env.ENCRYPTION_KEY || '').trim();

  if (!raw) {
    throw new TenantUriError(
      'Tenant URI encryption key is not configured',
      'TENANT_URI_KEY_MISSING',
      500
    );
  }

  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

/**
 * Parses and validates a MongoDB connection URI (including multi-host Atlas URIs).
 * Rejects missing DB names, whitespace/control chars, and reserved internal DBs.
 * Never includes the raw URI or credentials in thrown errors.
 */
function parseAndValidateMongoUri(uri) {
  if (typeof uri !== 'string') {
    throw new TenantUriError('Tenant MongoDB URI must be a string', 'TENANT_URI_INVALID', 400);
  }

  const trimmed = uri.trim();
  const hasInvalidChar =
    /\s/.test(trimmed) ||
    Array.from(trimmed).some((ch) => {
      const code = ch.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    });
  if (!trimmed || hasInvalidChar) {
    throw new TenantUriError(
      'Tenant MongoDB URI is empty or contains invalid characters',
      'TENANT_URI_INVALID',
      400
    );
  }

  const schemeMatch = /^(mongodb(?:\+srv)?):\/\/(.+)$/i.exec(trimmed);
  if (!schemeMatch) {
    throw new TenantUriError(
      'Tenant MongoDB URI must start with mongodb:// or mongodb+srv://',
      'TENANT_URI_INVALID',
      400
    );
  }

  const scheme = schemeMatch[1].toLowerCase();
  const rest = schemeMatch[2];
  const queryIdx = rest.indexOf('?');
  const withoutQuery = queryIdx >= 0 ? rest.slice(0, queryIdx) : rest;
  const slashIdx = withoutQuery.indexOf('/');

  if (slashIdx <= 0) {
    throw new TenantUriError(
      'Tenant MongoDB URI must include host and database name',
      'TENANT_URI_INVALID',
      400
    );
  }

  const authority = withoutQuery.slice(0, slashIdx);
  const pathPart = withoutQuery.slice(slashIdx + 1).replace(/\/+$/, '');
  const atIdx = authority.lastIndexOf('@');
  const hosts = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;

  if (!hosts || hosts.includes('/')) {
    throw new TenantUriError(
      'Tenant MongoDB URI host section is invalid',
      'TENANT_URI_INVALID',
      400
    );
  }

  if (!pathPart || pathPart.includes('/')) {
    throw new TenantUriError(
      'Tenant MongoDB URI must specify a single valid database name',
      'TENANT_URI_INVALID',
      400
    );
  }

  let dbName;
  try {
    dbName = assertUsableDbName(decodeURIComponent(pathPart));
  } catch {
    throw new TenantUriError(
      'Tenant MongoDB URI database name is reserved or invalid',
      'TENANT_URI_INVALID',
      400
    );
  }

  return {
    scheme,
    hosts,
    dbName,
    normalized: trimmed,
  };
}

function validateTenantMongoUri(uri) {
  return parseAndValidateMongoUri(uri);
}

function redactMongoUri(uri) {
  try {
    const parsed = parseAndValidateMongoUri(uri);
    return `${parsed.scheme}://<redacted>@${parsed.hosts}/${parsed.dbName}`;
  } catch {
    return '<redacted-uri>';
  }
}

function fingerprintTenantUri(uri) {
  return crypto
    .createHash('sha256')
    .update(String(uri || '').trim(), 'utf8')
    .digest('hex');
}

function encryptSecret(plainText, overrideKey) {
  const value = typeof plainText === 'string' ? plainText : String(plainText ?? '');
  if (!value) return '';
  const key = resolveMasterKey(overrideKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(payload, overrideKey) {
  if (typeof payload !== 'string' || !payload.trim()) {
    return '';
  }
  const parts = payload.trim().split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new TenantUriError('Encrypted secret format is invalid', 'TENANT_SECRET_INVALID', 500);
  }
  const key = resolveMasterKey(overrideKey);
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      throw new Error('Malformed encrypted payload lengths');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (err) {
    if (err instanceof TenantUriError) throw err;
    throw new TenantUriError(
      'Encrypted secret could not be verified',
      'TENANT_SECRET_INVALID',
      500
    );
  }
}

function encryptTenantUri(uri, overrideKey) {
  const { normalized } = parseAndValidateMongoUri(uri);
  return encryptSecret(normalized, overrideKey);
}

function decryptTenantUri(payload, overrideKey) {
  if (typeof payload !== 'string' || !payload.trim()) {
    throw new TenantUriError('Encrypted tenant URI is missing', 'TENANT_URI_INVALID', 500);
  }

  try {
    const plain = decryptSecret(payload, overrideKey);
    return parseAndValidateMongoUri(plain).normalized;
  } catch (err) {
    if (err instanceof TenantUriError && err.code === 'TENANT_URI_INVALID') throw err;
    throw new TenantUriError(
      'Encrypted tenant URI could not be verified',
      'TENANT_URI_INVALID',
      500
    );
  }
}

module.exports = {
  TenantUriError,
  validateTenantMongoUri,
  redactMongoUri,
  fingerprintTenantUri,
  encryptTenantUri,
  decryptTenantUri,
  encryptSecret,
  decryptSecret,
};
