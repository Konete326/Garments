'use strict';

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const uploadsRoot = require('./uploads-path');

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB
const DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif|avif);base64,([A-Za-z0-9+/=\r\n]+)$/i;

const EXT_MAP = {
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  avif: 'avif',
};

function sanitizeFolder(folder) {
  const raw = String(folder || 'garments')
    .replace(/\\/g, '/')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const safeParts = raw.split('/').filter((seg) => seg && seg !== '.' && seg !== '..');
  return safeParts.length > 0 ? safeParts.join('/') : 'garments';
}

function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) {
    const err = new Error('Image dataUrl is required.');
    err.statusCode = 400;
    throw err;
  }

  const match = DATA_URL_RE.exec(dataUrl.trim());
  if (!match) {
    const err = new Error('Invalid image format. Supported: PNG, JPG, WebP, GIF, AVIF data URI.');
    err.statusCode = 400;
    throw err;
  }

  const mimeSubtype = match[1].toLowerCase();
  const ext = EXT_MAP[mimeSubtype] || 'png';
  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');

  if (!buffer.length) {
    const err = new Error('Uploaded image is empty.');
    err.statusCode = 400;
    throw err;
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('Image exceeds maximum allowed size of 3 MB.');
    err.statusCode = 400;
    throw err;
  }

  return {
    ext,
    buffer,
    normalizedDataUrl: `data:image/${mimeSubtype};base64,${base64Body}`,
  };
}

function uploadToCloudinary({ normalizedDataUrl, folder, cloudName, apiKey, apiSecret }) {
  return new Promise((resolve, reject) => {
    const timestamp = Math.floor(Date.now() / 1000);
    // Cloudinary signature: alphabetical params joined by '&' + api_secret, SHA-1 hex
    const signPayload = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(signPayload).digest('hex');

    const formParams = new URLSearchParams({
      file: normalizedDataUrl,
      api_key: apiKey,
      timestamp: String(timestamp),
      folder,
      signature,
    });
    const body = formParams.toString();

    const req = https.request(
      {
        hostname: 'api.cloudinary.com',
        port: 443,
        path: `/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 20000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch (_) {
            parsed = null;
          }

          if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.secure_url) {
            return resolve({
              url: parsed.secure_url,
              public_id: parsed.public_id || '',
              provider: 'cloudinary',
            });
          }

          const message =
            (parsed && parsed.error && parsed.error.message) ||
            `Cloudinary upload failed (HTTP ${res.statusCode || 502})`;
          const err = new Error(message);
          err.statusCode = 502;
          return reject(err);
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Cloudinary upload timed out'));
    });
    req.on('error', (err) => {
      const safeErr = new Error(err && err.message ? err.message : 'Cloudinary network error');
      safeErr.statusCode = 502;
      reject(safeErr);
    });

    req.write(body);
    req.end();
  });
}

function saveLocally({ buffer, ext }) {
  const garmentsDir = path.join(uploadsRoot, 'garments');
  fs.mkdirSync(garmentsDir, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const targetPath = path.join(garmentsDir, filename);
  fs.writeFileSync(targetPath, buffer);
  return {
    url: `/uploads/garments/${filename}`,
    public_id: `garments/${filename}`,
    provider: 'local',
  };
}

/**
 * Upload a base64 image dataUrl to Cloudinary (when configured) or local disk fallback.
 * Never logs any credentials or secrets.
 */
async function uploadImage({ dataUrl, folder = 'garments' } = {}) {
  const { ext, buffer, normalizedDataUrl } = parseImageDataUrl(dataUrl);
  const safeFolder = sanitizeFolder(folder);

  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();

  if (cloudName && apiKey && apiSecret) {
    return uploadToCloudinary({
      normalizedDataUrl,
      folder: safeFolder,
      cloudName,
      apiKey,
      apiSecret,
    });
  }

  return saveLocally({ buffer, ext });
}

module.exports = {
  uploadImage,
  parseImageDataUrl,
  sanitizeFolder,
  MAX_IMAGE_BYTES,
};
