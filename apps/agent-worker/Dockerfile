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
RUN pnpm --filter @acos/agent-worker deploy --prod /out

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/ ./
USER node
CMD ["node", "dist/main.js"]
