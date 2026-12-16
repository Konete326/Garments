const BaseController = require('./base.controller');
const BranchModule = require('../models/branch.model');
const BranchModel = BranchModule.BranchModel;
const branchesService = require('../services/branch.service');
const User = require('../models/user.model');
const { ObjectId } = require('mongodb');
const { redactBranchSecrets, stripBranchSecrets } = require('../services/settings-groups');
const SettingsRepository = require('../repositories/settings.repository');
const dataSharing = require('../services/data-sharing');
const catalogueCopy = require('../services/catalogue-copy');
const { getRequestDeviceId } = require('../utils/device-id.util');

const settingsRepository = new SettingsRepository();

function resolveRequestDb(req) {
  const mongoose = require('mongoose');
  const { currentConnection } = require('../db/tenant-context');
  return req.db || currentConnection(mongoose.connection)?.db || null;
}

function toOid(val) {
  if (!val) return null;
  const s =
    typeof val === 'object' && typeof val.toHexString === 'function'
      ? val.toHexString()
      : String(val);
  return ObjectId.isValid(s) ? new ObjectId(s) : null;
}

async function computeBranchDependencies(db, branchId, licenseId) {
  const branchOid = toOid(branchId);
  const licenseOid = toOid(licenseId);
  if (!db || !branchOid || !licenseOid) {
    return null;
  }

  const branchDoc = await db
    .collection('branches')
    .findOne({ _id: branchOid, license: licenseOid });
  if (!branchDoc) return null;

  const branchCount = await db.collection('branches').countDocuments({
    license: licenseOid,
    del_status: { $nin: [1, '1', true] },
  });

  const activeFilter = { $nin: [1, '1', true] };
  const [items, sales, customers, expenses, categories, staff] = await Promise.all([
    db.collection('items').countDocuments({
      license: licenseOid,
      $or: [{ branch_id: branchOid }, { 'branch_access.branch_id': branchOid }],
      del_status: activeFilter,
    }),
    db.collection('sales').countDocuments({
      license: licenseOid,
      branch_id: branchOid,
      del_status: activeFilter,
    }),
    db.collection('customers').countDocuments({
      license: licenseOid,
      $or: [{ branch_id: branchOid }, { 'branch_access.branch_id': branchOid }],
      del_status: activeFilter,
    }),
    db.collection('expenses').countDocuments({
      license: licenseOid,
      branch_id: branchOid,
      del_status: activeFilter,
    }),
    db.collection('categories').countDocuments({
      license: licenseOid,
      $or: [{ branch_id: branchOid }, { 'branch_access.branch_id': branchOid }],
      del_status: activeFilter,
    }),
    db.collection('users').countDocuments({
      license: licenseOid,
      'branch_access.branch_id': branchOid,
    }),
  ]);

  const total = items + sales + customers + expenses + categories + staff;
  const isMain = Boolean(branchDoc.is_main) || branchCount <= 1;
  const canDeleteDirectly = branchCount > 1 && total === 0 && !isMain;

  return {
    branchId: String(branchOid),
    branchName: branchDoc.branch_name || '',
    isMain,
    branchCount,
    dependencies: {
      items,
      sales,
      customers,
      expenses,
      categories,
      staff,
      total,
    },
    canDeleteDirectly,
  };
}

class BranchesController extends BaseController {
  constructor() {
    super();
    this.branchModel = new BranchModel();
    this.branchesService = branchesService;
  }

