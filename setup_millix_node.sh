#!/bin/bash

cd millix-node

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

cp -r ../millix_node_resources/* .

NODEJS_DIST=$1
NODEJS_DIST_UNIX=("darwin" "linux")

rm -rf node_modules

if [[ " ${NODEJS_DIST_UNIX[@]} " =~ " ${NODEJS_DIST} " ]]; then
    ../nodejs/bin/node ../nodejs/bin/npm install --scripts-prepend-node-path --build-from-source --arch=$2 --target_arch=$2 --fallback-to-build
    BABEL_ENV=production ../nodejs/bin/npx webpack --config webpack.prod.config.js
else
    ../nodejs/node ../nodejs/node_modules/npm/bin/npm-cli.js install --scripts-prepend-node-path --build-from-source --arch=$2 --target_arch=$2 --fallback-to-build
    export BABEL_ENV=production && ../nodejs/npx webpack --config webpack.prod.config.js
fi