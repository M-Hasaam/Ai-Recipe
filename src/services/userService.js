'use strict';

/**
 * User Service — manages per-user dietary preference storage in MongoDB.
 *
 * User preferences (allergies, dietary preferences) are persisted so the
 * /api/analyze endpoint can automatically personalise ingredient detection
 * and recipe generation without the mobile app re-sending preferences on
 * every request.
 */

const User = require('../models/User');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { normaliseDNA, normaliseSkillLevel, normaliseTimePreference, normaliseServingsPreference, normaliseCuisinesLove, normaliseKitchenTools, normaliseCookingGoals } = require('../utils/dna');

/**
 * Retrieves saved dietary preferences for a given user.
 * Returns null if the user has no saved profile yet.
 *
 * @param {string} userId
 * @returns {Promise<{allergies: string[], preferences: string[]}>|null>}
 */
async function getUserPreferences(userId) {
  const startedAt = Date.now();
  logger.event('info', 'db.mongo.user.get.start', 'Fetch user preferences started', { user_id: userId });
  try {
    const user = await User.findOne({ user_id: userId }).lean();
    if (!user) {
      logger.event('info', 'db.mongo.user.get.miss', 'User preferences not found', {
        user_id: userId,
        duration_ms: Date.now() - startedAt,
      });
      return null;
    }
    logger.event('info', 'db.mongo.user.get.success', 'User preferences fetched', {
      user_id: userId,
      duration_ms: Date.now() - startedAt,
    });
    return {
      allergies: user.allergies || [],
      preferences: user.preferences || [],
      dislikes: user.dislikes || [],
      cuisines_love: normaliseCuisinesLove(user.cuisines_love || []),
      kitchen_tools: normaliseKitchenTools(user.kitchen_tools || []),
      cooking_goals: normaliseCookingGoals(user.cooking_goals || []),
      DNA: normaliseDNA(user.DNA || {}),
      skill_level: normaliseSkillLevel(user.skill_level),
      time_minutes: normaliseTimePreference(user.time_minutes),
      servings: normaliseServingsPreference(user.servings),
    };
  } catch (err) {
    logger.event('error', 'db.mongo.user.get.fail', 'Failed to fetch user preferences', {
      user_id: userId,
      duration_ms: Date.now() - startedAt,
      error: err.message,
    });
    throw new AppError(500, 'STORAGE_ERROR', 'Failed to retrieve user preferences.');
  }
}

/**
 * Creates or updates the dietary preferences for a given user (upsert).
 * Returns the final saved state.
 *
 * @param {string} userId
 * @param {{allergies: string[], preferences: string[], dislikes: string[], cuisines_love: string[], kitchen_tools: string[], cooking_goals: string[], DNA: object, skill_level: any}} data
 * @returns {Promise<{allergies: string[], preferences: string[], dislikes: string[], cuisines_love: string[], kitchen_tools: string[], cooking_goals: string[], DNA: object, skill_level: object}>}
 */
async function upsertUserPreferences(userId, { allergies = [], preferences = [], dislikes = [], cuisines_love = [], kitchen_tools = [], cooking_goals = [], DNA = {}, skill_level = null, time_minutes = null, servings = null }) {
  const startedAt = Date.now();
  logger.event('info', 'db.mongo.user.upsert.start', 'Upsert user preferences started', { user_id: userId });
  try {
    const mergedDNA = normaliseDNA(DNA);
    const mergedSkillLevel = normaliseSkillLevel(skill_level);
    const mergedTime = normaliseTimePreference(time_minutes);
    const mergedServings = normaliseServingsPreference(servings);
    const mergedCuisinesLove = normaliseCuisinesLove(cuisines_love);
    const mergedKitchenTools = normaliseKitchenTools(kitchen_tools);
    const mergedCookingGoals = normaliseCookingGoals(cooking_goals);

    const user = await User.findOneAndUpdate(
      { user_id: userId },
      {
        $set: {
          allergies: allergies.map((a) => String(a).trim().toLowerCase()).filter(Boolean),
          preferences: preferences.map((p) => String(p).trim().toLowerCase()).filter(Boolean),
          dislikes: dislikes.map((d) => String(d).trim().toLowerCase()).filter(Boolean),
          cuisines_love: mergedCuisinesLove,
          kitchen_tools: mergedKitchenTools,
          cooking_goals: mergedCookingGoals,
          DNA: mergedDNA,
          skill_level: mergedSkillLevel,
          time_minutes: mergedTime,
          servings: mergedServings,
        },
      },
      { new: true, upsert: true, runValidators: true, lean: true }
    );
    logger.event('info', 'db.mongo.user.upsert.success', 'Upsert user preferences completed', {
      user_id: userId,
      duration_ms: Date.now() - startedAt,
    });
    return {
      allergies: user.allergies,
      preferences: user.preferences,
      dislikes: user.dislikes,
      cuisines_love: normaliseCuisinesLove(user.cuisines_love || mergedCuisinesLove),
      kitchen_tools: normaliseKitchenTools(user.kitchen_tools || mergedKitchenTools),
      cooking_goals: normaliseCookingGoals(user.cooking_goals || mergedCookingGoals),
      DNA: normaliseDNA(user.DNA || mergedDNA),
      skill_level: normaliseSkillLevel(user.skill_level || mergedSkillLevel),
      time_minutes: normaliseTimePreference(user.time_minutes ?? mergedTime),
      servings: normaliseServingsPreference(user.servings ?? mergedServings),
    };
  } catch (err) {
    logger.event('error', 'db.mongo.user.upsert.fail', 'Failed to upsert user preferences', {
      user_id: userId,
      duration_ms: Date.now() - startedAt,
      error: err.message,
    });
    throw new AppError(500, 'STORAGE_ERROR', 'Failed to save user preferences.');
  }
}

/**
 * Deletes the preference profile for a given user.
 *
 * @param {string} userId
 * @returns {Promise<boolean>} true if a document was deleted, false if not found
 */
async function deleteUserPreferences(userId) {
  const startedAt = Date.now();
  logger.event('info', 'db.mongo.user.delete.start', 'Delete user preferences started', { user_id: userId });
  try {
    const result = await User.deleteOne({ user_id: userId });
    logger.event('info', 'db.mongo.user.delete.success', 'Delete user preferences completed', {
      user_id: userId,
      duration_ms: Date.now() - startedAt,
      deleted: result.deletedCount > 0,
    });
    return result.deletedCount > 0;
  } catch (err) {
    logger.event('error', 'db.mongo.user.delete.fail', 'Failed to delete user preferences', {
      user_id: userId,
      duration_ms: Date.now() - startedAt,
      error: err.message,
    });
    throw new AppError(500, 'STORAGE_ERROR', 'Failed to delete user preferences.');
  }
}

module.exports = { getUserPreferences, upsertUserPreferences, deleteUserPreferences };
