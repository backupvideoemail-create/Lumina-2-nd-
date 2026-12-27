# AI Prime Studio Production Cloud Run Container
# Provides real system ffmpeg + ffprobe binaries alongside bundled static fallbacks.

FROM node:22-bookworm-slim

# Install system FFmpeg & FFprobe + TLS CA certificates cleanly without apt cache bloat
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && ffmpeg -version \
  && ffprobe -version

WORKDIR /app

# Install dependencies first for Docker layer caching
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit

# Copy source (local .data, .env*, .git, android/, zips excluded via .dockerignore)
COPY . .

ENV NODE_ENV=production
ENV PORT=8080

# Run canonical Firebase lock guard + Vite frontend build + server bundle + build provenance, then prune dev-only packages and unused source maps
RUN npm run build \
  && npm prune --omit=dev --legacy-peer-deps \
  && find node_modules -name '*.map' -type f -delete

EXPOSE 8080

# Runs prestart canonical Firebase guard and boots Express server (`tsx server.ts`) on 0.0.0.0:$PORT
CMD ["npm", "start"]
