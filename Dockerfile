# syntax=docker/dockerfile:1

# ---- build: install once, build every package with turbo ----
FROM node:24-alpine AS build
RUN npm install -g pnpm@10.18.3
# Non-interactive pnpm: without it, prune refuses to touch node_modules ("no TTY").
ENV CI=true
WORKDIR /repo
# Dependencies first, from the lockfile alone: code changes do not re-download packages.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN pnpm turbo run build
# Runtime images only need production dependencies. A clean --prod reinstall from the store
# (not `pnpm prune --prod`, which also dropped workspace packages' own dependencies).
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
	&& pnpm install --offline --frozen-lockfile --prod

# ---- app: api, worker and migrate (same image, different command) ----
FROM node:24-alpine AS app
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
USER node

# ---- web: the built UI behind nginx, which also proxies /api to the api ----
FROM nginx:1.27-alpine AS web
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
