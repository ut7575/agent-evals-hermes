# syntax=docker/dockerfile:1.7
#
# One image: NestJS API + built Vue UI + Hermes Agent (Python) as the agent runtime.
# The container is the agent's sandbox: Hermes' terminal/file tools act inside it,
# never on the host. Each run gets its own HERMES_HOME + workspace under /data.

ARG NODE_VERSION=22
ARG PYTHON_VERSION=3.14
# Pinned Hermes commit: upgrading the agent harness is itself an experiment, not a side effect.
ARG HERMES_REF=9d88be04def04247afa3ce4561a0b18a10a669cf

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-trixie-slim AS node

# ---------------------------------------------------------------------------
FROM node AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build -w packages/shared && npm run build -w apps/api && npm run build -w apps/web
RUN --mount=type=cache,target=/root/.npm npm prune --omit=dev --no-audit --no-fund

# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-trixie AS runtime
ARG HERMES_REF
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    NODE_ENV=production \
    CATALOG_DIR=/app \
    DATA_DIR=/data \
    WEB_DIST_DIR=/app/apps/web/dist \
    HERMES_BIN=hermes

# Tools the agent commonly reaches for inside its sandbox (git, rg, curl, build basics for pip).
RUN apt-get -o Acquire::Retries=3 update \
 && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
      git ca-certificates curl ripgrep procps tini jq \
 && rm -rf /var/lib/apt/lists/*

# Hermes is installed from its own uv.lock (`uv sync --frozen`): its exact pins + [tool.uv] overrides only
# resolve that way. Bytecode is precompiled so each agent process starts in ~2-4 s instead of compiling.
ENV UV_PROJECT_ENVIRONMENT=/opt/hermes/.venv UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1 \
    HERMES_PYTHON=/opt/hermes/.venv/bin/python HERMES_DRIVER=/app/runtime/hermes_driver.py
RUN --mount=type=cache,target=/root/.cache pip install --no-compile uv \
 && git init -q /opt/hermes && cd /opt/hermes \
 && git remote add origin https://github.com/NousResearch/hermes-agent.git \
 && git fetch -q --depth 1 origin "${HERMES_REF}" && git checkout -q FETCH_HEAD \
 && uv sync --frozen --no-dev --python /usr/local/bin/python3.14 \
 && ln -s /opt/hermes/.venv/bin/hermes /usr/local/bin/hermes \
 && hermes --version

COPY --from=node /usr/local/bin/node /usr/local/bin/node

RUN useradd --create-home --uid 10001 evals && mkdir -p /data && chown evals:evals /data
WORKDIR /app
COPY --from=build --chown=evals:evals /src/node_modules ./node_modules
COPY --from=build --chown=evals:evals /src/packages/shared/package.json ./packages/shared/package.json
COPY --from=build --chown=evals:evals /src/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=evals:evals /src/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=evals:evals /src/apps/api/dist ./apps/api/dist
COPY --from=build --chown=evals:evals /src/apps/web/dist ./apps/web/dist
COPY --chown=evals:evals runtime ./runtime
COPY --chown=evals:evals suites ./suites
COPY --chown=evals:evals configs ./configs
COPY --chown=evals:evals skills ./skills
COPY --chown=evals:evals results ./results

USER evals
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD curl -fsS http://localhost:3000/api/health || exit 1
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/api/dist/main.js"]
