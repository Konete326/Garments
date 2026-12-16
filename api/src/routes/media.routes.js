'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');
const { uploadImage } = require('../utils/cloudinary-upload');

const router = express.Router();

router.post('/upload', protect, async (req, res) => {
  try {
    const { dataUrl, folder } = req.body || {};
    const result = await uploadImage({ dataUrl, folder });
    return res.status(200).json({
      type: 'success',
      message: 'Image uploaded successfully',
      data: result,
    });
  } catch (err) {
    const status = err && Number.isInteger(err.statusCode) ? err.statusCode : 500;
    return res.status(status).json({
      type: 'error',
      message: (err && err.message) || 'Image upload failed',
      data: null,
    });
  }
});

module.exports = router;
