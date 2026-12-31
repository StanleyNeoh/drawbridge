# Serve only the static Workbench export.
FROM oven/bun:1.3.14-slim AS base
WORKDIR /app

FROM base AS manifests
COPY package.json bun.lock bunfig.toml ./
COPY apps/app/package.json ./apps/app/
COPY apps/native/package.json ./apps/native/
COPY packages/engine/package.json ./packages/engine/
COPY packages/workbench/package.json ./packages/workbench/

FROM manifests AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun install --frozen-lockfile
COPY LICENSE tsconfig.json ./
COPY scripts ./scripts
COPY packages ./packages
COPY apps/app ./apps/app
RUN bun build scripts/nginx.ts --target=browser --outfile=/origins.js
RUN PUBLIC_APP_URL=https://app.drawbridge.invalid PUBLIC_CLOUD_URL=https://cloud.drawbridge.invalid bun run build:app

FROM nginx:alpine AS production
COPY scripts/cache.conf /etc/nginx/conf.d/drawbridge-cache.conf
COPY --from=build /origins.js /opt/origins.js
COPY --from=build /app/apps/app/out /usr/share/nginx/html
COPY --chmod=755 scripts/origins.sh /docker-entrypoint.d/40-drawbridge.sh
EXPOSE 80
