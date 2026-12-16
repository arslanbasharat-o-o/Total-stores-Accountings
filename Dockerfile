# ---------------------------------------------------------------------------
# Total Stores Management — production image (multi-stage)
#
# Notes
#  - next.config.ts sets `output: "standalone"`, but this image intentionally
#    keeps the full Next.js build (.next) plus node_modules so that the same
#    container can also run Prisma CLI commands (migrate deploy / initial setup),
#    which docker-compose.yml relies on.
#  - Prisma needs OpenSSL on Alpine.
#  - The app is run as a non-root user.
# ---------------------------------------------------------------------------

# --- Base: shared Alpine + Prisma system dependencies ----------------------
# Docker's official mirror avoids Docker Hub pull throttling during releases.
FROM public.ecr.aws/docker/library/node:26-alpine AS base
RUN apk add --no-cache openssl libc6-compat
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV TZ=America/Chicago

# --- Stage 1: dependencies -------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# --- Stage 2: build --------------------------------------------------------
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build-time placeholders only. Production secrets and connection settings are
# injected at runtime by the deployment environment, never baked into the image.
ARG DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public
ARG SESSION_SECRET=build-only-placeholder-secret-not-for-runtime
ARG APP_URL=http://localhost:3000
ARG APP_VERSION=development
ARG GIT_SHA=local
ENV DATABASE_URL=${DATABASE_URL}
ENV SESSION_SECRET=${SESSION_SECRET}
ENV APP_URL=${APP_URL}
ENV APP_VERSION=${APP_VERSION}
ENV GIT_SHA=${GIT_SHA}
# Next.js does not require a public/ directory, but the runtime stage copies it.
RUN mkdir -p public
RUN npx prisma generate
RUN npm run build

# --- Stage 3: runtime ------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ARG APP_VERSION=development
ARG GIT_SHA=local
ENV APP_VERSION=${APP_VERSION}
ENV GIT_SHA=${GIT_SHA}
LABEL org.opencontainers.image.source="https://github.com/arslanbasharat-o-o/Total-stores-Accountings" \
      org.opencontainers.image.version=${APP_VERSION} \
      org.opencontainers.image.revision=${GIT_SHA}

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

# Application code, build output and Prisma artifacts.
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/.next/static ./.next/standalone/.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/public ./.next/standalone/public
COPY --from=builder /app/prisma ./prisma
# The first-run bootstrap imports these shared modules at runtime.
COPY --from=builder /app/src/lib/constants.ts ./src/lib/constants.ts
COPY --from=builder /app/src/lib/auth/password.ts ./src/lib/auth/password.ts

# Regenerate the client against the runtime platform and ensure engines exist.
RUN npx prisma generate

RUN mkdir -p ./storage/uploads && chown -R nextjs:nodejs /app
USER nextjs

EXPOSE 3000

# The readiness endpoint checks both the web process and its database connection.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# `npm start` launches the generated standalone server (see package.json).
CMD ["npm", "start"]
