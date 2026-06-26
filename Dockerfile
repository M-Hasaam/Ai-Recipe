FROM node:20-slim AS base

WORKDIR /app

# Install only necessary OS packages (no build tools required for this project)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Install production dependencies in a separate layer
FROM base AS deps

WORKDIR /app

COPY package.json package-lock.json ./

ENV NODE_ENV=production

RUN npm ci --omit=dev

# Final runtime image
FROM base AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

# Copy node_modules from deps image and application source
COPY --from=deps /app/node_modules ./node_modules
COPY . .

EXPOSE 3000

CMD ["npm", "start"]

