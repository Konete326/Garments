const fs = require('fs');
const path = require('path');
const express = require('express');
const dotenv = require('dotenv');

const HASHED_WEB_ASSET = /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(js|css)$/;
const STATIC_WEB_MEDIA = /\.(png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|otf|webmanifest)(\?.*)?$/i;

function resolveWebDistDir() {
  const candidates = [
    path.join(__dirname, '..', 'web', 'dist'),
    process.resourcesPath ? path.join(process.resourcesPath, 'web', 'dist') : null,
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || null;
}

function setWebAssetCacheHeaders(res, filePath) {
  if (HASHED_WEB_ASSET.test(filePath.replace(/\\/g, '/'))) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (filePath.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (STATIC_WEB_MEDIA.test(filePath)) {
    res.setHeader('Cache-Control', 'public, max-age=604800');
  }
}

const SPA_ENTRY_PATHS = new Set([
  '/',
  '/index.html',
  '/login.html',
  '/dashboard.html',
  '/public/login.html',
  '/public/dashboard.html',
]);

const RESERVED_PREFIXES = [
  '/api',
  '/api-docs',
  '/openapi.json',
  '/ai-assist-api.md',
  '/uploads',
  '/print',
  '/pair',
  '/kitchen',
  '/menu',
  '/order',
  '/static',
  '/public/static',
  '/images',
  '/public/images',
  '/fonts',
  '/public/fonts',
  '/style',
  '/script',
  '/events',
  '/webhooks',
  '/api-tokens',
  '/connector',
  '/push',
  '/suppliers',
  '/brand.json',
  '/public/brand.json',
  '/runtime-info',
];

function isReservedBackendPath(reqPath) {
  return RESERVED_PREFIXES.some((prefix) => reqPath === prefix || reqPath.startsWith(prefix + '/'));
}

/**
 * Mounts the built Vite/React frontend (`web/dist`) onto an Express app while
 * preserving all `/api/*`, `/api-docs`, and legacy static fallback behavior
 * when `web/dist` is absent.
 */
function mountWebDist(expressApp) {
  const webDistDir = resolveWebDistDir();
  if (!webDistDir || !expressApp) return false;
  if (expressApp.locals && expressApp.locals.__webDistMounted) return true;

  const indexHtmlPath = path.join(webDistDir, 'index.html');
  const sendSpaIndex = (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(indexHtmlPath);
  };

  const isHtmlDocumentNav = (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (isReservedBackendPath(req.path)) return false;
    if (path.extname(req.path)) return false;
    const accept = String(req.headers.accept || '');
    const secDest = String(req.headers['sec-fetch-dest'] || '');
    return (
      secDest === 'document' ||
      (accept.includes('text/html') &&
        typeof req.accepts === 'function' &&
        req.accepts(['html', 'json']) === 'html')
    );
  };

  const webEntryMiddleware = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (SPA_ENTRY_PATHS.has(req.path) || isHtmlDocumentNav(req)) {
      return sendSpaIndex(req, res);
    }
    return next();
  };

  const webStaticMiddleware = express.static(webDistDir, {
    index: false,
    fallthrough: true,
    setHeaders: setWebAssetCacheHeaders,
  });

  const webSpaFallbackMiddleware = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (isReservedBackendPath(req.path)) return next();
    if (path.extname(req.path)) return next();
    if (typeof req.accepts === 'function' && !req.accepts('html')) return next();
    return sendSpaIndex(req, res);
  };

  const routerObj = expressApp.router || expressApp._router;
  const stack = routerObj && Array.isArray(routerObj.stack) ? routerObj.stack : null;

  if (!stack) {
    expressApp.use(webEntryMiddleware);
    expressApp.use(webStaticMiddleware);
    expressApp.use(webSpaFallbackMiddleware);
    if (expressApp.locals) expressApp.locals.__webDistMounted = true;
    return true;
  }

  // Insert entry + static handlers right after /public/brand.json (before legacy html/static)
  const frontStart = stack.length;
  expressApp.use(webEntryMiddleware);
  expressApp.use(webStaticMiddleware);
  const frontLayers = stack.splice(frontStart);

  const publicBrandIdx = stack.findIndex(
    (layer) => layer.route && layer.route.path === '/public/brand.json'
  );
  const rootRouteIdx = stack.findIndex((layer) => layer.route && layer.route.path === '/');
  const insertFrontAt =
    publicBrandIdx >= 0 ? publicBrandIdx + 1 : rootRouteIdx >= 0 ? rootRouteIdx : stack.length;
  stack.splice(insertFrontAt, 0, ...frontLayers);

  // Insert SPA HTML fallback right before the 404 handler near the tail
  const fallbackStart = stack.length;
  expressApp.use(webSpaFallbackMiddleware);
  const fallbackLayers = stack.splice(fallbackStart);

  const notFoundHandlerIdx = stack.findIndex(
    (layer) => layer.handle && layer.handle.name === 'notFoundHandler'
  );
  let insertFallbackAt = stack.length;
  if (notFoundHandlerIdx > 0) {
    const prevLayer = stack[notFoundHandlerIdx - 1];
    insertFallbackAt =
      prevLayer && !prevLayer.route && prevLayer.handle && prevLayer.handle.length === 3
        ? notFoundHandlerIdx - 1
        : notFoundHandlerIdx;
  }
  stack.splice(insertFallbackAt, 0, ...fallbackLayers);

  if (expressApp.locals) expressApp.locals.__webDistMounted = true;
  console.log(`[web] Serving built web frontend from ${webDistDir}`);
  return true;
}

