'use strict';

/**
 * Ingredient Service — orchestrates the full ingredient detection pipeline.
 *
 * Pipeline (per spec section 5.1):
 * 1. Image already validated by middleware
 * 2. Upload image to Cloudinary → get URL
 * 3. Hash raw image buffer → check Redis cache
 * 4. On cache miss → call configured OpenAI vision model
 * 5. Validate schema, retry once on failure
 * 6. Cache result (24h TTL) → return to controller
 */

const { uploadImage } = require('./storageService');
const { detectIngredientsFromImage, filterPreDetectedIngredients } = require('./aiService');
const {
  getCache,
  setCache,
  ingredientCacheKey,
} = require('./cacheService');
const { hashBuffer, hashIngredients } = require('../utils/hash');
const config = require('../config/index');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');

/**
 * Runs the full ingredient detection pipeline.
 *
 * @param {Buffer} fileBuffer - Raw image bytes from multer memory storage
 * @param {string} originalName - Original filename for Cloudinary public_id
 * @param {object} userPreferences - { allergies: string[], preferences: string[] }
 * @returns {Promise<{allowed_ingredients: Array, restricted_ingredients: Array, image_url: string}>}
 * @throws {AppError} 422 NO_INGREDIENTS_FOUND | 500 AI_SERVICE_ERROR | 500 STORAGE_ERROR
 */
async function detectIngredients(fileBuffer, originalName, userPreferences = {}) {
  const startedAt = Date.now();
  logger.event('info', 'feature.ingredient.detect.start', 'Ingredient detection pipeline started', {
    original_name: originalName,
  });
  // Step 1: Hash the raw buffer + preferences for cache key
  const imageHash = hashBuffer(fileBuffer);
  // Ensure the cache is scoped to the specific dietary requirements
  const cacheHash = hashIngredients([imageHash], userPreferences);
  const cacheKey = ingredientCacheKey(cacheHash);

  // Step 2: Check Redis cache first (cache key is based on image content)
  const cached = await getCache(cacheKey);
  if (cached) {
    logger.event('info', 'cache.hit', 'Ingredient cache hit', { key: cacheKey });
    // Return cached ingredients and cached image URL immediately
    return cached;
  }
  logger.event('info', 'cache.miss', 'Ingredient cache miss', { key: cacheKey });

  // Step 3: Upload to Cloudinary — if this fails we stop immediately
  // (spec section 9.2: "If cloud storage upload fails, do not proceed to AI model")
  const imageUrl = await uploadImage(fileBuffer, originalName);
  logger.event('info', 'feature.ingredient.detect.image.uploaded', 'Source image uploaded', {
    image_url: imageUrl,
  });

  // Step 4: Call configured OpenAI vision model
  const resultData = await detectIngredientsFromImage(imageUrl, userPreferences);

  // Step 5: Check if any ingredients were found
  if (resultData.allowed_ingredients.length === 0 && resultData.restricted_ingredients.length === 0) {
    throw new AppError(
      422,
      'NO_INGREDIENTS_FOUND',
      'The vision model could not detect any food ingredients in the provided image'
    );
  }

  // Step 6: Cache the result for 24 hours including the image URL
  const result = { ...resultData, image_url: imageUrl };
  await setCache(cacheKey, result, config.redis.ingredientTTL);

  logger.event('info', 'feature.ingredient.detect.success', 'Ingredient detection pipeline completed', {
    duration_ms: Date.now() - startedAt,
    allowed_count: result.allowed_ingredients.length,
    restricted_count: result.restricted_ingredients.length,
  });

  return result;
}

/**
 * Runs the filtering pipeline for pre-detected ingredient lists.
 * Caches the results for 24 hours.
 *
 * @param {string[]} ingredientList - List of ingredient names
 * @param {object} userPreferences - { allergies: string[], preferences: string[] }
 * @returns {Promise<object>} Categorized ingredients
 */
async function detectIngredientsFromList(ingredientList, userPreferences = {}) {
  const startedAt = Date.now();
  logger.event('info', 'feature.ingredient.detect.list.start', 'Pre-detected ingredient list pipeline started', {
    ingredient_count: ingredientList.length,
  });
  // Step 1: Generate cache key from sorted list and preferences
  const cacheHash = hashIngredients(ingredientList, userPreferences);
  const cacheKey = ingredientCacheKey(`list:${cacheHash}`); // Prefix to distinguish from image cache

  // Step 2: Check Redis
  const cached = await getCache(cacheKey);
  if (cached) {
    logger.event('info', 'cache.hit', 'Ingredient list cache hit', { key: cacheKey });
    return cached;
  }
  logger.event('info', 'cache.miss', 'Ingredient list cache miss', { key: cacheKey });

  // Step 3: Call AI to filter/categorize
  const result = await filterPreDetectedIngredients(ingredientList, userPreferences);

  // Step 4: Cache result (24h)
  await setCache(cacheKey, result, config.redis.ingredientTTL);

  logger.event('info', 'feature.ingredient.detect.list.success', 'Pre-detected ingredient list pipeline completed', {
    duration_ms: Date.now() - startedAt,
    allowed_count: result.allowed_ingredients.length,
    restricted_count: result.restricted_ingredients.length,
  });

  return result;
}

/**
 * Runs ingredient detection for a pre-existing public image URL.
 * Skips Cloudinary upload since the URL is already publicly accessible.
 * Cache key is derived from the URL string + preferences (not image bytes).
 *
 * @param {string} imageUrl - Publicly accessible image URL
 * @param {object} userPreferences - { allergies: string[], preferences: string[] }
 * @returns {Promise<{allowed_ingredients: Array, restricted_ingredients: Array, image_url: string}>}
 * @throws {AppError} 422 NO_INGREDIENTS_FOUND | 500 AI_SERVICE_ERROR
 */
async function detectIngredientsFromUrl(imageUrl, userPreferences = {}) {
  const startedAt = Date.now();
  logger.event('info', 'feature.ingredient.detect.url.start', 'Ingredient detection from URL started', {
    image_url: imageUrl,
  });
  const cacheHash = hashIngredients([imageUrl], userPreferences);
  const cacheKey = ingredientCacheKey(`url:${cacheHash}`);

  const cached = await getCache(cacheKey);
  if (cached) {
    logger.event('info', 'cache.hit', 'Ingredient URL cache hit', { key: cacheKey });
    return cached;
  }
  logger.event('info', 'cache.miss', 'Ingredient URL cache miss', { key: cacheKey });

  const resultData = await detectIngredientsFromImage(imageUrl, userPreferences);

  if (resultData.allowed_ingredients.length === 0 && resultData.restricted_ingredients.length === 0) {
    throw new AppError(
      422,
      'NO_INGREDIENTS_FOUND',
      'The vision model could not detect any food ingredients in the provided image URL'
    );
  }

  const result = { ...resultData, image_url: imageUrl };
  await setCache(cacheKey, result, config.redis.ingredientTTL);

  logger.event('info', 'feature.ingredient.detect.url.success', 'Ingredient detection from URL completed', {
    duration_ms: Date.now() - startedAt,
    allowed_count: result.allowed_ingredients.length,
    restricted_count: result.restricted_ingredients.length,
  });

  return result;
}

module.exports = { detectIngredients, detectIngredientsFromList, detectIngredientsFromUrl };
