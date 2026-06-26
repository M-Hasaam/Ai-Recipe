'use strict';

const { Router } = require('express');
const { upload, handleUploadError } = require('../middleware/upload');
const { 
  validateImageUpload, 
  validateUserPreferences, 
} = require('../validators/ingredientValidator');
const { detectIngredientsHandler } = require('../controllers/ingredientController');
const { aiEndpointLimiter } = require('../middleware/rateLimiter');

const router = Router();

/**
 * POST /api/ingredients/detect
 *
 * Middleware chain:
 * 1. aiEndpointLimiter  — protects against OpenAI cost abuse
 * 2. upload.single      — multer parses multipart/form-data; stores file in memory
 * 3. handleUploadError  — converts MulterError to our standard envelope
 * 4. validateImageUpload — additional format/size checks
 * 5. detectIngredientsHandler — runs the detection pipeline
 */
router.post(
  '/detect',
  aiEndpointLimiter,
  upload.single('image'),
  handleUploadError,
  validateUserPreferences, // Bound preference strings before main validation
  validateImageUpload,
  detectIngredientsHandler
);

module.exports = router;
