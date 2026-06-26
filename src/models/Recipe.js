'use strict';

const mongoose = require('mongoose');

/**
 * Sub-schema: a single ingredient item within a recipe (Backend Spec).
 */
const RecipeIngredientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    quantity: { type: String, required: true, trim: true },
    unit: { type: String, trim: true }, // optional
  },
  { _id: false }
);

/**
 * Sub-schema: a single instruction step (Backend Spec).
 */
const InstructionSchema = new mongoose.Schema(
  {
    step: { type: Number, required: true },
    description: { type: String, required: true, trim: true },
  },
  { _id: false }
);

/**
 * Sub-schema: estimated nutrition data.
 * All sub-fields are nullable per spec ("may be null if model cannot estimate reliably").
 */
const NutritionSchema = new mongoose.Schema(
  {
    calories: { type: String, default: null },
    protein: { type: String, default: null },
    carbs: { type: String, default: null },
    fat: { type: String, default: null },
  },
  { _id: false }
);

/**
 * Main Recipe document schema.
 *
 * Matches the MongoDB schema specified in section 6.1 of the backend requirements.
 * Indexes are added for the most common query patterns:
 *  - Lookup by source ingredients (to support "find recipes for these ingredients")
 *  - TTL-friendly sorting by created_at
 */
const RecipeSchema = new mongoose.Schema(
  {
    // Backend Spec Fields
    title: { type: String, required: true, trim: true },

    ingredients: {
      type: [RecipeIngredientSchema],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 1,
        message: 'ingredients must contain at least 1 item',
      },
    },

    instructions: {
      type: [InstructionSchema],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 1,
        message: 'instructions must contain at least 1 step',
      },
    },

    // AI API Spec Fields
    recipe_name: { type: String, required: true, trim: true },

    ingredients_to_use: {
      type: [String],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 1,
        message: 'ingredients_to_use must contain at least 1 item',
      },
    },

    additional_ingredients_optional: {
      type: [String],
      default: [],
    },

    steps: {
      type: [String],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 1,
        message: 'steps must contain at least 1 step',
      },
    },

    cook_time: { type: String, required: true, trim: true },

    nutrition: { type: NutritionSchema, required: true },

    /**
     * The ingredient list that was used as the generation prompt.
     * Indexed to support queries like "show me all recipes I can make with these ingredients".
     */
    source_ingredients: { type: [String], index: true },

    /**
     * AI-generated food photography URL from the configured OpenAI image model.
     * Null when image generation fails (non-blocking — recipe is still valid).
     */
    image_url: { type: String, default: null },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    collection: 'recipes',
  }
);

// Compound index for sorting by recency
RecipeSchema.index({ created_at: -1 });

/**
 * @typedef {import('mongoose').Document & {
 *   title: string,
 *   ingredients: Array<{name:string, quantity:string, unit?:string}>,
 *   instructions: Array<{step:number, description:string}>,
 *   recipe_name: string,
 *   ingredients_to_use: string[],
 *   additional_ingredients_optional: string[],
 *   steps: string[],
 *   cook_time: string,
 *   nutrition: {calories:string|null, protein:string|null, carbs:string|null, fat:string|null},
 *   source_ingredients: string[],
 *   created_at: Date,
 *   updated_at: Date,
 * }} RecipeDocument
 */

const Recipe = mongoose.model('Recipe', RecipeSchema);

module.exports = Recipe;
