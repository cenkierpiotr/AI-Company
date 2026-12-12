# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts/demo ./scripts/demo
RUN pnpm install --frozen-lockfile
RUN pnpm -r build
RUN pnpm --filter @acos/core deploy --prod /out
# UI (ADR-0008): zależności produkcyjne web + artefakty `next build`, ładowane przez core gdy ustawiono WEB_DIR.
RUN pnpm --filter @acos/web deploy --prod /web-out && cp -r apps/web/.next /web-out/.next

# Alpine 3.22 = Python 3.12: spacy 3.8.7 nie wspiera 3.14 (node:24-alpine od grudnia 2026 ma python 3.14).
FROM node:24-alpine3.22
ENV NODE_ENV=production
# Presidio (ADR-0006): sidecar Python na CPU, 127.0.0.1:5002, pod supervisorem.
RUN apk add --no-cache python3 py3-pip build-base python3-dev sops age \
 && mkdir -p /var/lib/acos /var/lib/acos-worm && chown node:node /var/lib/acos /var/lib/acos-worm \
 && python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY infra/presidio/requirements.txt /opt/presidio/requirements.txt
RUN pip install --no-cache-dir -r /opt/presidio/requirements.txt \
 && python -m spacy download pl_core_news_md
COPY infra/presidio/app.py infra/presidio/supervisor.sh /opt/presidio/
WORKDIR /app
COPY --from=build /out/ ./
COPY --from=build /web-out/ ./web/
# Katalog procesow (ProcessCatalog.fromDir z dist/index.js ../../../processes = /processes); bez niego instancje procesow nie powstaja.
COPY processes /processes
ENV WEB_DIR=/app/web
USER node
CMD ["sh", "/opt/presidio/supervisor.sh"]
