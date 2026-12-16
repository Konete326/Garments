#!/usr/bin/env node
'use strict';

/*
 * A whole Posnic on this machine, with nothing shared with production.
 *
 * Owner, before the vendor-stack upgrade: "create one local mongodb and
 * install all local... i dont want existing customer affected."
 *
 * Starts an embedded MongoDB (downloaded once into the mongodb-memory-server
 * cache) with its files under api/.local-db so the data SURVIVES restarts -
 * an in-memory database would make every test session start from nothing.
 * Then boots the API against it on a local port. The frontend is served by
 * the same API process out of frontend/public, so one URL is the whole app.
 *
 * Nothing here reads production credentials: the URI is localhost, the JWT
 * secret is a throwaway, and the tenant is whatever you seed.
 */
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(__dirname, '..', '.local-db');
const PORT = process.env.LOCAL_PORT || 5055;
const DB_PORT = process.env.LOCAL_DB_PORT || 27055;

const { DEFAULTS: INSTALL_DEFAULTS, DEFAULT_ACCESS, USER_TYPES, REGISTER_STATUS } = require('../src/constants/install.constants');
const LOGIN = { user: 'local@posnic.test', pass: 'Local@12345' };
const SUPER_ADMIN_DEFAULTS = {
  email: process.env.ADMIN_EMAIL || 'admin@gmail.com',
  password: process.env.ADMIN_PASSWORD || 'admin123',
  fullName: process.env.ADMIN_FULL_NAME || 'System Administrator',
};

async function ensureLocalSuperAdmin(env = process.env) {
  const mongoose = require('mongoose');
  const bcrypt = require('bcryptjs');
  if (!mongoose.connection || mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return { skipped: true, reason: 'db not connected' };
  }

  const email = String(env.ADMIN_EMAIL || SUPER_ADMIN_DEFAULTS.email).trim();
  const password = String(env.ADMIN_PASSWORD || SUPER_ADMIN_DEFAULTS.password);
  const fullName = String(env.ADMIN_FULL_NAME || SUPER_ADMIN_DEFAULTS.fullName).trim();
  const [firstPart, ...restParts] = fullName.split(/\s+/).filter(Boolean);
  const firstname = firstPart || 'System';
  const lastname = restParts.join(' ') || 'Administrator';

  const db = mongoose.connection.db;
  const usersCol = db.collection('users');
  const branchesCol = db.collection('branches');

  const seedUser =
    (await usersCol.findOne({ email: env.LOCAL_SHOP_USER || LOGIN.user })) ||
    (await usersCol.findOne({ branch_access: { $type: 'array', $ne: [] } }));
  const firstBranch = await branchesCol.findOne({});

  const branchAccess =
    Array.isArray(seedUser?.branch_access) && seedUser.branch_access.length > 0
      ? seedUser.branch_access
      : firstBranch
        ? [{ branch_id: firstBranch._id }]
        : [];
  const licenseId = seedUser?.license || firstBranch?.license || null;
  if (!licenseId || branchAccess.length === 0) {
    return { skipped: true, reason: 'local shop not installed yet' };
  }

  const existing = await usersCol.findOne({
    $or: [{ email }, { username: email }],
  });

  if (existing) {
    const patch = {};
    if (existing.activate !== true) patch.activate = true;
    if (String(existing.usertype || '').toLowerCase() !== 'super_admin') {
      patch.usertype = USER_TYPES?.SUPER_ADMIN || 'super_admin';
    }
    if (String(existing.role || '').toLowerCase() !== 'admin') {
      patch.role = 'admin';
    }
    if (existing.is_platform_super_admin !== true) {
      patch.is_platform_super_admin = true;
    }
    if (!Array.isArray(existing.branch_access) || existing.branch_access.length === 0) {
      patch.branch_access = branchAccess;
    }
    if (!existing.license) patch.license = licenseId;
    if (Object.keys(patch).length > 0) {
      patch.updated_date = new Date();
      await usersCol.updateOne({ _id: existing._id }, { $set: patch });
      return { updated: true, email };
    }
    return { exists: true, email };
  }

  const now = new Date();
  const oneYearLater = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  const base64Password = Buffer.from(password).toString('base64');
  const hashedPassword = await bcrypt.hash(base64Password, 10);

  await usersCol.insertOne({
    firstname,
    lastname,
    name: fullName,
    username: email,
    email,
    phone: env.LOCAL_SHOP_PHONE || '03000000000',
    password: hashedPassword,
    role: 'admin',
    usertype: USER_TYPES?.SUPER_ADMIN || 'super_admin',
    is_platform_super_admin: true,
    activate: true,
    apikey: '',
    access: seedUser?.access || DEFAULT_ACCESS || {},
    plan: seedUser?.plan || {
      name: INSTALL_DEFAULTS.PLAN_NAME,
      read: true,
      max_sales: INSTALL_DEFAULTS.MAX_SALES,
      plan_expire: oneYearLater,
    },
    plan_access: Array.isArray(seedUser?.plan_access) ? seedUser.plan_access : [],
    branch_access: branchAccess,
    printing_design: seedUser?.printing_design || '',
    image: INSTALL_DEFAULTS.IMAGE || '',
    register_status: REGISTER_STATUS?.CLOSED || 'Closed',
    license: licenseId,
    created_date: now,
    updated_date: now,
    expired_date: oneYearLater,
    created_by_id: seedUser?._id || '',
    updated_by_id: seedUser?._id || '',
  });

  return { created: true, email };
}

