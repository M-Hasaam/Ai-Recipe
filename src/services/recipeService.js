'use strict';

/**
 * Recipe Service — orchestrates the full recipe generation pipeline.
 *
 * Pipeline (per spec section 5.2):
 * 1. Ingredients already validated and sanitised by middleware
 * 2. Hash sorted+lowercased ingredient list → check Redis cache
 * 3. On cache miss → call configured OpenAI generation model with prompt + preferences
 * 4. Validate all recipe fields; retry once with amended prompt on schema failure
 * 5. Save valid recipes (image_url: null) to MongoDB
 * 6. Cache result → return to controller immediately (fast path, no timeout risk)
 * 7. Generate food images in background via gpt-image-1 (parallel, non-blocking)
 * 8. On image completion → update Redis cache (next request gets real URLs)
 *    and update MongoDB documents
 *
 * Why async images?
 *  Recipe generation takes ~15-25s. Image generation adds ~15-20s (5 in parallel).
 *  Combined (~40-50s) exceeds typical reverse-proxy timeouts and degrades UX.
 *  By returning immediately and updating in the background, the first response
 *  contains image_url: null (explicitly acceptable per contract) and subsequent
 *  cached responses carry the real Cloudinary URLs.
 */

const { generateRecipesFromIngredients, generateRecipeImage } = require('./aiService');
const { getCache, setCache, recipeCacheKey } = require('./cacheService');
const { hashIngredients } = require('../utils/hash');
const config = require('../config/index');
const logger = require('../utils/logger');
const Recipe = require('../models/Recipe');
const { AppError } = require('../middleware/errorHandler');

/**
 * Runs the full recipe generation pipeline.
 *
 * @param {string[]} ingredients - Sanitised ingredient list
 * @param {object} userPreferences - { allergies: string[], preferences: string[] }
 * @returns {Promise<object[]>} Array of generated and persisted recipe objects
 */
async function generateRecipes(ingredients, userPreferences = {}) {
  const startedAt = Date.now();
  logger.event('info', 'feature.recipe.generate.start', 'Recipe generation pipeline started', {
    ingredient_count: ingredients.length,
  });
  // Step 1: Generate deterministic cache key from ingredient list & preferences
  const ingredientHash = hashIngredients(ingredients, userPreferences);
  const cacheKey = recipeCacheKey(ingredientHash);

  // Step 2: Check Redis cache
  const cached = await getCache(cacheKey);
  if (cached) {
    logger.event('info', 'cache.hit', 'Recipe cache hit', {
      key: cacheKey,
      duration_ms: Date.now() - startedAt,
      recipe_count: cached.length,
    });
    return cached;
  }
  logger.event('info', 'cache.miss', 'Recipe cache miss', { key: cacheKey });

  // Steps 3 & 4: Call AI service (includes schema validation + retry logic internally)
  const validatedRecipes = await generateRecipesFromIngredients(ingredients, userPreferences);

  // Step 5 & 6: Attach null image_url, persist to MongoDB, cache, then return fast.
  // Images are generated asynchronously in the background so the response is not
  // blocked by the additional ~15-20s of image API calls.
  const recipesWithNullImages = validatedRecipes.map((r) => ({ ...r, image_url: null }));

  const insertedIds = await persistRecipes(recipesWithNullImages, ingredients);
  await setCache(cacheKey, recipesWithNullImages, config.redis.recipeTTL);

  // Steps 7 & 8: Fire and forget — image failure never propagates to the caller
  _backgroundGenerateImages(recipesWithNullImages, insertedIds, cacheKey).catch((err) =>
    logger.event('warn', 'feature.recipe.image.background.fail', 'Background image generation pipeline failed', {
      error: err.message,
    })
  );

  logger.event('info', 'feature.recipe.generate.success', 'Recipe generation pipeline completed', {
    duration_ms: Date.now() - startedAt,
    recipe_count: recipesWithNullImages.length,
  });

  return recipesWithNullImages;
}

