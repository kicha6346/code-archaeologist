FROM node:22-alpine

RUN apk add --no-cache git

WORKDIR /app

# Install workspace dependencies
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json ./packages/engine/
COPY packages/cli/package.json ./packages/cli/
COPY packages/server/package.json ./packages/server/
COPY packages/web/package.json ./packages/web/
RUN npm ci --no-audit --no-fund

# Copy workspace sources, committed precomputed fallback JSONs, and scripts
COPY packages ./packages
COPY precomputed ./precomputed
COPY scripts ./scripts
RUN npm run build

# Fetch pinned full Git histories and regenerate analyses; if offline/blocked,
# keep the committed precomputed/*.json fallback so the image starts immediately.
RUN (node scripts/fetch-demo-targets.mjs && \
     mkdir -p /app/precomputed && \
     node packages/cli/dist/cli.js analyze /app/demo-targets/express --out /app/precomputed/express.json && \
     node packages/cli/dist/cli.js analyze /app/demo-targets/hono --out /app/precomputed/hono.json) || \
    echo "[docker] Offline or clone failed; falling back to committed precomputed/*.json analyses."

ENV NODE_ENV=production
ENV PORT=3000
ENV CA_ANALYSES_DIR=/app/precomputed
ENV CA_WEB_DIST_DIR=/app/packages/web/dist

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/server/dist/server.js"]
