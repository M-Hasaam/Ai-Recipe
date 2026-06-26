'use strict';

const Joi = require('joi');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const {
  getUserPreferences,
  upsertUserPreferences,
  deleteUserPreferences,
} = require('../services/userService');
const logger = require('../utils/logger');
const { normaliseDNA, normaliseSkillLevel, parseTimePreference, parseServingsPreference, normaliseTimePreference, normaliseServingsPreference, normaliseCuisinesLove, normaliseKitchenTools, normaliseCookingGoals } = require('../utils/dna');

/**
 * Joi schema for validating/sanitising incoming preference data.
 * Mirrors the bounds used in the recipe validator for consistency.
 */
const preferencesBodySchema = Joi.object({
  allergies: Joi.array()
    .items(Joi.string().max(50).trim())
    .default([])
    .messages({ 'array.base': '"allergies" must be an array of strings' }),
  preferences: Joi.array()
    .items(Joi.string().max(50).trim())
    .default([])
    .messages({ 'array.base': '"preferences" must be an array of strings' }),
  dislikes: Joi.array()
    .items(Joi.string().max(50).trim())
    .default([])
    .messages({ 'array.base': '"dislikes" must be an array of strings' }),
  cuisines_love: Joi.alternatives().try(
    Joi.array().items(Joi.string().max(50).trim()),
    Joi.string().max(500)
  ).default([]),
  kitchen_tools: Joi.alternatives().try(
    Joi.array().items(Joi.string().max(50).trim()),
    Joi.string().max(500)
  ).default([]),
  cooking_goals: Joi.alternatives().try(
    Joi.array().items(Joi.string().max(80).trim()),
    Joi.string().max(600)
  ).default([]),
  DNA: Joi.object()
    .pattern(
      Joi.string().trim().min(1).max(50),
      Joi.number().min(0).max(100)
    )
    .messages({ 'object.base': '"DNA" must be an object of percentage values (0-100)' }),
  time_minutes: Joi.any().default(null),
  servings: Joi.any().default(null),
  skill_level: Joi.alternatives().try(
    Joi.string().valid('total_beginer', 'HomeCook', 'ConfidentCook', 'Advanced Semi Pro'),
    Joi.number().min(0).max(100),
    Joi.object({
      label: Joi.string().valid(null, 'total_beginer', 'HomeCook', 'ConfidentCook', 'Advanced Semi Pro').allow(null),
      percent: Joi.number().min(0).max(100),
    })
  ),
});

/**
 * GET /api/users/:userId/preferences
 *
 * Returns the saved allergies and dietary preferences for the given user.
 * If the user has no profile yet, returns empty arrays (not a 404) so the
 * mobile app can treat new users transparently.
 *
 * Success Response (200):
 * {
 *   "success": true,
 *   "user_id": "user_abc123",
 *   "allergies": ["dairy"],
 *   "preferences": ["vegetarian"]
 * }
 */
const getUserPreferencesHandler = asyncHandler(async (req, res) => {
  const userId = (req.params.userId || '').trim();
  if (!userId) {
    throw new AppError(400, 'INVALID_USER_ID', 'user_id parameter is required.');
  }

  const prefs = await getUserPreferences(userId);

  // Always return 200 — new users simply get empty arrays
  return res.status(200).json({
    success: true,
    user_id: userId,
    allergies: prefs ? prefs.allergies : [],
    preferences: prefs ? prefs.preferences : [],
    dislikes: prefs ? prefs.dislikes : [],
    cuisines_love: prefs ? normaliseCuisinesLove(prefs.cuisines_love) : [],
    kitchen_tools: prefs ? normaliseKitchenTools(prefs.kitchen_tools) : [],
    cooking_goals: prefs ? normaliseCookingGoals(prefs.cooking_goals) : [],
    DNA: prefs ? normaliseDNA(prefs.DNA) : normaliseDNA(),
    skill_level: prefs ? normaliseSkillLevel(prefs.skill_level) : normaliseSkillLevel(),
    time_minutes: prefs ? normaliseTimePreference(prefs.time_minutes) : normaliseTimePreference(),
    servings: prefs ? normaliseServingsPreference(prefs.servings) : normaliseServingsPreference(),
  });
});

