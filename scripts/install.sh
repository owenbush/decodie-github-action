#!/usr/bin/env bash
# Installs OpenCode and the Decodie skills outside the repository.
set -euo pipefail

OPENCODE_VERSION=2.6.7
# decodie-skill v1.0.0. This is a commit because tags can be moved. Update both to use a newer release.
SKILL_COMMIT=ff908b031ecba7406bcbb29a0e830b88beef9b40

npm install --global --silent --prefix "$RUNNER_TEMP/opencode" "@opencode/cli@$OPENCODE_VERSION"

skill="$RUNNER_TEMP/decodie-skill"
rm -rf "$skill"
git init --quiet "$skill"
git -C "$skill" fetch --quiet --depth 1 https://github.com/owenbush/decodie-skill.git "$SKILL_COMMIT"
git -C "$skill" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
