'use strict';

const { Router } = require('express');
const { validateGenerateRecipes } = require('../validators/recipeValidator');
const { generateRecipesHandler } = require('../controllers/recipeController');
const { aiEndpointLimiter } = require('../middleware/rateLimiter');

const router = Router();

/**
 * POST /api/recipes/generate
 *
 * Middleware chain:
 * 1. aiEndpointLimiter       — protects against OpenAI cost abuse
 * 2. validateGenerateRecipes — Joi schema + sanitisation; attaches req.validatedBody
 * 3. generateRecipesHandler  — runs the generation pipeline
 */
router.post(
  '/generate',
  aiEndpointLimiter,
  validateGenerateRecipes,
  generateRecipesHandler
);

module.exports = router;
