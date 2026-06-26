'use strict';

/**
 * Analyze Controller — combined fridge/pantry scan endpoint.
 *
 * POST /api/analyze
 *
 * This is the primary mobile app endpoint. The user takes a single photo of
 * their fridge, pantry, or a group of ingredients. In one request the API:
 *   1. Detects all food ingredients visible in the image (configured OpenAI vision model)
 *   2. Fetches the user's saved dietary preferences from MongoDB (if user_id provided)
 *   3. Generates exactly 5 personalised recipes from the detected ingredients
 *      (configured OpenAI generation model), honouring all allergies and dietary preferences
 *   4. Returns ingredients + recipes in a single response
 *
 * The caller never needs to chain two separate API calls.
 */

const { detectIngredients } = require('../services/ingredientService');
const { generateRecipes } = require('../services/recipeService');
const { getUserPreferences } = require('../services/userService');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { isValidImageBuffer } = require('../validators/ingredientValidator');
const config = require('../config/index');
const logger = require('../utils/logger');

/**
 * POST /api/analyze
 *
 * Input (multipart/form-data OR application/json):
 *   image          — binary image file (multipart)  OR
 *   image_base64   — data URI base64 string (JSON)
 *   user_id        — optional; used to fetch saved preferences from DB
 *   user_preferences — optional inline overrides (ignored if user_id resolves a profile)
 *
 * Success Response (200):
 * {
 *   "success": true,
 *   "user_id": "user_abc123" | null,
 *   "allowed_ingredients": [ { "name": "...", "confidence": 0.97 } ],
 *   "restricted_ingredients": [ { "ingredient": "...", "reason": "..." } ],
 *   "image_url": "https://res.cloudinary.com/...",
 *   "recipes": [ { ...recipeObject } ]   ← always exactly 5
 * }
 */
const analyzeHandler = asyncHandler(async (req, res) => {
  const startTime = Date.now();

  // ── Step 1: Resolve user identity and preferences ─────────────────────────
  // validateAnalyzeBody has already parsed and normalised everything into req.validatedBody
  const { user_id: userId, user_preferences: inlinePrefs, manual_ingredients: manualIngredients, ingredients: textIngredients } = req.validatedBody;

  let userPreferences = inlinePrefs;

  if (userId) {
    const dbPrefs = await getUserPreferences(userId);
    if (dbPrefs) {
      userPreferences = dbPrefs;
      logger.debug(`Loaded saved preferences for user: ${userId} — allergies: [${dbPrefs.allergies.join(', ')}]`);
    } else {
      logger.debug(`No saved profile found for user: ${userId} — using inline/default preferences`);
    }
  }

  // ── Step 2: Resolve ingredient source — image OR text list ────────────────
  let allowedNames;
  let ingredientResult;

  if (textIngredients.length > 0) {
    // Text-only path: caller supplied an ingredients array — skip Vision entirely
    logger.info(
      `Analyze (text-only) — ${textIngredients.length} ingredients, user: ${userId || 'anonymous'}, ` +
      `allergies: [${userPreferences.allergies.join(', ')}]`
    );
    allowedNames = textIngredients;
    ingredientResult = { allowed_ingredients: textIngredients.map((n) => ({ name: n, confidence: 1.0 })), restricted_ingredients: [], image_url: null };
  } else {
    // Image path — resolve buffer then call Vision API
    let buffer;
    let originalname;

    if (req.body.image_base64) {
      const match = req.body.image_base64.match(/^data:image\/(jpeg|png|webp);base64,/);
      if (!match) {
        throw new AppError(400, 'INVALID_IMAGE', 'Base64 image must have a valid data URI prefix (data:image/jpeg|png|webp;base64,).');
      }
      const base64Data = req.body.image_base64.replace(/^data:image\/\w+;base64,/, '');
      buffer = Buffer.from(base64Data, 'base64');
      if (buffer.byteLength > config.upload.maxFileSizeBytes) {
        throw new AppError(400, 'INVALID_IMAGE', `Image size exceeds the 10 MB limit (decoded: ${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB).`);
      }
      if (!isValidImageBuffer(buffer)) {
        throw new AppError(400, 'INVALID_IMAGE', 'Base64 data does not contain a valid JPEG, PNG, or WebP image.');
      }
      originalname = `analyze_${Date.now()}.${match[1]}`;
    } else if (req.file) {
      if (!config.upload.allowedMimeTypes.includes(req.file.mimetype)) {
        throw new AppError(400, 'INVALID_IMAGE', `Unsupported image format: ${req.file.mimetype}. Allowed: JPEG, PNG, WEBP`);
      }
      if (req.file.size > config.upload.maxFileSizeBytes) {
        throw new AppError(400, 'INVALID_IMAGE', `File size (${(req.file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 10 MB limit`);
      }
      if (!isValidImageBuffer(req.file.buffer)) {
        throw new AppError(400, 'INVALID_IMAGE', 'File content does not match a valid JPEG, PNG, or WebP image. Please upload a genuine photo.');
      }
      buffer = req.file.buffer;
      originalname = req.file.originalname;
    } else {
      throw new AppError(
        400,
        'INVALID_IMAGE',
        'No image provided. Upload a photo as a file or base64 string, or supply an ingredients array.'
      );
    }

    logger.info(
      `Analyze (image) — file: ${originalname}, user: ${userId || 'anonymous'}, ` +
      `allergies: [${userPreferences.allergies.join(', ')}]`
    );

    ingredientResult = await detectIngredients(buffer, originalname, userPreferences);
    allowedNames = ingredientResult.allowed_ingredients.map((i) => i.name);

    if (allowedNames.length === 0 && manualIngredients.length === 0) {
      throw new AppError(
        422,
        'NO_INGREDIENTS_FOUND',
        'No usable ingredients were detected in the image. ' +
        'Please make sure the photo clearly shows food items, or add ingredients manually.'
      );
    }
  }

  // ── Step 3: Merge manual_ingredients (deduped, preserving detected order) ──
  if (manualIngredients.length > 0) {
    const existing = new Set(allowedNames.map((n) => n.toLowerCase()));
    for (const name of manualIngredients) {
      if (!existing.has(name.toLowerCase())) {
        allowedNames.push(name);
        existing.add(name.toLowerCase());
        // Also surface them in the allowed_ingredients array for the response
        ingredientResult.allowed_ingredients.push({ name, confidence: 1.0 });
      }
    }
    logger.debug(`Merged ${manualIngredients.length} manual ingredient(s); total: ${allowedNames.length}`);
  }

  logger.debug(`Generating recipes from ${allowedNames.length} ingredient(s)`);

  // ── Step 4: Generate personalised recipes ─────────────────────────────────
  const recipes = await generateRecipes(allowedNames, userPreferences);

  const elapsed = Date.now() - startTime;
  logger.info(`Analyze completed in ${elapsed}ms — ${allowedNames.length} ingredients, ${recipes.length} recipes`);

  return res.status(200).json({
    success: true,
    user_id: userId,
    allowed_ingredients: ingredientResult.allowed_ingredients,
    restricted_ingredients: ingredientResult.restricted_ingredients,
    image_url: ingredientResult.image_url,
    recipes,
  });
});

module.exports = { analyzeHandler };