function buildLocalInstallPayload(env = process.env) {
  return {
    key: env.POSNIC_KEY,
    secret: env.POSNIC_SECRET,
    register_companyname: env.LOCAL_SHOP_NAME || 'Local Test Garments Shop',
    register_username: env.LOCAL_SHOP_USER || LOGIN.user,
    register_useremail: env.LOCAL_SHOP_USER || LOGIN.user,
    register_userphone: env.LOCAL_SHOP_PHONE || '03000000000',
    register_userpassword: env.LOCAL_SHOP_PASSWORD || LOGIN.pass,
    /* a real, stable ObjectId so restarts reuse the same shop */
    register_license: 'local'
      .split('')
      .map(function (c) {
        return c.charCodeAt(0).toString(16);
      })
      .join('')
      .padEnd(24, '0'),
    register_firstname: 'Local',
    register_lastname: 'Tester',
    /* the installer builds a default customer from these */
    register_country: env.LOCAL_SHOP_COUNTRY || INSTALL_DEFAULTS.COUNTRY,
    register_countryid: env.LOCAL_SHOP_COUNTRY_ID || INSTALL_DEFAULTS.COUNTRY_ID,
    register_state: env.LOCAL_SHOP_STATE || INSTALL_DEFAULTS.STATE,
    register_stateid: env.LOCAL_SHOP_STATE_ID || INSTALL_DEFAULTS.STATE_ID,
    register_currency: env.LOCAL_SHOP_CURRENCY || INSTALL_DEFAULTS.CURRENCY_CODE,
    register_timezone: env.LOCAL_SHOP_TIMEZONE || INSTALL_DEFAULTS.TIME_ZONE,
    /* register_demo, not demo_data. The install service reads only
       the former, so this script has been creating an EMPTY local shop
       all along - 'demo_data' was silently ignored. */
    register_demo: env.LOCAL_SHOP_DEMO || 'yes',
    businessType: env.LOCAL_SHOP_BUSINESS_TYPE || INSTALL_DEFAULTS.BUSINESS_TYPE,
  };
}