// Handle uncaught exceptions
function registerProcessHandlers() {
  process.on('uncaughtException', (err) => {
    console.log('❌ UNCAUGHT EXCEPTION! Shutting down...');
    console.log(err.name, err.message);
    console.error(err);
    process.exit(1);
  });
}

// Connect to database
const connectDB = async (dbUri, poolSize) => {
  const mongoose = require('mongoose');
  try {
    await mongoose.connect(dbUri, { maxPoolSize: poolSize });
    console.log('✅ MongoDB Connected Successfully!');
    console.log(`📊 Database: ${mongoose.connection.name}`);
    console.log(`🔗 Host: ${mongoose.connection.host}`);
  } catch (error) {
    console.error('❌ MongoDB Connection Error:', error.message);
    process.exit(1);
  }
};

// Start server function
const startServer = async () => {
  // Load environment variables FIRST
  // PM2 may launch from the provisioner's directory. Storage configuration is
  // beside this API, independent of the working directory; explicit process
  // variables (including each shop's database and secrets) still take priority.
  dotenv.config({ path: path.join(__dirname, '.env'), quiet: true });
  dotenv.config({ path: './.env', quiet: true });

  const mongoose = require('mongoose');

  // Before anything is served: the secrets this installation signs with are
  // generated per machine and passed in. Starting without them would mean
  // falling back to something shared, which is exactly what this replaced.
  require('./src/config/verify-secrets').verifySecrets();

  const app = require('./app');
  const config = require('./src/config/config');

  registerProcessHandlers();
  mountWebDist(app);

  // Get MongoDB URI from environment
  const DB_URI =
    config.database.uri || process.env.MONGODB_URI || 'mongodb://localhost:27017/PosnicPro';

  /*
   * Pool size, applied here because here is where the connection is actually made.
   *
   * src/config/database.js has carried a considered set of options - maxPoolSize
   * from MAX_POOL_SIZE, timeouts, retry settings - since before this file existed,
   * and nothing has ever required it. So MAX_POOL_SIZE=5 was set in twenty tenant
   * env files and changed nothing: both connections below used the driver default
   * of 100, giving each shop a ceiling of 200 sockets. Twenty shops idling held
   * 1,052 open connections against the server.
   *
   * A till serves one shop and a handful of devices. Five is generous for that,
   * and the number matters more than it looks: when many shops share one machine,
   * the pool is per-process, so the ceiling is multiplied by however many are
   * running.
   */
  const POOL_SIZE = parseInt(process.env.MAX_POOL_SIZE, 10) || 5;

  try {
    // Connect to database first
    await connectDB(DB_URI, POOL_SIZE);

    // Normalize optional email values and reconcile legacy non-sparse unique
    // indexes before accepting writes.
    const {
      migrateOptionalEmailIndexes,
    } = require('./src/database/migrations/optional-email-indexes');
    await migrateOptionalEmailIndexes(mongoose.connection.db);
    await require('./src/database/migrations/receiving-number-indexes').migrateReceivingNumberIndexes(
      mongoose.connection.db
    );

    // Versioned, ledgered schema migrations (SEAMLESS_UPDATE_ROADMAP U1.3):
    // every not-yet-applied entry in src/db/migrations/index.js runs before
    // the server accepts traffic, recorded per database in schema_migrations.
    // In cloud multi-tenant serving, the deploy pipeline runs these per tenant
    // database instead of at boot.
    const { runMigrations } = require('./src/db/migrations');
    const migrationRegistry = require('./src/db/migrations/index');
    const { applied } = await runMigrations(mongoose.connection.db, migrationRegistry);
    if (applied.length) {
      console.log(`✅ Schema migrations applied: ${applied.join(', ')}`);
    }

    // Add MongoDB client to app.locals for session management
    const { MongoClient } = require('mongodb');
    /* Sessions only. A second pool of 100 alongside mongoose's own was most of
       the socket count above, for a workload of one lookup per request. */
    const mongoClient = new MongoClient(DB_URI, { maxPoolSize: POOL_SIZE });
    await mongoClient.connect();
    app.locals.mongoClient = mongoClient;
    console.log('✅ MongoDB Client added to app.locals for session management');

    // Start Express server
    // Default to port 5000 to match Frontend login API_URL (http://localhost:5000/)
    // while still allowing override via the PORT environment variable.
    const PORT = process.env.PORT || 5000;
    const HOST = process.env.HOST || config.server?.host || config.host || '0.0.0.0';
    // An incompatible or damaged extension must not prevent the till starting.
    try {
      const result =
        await require('./src/services/extension-package-loader').initializeInstalledExtensions({
          db: mongoose.connection.db,
        });
      app.locals.releaseExtensionRuntime = result.release;
      for (const failure of result.failures)
        console.error(
          '[EXTENSIONS] Package not activated:',
          failure.id || 'configuration',
          failure.code
        );
    } catch (error) {
      console.error('[EXTENSIONS] Could not read installed packages:', error.code || error.message);
    }
    // Recover schedules owned by this installation before accepting sales.
    await require('./src/db/tenant-context').runWithTenant({ db: mongoose.connection.db }, () =>
      require('./src/services/price-schedule-worker').drain(mongoose.connection.db, {
        startup: true,
      })
    );
    const server = app.listen(PORT, HOST, () => {
      server.once(
        'close',
        require('./src/services/catalogue-sharing').start({
          tenants: () => [{ db: mongoose.connection.db }],
        })
      );
      server.once(
        'close',
        require('./src/services/price-schedule-worker').start({
          tenants: () => [{ db: mongoose.connection.db }],
        })
      );
      const stopNotifications =
        require('./src/services/business-notification-worker').startNotifications({
          tenants: () => [{ db: mongoose.connection.db }],
        });
      server.once('close', stopNotifications);
      require('./src/services/ask-posnic-runner.service').start();
      console.log('🚀 =====================================');
      console.log(`🚀 Server running on http://localhost:${PORT}`);
      console.log(`🚀 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`🚀 API Endpoint: http://localhost:${PORT}/api`);
      console.log('🚀 =====================================');

      /*
       * THE SHOP'S DECLARED DEFAULT, LOOKING FOR ORDERS NOBODY ANSWERED.
       *
       * Started here rather than on the till, because a shop served from the
       * cloud has no till and its held orders would otherwise sit for ever.
       * Does nothing at all until a shop has actually asked for a rule; see
       * src/services/unanswered-orders.js.
       */
      try {
        require('./src/services/unanswered-orders').start();
        console.log('✅ Unanswered-order rule running');
      } catch (e) {
        /* A shop still takes orders without it. Never fatal at boot. */
        console.warn('[unanswered-orders] not started:', e && e.message);
      }
    });

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (err) => {
      console.log('❌ UNHANDLED REJECTION! Shutting down...');
      console.log(err.name, err.message);
      console.error(err);
      server.close(() => {
        process.exit(1);
      });
    });

    // Graceful shutdown
    process.on('SIGTERM', () => {
      console.log('👋 SIGTERM RECEIVED. Shutting down gracefully...');
      server.close(() => {
        console.log('💥 Process terminated!');
      });
    });

    return server;
  } catch (error) {
    console.error('❌ Server Startup Error:', error);
    process.exit(1);
  }
};

// Start the server when executed directly
if (require.main === module) {
  startServer();
}

module.exports = {
  startServer,
  mountWebDist,
  resolveWebDistDir,
};
