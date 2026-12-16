'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');
const {
  getTenantSyncStatus,
  triggerTenantSync,
} = require('../services/tenant-offline-sync.service');
const {
  getDefaultRegistryService,
  getDefaultResolver,
} = require('../middleware/tenant-request.middleware');

const router = express.Router();

router.use(protect);

router.get('/status', async (req, res) => {
  try {
    const tenantId = req.user?.tenant_id || req.tenantTokenClaims?.tenant_id || '';
    const status = await getTenantSyncStatus(tenantId);
    return res.status(200).json({
      type: 'success',
      message: 'Sync status loaded',
      data: status,
    });
  } catch (err) {
    return res.status(500).json({
      type: 'error',
      message: err?.message || 'Failed to read sync status',
      data: null,
    });
  }
});

router.post('/trigger', async (req, res) => {
  try {
    const tenantId = req.user?.tenant_id || req.tenantTokenClaims?.tenant_id || '';
    if (!tenantId) {
      return res.status(200).json({
        type: 'success',
        message: 'Local database is up to date',
        data: {
          state: 'synced',
          pendingCount: 0,
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
          mode: 'online',
        },
      });
    }

    const status = await triggerTenantSync(tenantId, {
      registryService: getDefaultRegistryService(),
      resolver: getDefaultResolver(),
    });

    return res.status(200).json({
      type: 'success',
      message: status.state === 'synced' ? 'Cloud sync completed' : 'Offline mirror active',
      data: status,
    });
  } catch (err) {
    return res.status(500).json({
      type: 'error',
      message: err?.message || 'Failed to trigger sync',
      data: null,
    });
  }
});

module.exports = router;
