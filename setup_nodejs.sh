#!/bin/bash
# Downloads the Node.js runtime into ./nodejs. The JS builds use it, and it is
# shipped in the browser as millix_node/nodejs. A cached ./nodejs is kept only
# if it is this version and built for <os>-<arch>.
set -e

NODEJS_VERSION="v20.19.5"
NODEJS_DIST=$1

case "$NODEJS_DIST" in
    darwin-x64|darwin-arm64|linux-x64|linux-arm64)
        NODEJS_FILE="node-$NODEJS_VERSION-$NODEJS_DIST.tar.gz"
        NODEJS_BIN="./nodejs/bin/node"
        ;;
    win-x64|win-arm64)
        NODEJS_FILE="node-$NODEJS_VERSION-$NODEJS_DIST.zip"
        NODEJS_BIN="./nodejs/node.exe"
        ;;
    *)
        echo "usage: setup_nodejs.sh <darwin|linux|win>-<x64|arm64>" >&2
        exit 1
        ;;
esac

if [ -d "./nodejs" ]; then
    # process.arch is the binary's own arch, also when it runs under Rosetta.
    CACHED=$("$NODEJS_BIN" -p "process.version + ' ' + (process.platform === 'win32' ? 'win' : process.platform) + '-' + process.arch" 2>/dev/null || true)
    if [ "$CACHED" = "$NODEJS_VERSION $NODEJS_DIST" ]; then
        echo "using cached nodejs $CACHED"
        exit 0
    fi
    echo "replacing cached nodejs (${CACHED:-unknown}) with $NODEJS_VERSION $NODEJS_DIST"
    rm -rf ./nodejs
fi

NODE_URL="https://nodejs.org/dist/$NODEJS_VERSION"
echo "downloading node $NODEJS_VERSION from $NODE_URL/$NODEJS_FILE"
rm -rf "$NODEJS_FILE" "node-$NODEJS_VERSION-$NODEJS_DIST"
curl -fL -o "$NODEJS_FILE" "$NODE_URL/$NODEJS_FILE"

EXPECTED=$(curl -fsSL "$NODE_URL/SHASUMS256.txt" | awk -v f="$NODEJS_FILE" '$2 == f { print $1 }')
if command -v sha256sum > /dev/null; then
    ACTUAL=$(sha256sum "$NODEJS_FILE" | awk '{ print $1 }')
else
    ACTUAL=$(shasum -a 256 "$NODEJS_FILE" | awk '{ print $1 }')
fi
if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
    echo "checksum mismatch for $NODEJS_FILE (expected ${EXPECTED:-none}, got $ACTUAL)" >&2
    rm -f "$NODEJS_FILE"
    exit 1
fi

if [[ "$NODEJS_FILE" == *.zip ]]; then
    unzip -q "$NODEJS_FILE"
else
    tar -xf "$NODEJS_FILE"
fi

mv "node-$NODEJS_VERSION-$NODEJS_DIST" nodejs
rm -f "$NODEJS_FILE"

if [[ "$NODEJS_FILE" != *.zip ]]; then
    chmod +x ./nodejs/bin/node ./nodejs/bin/npm ./nodejs/bin/npx
fi
