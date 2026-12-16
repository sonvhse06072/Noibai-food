# syntax=docker/dockerfile:1

# Pinned to a Node 22 minor release (patch updates only); keep in sync with .nvmrc
# and "engines" in package.json.
FROM node:22.24-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS migrate
COPY prisma ./prisma
CMD ["npx", "prisma", "migrate", "deploy"]

# One-off seed (docker compose run --rm seed). Without arguments it only creates
# the admin account; demo data needs an explicit --demo.
# The runner image has no tsx, so this target keeps the full dev node_modules.
FROM deps AS seed
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /app/uploads \
  && chown nextjs:nodejs /app/uploads
COPY tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate
ENV UPLOAD_DIR=/app/uploads
# Same uid as the app so images it writes into the shared volume stay usable.
USER nextjs
ENTRYPOINT ["node_modules/.bin/tsx", "prisma/seed.ts"]

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p public && npx prisma generate && npm run build

FROM base AS runner
# Keep in sync with "version" in package.json.
ARG APP_VERSION=1.0.0-rc.1
LABEL org.opencontainers.image.title="noibai-food" \
      org.opencontainers.image.version="${APP_VERSION}"
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV UPLOAD_DIR=/app/uploads

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /app/uploads \
  && chown nextjs:nodejs /app/uploads

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
