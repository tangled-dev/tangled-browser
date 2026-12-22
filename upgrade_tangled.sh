#!/bin/bash
# Kept POSIX: the documented invocation is `sh upgrade_tangled.sh`, which is
# dash on Linux.

usage() {
    echo "usage: sh upgrade_tangled.sh <chromium-tag> <win|linux|darwin> <x64|arm64> <build-dir> <full-upgrade:true|false> [skip-browser-build:true|false]" >&2
    echo "  e.g. sh upgrade_tangled.sh 110.0.5481.38 linux x64 out/Default true" >&2
    echo "  skip-browser-build (default false) skips setup_tangled.sh: the rebrand, patches and Chromium build" >&2
    exit 1
}

if [ $# -lt 5 ] || [ $# -gt 6 ]; then
    echo "expected 5 or 6 arguments, got $#" >&2
    usage
fi

CHROMIUM_TAG=$1
OS=$2
ARCH=$3
BUILD_DIR=$4
FULL_UPGRADE=$5
SKIP_BROWSER_BUILD=${6:-false}

case "$OS" in
    win|linux|darwin) ;;
    *) echo "invalid os '$OS'" >&2; usage ;;
esac

case "$ARCH" in
    x64|arm64) ;;
    *) echo "invalid arch '$ARCH'" >&2; usage ;;
esac

if [ -z "$BUILD_DIR" ]; then
    echo "missing build dir" >&2
    usage
fi

case "$FULL_UPGRADE" in
    true|false) ;;
    *) echo "invalid full-upgrade '$FULL_UPGRADE' (expected true or false)" >&2; usage ;;
esac

case "$SKIP_BROWSER_BUILD" in
    true|false) ;;
    *) echo "invalid skip-browser-build '$SKIP_BROWSER_BUILD' (expected true or false)" >&2; usage ;;
esac

# The tag is only used by a full upgrade.
if [ "$FULL_UPGRADE" = "true" ] && [ -z "$CHROMIUM_TAG" ]; then
    echo "missing chromium tag" >&2
    usage
fi

if [ "$FULL_UPGRADE" = "true" ]; then
    echo "remove applied patch log"
    rm -rf applied_patches.log

    echo "working on chromium"
    bash setup_chromium.sh "$CHROMIUM_TAG"
fi

echo "working on nodejs"
bash setup_nodejs.sh "$OS-$ARCH" || exit 1

echo "working on tangled advertisement"
bash setup_tangled_advertisement.sh "$OS" "$ARCH"

echo "working on tangled bot"
bash setup_tangled_bot.sh "$OS" "$ARCH"

echo "working on millix node"
bash setup_millix_node.sh "$OS" "$ARCH"

echo "working on millix wallet ui"
bash setup_millix_wallet_ui.sh "$OS"

echo "working on tangled update package"
bash setup_tangled_update.sh "$OS" "$ARCH" || exit 1

if [ "$SKIP_BROWSER_BUILD" = "true" ]; then
    echo "skip-browser-build=true, skipping setup_tangled.sh"
    exit 0
fi

echo "working on tangled"
bash setup_tangled.sh "$OS" "$ARCH" "$BUILD_DIR" "$FULL_UPGRADE"
