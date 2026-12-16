#!/bin/bash
# SessionStart hook for Claude Code cloud sessions only: installs dependencies
# and points tools at what the sandbox provides, so `npm run verify:fast` and
# the Playwright E2E specs work without per-thread setup. Does nothing on a
# local machine or in CI.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}"
env_file="${CLAUDE_ENV_FILE:-/dev/null}"

# `npm ci` runs `prisma generate`, which downloads engines from
# binaries.prisma.sh. Some sandbox network policies block that host; generate
# does not need the schema engine, so a stub lets it finish. Only used when the
# host is unreachable, because migrate commands do need the real engine.
if ! curl -s -m 5 -o /dev/null https://binaries.prisma.sh/; then
  stub="$HOME/.cache/supportseal/prisma-schema-engine-stub"
  mkdir -p "$(dirname "$stub")"
  printf '#!/bin/sh\nexit 1\n' > "$stub"
  chmod +x "$stub"
  export PRISMA_SCHEMA_ENGINE_BINARY="$stub"
  echo "export PRISMA_SCHEMA_ENGINE_BINARY=\"$stub\"" >> "$env_file"
fi

# Install only when the manifests or this script changed since the last
# successful install. The hash file lives in node_modules, so it goes with it.
# npm ci, not npm install, so a different npm version never rewrites the lockfile.
hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  rm -f "$hashes"
  npm ci --no-audit --no-fund >&2
  sha256sum .claude/hooks/session-start.sh package.json package-lock.json > "$hashes" || rm -f "$hashes"
fi

# Playwright's pinned Chromium is not downloadable here; the sandbox ships one.
# playwright.config.ts reads PLAYWRIGHT_CHROMIUM_EXECUTABLE.
if [ -z "${PLAYWRIGHT_CHROMIUM_EXECUTABLE:-}" ] && [ -x /opt/pw-browsers/chromium ]; then
  echo 'export PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium' >> "$env_file"
fi

# The app reads .env (see AGENTS.md, Commands); create it once from the example.
if [ ! -f .env ]; then
  cp .env.example .env
fi