  /**
   * Get all branches with pagination and filtering
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   */
  async getAll(req, res) {
    try {
      const limit =
        req.query.limit && parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 5;
      const page = req.query.page && parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
      let filters = {};

      if (req.query.filters) {
        try {
          filters = JSON.parse(req.query.filters);
        } catch (err) {
          return this.error(res, 'Incorrect format of filter', 404);
        }
      }

      if (!this.checkPermission('branch', 'read', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const options = {
        limit: limit,
        page: page,
        sort: { _id: -1 },
      };

      const context = {
        user: req.user,
        license: req.user.license,
      };

      const result = await this.branchModel.branchPage(filters, options, context);

      if (result.status === true) {
        if (result.data && result.data.list) {
          /* Credentials never belong in a LIST - unstripped this hands out
             every branch's mail and SMS passwords in one response. */
          result.data.list = stripBranchSecrets(this.mongoIDFilter(result.data.list));
        }
        return this.success(res, result.data, result.message, 200);
      } else {
        return this.error(res, 'Details Not Found', 404, result.data);
      }
    } catch (error) {
      console.error('Error in getAll branches:', error);
      return this.error(res, 'Failed to retrieve branches', 500);
    }
  }

  /**
   * Get branch options for dropdown
   */
  async getOptions(req, res) {
    try {
      const result = await this.branchesService.getBranchOptions();

      if (!result.status) {
        return this.error(res, result.message, 404);
      }

      return this.success(res, result.data, result.message);
    } catch (error) {
      console.error('Error in get branch options:', error);
      return this.error(res, 'Failed to retrieve branch options', 500);
    }
  }

  /**
   * Get a single branch by ID
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   */
  async getOne(req, res) {
    try {
      const { id } = req.params;

      if (!this.checkPermission('branch', 'read', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const result = await this.branchModel.getBranchById(id, req.user);

      if (!result.status) {
        return this.error(res, 'Branch Not found', 404);
      }

      return this.success(
        res,
        stripBranchSecrets(result.data),
        result.message || 'Branch retrieved successfully'
      );
    } catch (error) {
      console.error('Error in getOne branch:', error);
      return this.error(res, 'Failed to retrieve branch', 500);
    }
  }

  /**
   * Create a new branch
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   */
  async add(req, res) {
    try {
      if (!this.checkPermission('branch', 'write', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const data = req.body;
      const user = req.user;
      const result = await this.branchModel.createBranch(data, user);

      if (result.status === 'exist') {
        // PHP returns 406 for duplicate entries
        return this.error(res, result.message, 406, result.data);
      }

      if (!result.status) {
        return this.error(res, result.message, 404, result.data);
      }

      /*
       * S6 (D4): start a new shop from an existing one.
       *
       * The design says this replaces the hardcoded defaults in createBranch.
       * It OVERLAYS them instead, deliberately: those defaults also seed the
       * print templates and currency, and a source branch that happens to
       * lack one would otherwise leave the new shop with nothing there. The
       * defaults stay the floor, the copy states the preferences on top, and
       * a create without the option behaves exactly as it always has.
       *
       * A failure here never fails the create - the branch exists and can be
       * configured by hand; losing it because a copy went wrong would be far
       * worse. The reason is reported alongside the branch instead.
       */
      const copyFrom = req.body?.copy_settings_from;
      if (copyFrom && result.data?._id) {
        const groups =
          Array.isArray(req.body.copy_groups) && req.body.copy_groups.length
            ? req.body.copy_groups
            : ['features', 'preferences', 'documents'];
        try {
          const copied = await settingsRepository.copyGroups(groups, copyFrom, result.data._id, {
            licenseId: req.user?.license || req.user?.license_id || null,
          });
          result.data.settings_copied = copied.status ? copied.data.copied : null;
          if (!copied.status) result.data.settings_copy_error = copied.message;
        } catch (e) {
          console.error('[branch] settings copy skipped:', e && e.message);
          result.data.settings_copy_error = e.message;
        }
      }

      /*
       * Owner ask #85, the "inventory copy" half.
       *
       * Not a sharing switch, deliberately - see services/catalogue-copy.js.
       * Stock lives on the item document and each branch owns its own items,
       * so a shared item read would show N copies of every product with N
       * different counts, and selling the wrong row would decrement another
       * shop's stock. A new shop wants the CATALOGUE, with its own counts
       * starting at zero, and that is a copy.
       *
       * Like the settings copy, a failure never fails the create: the branch
       * exists and products can be added by hand, and losing a just-created
       * shop over a catalogue copy would be far worse.
       */
      const itemsFrom = req.body?.copy_items_from;
      if (itemsFrom && result.data?._id) {
        try {
          const BaseModel = require('../models/base.model');
          const db = await BaseModel.getDb();
          const copied = await catalogueCopy.copyCatalogue(db, {
            sourceBranchId: itemsFrom,
            targetBranchId: result.data._id,
            targetBranchName: result.data.name || req.body?.name || '',
            licenseId: req.user?.license || req.user?.license_id || null,
            userId: req.user?._id || null,
            userName: req.user?.username || '',
          });
          result.data.items_copied = copied.status ? copied.data : null;
          if (!copied.status) result.data.items_copy_error = copied.message;
        } catch (e) {
          console.error('[branch] catalogue copy skipped:', e && e.message);
          result.data.items_copy_error = e.message;
        }
      }

      /*
       * Owner ask #85: sharing is decided when a second shop appears.
       *
       * "Whenever new branch created mandatory information needs to be auto
       * filled... we should auto selected as true based on standard values."
       * The default customer, supplier and tax are already seeded by
       * createBranch; this is the other half - who the new shop can SEE.
       *
       * ONLY IF THE ACCOUNT HAS NOT ALREADY DECIDED. Creating a third shop
       * must not silently re-impose a default over a rule someone deliberately
       * set when they created the second. `accountGroup` answers exactly that
       * question - `set` names the keys the account itself decides - so an
       * existing choice is left alone key by key rather than wholesale.
       *
       * Written at ACCOUNT level, because "can this shop see that shop's
       * customers" is not a fact about one shop. A branch can still override
       * it afterwards; that is what S5 inheritance is for.
       *
       * Like the settings copy above, a failure here never fails the create.
       */
      if (result.data?._id) {
        try {
          const ctx = {
            licenseId: req.user?.license || req.user?.license_id || null,
            branchId: result.data._id,
          };
          const current = await settingsRepository.accountGroup('sharing', ctx);
          const decided = (current.status && current.data?.set) || [];
          const seed = {};
          for (const [key, fallback] of Object.entries(dataSharing.CREATE_DEFAULTS)) {
            if (decided.includes(key)) continue;
            seed[key] =
              req.body?.[key] === undefined ? fallback : dataSharing.truthy(req.body[key]);
          }
          if (Object.keys(seed).length) {
            const wrote = await settingsRepository.saveGroup('sharing', seed, ctx, {
              level: 'account',
            });
            result.data.sharing_defaults = wrote.status ? seed : null;
            if (!wrote.status) result.data.sharing_error = wrote.message;
          }
          dataSharing.invalidate(ctx.licenseId);
        } catch (e) {
          console.error('[branch] sharing defaults skipped:', e && e.message);
          result.data.sharing_error = e.message;
        }
      }

      return this.success(res, stripBranchSecrets(result.data), result.message, 200);
    } catch (error) {
      console.error('Error in add branch:', error);
      return this.error(res, 'Failed to create branch: ' + error.message, 500);
    }
  }

  /**
   * Update an existing branch
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   */
  async edit(req, res) {
    try {
      if (!this.checkPermission('branch', 'write', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const { id } = req.params;
      const data = req.body;

      if (!id) {
        return this.error(res, 'Branch ID is required', 400);
      }

      const user = req.user;
      const result = await this.branchModel.updateBranch(id, data, user);

      if (!result.status) {
        return this.error(res, result.message, 404);
      }

      return this.success(res, stripBranchSecrets(result.data), result.message);
    } catch (error) {
      console.error('Error in edit branch:', error);
      return this.error(res, 'Failed to update branch: ' + error.message, 500);
    }
  }

  /**
   * Delete a branch
   * Matches PHP branches.php delete() method
   * Supports both legacy (body.data) and RESTful (params.id) formats
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   */
  async delete(req, res) {
    try {
      // Support both legacy format (req.body.data) and RESTful format (req.params.id)
      // PHP line 278: $id = $GLOBALS['input']['json']['data'];
      const id = req.params.id || req.body.data;

      // PHP line 279: if (isset($id))
      if (!id) {
        return this.error(res, 'UID is missing', 400);
      }

      // PHP line 280: $user_access = $_SESSION['PosnicPro']['user']['access']['branch']['delete'];
      // PHP line 281: if ($user_access === true)
      if (!this.checkPermission('branch', 'delete', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const db = resolveRequestDb(req);
      const licenseId = req.tenantContext?.licenseId || req.user?.license || req.user?.license_id;
      const depSummary = await computeBranchDependencies(db, id, licenseId);
      if (!depSummary) {
        return this.error(res, 'Branch not found', 404);
      }
      if (depSummary.branchCount <= 1 || depSummary.dependencies.total > 0) {
        return res.status(409).json({
          type: 'error',
          message:
            'Cannot delete branch with existing data or last remaining branch. Transfer data to another branch first.',
          data: depSummary,
        });
      }

      // Set BaseModel context for backup
      const BaseModel = require('../models/base.model');
      const user = req.user || {};

      const sessionBranchId =
        req.session?.selectedBranchId ||
        req.session?.branch_id ||
        user.branch_id ||
        user.branch?._id;
      if (sessionBranchId) {
        BaseModel.currentBranch = ObjectId.isValid(sessionBranchId)
          ? new ObjectId(sessionBranchId)
          : sessionBranchId;
      }

      const branchName = user.branch_name || user.branch?.branch_name || '';
      if (branchName) {
        BaseModel.currentBranchName = branchName;
      }

      if (user.license || user.license_id) {
        const license = user.license || user.license_id;
        BaseModel.license = ObjectId.isValid(license) ? new ObjectId(license) : license;
      }

      if (user._id) {
        BaseModel.loggedUser = ObjectId.isValid(user._id) ? new ObjectId(user._id) : user._id;
        BaseModel.loggedUserName = user.name || user.username || user.email || '';
      }

      // PHP line 282: $response = $this->branchModel->deleteBranchCollectionData($id);
      const response = await this.branchModel.deleteBranchCollectionData(id, req.user);

      // PHP lines 283-287: Handle response
      if (response.status === true) {
        return this.success(res, response.data, response.message, 200);
      } else {
        return this.error(res, response.message, 404, response.data);
      }
    } catch (error) {
      console.error('Error in delete branch:', error);
      return this.error(res, error.message, 500);
    }
  }

  async getDependencies(req, res) {
    try {
      const db = resolveRequestDb(req);
      const licenseId = req.tenantContext?.licenseId || req.user?.license || req.user?.license_id;
      const summary = await computeBranchDependencies(db, req.params.id, licenseId);
      if (!summary) {
        return this.error(res, 'Branch not found', 404);
      }
      return this.success(res, summary, 'Branch dependencies loaded', 200);
    } catch (error) {
      console.error('Error in getDependencies:', error);
      return this.error(res, error.message || 'Failed to inspect branch dependencies', 500);
    }
  }

  async transferAndDelete(req, res) {
    try {
      if (!this.checkPermission('branch', 'delete', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const db = resolveRequestDb(req);
      const licenseId = req.tenantContext?.licenseId || req.user?.license || req.user?.license_id;
      const sourceOid = toOid(req.params.id);
      const targetOid = toOid(req.body?.targetBranchId);
      const licenseOid = toOid(licenseId);

      if (!db || !sourceOid || !licenseOid) {
        return this.error(res, 'Valid branch and license context is required', 400);
      }
      if (!targetOid) {
        return this.error(res, 'targetBranchId is required', 400);
      }
      if (String(sourceOid) === String(targetOid)) {
        return this.error(res, 'Target branch must be different from the deleted branch', 400);
      }

      const [sourceBranch, targetBranch, branchCount] = await Promise.all([
        db.collection('branches').findOne({ _id: sourceOid, license: licenseOid }),
        db.collection('branches').findOne({ _id: targetOid, license: licenseOid }),
        db.collection('branches').countDocuments({
          license: licenseOid,
          del_status: { $nin: [1, '1', true] },
        }),
      ]);

      if (!sourceBranch) {
        return this.error(res, 'Source branch not found', 404);
      }
      if (!targetBranch) {
        return this.error(res, 'Target branch not found for this store', 404);
      }
      if (branchCount <= 1) {
        return res.status(409).json({
          type: 'error',
          message: 'Cannot delete the last remaining branch. Create another branch first.',
          data: null,
        });
      }

      const targetBranchName = String(targetBranch.branch_name || targetBranch.name || '').trim();
      const collectionsWithBranchId = [
        'items',
        'sales',
        'customers',
        'expenses',
        'categories',
        'suppliers',
        'receivings',
        'purchase_orders',
        'cashregister',
        'payment_fields',
      ];
      for (const colName of collectionsWithBranchId) {
        await db
          .collection(colName)
          .updateMany(
            { license: licenseOid, branch_id: sourceOid },
            { $set: { branch_id: targetOid } }
          );
      }

      const collectionsWithBranchAccess = ['items', 'customers', 'categories', 'suppliers'];
      for (const colName of collectionsWithBranchAccess) {
        await db.collection(colName).updateMany(
          { license: licenseOid, 'branch_access.branch_id': sourceOid },
          {
            $set: {
              'branch_access.$[elem].branch_id': targetOid,
              'branch_access.$[elem].branch_name': targetBranchName,
            },
          },
          { arrayFilters: [{ 'elem.branch_id': sourceOid }] }
        );
      }

      // Transfer staff branch_access without creating duplicate entries for targetOid
      const affectedUsers = await db
        .collection('users')
        .find({ license: licenseOid, 'branch_access.branch_id': sourceOid })
        .toArray();
      for (const u of affectedUsers) {
        const list = Array.isArray(u.branch_access) ? u.branch_access : [];
        const hasTarget = list.some((entry) => String(entry?.branch_id) === String(targetOid));
        const filtered = list.filter((entry) => String(entry?.branch_id) !== String(sourceOid));
        if (!hasTarget) {
          filtered.push({ branch_id: targetOid, branch_name: targetBranchName });
        }
        await db
          .collection('users')
          .updateOne({ _id: u._id }, { $set: { branch_access: filtered } });
      }

      let promotedToMain = false;
      if (sourceBranch.is_main) {
        await db
          .collection('branches')
          .updateOne(
            { _id: targetOid, license: licenseOid },
            { $set: { is_main: true, updated_date: new Date() } }
          );
        promotedToMain = true;
      }

      await db.collection('branches').deleteOne({ _id: sourceOid, license: licenseOid });

      return this.success(
        res,
        {
          deletedBranchId: String(sourceOid),
          targetBranchId: String(targetOid),
          promotedToMain,
        },
        'Branch data transferred and branch deleted',
        200
      );
    } catch (error) {
      console.error('Error in transferAndDelete:', error);
      return this.error(res, error.message || 'Failed to transfer branch data', 500);
    }
  }

  /**
   * Get payment gateway settings
   */
  async resetPaymentGateway(req, res) {
    try {
      // PHP uses self::$currentBranch which is session's selectedBranchId
      const branchId =
        req.tenantContext?.branchId ||
        req.session?.selectedBranchId ||
        req.query.branch_id ||
        req.query.id;
      const licenseId = req.tenantContext?.licenseId || req.user?.license;

      if (!branchId) {
        return this.error(res, 'Branch ID required', 400);
      }

      if (!licenseId) {
        return this.error(res, 'License ID required', 400);
      }

      const result = await this.branchModel.getPaymentGatewaySettings(branchId, licenseId);

      if (result.status) {
        return this.success(res, result.data, result.message, 200);
      } else {
        return this.error(res, result.message, 404);
      }
    } catch (error) {
      console.error('Error in resetPaymentGateway:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * Get PhonePe payment gateway settings
   */
  async resetPhonepePaymentGateway(req, res) {
    try {
      // PHP uses self::$currentBranch from session
      const branchId =
        req.tenantContext?.branchId ||
        req.session?.branch_id ||
        req.user?.branch_access?.[0]?.branch_id ||
        req.user?.branch_id ||
        req.query.branch_id ||
        req.query.id;
      const result = await this.branchModel.getPhonePePaymentGatewaySettings(
        branchId,
        req.tenantContext?.licenseId || req.user?.license
      );

      if (result.status) {
        return this.success(res, result.data, result.message, 200);
      } else {
        return this.error(res, result.message, 404);
      }
    } catch (error) {
      console.error('Error in resetPhonepePaymentGateway:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * Get Email settings
   */
  async resetEmailSetting(req, res) {
    try {
      // PHP uses self::$currentBranch which is session's selectedBranchId
      const branchId =
        req.tenantContext?.branchId ||
        req.session?.selectedBranchId ||
        req.query.branch_id ||
        req.query.id;
      const licenseId = req.tenantContext?.licenseId || req.user?.license;

      if (!branchId) {
        return this.error(res, 'Branch ID required', 400);
      }

      if (!licenseId) {
        return this.error(res, 'License ID required', 400);
      }

      const result = await this.branchModel.getEmailSettings(branchId, licenseId);

      if (result.status) {
        return this.success(res, result.data, result.message, 200);
      } else {
        return this.error(res, result.message, 404);
      }
    } catch (error) {
      console.error('Error in resetEmailSetting:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * Get branch options for dropdown
   * Legacy endpoint: GET /branches/getBranchList
   */
  async getBranchList(req, res) {
    try {
      const userId = req.user?._id;
      if (!userId) {
        return res.status(401).json({
          type: 'error',
          message: 'Authentication required',
          data: null,
        });
      }

      const user = await User.findById(userId).select('+branch_access').lean();

      const branchAccess = Array.isArray(user?.branch_access) ? user.branch_access : [];

      const branches = branchAccess.map((entry) => ({
        id: entry.branch_id?.toString?.() || entry.branch_id || '',
        branch_name: entry.branch_name || '',
        branch_image: entry.branch_image || 'store.png',
      }));

      return res.status(200).json({
        type: 'success',
        message: 'Branches retrieved successfully',
        data: branches,
      });
    } catch (error) {
      console.error('Error in getBranchList:', error);
      return res.status(500).json({
        type: 'error',
        message: 'Failed to retrieve branch list',
        data: null,
      });
    }
  }

  /**
   * Legacy endpoint: GET /api/branches/userRegisterBranchSelect?id=<branchId>
   */
  async userRegisterBranchSelect(req, res) {
    try {
      const candidates = [
        req.query.id,
        req.query.branch,
        req.query.branch_id,
        req.query.branchId,
        req.body?.id,
        req.body?.branch,
        req.body?.branch_id,
        req.body?.branchId,
        req.user?.branch_id,
        req.user?.default_branch_id,
        req.user?.branch_access?.[0]?.branch_id,
        req.user?.branch?._id,
        req.user?.branch,
      ];

      let resolvedId =
        req.tenantContext?.branchId || this.branchesService.normalizeBranchId(candidates);
      if (!resolvedId && !req.tenantContext) {
        const fallbackBranch = await this.branchesService.getFirstBranch();
        resolvedId = fallbackBranch?._id?.toString();
      }

      if (!resolvedId) {
        return this.error(res, 'Branch id is required', 400);
      }

      const result = await this.branchModel.getRegisterList(
        resolvedId,
        req.user,
        getRequestDeviceId(req)
      );

      if (!result.status) {
        const statusCode = result.message === 'Branch id is required' ? 400 : 404;
        return res.status(statusCode).json({
          type: 'error',
          message: result.message,
          data: result.data,
        });
      }

      return res.status(200).json({
        type: 'success',
        message: result.message,
        data: result.data,
      });
    } catch (error) {
      console.error('Error in userRegisterBranchSelect:', error);
      return res.status(500).json({
        type: 'error',
        message: 'Unable to load register list. Please try again later.',
        data: {
          error: error.message,
          stack: error.stack,
        },
      });
    }
  }

  /**
   * Legacy endpoint: GET /branches/getOneStore?id=<branchId>
   */
  async getOneStore(req, res) {
    try {
      // The legacy frontend sometimes calls this endpoint with
      // id=null or without an explicit id, expecting the backend
      // to resolve the active branch from the session/user context
      // (matching PHP behaviour). Here we normalise all possible
      // branch id sources and fall back to the first branch in the
      // database if needed.

      const primaryCandidates = [
        req.query.id,
        req.query.branch,
        req.query.branch_id,
        req.query.branchId,
        req.params?.id,
      ];

      const contextCandidates = [
        req.session?.selectedBranchId,
        req.session?.branch_id,
        req.user?.branch_id,
        req.user?.default_branch_id,
        req.user?.branch_access?.[0]?.branch_id,
        req.user?.branch?._id,
        req.user?.branch,
      ];

      let resolvedId =
        req.tenantContext?.branchId ||
        this.branchesService.normalizeBranchId([...primaryCandidates, ...contextCandidates]);
      if (!resolvedId && !req.tenantContext) {
        const fallbackBranch = await this.branchesService.getFirstBranch();
        resolvedId = fallbackBranch?._id?.toString();
      }

      if (!resolvedId) {
        return res.status(400).json({
          type: 'error',
          message: 'Branch id is required',
          data: null,
        });
      }

      const result = await this.branchModel.getBranchDetails(resolvedId);

      if (!result.status) {
        const statusCode = result.message === 'Branch id is required' ? 400 : 404;
        return res.status(statusCode).json({
          type: 'error',
          message: result.message || 'Store Not found',
          data: null,
        });
      }

      /* S4: this returns the whole branch document, and the settings screen
         reads its email and SMS cards from it - so the SMTP password, the SMS
         gateway password and two API keys were being handed to the browser of
         anyone who could open Settings. They leave as a configured/not map;
         the values only ever travel inwards now. */
      return res.status(200).json({
        type: 'success',
        message: 'Get store details successfully',
        data: redactBranchSecrets(result.data),
      });
    } catch (error) {
      console.error('Error in getOneStore:', error);
      return res.status(500).json({
        type: 'error',
        message: 'Unable to load store. Please try again later.',
        data: null,
      });
    }
  }

  /**
   * PHP: getBranchDetails()
   * Get branch details without permission check
   */
  async getBranchDetails(req, res) {
    try {
      const id = req.query.id || req.params.id;

      if (!id) {
        return this.error(res, 'Branch Id Not Found', 400);
      }

      const branch = req.tenantContext
        ? await this.branchModel.model
            .findOne({
              _id: req.tenantContext.branchId,
              branch_name: req.tenantContext.branchName,
              license: req.tenantContext.licenseId,
            })
            .lean()
        : await this.branchModel.model.findById(id).lean();

      if (!branch) {
        return this.error(res, 'Branch not found', 404);
      }

      return this.success(res, stripBranchSecrets(branch), 'Branch details retrieved successfully');
    } catch (error) {
      console.error('Error in getBranchDetails:', error);
      return this.error(res, error.message, 500);
    }
  }

  // The image is shared by this branch's document modules. Keep the existing
  // persisted key so old quotations, desktops and the sync protocol still work.
  async signatureContext(req, res, action) {
    if (
      !this.checkPermission('branch', action, req.user) &&
      !this.checkPermission('setting', action, req.user)
    ) {
      this.error(res, 'Unauthorized', 403);
      return null;
    }
    const id = String(req.params.id || '');
    const licenseId = req.tenantContext?.licenseId || req.user?.license || req.user?.license_id;
    if (!ObjectId.isValid(id) || !ObjectId.isValid(String(licenseId || ''))) {
      this.error(res, 'Branch context is required', 400);
      return null;
    }
    const role = String(req.user?.usertype || req.user?.role || '').toLowerCase();
    const current =
      req.tenantContext?.branchId || req.session?.selectedBranchId || req.user?.branch_id;
    const allowed = (Array.isArray(req.user?.branch_access) ? req.user.branch_access : []).map(
      (b) => String(b?.branch_id || b)
    );
    if (
      !['owner', 'admin', 'super_admin'].includes(role) &&
      !(allowed.length ? allowed.includes(id) : String(current) === id)
    ) {
      this.error(res, 'Unauthorized', 403);
      return null;
    }
    const branch = await this.branchModel.model
      .findOne({
        _id: new ObjectId(id),
        license: new ObjectId(String(licenseId)),
      })
      .lean();
    if (!branch) {
      this.error(res, 'Branch not found', 404);
      return null;
    }
    return { branchId: id, licenseId: String(licenseId) };
  }

  async getSignature(req, res) {
    try {
      const context = await this.signatureContext(req, res, 'read');
      if (!context) return;
      const result = await settingsRepository.resolveGroup('documents', context);
      if (!result.status) return this.error(res, result.message, 400);
      const value = result.data.values.quote_default_signature;
      const signature = require('../helpers/receipt-design').image(value) ? value : '';
      return this.success(res, { branch_id: context.branchId, signature }, 'Signature loaded');
    } catch (error) {
      return this.error(res, error.message, 500);
    }
  }

  async saveSignature(req, res) {
    try {
      const context = await this.signatureContext(req, res, 'write');
      if (!context) return;
      const signature = req.body?.signature;
      if (signature !== '' && !require('../helpers/receipt-design').image(signature)) {
        return this.error(res, 'Choose a PNG, JPEG or WebP signature under 400 KB.', 400);
      }
      const result = await settingsRepository.saveGroup(
        'documents',
        {
          quote_default_signature: signature,
        },
        context,
        { level: 'branch' }
      );
      if (!result.status) return this.error(res, result.message, 400);
      return this.success(res, { branch_id: context.branchId, signature }, 'Signature saved');
    } catch (error) {
      return this.error(res, error.message, 500);
    }
  }

  /**
   * PHP: getDataChanges()
   * Get data changes for synchronization
   */
  async getDataChanges(req, res) {
    try {
      const from = req.query.from || '';
      const result = await BranchModule.getDataChanges('branches', from);

      if (result.status === true) {
        return this.success(res, result.data, result.message);
      } else {
        return this.error(res, 'Not valid Input', 200, result.data);
      }
    } catch (error) {
      console.error('Error in getDataChanges:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * PHP: exportBranches()
   * Export branches data - returns JSON with selected branch details
   */
  async exportBranches(req, res) {
    try {
      // PHP line 306: Check permission
      if (!this.checkPermission('branch', 'read', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      // PHP line 308: Get IDs from request body ($GLOBALS['input']['json'])
      const id = req.body;

      // PHP line 309: Call model method
      const response = await this.branchModel.exportBranchOrder(id, req.user.license);

      // PHP lines 310-314: Return appropriate response
      if (response.status === true) {
        return this.success(res, response.data, response.message, 200);
      } else {
        return this.error(res, response.message || 'Branches Exported Unsuccessfully', 404);
      }
    } catch (error) {
      console.error('Error in exportBranches:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * PHP: getBranchRegisterList()
   * Get registers for a specific branch
   */
  async getBranchRegisterList(req, res) {
    try {
      // PHP allows 'branch' to be an array or string
      const branchId = req.query.branch || req.params.branchId;

      const result = await this.branchModel.getBranchRegisterList(branchId);

      if (result.status) {
        return this.success(res, result.data, result.message);
      } else {
        return this.error(res, result.message, 404);
      }
    } catch (error) {
      console.error('Error in getBranchRegisterList:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * Get branch statistics
   */
  async getStats(req, res) {
    try {
      if (!this.checkPermission('branch', 'read', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const result = await this.branchesService.getBranchStatistics();

      if (!result.status) {
        return this.error(res, result.message, 404);
      }

      return this.success(res, result.data, result.message);
    } catch (error) {
      console.error('Error in getStats:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * Search branches
   */
  async search(req, res) {
    try {
      if (!this.checkPermission('branch', 'read', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const q = req.query.q || '';
      const result = await this.branchesService.searchBranches(q, 10);

      if (!result.status) {
        return this.error(res, result.message, 400);
      }

      return this.success(res, result.data, result.message);
    } catch (error) {
      console.error('Error in search:', error);
      return this.error(res, error.message, 500);
    }
  }

  /**
   * Toggle branch status
   */
  async toggleStatus(req, res) {
    try {
      if (!this.checkPermission('branch', 'write', req.user)) {
        return this.error(res, 'Unauthorized', 403);
      }

      const { id } = req.params;
      const result = await this.branchesService.toggleBranchStatus(id);

      if (!result.status) {
        return this.error(res, result.message, 404);
      }

      return this.success(res, result.data, result.message);
    } catch (error) {
      console.error('Error in toggleStatus:', error);
      return this.error(res, error.message, 500);
    }
  }
}

module.exports = new BranchesController();