async function main() {
  fs.mkdirSync(DB_DIR, { recursive: true });

  /*
   * A previous run that was killed (rather than shut down) leaves
   * mongod.lock behind and the next start dies on DBPathInUse. Clear a
   * stale lock when no mongod is actually holding the port.
   */
  const lock = path.join(DB_DIR, 'mongod.lock');
  if (fs.existsSync(lock)) {
    try {
      fs.unlinkSync(lock);
      console.log('[local] cleared a stale database lock from a previous run');
    } catch (e) {
      console.error('[local] a previous MongoDB is still running and holding ' + DB_DIR);
      console.error('[local] stop it first:  powershell "Get-Process *mongo* | Stop-Process -Force"');
      process.exit(1);
    }
  }

  const { MongoMemoryServer } = require('mongodb-memory-server');
  console.log('[local] starting embedded MongoDB (first run downloads it)…');
  const mongo = await MongoMemoryServer.create({
    instance: { port: Number(DB_PORT), dbName: 'PosnicPro', dbPath: DB_DIR, storageEngine: 'wiredTiger' },
  });
  const uri = mongo.getUri('PosnicPro');
  console.log('[local] mongodb ready on port ' + DB_PORT + ' (data kept in api/.local-db)');

  /*
   * Secrets: generated once for THIS machine and kept beside the local
   * database. The API refuses to boot without them by design (a shipped
   * default would be shared by every installation), and these never leave
   * the box - .local-db is gitignored.
   */
  const crypto = require('crypto');
  const secretsFile = path.join(DB_DIR, 'local-secrets.json');
  let secrets;
  if (fs.existsSync(secretsFile)) {
    secrets = JSON.parse(fs.readFileSync(secretsFile, 'utf8'));
  } else {
    const rand = () => crypto.randomBytes(32).toString('hex');
    secrets = {
      SESSION_SECRET: rand(),
      ENCRYPTION_KEY: rand(),
      ENCRYPTION_IV: rand(),
      JWT_SECRET: rand(),
      KIOSK_API_KEY: rand(),
      POSNIC_KEY: rand(),
      POSNIC_SECRET: rand(),
    };
    fs.writeFileSync(secretsFile, JSON.stringify(secrets, null, 2));
    console.log('[local] generated local-only secrets (api/.local-db/local-secrets.json)');
  }
  for (const [k, v] of Object.entries(secrets)) {
    if (!process.env[k]) process.env[k] = v;
  }

  process.env.NODE_ENV = process.env.NODE_ENV || 'development';
  process.env.MONGODB_URI = uri;
  process.env.PORT = String(PORT);
  process.env.JWT_EXPIRE = process.env.JWT_EXPIRE || '30d';

  console.log('[local] booting the API…');
  const serverModule = require(path.join(__dirname, '..', 'server.js'));
  if (serverModule && typeof serverModule.startServer === 'function') {
    await serverModule.startServer();
  }

  /*
   * A shop to log into. Installed once through the real installation
   * endpoint - the same path a genuine tenant takes - so the local copy
   * exercises production code rather than a special test fixture.
   */
  setTimeout(async () => {
    try {
      const base = 'http://localhost:' + PORT;
      /*
       * Install exactly ONCE per local database. Re-running install/add on
       * an existing license does NOT upsert - it creates a NEW branch id
       * every time, orphaning the previous branch's items and settings
       * (that is how the local shop kept "losing" its catalogue between
       * restarts). Until the endpoint is made idempotent server-side, a
       * marker beside the data files is the guard.
       */
      const installedMarker = path.join(DB_DIR, 'installed.marker');
      if (!fs.existsSync(installedMarker)) {
        const res = await fetch(base + '/api/install/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildLocalInstallPayload(process.env)),
        }).then((r) => r.json()).catch((e) => ({ error: e.message }));
        console.log('[local] shop install: ' + (res && (res.message || res.type || res.error || 'done')));
        if (res && res.type !== 'error' && !res.error) {
          fs.writeFileSync(installedMarker, new Date().toISOString());
        }
      }
      const adminStatus = await ensureLocalSuperAdmin(process.env);
      if (adminStatus && adminStatus.created) {
        console.log('[local] ensured super admin account: ' + adminStatus.email);
      } else if (adminStatus && adminStatus.updated) {
        console.log('[local] updated super admin account access: ' + adminStatus.email);
      }
    } catch (e) {
      console.log('[local] shop install skipped: ' + e.message);
    }
    console.log('\n' + '='.repeat(66));
    console.log('  POSNIC (LOCAL)  ->  http://localhost:' + PORT + '/login.html');
    console.log('  login: ' + LOGIN.user + '   password: ' + LOGIN.pass);
    console.log('  super admin: ' + (process.env.ADMIN_EMAIL || SUPER_ADMIN_DEFAULTS.email));
    console.log('  database: local only (api/.local-db) - production untouched');
    console.log('='.repeat(66) + '\n');
  }, 3000);

  const shutdown = async () => {
    console.log('\n[local] stopping…');
    await mongo.stop().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[local] failed to start:', err && err.message);
    process.exit(1);
  });
}

module.exports = { buildLocalInstallPayload, ensureLocalSuperAdmin, LOGIN, SUPER_ADMIN_DEFAULTS };
