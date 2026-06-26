'use strict';

const config = require('./index');

/**
 * OpenAPI 3.0.3 specification for the AI Powered Chef API.
 *
 * All schemas, response shapes, and constraints are derived directly from the
 * live implementation — validators, controllers, and the AI service — so the
 * docs stay accurate as the codebase evolves.
 *
 * Served at:
 *   GET /api/docs        → Swagger UI (interactive browser)
 *   GET /api/docs.json   → Raw OpenAPI JSON (for code-generation tools)
 */
const swaggerSpec = {
  openapi: '3.0.3',

  info: {
    title: 'AI Powered Chef API',
    version: '1.0.0',
    description: `REST API backend for the **AI-Powered Chef** mobile application.

The API uses OpenAI's latest configurable model defaults for ingredient detection
and recipe generation, and DALL·E 3 for recipe photography
and the user's dietary preferences.

### Caching
- Ingredient list results are cached in **Redis for 24 hours**.
- Recipe results are cached in **Redis for 1 hour**.
- Cache keys are derived from a SHA-256 hash of the sorted, lowercase
  ingredient list and serialised user preferences — so order and case never
  affect the key.

### Rate Limiting
All AI endpoints share a stricter per-IP rate limit (see the \`429\` response
for details). Standard endpoints use a generous global limiter.`,
    contact: {
      name: 'Markhor',
    },
    license: {
      name: 'ISC',
    },
  },

  // Always target the same origin where the docs are served
  // (works locally and behind proxies like Coolify).
  servers: [
    {
      url: '/',
      description: 'Current origin',
    },
  ],

  tags: [
    {
      name: 'Health',
      description: 'Server status and uptime monitoring.',
    },
    {
      name: 'Ingredients',
      description:
        'Detect and categorise food ingredients from an image upload, a Base64 ' +
        'data URI, or a plain text list.',
    },
    {
      name: 'Recipes',
      description:
        'Generate exactly 5 personalised recipes from a list of ingredients using the configured OpenAI generation model.',
    },
    {
      name: 'Analyze',
      description:
        'Combined endpoint: upload one photo of your fridge, pantry, or ingredients ' +
        'and receive detected ingredients + 5 personalised recipes in a single response. ' +
        'Pass a `user_id` to automatically apply the user\'s saved dietary preferences.',
    },
    {
      name: 'Users',
      description:
        'Manage per-user dietary preferences (allergies and preferences) stored in MongoDB. ' +
        'These are automatically applied by the /api/analyze endpoint when a user_id is provided.',
    },
  ],

  // ─────────────────────────────────────────────────────────────────────────────
  // PATHS
  // ─────────────────────────────────────────────────────────────────────────────
  paths: {
    // ── GET /health ────────────────────────────────────────────────────────────
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Health check',
        description:
          'Returns server status, runtime environment, and current UTC timestamp. ' +
          'Used by load balancers, uptime monitors, and deploy pipelines.',
        operationId: 'getHealth',
        responses: {
          200: {
            description: 'Server is healthy and accepting requests.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status', 'env', 'timestamp'],
                  properties: {
                    status: {
                      type: 'string',
                      example: 'ok',
                    },
                    env: {
                      type: 'string',
                      enum: ['development', 'production', 'test'],
                      example: 'development',
                    },
                    timestamp: {
                      type: 'string',
                      format: 'date-time',
                      example: '2026-03-09T12:00:00.000Z',
                    },
                  },
                },
              },
            },
          },
          429: { $ref: '#/components/responses/RateLimitExceeded' },
        },
      },
    },

    // ── POST /api/ingredients/detect ──────────────────────────────────────────
    '/api/ingredients/detect': {
      post: {
        tags: ['Ingredients'],
        summary: 'Detect food ingredients',
        description: `Accepts **one** of three mutually exclusive input modes:

| Mode | Content-Type | Required field |
|------|-------------|---------------|
| Image file upload | \`multipart/form-data\` | \`image\` (binary) |
| Base64 image | \`application/json\` | \`image_base64\` (data URI string) |
| Pre-detected list | \`application/json\` | \`ingredients\` (string array) |

**Image upload / Base64 mode**
The image is uploaded to Cloudinary, then analysed by the configured OpenAI vision model.
Detected ingredients are split into \`allowed_ingredients\` and
\`restricted_ingredients\` based on the user's dietary preferences.

**Pre-detected list mode**
No image is required. The provided ingredient strings are passed directly to
the configured OpenAI generation model for allergy/preference filtering. If the user has no restrictions,
all items are returned as allowed with \`confidence: 1.0\` without an AI call.

**Limits**
- Image: max **10 MB**, formats: JPEG, PNG, WebP only
- Ingredients list: max **50 items**, each must be a plain string`,
        operationId: 'detectIngredients',
        requestBody: {
          required: true,
          content: {
            // ── Mode 1: multipart file upload ──────────────────────────────
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['image'],
                properties: {
                  image: {
                    type: 'string',
                    format: 'binary',
                    description:
                      'JPEG, PNG, or WebP image file. Maximum size is 10 MB. ' +
                      'The server validates magic bytes — disguised files are rejected.',
                  },
                  user_preferences: {
                    type: 'string',
                    description:
                      'JSON-stringified `UserPreferences` object. ' +
                      'Must be serialised as a string when sending `multipart/form-data`.',
                    example: '{"allergies":["dairy","nuts"],"preferences":["vegetarian"],"cuisines_love":["italian","pakistani"],"kitchen_tools":["oven","air-fryer"],"cooking_goals":["reduce-food-waste","meal-prep-plan-week"],"time_minutes":30}',
                  },
                },
              },
            },
            // ── Mode 2 & 3: JSON body (base64 or pre-detected list) ────────
            'application/json': {
              schema: {
                oneOf: [
                  {
                    title: 'Base64 image',
                    type: 'object',
                    required: ['image_base64'],
                    properties: {
                      image_base64: {
                        type: 'string',
                        description:
                          'Full Base64 data URI. Must be prefixed with ' +
                          '`data:image/(jpeg|png|webp);base64,`. ' +
                          'The decoded buffer must not exceed 10 MB.',
                        example:
                          'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/...',
                      },
                      user_preferences: {
                        $ref: '#/components/schemas/UserPreferences',
                      },
                    },
                  },
                  {
                    title: 'Pre-detected ingredient list',
                    type: 'object',
                    required: ['ingredients'],
                    properties: {
                      ingredients: {
                        type: 'array',
                        items: {
                          type: 'string',
                          maxLength: 100,
                        },
                        minItems: 1,
                        maxItems: 50,
                        description:
                          'Array of plain ingredient name strings. ' +
                          'Each item must be a string (objects are rejected). ' +
                          'Used only for allergy/preference filtering — no image upload occurs.',
                        example: ['tomato', 'chicken breast', 'garlic', 'butter'],
                      },
                      user_preferences: {
                        $ref: '#/components/schemas/UserPreferences',
                      },
                    },
                  },
                ],
                discriminator: {
                  propertyName: 'image_base64',
                },
              },
              examples: {
                base64Image: {
                  summary: 'Base64 JPEG with dairy allergy',
                  value: {
                    image_base64:
                      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/...',
                    user_preferences: {
                      allergies: ['dairy'],
                      preferences: [],
                      cuisines_love: ['italian'],
                      kitchen_tools: ['oven', 'blender'],
                      cooking_goals: ['eat-healthier-track-nutrition'],
                      time_minutes: 30,
                    },
                  },
                },
                preDetectedNoRestrictions: {
                  summary: 'Pre-detected list, no dietary restrictions',
                  value: {
                    ingredients: ['tomato', 'garlic', 'onion', 'olive oil'],
                  },
                },
                preDetectedWithAllergy: {
                  summary: 'Pre-detected list with nut allergy',
                  value: {
                    ingredients: ['peanuts', 'chicken', 'broccoli', 'soy sauce'],
                    user_preferences: {
                      allergies: ['nuts'],
                      preferences: ['gluten-free'],
                      cuisines_love: ['mexican', 'thai'],
                      kitchen_tools: ['gas-burner', 'rice-cooker'],
                      cooking_goals: ['discover-new-cuisines-recipes'],
                      time_minutes: { min: 30, max: 45 },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description:
              'Ingredients successfully detected and categorised. ' +
              'Both `allowed_ingredients` and `restricted_ingredients` may be empty arrays.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DetectIngredientsResponse' },
                examples: {
                  imageWithDairyAllergy: {
                    summary: 'Image upload — dairy allergy applied',
                    value: {
                      success: true,
                      allowed_ingredients: [
                        { name: 'tomato', confidence: 0.97 },
                        { name: 'garlic', confidence: 0.95 },
                        { name: 'onion', confidence: 0.91 },
                      ],
                      restricted_ingredients: [
                        {
                          ingredient: 'butter',
                          reason: 'Allergic to dairy',
                        },
                      ],
                      image_url:
                        'https://res.cloudinary.com/example/image/upload/v1/ai-recipe-app/ingredients/abc123.jpg',
                    },
                  },
                  preDetectedNoRestrictions: {
                    summary: 'Pre-detected list — no restrictions (fast path, no AI call)',
                    value: {
                      success: true,
                      allowed_ingredients: [
                        { name: 'tomato', confidence: 1.0 },
                        { name: 'garlic', confidence: 1.0 },
                        { name: 'onion', confidence: 1.0 },
                      ],
                      restricted_ingredients: [],
                      image_url: null,
                    },
                  },
                },
              },
            },
          },
          400: {
            description:
              'Invalid request — missing input, unsupported format, file too large, ' +
              'corrupt image bytes, or malformed ingredients array.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
                examples: {
                  noInput: {
                    summary: 'No input provided',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_IMAGE',
                        message:
                          'No image file provided. Please upload a JPEG, PNG, WEBP image, ' +
                          'or provide image_base64 or an ingredients array.',
                      },
                    },
                  },
                  unsupportedMime: {
                    summary: 'Unsupported MIME type',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_IMAGE',
                        message:
                          'Unsupported image format: image/bmp. Allowed: JPEG, PNG, WEBP',
                      },
                    },
                  },
                  fileTooLarge: {
                    summary: 'File exceeds 10 MB limit',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_IMAGE',
                        message: 'File size (11.20 MB) exceeds the 10 MB limit',
                      },
                    },
                  },
                  corruptBytes: {
                    summary: 'File bytes do not match a valid image',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_IMAGE',
                        message:
                          'File content does not match a valid JPEG, PNG, or WebP image. ' +
                          'Please upload a genuine image file.',
                      },
                    },
                  },
                  invalidBase64Prefix: {
                    summary: 'Base64 missing data URI prefix',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_IMAGE',
                        message:
                          'Base64 image must have a valid data URI prefix (jpeg, png, or webp).',
                      },
                    },
                  },
                  nonStringItem: {
                    summary: 'Non-string item in ingredients array',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message:
                          'All items in the ingredients array must be strings',
                      },
                    },
                  },
                  tooManyIngredients: {
                    summary: 'More than 50 ingredients in list',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message: 'Too many ingredients (51). Maximum is 50.',
                      },
                    },
                  },
                  badPreferences: {
                    summary: 'Malformed user_preferences object',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message: '"allergies" must be an array',
                      },
                    },
                  },
                },
              },
            },
          },
          422: {
            description:
              'No food ingredients could be detected in the provided image. ' +
              'This is a normal response for blank, non-food, or very small images.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
                example: {
                  success: false,
                  error: {
                    code: 'NO_INGREDIENTS_FOUND',
                    message:
                      'The vision model could not detect any food ingredients in the provided image',
                  },
                },
              },
            },
          },
          429: { $ref: '#/components/responses/RateLimitExceeded' },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
    },

    // ── POST /api/analyze ─────────────────────────────────────────────────────
    '/api/analyze': {
      post: {
        tags: ['Analyze'],
        summary: 'Scan image → detect ingredients → generate 5 recipes',
        description: `**Primary mobile app endpoint.** Upload one photo of a fridge, pantry, or ingredient collection and receive detected ingredients plus exactly 5 personalised recipe suggestions in a single API call.

**Pipeline**
1. Image uploaded to Cloudinary and analysed by the configured OpenAI vision model → full ingredient list
2. If \`user_id\` is provided, the user's saved dietary preferences are fetched from MongoDB automatically
3. The configured OpenAI generation model generates exactly 5 recipes maximising the detected ingredients and honouring all allergies/preferences
4. Single JSON response with ingredients + recipes

**Caching**
- Ingredient detection cached 24 h (keyed by image hash + preferences)
- Recipe generation cached 1 h (keyed by ingredient list hash + preferences)

**Limits**
- Image: max **10 MB**, formats: JPEG, PNG, WebP`,
        operationId: 'analyzeImage',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['image'],
                properties: {
                  image: {
                    type: 'string',
                    format: 'binary',
                    description: 'Photo of fridge, pantry, or ingredients. JPEG, PNG, or WebP, max 10 MB.',
                  },
                  user_id: {
                    type: 'string',
                    description: 'User identifier. When provided, saved dietary preferences are fetched from the database automatically.',
                    example: 'user_abc123',
                  },
                  user_preferences: {
                    type: 'string',
                    description: 'JSON-stringified UserPreferences. Used only when user_id is not provided or has no saved profile.',
                    example: '{"allergies":["dairy"],"preferences":["vegetarian"],"cuisines_love":["italian"],"kitchen_tools":["microwave","air-fryer"],"cooking_goals":["cook-more-at-home-save-money"],"time_minutes":"1-2 hours"}',
                  },
                },
              },
            },
            'application/json': {
              schema: {
                type: 'object',
                required: ['image_base64'],
                properties: {
                  image_base64: {
                    type: 'string',
                    description: 'Full Base64 data URI (data:image/jpeg|png|webp;base64,...). Decoded size must not exceed 10 MB.',
                    example: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/...',
                  },
                  user_id: {
                    type: 'string',
                    description: 'User identifier for automatic preference lookup.',
                    example: 'user_abc123',
                  },
                  user_preferences: {
                    $ref: '#/components/schemas/UserPreferences',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Image analysed and 5 personalised recipes generated successfully.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AnalyzeResponse' },
                example: {
                  success: true,
                  user_id: 'user_abc123',
                  allowed_ingredients: [
                    { name: 'chicken breast', confidence: 0.96 },
                    { name: 'broccoli', confidence: 0.93 },
                    { name: 'garlic', confidence: 0.91 },
                  ],
                  restricted_ingredients: [
                    { ingredient: 'butter', reason: 'Allergic to dairy' },
                  ],
                  image_url: 'https://res.cloudinary.com/example/image/upload/v1/ai-recipe-app/ingredients/abc123.jpg',
                  recipes: [{ title: 'Garlic Chicken & Broccoli Stir-fry', cook_time: '20 minutes' }],
                },
              },
            },
          },
          400: { $ref: '#/components/responses/BadRequest' },
          422: {
            description: 'No food ingredients detected in the image.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
                example: {
                  success: false,
                  error: {
                    code: 'NO_INGREDIENTS_FOUND',
                    message: 'No usable ingredients were detected in the image.',
                  },
                },
              },
            },
          },
          429: { $ref: '#/components/responses/RateLimitExceeded' },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
    },

    // ── GET /api/users/:userId/preferences ───────────────────────────────────
    '/api/users/{userId}/preferences': {
      get: {
        tags: ['Users'],
        summary: 'Get user dietary preferences',
        description: 'Returns saved allergies and dietary preferences for a user. Returns empty arrays for users with no saved profile (not a 404).',
        operationId: 'getUserPreferences',
        parameters: [
          {
            name: 'userId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: 'Unique user identifier (e.g. Firebase UID, device ID).',
            example: 'user_abc123',
          },
        ],
        responses: {
          200: {
            description: 'User preferences retrieved.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UserPreferencesResponse' },
                example: {
                  success: true,
                  user_id: 'user_abc123',
                  allergies: ['dairy', 'nuts'],
                  preferences: ['vegetarian'],
                  cuisines_love: ['italian', 'middle-eastern'],
                  kitchen_tools: ['oven', 'gas-burner', 'blender'],
                  cooking_goals: ['reduce-food-waste', 'discover-new-cuisines-recipes'],
                },
              },
            },
          },
          400: { $ref: '#/components/responses/BadRequest' },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
      put: {
        tags: ['Users'],
        summary: 'Save user dietary preferences',
        description: 'Creates or replaces dietary preference profile for a user. The /api/analyze endpoint reads this profile automatically when user_id is supplied.',
        operationId: 'upsertUserPreferences',
        parameters: [
          {
            name: 'userId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: 'Unique user identifier.',
            example: 'user_abc123',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UserPreferences' },
              example: {
                allergies: ['dairy', 'nuts'],
                preferences: ['vegetarian', 'low-carb'],
                cuisines_love: ['pakistani', 'italian'],
                kitchen_tools: ['microwave', 'instant-pot'],
                cooking_goals: ['meal-prep-plan-week', 'eat-healthier-track-nutrition'],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Preferences saved successfully.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UserPreferencesResponse' },
              },
            },
          },
          400: { $ref: '#/components/responses/BadRequest' },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
      delete: {
        tags: ['Users'],
        summary: 'Delete user dietary preferences',
        description: 'Removes the stored preference profile for a user. Idempotent — returns 200 even if no profile existed.',
        operationId: 'deleteUserPreferences',
        parameters: [
          {
            name: 'userId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: 'Unique user identifier.',
            example: 'user_abc123',
          },
        ],
        responses: {
          200: {
            description: 'Preferences deleted.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    user_id: { type: 'string', example: 'user_abc123' },
                    message: { type: 'string', example: 'User preferences deleted.' },
                  },
                },
              },
            },
          },
          400: { $ref: '#/components/responses/BadRequest' },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
    },

    // ── POST /api/recipes/generate ────────────────────────────────────────────
    '/api/recipes/generate': {
      post: {
        tags: ['Recipes'],
        summary: 'Generate AI recipes',
        description: `Generates **exactly 5 personalised recipes** from a list of ingredients using the configured OpenAI generation model.

**Caching**
Results are cached in Redis for **1 hour**. The cache key is a SHA-256 hash of
the sorted, lowercase ingredient list combined with the serialised
\`user_preferences\`. Subsequent identical requests return in **< 150 ms**.

**Persistence**
On a cache miss, generated recipes are persisted to MongoDB before being
returned. Cache hits do not create duplicate documents.

**Input sanitisation**
Each ingredient string is sanitised before the AI call:
characters outside \`[a-zA-Z0-9 '-]\` are stripped, whitespace is collapsed,
and the result is truncated to 100 characters. Strings that reduce to empty
are dropped. If **all** strings reduce to empty, a \`400\` is returned.

**Limits**
- ingredients: **1–30 items**, each ≤ 100 characters before sanitisation
- user_preferences strings: each ≤ 50 characters
- Response always contains **exactly 5 recipes**`,
        operationId: 'generateRecipes',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/GenerateRecipesRequest' },
              examples: {
                basic: {
                  summary: 'Basic — 4 common ingredients',
                  value: {
                    ingredients: ['tomato', 'garlic', 'onion', 'olive oil'],
                  },
                },
                withDairyAllergy: {
                  summary: 'With dairy allergy',
                  value: {
                    ingredients: [
                      'chicken',
                      'broccoli',
                      'rice',
                      'garlic',
                      'soy sauce',
                    ],
                    user_preferences: {
                      allergies: ['dairy'],
                      preferences: [],
                    },
                  },
                },
                withPreferences: {
                  summary: 'Vegetarian + low-carb preference',
                  value: {
                    ingredients: [
                      'eggplant',
                      'tomato',
                      'zucchini',
                      'feta cheese',
                      'olive oil',
                    ],
                    user_preferences: {
                      allergies: [],
                      preferences: ['vegetarian', 'low-carb'],
                    },
                  },
                },
                maxIngredients: {
                  summary: 'Maximum 30 ingredients',
                  value: {
                    ingredients: [
                      'chicken breast',
                      'broccoli',
                      'rice',
                      'garlic',
                      'soy sauce',
                      'ginger',
                      'sesame oil',
                      'onion',
                      'bell pepper',
                      'carrot',
                      'celery',
                      'tomato',
                      'mushroom',
                      'spinach',
                      'lemon',
                      'olive oil',
                      'salt',
                      'black pepper',
                      'cumin',
                      'paprika',
                      'turmeric',
                      'coriander',
                      'parsley',
                      'thyme',
                      'bay leaf',
                      'butter',
                      'flour',
                      'egg',
                      'milk',
                      'cheese',
                    ],
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description:
              'Recipes generated (or served from cache) successfully. ' +
              'Always contains exactly 5 recipe objects.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/GenerateRecipesResponse' },
                example: {
                  success: true,
                  recipes: [
                    {
                      title: 'Garlic Tomato Pasta',
                      recipe_name: 'Garlic Tomato Pasta',
                      ingredients: [
                        { name: 'tomato', quantity: '3', unit: 'pieces' },
                        { name: 'garlic', quantity: '4', unit: 'cloves' },
                        { name: 'olive oil', quantity: '2', unit: 'tbsp' },
                        { name: 'onion', quantity: '1', unit: 'medium' },
                      ],
                      ingredients_to_use: [
                        '3 pieces tomato',
                        '4 cloves garlic',
                        '2 tbsp olive oil',
                        '1 medium onion',
                      ],
                      additional_ingredients_optional: [
                        'fresh basil',
                        'parmesan cheese',
                      ],
                      instructions: [
                        {
                          step: 1,
                          description: 'Dice the tomatoes and mince the garlic.',
                        },
                        {
                          step: 2,
                          description:
                            'Heat olive oil in a pan over medium heat and sauté the garlic for 2 minutes.',
                        },
                        {
                          step: 3,
                          description:
                            'Add tomatoes and onion, season with salt and pepper, and simmer for 15 minutes.',
                        },
                      ],
                      steps: [
                        'Dice the tomatoes and mince the garlic.',
                        'Heat olive oil in a pan over medium heat and sauté the garlic for 2 minutes.',
                        'Add tomatoes and onion, season with salt and pepper, and simmer for 15 minutes.',
                      ],
                      cook_time: '25 minutes',
                      nutrition: {
                        calories: '420',
                        protein: '12',
                        carbs: '58',
                        fat: '14',
                      },
                    },
                  ],
                },
              },
            },
          },
          400: {
            description:
              'Invalid request body — missing or malformed ingredients, ' +
              'exceeded array limits, or invalid user_preferences.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
                examples: {
                  missingField: {
                    summary: '"ingredients" field missing',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message: '"ingredients" field is required',
                      },
                    },
                  },
                  emptyArray: {
                    summary: 'Empty ingredients array',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message: 'At least 1 ingredient is required',
                      },
                    },
                  },
                  tooMany: {
                    summary: 'More than 30 ingredients',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message: 'A maximum of 30 ingredients are allowed',
                      },
                    },
                  },
                  notAnArray: {
                    summary: 'ingredients is not an array',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message: '"ingredients" must be an array of strings',
                      },
                    },
                  },
                  allSanitisedAway: {
                    summary: 'All strings reduce to empty after sanitisation',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message:
                          'All ingredients were empty after sanitisation. ' +
                          'Please provide valid ingredient names.',
                      },
                    },
                  },
                  allergyTooLong: {
                    summary: 'Allergy string exceeds 50 characters',
                    value: {
                      success: false,
                      error: {
                        code: 'INVALID_INGREDIENTS',
                        message:
                          '"preferences[0]" length must be less than or equal to 50 characters long',
                      },
                    },
                  },
                },
              },
            },
          },
          422: {
            description:
              'The AI model returned a response that failed schema validation ' +
              'even after one automatic retry with a corrected prompt.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
                example: {
                  success: false,
                  error: {
                    code: 'SCHEMA_VALIDATION_FAILED',
                    message:
                      'AI response missing "recipes" array or returned 0 recipes',
                  },
                },
              },
            },
          },
          429: { $ref: '#/components/responses/RateLimitExceeded' },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
    },
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // COMPONENTS
  // ─────────────────────────────────────────────────────────────────────────────
  components: {
    schemas: {
      // ── Shared input ────────────────────────────────────────────────────────
      UserPreferences: {
        type: 'object',
        description:
          'Optional dietary constraints and taste DNA profile. Defaults are applied when omitted.',
        properties: {
          allergies: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            default: [],
            description:
              'Ingredients the user is allergic to. ' +
              'These are excluded from generated recipes and flagged in detection results.',
            example: ['dairy', 'nuts'],
          },
          preferences: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            default: [],
            description:
              'Dietary preferences that guide recipe generation (e.g. "vegetarian", "low-carb").',
            example: ['vegetarian', 'gluten-free'],
          },
          dislikes: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            default: [],
            description:
              'Ingredients the user dislikes. The AI avoids these as primary ingredients where possible.',
            example: ['mushrooms', 'olives'],
          },
          cuisines_love: {
            description:
              'Cuisine names the user loves. Send an array or comma-separated string. The API normalizes values (e.g., "Pakstani" -> "pakistani") and keeps unknown cuisines as normalized slugs for future support. The API also accepts `cuisines` as an alias.',
            oneOf: [
              {
                type: 'array',
                items: { type: 'string', maxLength: 50 },
                example: ['pakistani', 'italian', 'middle-eastern'],
              },
              {
                type: 'string',
                example: 'Pakstani, Italian, Levantine',
              },
            ],
            default: [],
          },
          kitchen_tools: {
            description:
              'Kitchen tools available to the user. Send an array or comma-separated string. The API normalizes values (e.g., "MicroWave" -> "microwave", "Streamer" -> "steamer") and keeps unknown tools as normalized slugs for future support. The API also accepts `kitchen_equipment` as an alias.',
            oneOf: [
              {
                type: 'array',
                items: { type: 'string', maxLength: 50 },
                example: ['oven', 'gas-burner', 'microwave', 'air-fryer', 'instant-pot'],
              },
              {
                type: 'string',
                example: 'Oven, GasBurner, MicroWave, AirFryer, Sous Vide',
              },
            ],
            default: [],
          },
          cooking_goals: {
            description:
              'User cooking goals. Send an array or comma-separated string. The API normalizes common phrases (e.g., "learn to cook from scrath" -> "learn-to-cook-from-scratch") and keeps unknown goals as normalized slugs for future support. The API also accepts `goals` as an alias.',
            oneOf: [
              {
                type: 'array',
                items: { type: 'string', maxLength: 80 },
                example: ['cook-more-at-home-save-money', 'reduce-food-waste', 'eat-healthier-track-nutrition'],
              },
              {
                type: 'string',
                example: 'Cook more at home and save money, Meal prep and plan my week',
              },
            ],
            default: [],
          },
          time_minutes: {
            description:
              'Preferred cooking time. Use null or -1 for any time, a number for exact minutes, or an object { min, max } for a range. The API also accepts `time` as an alias. Strings like "30-45 min" and "1-2 hours" are parsed into minutes.',
            oneOf: [
              { type: 'integer', minimum: -1, example: 30 },
              {
                type: 'object',
                required: ['min', 'max'],
                properties: {
                  min: { type: 'integer', minimum: 0, example: 30 },
                  max: { type: 'integer', minimum: 0, example: 45 },
                },
                example: { min: 30, max: 45 },
              },
            ],
            nullable: true,
            example: 30,
          },
          servings: {
            description:
              'Who you are cooking for. Use null or -1 for "it varies", a number for exact servings, an object { min, max } for a range, or strings like "only me", "couple", "3-4", "5-6", "7+". The API also accepts `cooking_for` as an alias.',
            oneOf: [
              { type: 'integer', minimum: -1, example: 2 },
              {
                type: 'object',
                required: ['min', 'max'],
                properties: {
                  min: { type: 'integer', minimum: 1, example: 3 },
                  max: { type: 'integer', minimum: 1, nullable: true, example: 4 },
                },
                example: { min: 3, max: 4 },
              },
            ],
            nullable: true,
            example: { min: 1, max: 1 },
          },
          DNA: {
            type: 'object',
            description:
              'Taste DNA percentages (0-100). Default keys are Spice, Sweet, Crunchy at 50 each. Additional dimensions are allowed (e.g. Umami).',
            additionalProperties: {
              type: 'number',
              minimum: 0,
              maximum: 100,
            },
            example: {
              Spice: 70,
              Sweet: 40,
              Crunchy: 60,
              Umami: 85,
            },
          },
        },
      },

      // ── Detect response parts ───────────────────────────────────────────────
      AllowedIngredient: {
        type: 'object',
        required: ['name', 'confidence'],
        properties: {
          name: {
            type: 'string',
            description: 'Ingredient name, always lowercase.',
            example: 'tomato',
          },
          confidence: {
            type: 'number',
            format: 'float',
            minimum: 0,
            maximum: 1,
            description:
              'Model confidence score (0.0–1.0). ' +
              'Always `1.0` for pre-detected list inputs whose user has no restrictions.',
            example: 0.97,
          },
        },
      },

      RestrictedIngredient: {
        type: 'object',
        required: ['ingredient', 'reason'],
        properties: {
          ingredient: {
            type: 'string',
            description: 'Ingredient name, always lowercase.',
            example: 'butter',
          },
          reason: {
            type: 'string',
            description:
              'Explanation of why this ingredient violates the user\'s restrictions.',
            example: 'Allergic to dairy',
          },
        },
      },

      DetectIngredientsResponse: {
        type: 'object',
        required: ['success', 'allowed_ingredients', 'restricted_ingredients'],
        properties: {
          success: {
            type: 'boolean',
            example: true,
          },
          allowed_ingredients: {
            type: 'array',
            items: { $ref: '#/components/schemas/AllowedIngredient' },
            description: 'Ingredients that are safe for the user.',
          },
          restricted_ingredients: {
            type: 'array',
            items: { $ref: '#/components/schemas/RestrictedIngredient' },
            description:
              'Ingredients that violate the user\'s allergies or preferences.',
          },
          image_url: {
            type: 'string',
            format: 'uri',
            nullable: true,
            description:
              'Cloudinary URL of the uploaded image. ' +
              '`null` when the pre-detected list mode is used (no image is uploaded).',
            example:
              'https://res.cloudinary.com/example/image/upload/v1/ai-recipe-app/ingredients/abc123.jpg',
          },
        },
      },

      // ── Recipe response parts ───────────────────────────────────────────────
      RecipeIngredient: {
        type: 'object',
        required: ['name', 'quantity'],
        description: 'A single ingredient entry within a recipe.',
        properties: {
          name: {
            type: 'string',
            description: 'Ingredient name.',
            example: 'garlic',
          },
          quantity: {
            type: 'string',
            description: 'Numeric quantity as a string.',
            example: '4',
          },
          unit: {
            type: 'string',
            description:
              'Unit of measurement. May be an empty string when no unit applies.',
            example: 'cloves',
          },
        },
      },

      InstructionStep: {
        type: 'object',
        required: ['step', 'description'],
        description: 'A single numbered instruction step.',
        properties: {
          step: {
            type: 'integer',
            minimum: 1,
            description: 'Sequential step number, starting at 1.',
            example: 1,
          },
          description: {
            type: 'string',
            description: 'Plain-text instruction for this step.',
            example: 'Dice the tomatoes and mince the garlic.',
          },
        },
      },

      Nutrition: {
        type: 'object',
        description:
          'Estimated nutritional information per serving. ' +
          'All sub-fields are numeric strings with units stripped (e.g. `"420"` not `"420 kcal"`). ' +
          'Any sub-field may be `null` if the model cannot estimate it reliably.',
        properties: {
          calories: {
            type: 'string',
            nullable: true,
            description: 'Estimated calories per serving (numeric string, no unit).',
            example: '420',
          },
          protein: {
            type: 'string',
            nullable: true,
            description: 'Estimated protein per serving in grams (numeric string, no unit).',
            example: '12',
          },
          carbs: {
            type: 'string',
            nullable: true,
            description: 'Estimated carbohydrates per serving in grams (numeric string, no unit).',
            example: '58',
          },
          fat: {
            type: 'string',
            nullable: true,
            description: 'Estimated fat per serving in grams (numeric string, no unit).',
            example: '14',
          },
        },
      },

      Recipe: {
        type: 'object',
        required: [
          'title',
          'recipe_name',
          'ingredients',
          'ingredients_to_use',
          'instructions',
          'steps',
          'cook_time',
          'nutrition',
        ],
        description: 'A single AI-generated recipe.',
        properties: {
          title: {
            type: 'string',
            description: 'Human-readable recipe title.',
            example: 'Garlic Tomato Pasta',
          },
          recipe_name: {
            type: 'string',
            description: 'Alias for `title`. Identical value, kept for schema compatibility.',
            example: 'Garlic Tomato Pasta',
          },
          ingredients: {
            type: 'array',
            items: { $ref: '#/components/schemas/RecipeIngredient' },
            minItems: 1,
            description: 'Structured list of ingredients with individual name, quantity, and unit fields.',
          },
          ingredients_to_use: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description:
              'Flat string representation of each ingredient ' +
              '(e.g. `"4 cloves garlic"`). Mirrors `ingredients` in a single-string format.',
            example: ['3 pieces tomato', '4 cloves garlic', '2 tbsp olive oil'],
          },
          additional_ingredients_optional: {
            type: 'array',
            items: { type: 'string' },
            default: [],
            description:
              'Optional ingredients that enhance the recipe but were not in the supplied list.',
            example: ['fresh basil', 'parmesan cheese'],
          },
          instructions: {
            type: 'array',
            items: { $ref: '#/components/schemas/InstructionStep' },
            minItems: 1,
            description: 'Structured step-by-step instructions.',
          },
          steps: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description:
              'Flat string list of instruction descriptions. ' +
              'Mirrors `instructions[].description` for convenience.',
            example: [
              'Dice the tomatoes and mince the garlic.',
              'Sauté garlic in olive oil for 2 minutes.',
            ],
          },
          cook_time: {
            type: 'string',
            description: 'Estimated total cooking time as a human-readable string.',
            example: '25 minutes',
          },
          nutrition: {
            $ref: '#/components/schemas/Nutrition',
          },
        },
      },

      GenerateRecipesRequest: {
        type: 'object',
        required: ['ingredients'],
        properties: {
          ingredients: {
            type: 'array',
            items: {
              type: 'string',
              maxLength: 100,
            },
            minItems: 1,
            maxItems: 30,
            description:
              'List of available ingredient names. ' +
              'Strings are sanitised before the AI call: characters outside `[a-zA-Z0-9 \'-]` ' +
              'are stripped, whitespace is collapsed, and the result is truncated to 100 characters.',
            example: ['tomato', 'garlic', 'onion', 'olive oil'],
          },
          user_preferences: {
            $ref: '#/components/schemas/UserPreferences',
          },
        },
      },

      GenerateRecipesResponse: {
        type: 'object',
        required: ['success', 'recipes'],
        properties: {
          success: {
            type: 'boolean',
            example: true,
          },
          recipes: {
            type: 'array',
            items: { $ref: '#/components/schemas/Recipe' },
            minItems: 5,
            maxItems: 5,
            description: 'Always contains exactly 5 recipes.',
          },
        },
      },

      // ── Analyze response ────────────────────────────────────────────────────
      AnalyzeResponse: {
        type: 'object',
        required: ['success', 'allowed_ingredients', 'restricted_ingredients', 'recipes'],
        description: 'Combined response from the /api/analyze endpoint — ingredients + 5 recipes.',
        properties: {
          success: { type: 'boolean', example: true },
          user_id: {
            type: 'string',
            nullable: true,
            description: 'The user_id that was provided in the request, or null if anonymous.',
            example: 'user_abc123',
          },
          allowed_ingredients: {
            type: 'array',
            items: { $ref: '#/components/schemas/AllowedIngredient' },
            description: 'Ingredients detected in the image that are safe for the user.',
          },
          restricted_ingredients: {
            type: 'array',
            items: { $ref: '#/components/schemas/RestrictedIngredient' },
            description: 'Ingredients detected in the image that violate the user\'s restrictions.',
          },
          image_url: {
            type: 'string',
            format: 'uri',
            nullable: true,
            description: 'Cloudinary URL of the uploaded image.',
            example: 'https://res.cloudinary.com/example/image/upload/v1/ai-recipe-app/ingredients/abc123.jpg',
          },
          recipes: {
            type: 'array',
            items: { $ref: '#/components/schemas/Recipe' },
            minItems: 5,
            maxItems: 5,
            description: 'Always exactly 5 personalised recipes.',
          },
        },
      },

      // ── User preferences response ───────────────────────────────────────────
      UserPreferencesResponse: {
        type: 'object',
        required: ['success', 'user_id', 'allergies', 'preferences', 'dislikes', 'cuisines_love', 'kitchen_tools', 'cooking_goals', 'DNA', 'time_minutes', 'servings'],
        properties: {
          success: { type: 'boolean', example: true },
          user_id: { type: 'string', example: 'user_abc123' },
          allergies: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            description: 'Saved allergy list.',
            example: ['dairy', 'nuts'],
          },
          preferences: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            description: 'Saved dietary preferences.',
            example: ['vegetarian', 'low-carb'],
          },
          dislikes: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            description: 'Saved disliked ingredients.',
            example: ['mushrooms', 'olives'],
          },
          cuisines_love: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            description:
              'Saved loved cuisines after normalization. Unknown future cuisines are kept as normalized slugs.',
            example: ['pakistani', 'italian', 'levantine'],
          },
          kitchen_tools: {
            type: 'array',
            items: { type: 'string', maxLength: 50 },
            description:
              'Saved kitchen tools after normalization. Unknown future tools are kept as normalized slugs.',
            example: ['oven', 'gas-burner', 'microwave', 'air-fryer', 'sous-vide'],
          },
          cooking_goals: {
            type: 'array',
            items: { type: 'string', maxLength: 80 },
            description:
              'Saved cooking goals after normalization. Unknown future goals are kept as normalized slugs.',
            example: ['cook-more-at-home-save-money', 'reduce-food-waste', 'learn-to-cook-from-scratch'],
          },
          DNA: {
            type: 'object',
            additionalProperties: {
              type: 'number',
              minimum: 0,
              maximum: 100,
            },
            description:
              'Saved taste DNA profile. Always includes default keys Spice, Sweet, Crunchy.',
            example: {
              Spice: 50,
              Sweet: 50,
              Crunchy: 50,
              Umami: 75,
            },
          },
          time_minutes: {
            description:
              'Saved cooking time preference. Null means any time; otherwise exact minutes or a range object { min, max }. Request bodies may also use `time` as an alias.',
            oneOf: [
              { type: 'integer', minimum: 0, example: 30 },
              {
                type: 'object',
                required: ['min', 'max'],
                properties: {
                  min: { type: 'integer', minimum: 0, example: 30 },
                  max: { type: 'integer', minimum: 0, example: 45 },
                },
                example: { min: 30, max: 45 },
              },
            ],
            nullable: true,
            example: null,
          },
          servings: {
            description:
              'Saved servings preference. Null means "it varies"; otherwise a range object { min, max } where max can be null for open-ended values like 7+.',
            type: 'object',
            nullable: true,
            properties: {
              min: { type: 'integer', minimum: 1, example: 2 },
              max: { type: 'integer', minimum: 1, nullable: true, example: 2 },
            },
            example: { min: 2, max: 2 },
          },
        },
      },

      // ── Error envelope (all error responses) ────────────────────────────────
      ErrorEnvelope: {
        type: 'object',
        required: ['success', 'error'],
        description: 'Standard error response format used by all endpoints.',
        properties: {
          success: {
            type: 'boolean',
            example: false,
          },
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: {
                type: 'string',
                description: 'Machine-readable error code.',
                enum: [
                  'INVALID_IMAGE',
                  'INVALID_INGREDIENTS',
                  'NO_INGREDIENTS_FOUND',
                  'SCHEMA_VALIDATION_FAILED',
                  'RATE_LIMIT_EXCEEDED',
                  'AI_SERVICE_ERROR',
                  'STORAGE_ERROR',
                  'NOT_FOUND',
                  'INTERNAL_SERVER_ERROR',
                ],
                example: 'INVALID_IMAGE',
              },
              message: {
                type: 'string',
                description:
                  'Human-readable description for display or logging. ' +
                  'Internal stack traces are never included.',
                example: 'No image file provided.',
              },
            },
          },
        },
      },
    },

    // ── Shared responses ───────────────────────────────────────────────────────
    responses: {
      BadRequest: {
        description: 'Invalid request — missing or malformed input.',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorEnvelope' },
            example: {
              success: false,
              error: { code: 'INVALID_IMAGE', message: 'No image provided.' },
            },
          },
        },
      },

      RateLimitExceeded: {
        description:
          'Per-IP rate limit exceeded. ' +
          'AI endpoints: 20 req / 15 min in production, 500 req / 15 min in development. ' +
          'Standard endpoints: 100 req / 15 min in production.',
        headers: {
          'RateLimit-Limit': {
            schema: { type: 'integer' },
            description: 'Maximum allowed requests in the current window.',
          },
          'RateLimit-Remaining': {
            schema: { type: 'integer' },
            description: 'Requests remaining in the current window.',
          },
          'RateLimit-Reset': {
            schema: { type: 'integer' },
            description: 'Unix timestamp (seconds) when the window resets.',
          },
        },
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorEnvelope' },
            example: {
              success: false,
              error: {
                code: 'RATE_LIMIT_EXCEEDED',
                message:
                  'AI endpoint rate limit exceeded. Please wait before making more requests.',
              },
            },
          },
        },
      },

      InternalError: {
        description:
          'Unexpected server error. An external dependency (OpenAI, Cloudinary, MongoDB) ' +
          'may have failed. Internal details are never exposed to the client.',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorEnvelope' },
            examples: {
              aiServiceError: {
                summary: 'OpenAI API failure',
                value: {
                  success: false,
                  error: {
                    code: 'AI_SERVICE_ERROR',
                    message: 'An unexpected error occurred. Please try again later.',
                  },
                },
              },
              storageError: {
                summary: 'Cloudinary upload failure',
                value: {
                  success: false,
                  error: {
                    code: 'STORAGE_ERROR',
                    message: 'An unexpected error occurred. Please try again later.',
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

module.exports = { swaggerSpec };
