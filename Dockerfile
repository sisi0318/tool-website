# syntax=docker/dockerfile:1.7

FROM node:22-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# 1. Install all dependencies (including devDependencies needed by prebuild & next build)
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# 2. Build standalone Next.js output + prebuild WASM/model assets + Brotli/Gzip precompression
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_OUTPUT_STANDALONE=true
ENV NODE_OPTIONS=--max-old-space-size=4096
RUN npm run build && node scripts/precompress-wasm.mjs

# 3. Minimal non-root production runtime for Google Cloud Run (HTTP/1.1 + h2c)
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME=0.0.0.0
ENV INTERNAL_NEXT_PORT=3001

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/scripts/cloudrun-server.mjs ./scripts/cloudrun-server.mjs

USER nextjs
EXPOSE 8080

CMD ["node", "scripts/cloudrun-server.mjs"]
