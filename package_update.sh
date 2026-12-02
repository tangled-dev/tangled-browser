#!/bin/bash
# Builds and signs an in-app update for one platform (see CLAUDE.md "In-app updates").
#
#   TANGLED_UPDATE_SIGNING_KEY=<private.pem> TANGLED_UPDATE_MIN_BROWSER_VERSION=<v> \
#   [TANGLED_UPDATE_NOTES=<file>] sh package_update.sh <win|linux|darwin> <x64|arm64> <out-dir> [--skip-build]
#
# The version is NODE_MILLIX_VERSION from millix_node_resources/core/config/environment.js.
# TANGLED_UPDATE_MIN_BROWSER_VERSION is the oldest installed browser build that can
# run this update; raise it whenever C++, patches, chromium_resources, the Node
# runtime or the sqlite3 module changed. --skip-build reuses the existing JS builds.
set -e

OS=$1
ARCH=$2
OUT=$3

if [[ -z "$OS" || -z "$ARCH" || -z "$OUT" ]]; then
    echo "usage: package_update.sh <win|linux|darwin> <x64|arm64> <out-dir> [--skip-build]"
    exit 1
fi
if [[ -z "$TANGLED_UPDATE_SIGNING_KEY" ]]; then
    echo "TANGLED_UPDATE_SIGNING_KEY must point to the Ed25519 private key (tools/update/keygen.js)"
    exit 1
fi
if [[ -z "$TANGLED_UPDATE_MIN_BROWSER_VERSION" ]]; then
    echo "TANGLED_UPDATE_MIN_BROWSER_VERSION must be set (oldest browser build that can run this update)"
    exit 1
fi

cd "$(dirname "$0")"

if [[ "$4" != "--skip-build" ]]; then
    echo "working on tangled advertisement"
    bash setup_tangled_advertisement.sh $OS $ARCH
    echo "working on tangled bot"
    bash setup_tangled_bot.sh $OS $ARCH
    echo "working on millix node"
    bash setup_millix_node.sh $OS $ARCH
    echo "working on millix wallet ui"
    bash setup_millix_wallet_ui.sh $OS
fi

VERSION=$(bash tangled_version.sh)
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

echo "staging update $VERSION for $OS-$ARCH"
bash copy_millix_node.sh "$STAGE/millix_node"
mkdir -p "$STAGE/wallet_ui" "$STAGE/millix_bar_ui"
cp -r millix-wallet-ui/build/* "$STAGE/wallet_ui/"
cp -r tangled-millix-bar-ui/* "$STAGE/millix_bar_ui/"

if [[ "$OS" == "win" ]]; then
    NODE=nodejs/node
else
    NODE=nodejs/bin/node
fi

NOTES=()
if [[ -n "$TANGLED_UPDATE_NOTES" ]]; then
    NOTES=(--notes "$TANGLED_UPDATE_NOTES")
fi

$NODE tools/update/make_update.js "$STAGE" "$OUT" \
    --platform "$OS-$ARCH" \
    --version "$VERSION" \
    --min-browser-version "$TANGLED_UPDATE_MIN_BROWSER_VERSION" \
    --key "$TANGLED_UPDATE_SIGNING_KEY" \
    "${NOTES[@]}"
