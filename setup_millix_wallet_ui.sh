#!/bin/bash

cd millix-wallet-ui

# Put the bundled Node first on PATH. npm and npx don't add it, so whatever they
# start as `node` (node-gyp, webpack, react-app-rewired) would run the system Node.
NODEJS_DIR=$(cd ../nodejs && pwd)
export PATH="$NODEJS_DIR/bin:$NODEJS_DIR:$PATH"
# Build native addons against the headers in the bundled Node (linux, macOS).
# Otherwise each node-gyp downloads them into a shared cache, and npm runs the
# addons' install scripts in parallel: one can read a header another is still
# extracting ("common.gypi ... unexpected EOF"). The Windows zip has no
# headers, so there the install scripts run one at a time instead.
if [ -f "$NODEJS_DIR/include/node/common.gypi" ]; then
    export npm_config_nodedir="$NODEJS_DIR"
else
    export npm_config_foreground_scripts=true
fi

# Tangled overlay: new or replacement files are copied over the submodule,
# then patches/ (diffs mirroring the submodule's tree) are applied to it.
for entry in ../millix_wallet_ui_resources/*; do
  if [ "$(basename "$entry")" != "patches" ]; then
    cp -r "$entry" .
  fi
done

# The submodule is not reset between builds, so a patch that already applied
# (its reverse applies cleanly) is skipped. Any other failure stops the build.
while IFS= read -r wallet_patch; do
  echo "applying wallet ui patch $wallet_patch"
  if git apply --check -R "$wallet_patch" 2>/dev/null; then
    echo "patch already applied"
    continue
  fi
  if ! git apply -v "$wallet_patch"; then
    echo "git apply failed: $wallet_patch"
    exit 1
  fi
done < <(LC_ALL=C find ../millix_wallet_ui_resources/patches -type f -name "*.patch" | sort)

NODEJS_DIST=$1
NODEJS_DIST_UNIX=("darwin" "linux")

if [[ " ${NODEJS_DIST_UNIX[@]} " =~ " ${NODEJS_DIST} " ]]; then
  ../nodejs/bin/node ../nodejs/bin/npm install --scripts-prepend-node-path
  CI=false NODE_OPTIONS=--openssl-legacy-provider ../nodejs/bin/npx react-app-rewired build
else
  ../nodejs/node ../nodejs/node_modules/npm/bin/npm-cli.js install --scripts-prepend-node-path
  export CI=false NODE_OPTIONS=--openssl-legacy-provider && ../nodejs/npx react-app-rewired build
fi