/**
 * Generates food images for all recipes in parallel, then updates Redis cache
 * and MongoDB documents. Runs entirely in the background after the HTTP response
 * has already been sent to the client.
 *
 * @param {object[]} recipes - Recipes already persisted (image_url: null)
 * @param {mongoose.Types.ObjectId[]} insertedIds - MongoDB _id values from persistRecipes
 * @param {string} cacheKey - Redis key to update once images are ready
 * @returns {Promise<void>}
 */
async function _backgroundGenerateImages(recipes, insertedIds, cacheKey) {
  const startedAt = Date.now();
  logger.event('info', 'feature.recipe.image.background.start', 'Background image generation started', {
    recipe_count: recipes.length,
  });

  const imageResults = await Promise.allSettled(
    recipes.map((recipe) => generateRecipeImage(recipe.title))
  );

  const recipesWithImages = recipes.map((recipe, idx) => {
    const result = imageResults[idx];
    const imageUrl =
      result.status === 'fulfilled' && typeof result.value === 'string'
        ? result.value
        : null;

    if (result.status === 'rejected') {
      logger.event('warn', 'ai.image.fail', 'Recipe image generation failed', {
        recipe_title: recipe.title,
        error: String(result.reason),
      });
    } else {
      logger.event('info', 'ai.image.success', 'Recipe image generation succeeded', {
        recipe_title: recipe.title,
      });
    }

    return { ...recipe, image_url: imageUrl };
  });

  const imageCount = recipesWithImages.filter((r) => r.image_url !== null).length;
  logger.event('info', 'feature.recipe.image.background.summary', 'Background image generation summary', {
    ready_count: imageCount,
    total_count: recipes.length,
    duration_ms: Date.now() - startedAt,
  });

  // Update Redis cache — subsequent requests will receive real image URLs
  await setCache(cacheKey, recipesWithImages, config.redis.recipeTTL);
  logger.event('debug', 'feature.recipe.image.background.cache.updated', 'Recipe cache updated with image URLs', {
    key: cacheKey,
  });

  // Update MongoDB documents
  if (insertedIds && insertedIds.length > 0) {
    try {
      const updateOps = recipesWithImages
        .map((recipe, idx) => ({
          updateOne: {
            filter: { _id: insertedIds[idx] },
            update: { $set: { image_url: recipe.image_url } },
          },
        }))
        .filter((_, idx) => recipesWithImages[idx].image_url !== null); // only update non-null

      if (updateOps.length > 0) {
        await Recipe.bulkWrite(updateOps, { ordered: false });
        logger.event('info', 'feature.recipe.image.background.db.updated', 'MongoDB image URLs updated', {
          updated_count: updateOps.length,
        });
      }
    } catch (err) {
      // MongoDB update failure must never crash the background task
      logger.event('warn', 'feature.recipe.image.background.db.fail', 'MongoDB image_url update failed', {
        error: err.message,
      });
    }
  }
}

/**
 * Saves validated recipe objects to MongoDB.
 * Attaches source_ingredients for queryability.
 *
 * @param {object[]} recipes - Validated recipe data from AI
 * @param {string[]} sourceIngredients - The query ingredients used for generation
 * @returns {Promise<mongoose.Types.ObjectId[]>} Inserted document IDs
 */
async function persistRecipes(recipes, sourceIngredients) {
  const startedAt = Date.now();
  logger.event('info', 'db.mongo.recipe.insert.start', 'Recipe persistence started', {
    recipe_count: recipes.length,
  });
  const docs = recipes.map((r) => ({
    ...r,
    source_ingredients: sourceIngredients.map((i) => i.toLowerCase()),
  }));

  try {
    const result = await Recipe.insertMany(docs, { ordered: true });
    logger.event('info', 'db.mongo.recipe.insert.success', 'Recipe persistence completed', {
      recipe_count: docs.length,
      duration_ms: Date.now() - startedAt,
    });
    return result.map((doc) => doc._id);
  } catch (err) {
    logger.event('error', 'db.mongo.recipe.insert.fail', 'Recipe persistence failed', {
      duration_ms: Date.now() - startedAt,
      error: err.message,
    });
    throw new AppError(500, 'STORAGE_ERROR', 'Failed to save generated recipes to database. Please try again.');
  }
}

module.exports = { generateRecipes };
