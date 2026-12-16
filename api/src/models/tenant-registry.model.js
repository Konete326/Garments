'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const TenantRegistrySchema = new Schema(
  {
    tenant_id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    license_id: {
      type: Schema.Types.ObjectId,
      default: undefined,
    },
    shop_name: {
      type: String,
      required: true,
      trim: true,
    },
    owner_email: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    owner_name: {
      type: String,
      trim: true,
      default: '',
    },
    admin_password_hash: {
      type: String,
      default: '',
      select: false,
    },
    encrypted_admin_password: {
      type: String,
      default: '',
      select: false,
    },
    profile_defaults: {
      phone: { type: String, trim: true, default: '' },
      city: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' },
      website: { type: String, trim: true, default: '' },
      receipt_footer: { type: String, trim: true, default: '' },
      logo_url: { type: String, trim: true, default: '' },
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'provisioning'],
      default: 'active',
    },
    db_mode: {
      type: String,
      enum: ['dedicated_uri', 'shared_legacy'],
      default: 'dedicated_uri',
    },
    plan_type: {
      type: String,
      enum: ['trial', 'paid'],
      default: 'paid',
    },
    trial_days: {
      type: Number,
      default: 0,
      min: 0,
    },
    trial_started_at: {
      type: Date,
      default: null,
    },
    trial_ends_at: {
      type: Date,
      default: null,
    },
    encrypted_mongodb_uri: {
      type: String,
      default: '',
      select: false,
    },
    uri_fingerprint: {
      type: String,
      default: '',
    },
    cloudinary_folder: {
      type: String,
      trim: true,
      default: '',
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    collection: 'tenant_registry',
  }
);

TenantRegistrySchema.index(
  { license_id: 1 },
  {
    unique: true,
    partialFilterExpression: { license_id: { $type: 'objectId' } },
  }
);

TenantRegistrySchema.index({ owner_email: 1 });

function getTenantRegistryModel(connection = mongoose.connection) {
  if (!connection || typeof connection.model !== 'function') {
    throw new Error('Central database connection is required for TenantRegistry');
  }
  return (
    connection.models.TenantRegistry ||
    connection.model('TenantRegistry', TenantRegistrySchema, 'tenant_registry')
  );
}

module.exports = {
  TenantRegistrySchema,
  getTenantRegistryModel,
};
