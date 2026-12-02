#!/bin/bash
# Copies the millix_node runtime (millix-node build, migration scripts and the
# advertisement/bot bundles, but not the Node.js runtime) into <dest-dir>.
# setup_tangled.sh and package_update.sh both use it, so the browser bundle and
# in-app updates ship the same files.
set -e

DEST=$1
if [[ -z "$DEST" ]]; then
    echo "usage: copy_millix_node.sh <dest-dir>"
    exit 1
fi

ROOT=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$DEST"
cp -r "$ROOT"/millix-node/{scripts,package.json} "$DEST"
cp -r "$ROOT"/millix-node/dist/* "$DEST"
cp -r "$ROOT"/tangled-advertisement/lib/tangled-advertisement.js "$DEST"
cp -r "$ROOT"/tangled-bot/lib/tangled-bot.js "$DEST"
