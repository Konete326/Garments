'use strict';

const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const {
  createSuperadminTenantsController,
} = require('../controllers/superadmin-tenants.controller');

async function requirePlatformSuperAdmin(req, res, next) {
  try {
    const user = req.user || {};
    if (user.tenant_id) {
      return res.status(403).json({
        type: 'error',
        message: 'Platform Super Admin access is required.',
        data: null,
      });
    }

    let isPlatformAdmin = user.is_platform_super_admin === true;
    if (
      !isPlatformAdmin &&
      user._id &&
      mongoose.connection?.readyState === 1 &&
      mongoose.connection.db
    ) {
      const { ObjectId } = require('mongodb');
      const uid = ObjectId.isValid(user._id) ? new ObjectId(String(user._id)) : user._id;
      const rawUser = await mongoose.connection.db
        .collection('users')
        .findOne({ _id: uid }, { projection: { is_platform_super_admin: 1 } });
      isPlatformAdmin = Boolean(rawUser && rawUser.is_platform_super_admin === true);
    }

    if (!isPlatformAdmin) {
      return res.status(403).json({
        type: 'error',
        message: 'Platform Super Admin access is required.',
        data: null,
      });
    }
    return next();
  } catch (err) {
    return res.status(403).json({
      type: 'error',
      message: 'Platform Super Admin access is required.',
      data: null,
    });
  }
}

function createSuperadminTenantsRouter(options = {}) {
  const router = express.Router();
  const controller = createSuperadminTenantsController(options);

  router.use(protect);
  router.use(requirePlatformSuperAdmin);

  router.get('/', controller.listTenants);
  router.post('/', controller.createTenant);
  router.post('/test-uri', controller.testUri);
  router.get('/:tenantId/credentials', controller.getTenantCredentials);
  router.get('/:tenantId/export', controller.exportTenantData);
  router.post('/:tenantId/import/start', controller.startImportJobHandler);
  router.get('/:tenantId/import/progress/:jobId', controller.getImportProgressHandler);
  router.post('/:tenantId/import', controller.importTenantData);
  router.put('/:tenantId', controller.updateTenant);
  router.delete('/:tenantId', controller.deleteTenant);

  return router;
}

module.exports = createSuperadminTenantsRouter();
module.exports.createSuperadminTenantsRouter = createSuperadminTenantsRouter;
module.exports.requirePlatformSuperAdmin = requirePlatformSuperAdmin;
