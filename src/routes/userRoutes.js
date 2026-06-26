'use strict';

const { Router } = require('express');
const { apiRateLimiter } = require('../middleware/rateLimiter');
const {
  getUserPreferencesHandler,
  upsertUserPreferencesHandler,
  deleteUserPreferencesHandler,
} = require('../controllers/userController');

const router = Router();

/**
 * GET /api/users/:userId/preferences
 *
 * Retrieve saved allergies and dietary preferences for a user.
 * Returns empty arrays for users with no saved profile.
 */
router.get('/:userId/preferences', apiRateLimiter, getUserPreferencesHandler);

/**
 * PUT /api/users/:userId/preferences
 *
 * Create or replace dietary preference profile for a user.
 * Used by the mobile app's onboarding / settings screen.
 * The /api/analyze endpoint automatically reads this profile.
 */
router.put('/:userId/preferences', apiRateLimiter, upsertUserPreferencesHandler);

/**
 * DELETE /api/users/:userId/preferences
 *
 * Remove the stored preference profile for a user (idempotent).
 */
router.delete('/:userId/preferences', apiRateLimiter, deleteUserPreferencesHandler);

module.exports = router;
