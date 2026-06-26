'use strict';

const mongoose = require('mongoose');
const { DEFAULT_DNA, DEFAULT_SKILL_LEVEL, DEFAULT_TIME_MINUTES, DEFAULT_SERVINGS } = require('../utils/dna');

/**
 * User document schema — stores per-user dietary preferences and allergies.
 *
 * The mobile app identifies users by a client-generated user_id (e.g. device ID,
 * Firebase UID, or any stable string). Preferences saved here are automatically
 * applied by the /api/analyze endpoint when a user_id is provided, making every
 * recipe response uniquely personalised for that customer.
 */
const UserSchema = new mongoose.Schema(
  {
    user_id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },

    /**
     * Allergy list — ingredients that must NEVER appear in suggested recipes.
     * Example: ['dairy', 'nuts', 'gluten']
     */
    allergies: {
      type: [String],
      default: [],
    },

    /**
     * Dietary preferences — guide the style and content of generated recipes.
     * Example: ['vegetarian', 'low-carb', 'halal']
     */
    preferences: {
      type: [String],
      default: [],
    },

    /**
     * Disliked ingredients — soft avoid in recipe generation.
     * The AI will try to exclude these but may use them as optional ingredients.
     * Example: ['mushrooms', 'olives']
     */
    dislikes: {
      type: [String],
      default: [],
    },

    /**
     * Loved cuisines for style preference (names only).
     * Stored as normalized lowercase slugs (e.g. "middle-eastern").
     */
    cuisines_love: {
      type: [String],
      default: [],
    },

    /**
     * Available kitchen tools (names only).
     * Stored as normalized lowercase slugs (e.g. "air-fryer").
     */
    kitchen_tools: {
      type: [String],
      default: [],
    },

    /**
     * Cooking goals (names only), ordered by user priority.
     * Stored as normalized lowercase slugs.
     */
    cooking_goals: {
      type: [String],
      default: [],
    },

    /**
     * Taste DNA profile — default flavor preferences in percentage (0-100).
     * Additional dimensions can be added dynamically (e.g. Umami, Sour).
     */
    DNA: {
      type: Map,
      of: {
        type: Number,
        min: 0,
        max: 100,
      },
      default: () => ({ ...DEFAULT_DNA }),
    },

    /**
     * Cooking skill level — indicates user's culinary expertise (0-100%).
     * Can be specified as a percentage directly or as a named level:
     *   - 'total_beginer' (20%): Simple recipes, minimal techniques
     *   - 'HomeCook' (45%): Moderate complexity
     *   - 'ConfidentCook' (70%): Advanced techniques allowed
     *   - 'Advanced Semi Pro' (90%): Professional-level recipes
     * Stored as { label: string|null, percent: number }
     */
    skill_level: {
      type: {
        label: { type: String, enum: [null, 'total_beginer', 'HomeCook', 'ConfidentCook', 'Advanced Semi Pro'], default: null },
        percent: { type: Number, min: 0, max: 100, default: 50 },
      },
      default: () => ({ ...DEFAULT_SKILL_LEVEL }),
    },

    /**
     * Preferred cooking time. Stored as null for any time, a number for exact
     * minutes, or an object { min, max } for a range.
     */
    time_minutes: {
      type: mongoose.Schema.Types.Mixed,
      default: DEFAULT_TIME_MINUTES,
    },

    /**
     * Preferred servings. Stored as null for "it varies", or an object
     * { min, max } where max can be null for open-ended ranges like 7+.
     */
    servings: {
      type: mongoose.Schema.Types.Mixed,
      default: DEFAULT_SERVINGS,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    collection: 'users',
  }
);

/**
 * @typedef {import('mongoose').Document & {
 *   user_id: string,
 *   allergies: string[],
 *   preferences: string[],
 *   created_at: Date,
 *   updated_at: Date,
 * }} UserDocument
 */

const User = mongoose.model('User', UserSchema);

module.exports = User;
