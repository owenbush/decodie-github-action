#!/usr/bin/env bash
# Installs OpenCode and the Decodie skills outside the repository.
set -euo pipefail
npm install --global --silent --prefix "$RUNNER_TEMP/opencode" "@opencode/cli@2.6.7"
rm -rf "$RUNNER_TEMP/decodie-skill"
git clone --quiet --depth 1 https://github.com/owenbush/decodie-skill.git "$RUNNER_TEMP/decodie-skill"
