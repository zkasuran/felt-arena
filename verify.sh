#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
set -euo pipefail
cd "$(dirname "$0")"
node -e 'if (+process.versions.node.split(".")[0] < 24) throw Error("Node 24 or later is required")'
find api src public scripts test -type f \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -r -n1 node --check
node --throw-deprecation --test
npm run build
npm audit --omit=dev
git diff --check