/**
 * PUT /api/users/:userId/preferences
 *
 * Creates or replaces the dietary preference profile for the given user.
 * This is the source of truth used by the /api/analyze endpoint to
 * personalise recipe generation without requiring the app to re-send
 * preferences on every request.
 *
 * Request Body:
 * {
 *   "allergies": ["dairy", "nuts"],
 *   "preferences": ["vegetarian", "low-carb"]
 * }
 *
 * Success Response (200):
 * {
 *   "success": true,
 *   "user_id": "user_abc123",
 *   "allergies": ["dairy", "nuts"],
 *   "preferences": ["vegetarian", "low-carb"]
 * }
 */
const upsertUserPreferencesHandler = asyncHandler(async (req, res) => {
  const userId = (req.params.userId || '').trim();
  if (!userId) {
    throw new AppError(400, 'INVALID_USER_ID', 'user_id parameter is required.');
  }

  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.time_minutes == null && req.body.time != null) {
    req.body = {
      ...req.body,
      time_minutes: req.body.time,
    };
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.servings == null && req.body.cooking_for != null) {
    req.body = {
      ...req.body,
      servings: req.body.cooking_for,
    };
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.cuisines_love == null && req.body.cuisines != null) {
    req.body = {
      ...req.body,
      cuisines_love: req.body.cuisines,
    };
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.kitchen_tools == null && req.body.kitchen_equipment != null) {
    req.body = {
      ...req.body,
      kitchen_tools: req.body.kitchen_equipment,
    };
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.cooking_goals == null && req.body.goals != null) {
    req.body = {
      ...req.body,
      cooking_goals: req.body.goals,
    };
  }

  const { error, value } = preferencesBodySchema.validate(req.body, {
    abortEarly: false,
    stripUnknown: true,
  });

  if (error) {
    const messages = error.details.map((d) => d.message).join('; ');
    throw new AppError(400, 'INVALID_PREFERENCES', messages);
  }

  const parsedTime = parseTimePreference(value.time_minutes);
  if (!parsedTime.valid) {
    throw new AppError(400, 'INVALID_PREFERENCES', 'time_minutes must be a minute value, -1, a range object, or a human-readable range like "30-45 min" or "1-2 hours".');
  }
  const parsedServings = parseServingsPreference(value.servings);
  if (!parsedServings.valid) {
    throw new AppError(400, 'INVALID_PREFERENCES', 'servings must be 1, 2, a range like "3-4", an open range like "7+", an object {min,max}, or -1/"it varies".');
  }

  const saved = await upsertUserPreferences(userId, {
    ...value,
    cuisines_love: normaliseCuisinesLove(value.cuisines_love),
    kitchen_tools: normaliseKitchenTools(value.kitchen_tools),
    cooking_goals: normaliseCookingGoals(value.cooking_goals),
    time_minutes: parsedTime.value,
    servings: parsedServings.value,
  });

  logger.info(
    `Preferences saved — user: ${userId}, allergies: [${saved.allergies.join(', ')}], ` +
    `preferences: [${saved.preferences.join(', ')}], dislikes: [${saved.dislikes.join(', ')}], cuisines_love: [${(saved.cuisines_love || []).join(', ')}], kitchen_tools: [${(saved.kitchen_tools || []).join(', ')}], cooking_goals: [${(saved.cooking_goals || []).join(', ')}], ` +
    `DNA: ${JSON.stringify(saved.DNA)}, skill_level: ${JSON.stringify(saved.skill_level)}, time_minutes: ${JSON.stringify(saved.time_minutes)}, servings: ${JSON.stringify(saved.servings)}`
  );

  return res.status(200).json({
    success: true,
    user_id: userId,
    ...saved,
    cuisines_love: normaliseCuisinesLove(saved.cuisines_love),
    kitchen_tools: normaliseKitchenTools(saved.kitchen_tools),
    cooking_goals: normaliseCookingGoals(saved.cooking_goals),
    skill_level: normaliseSkillLevel(saved.skill_level),
    time_minutes: saved.time_minutes,
    servings: normaliseServingsPreference(saved.servings),
  });
});

/**
 * DELETE /api/users/:userId/preferences
 *
 * Removes the stored preference profile for the given user.
 * Returns 200 whether or not a profile existed (idempotent).
 */
const deleteUserPreferencesHandler = asyncHandler(async (req, res) => {
  const userId = (req.params.userId || '').trim();
  if (!userId) {
    throw new AppError(400, 'INVALID_USER_ID', 'user_id parameter is required.');
  }

  await deleteUserPreferences(userId);

  return res.status(200).json({
    success: true,
    user_id: userId,
    message: 'User preferences deleted.',
  });
});

module.exports = {
  getUserPreferencesHandler,
  upsertUserPreferencesHandler,
  deleteUserPreferencesHandler,
};
