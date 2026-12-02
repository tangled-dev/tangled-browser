#!/bin/bash
# Signs the in-app update package for the version being built (see CLAUDE.md
# "In-app updates"). upgrade_tangled.sh calls it after the JS builds, which it
# reuses (package_update.sh --skip-build).
#
#   bash setup_tangled_update.sh <win|linux|darwin> <x64|arm64>
#
# Per release version <v> (tangled_version.sh), these must exist:
#   builds/minimum_version/<v>.txt  oldest installed release that can run the update
#   builds/release_notes/<v>.txt    notes shown in the wallet's update modal (may be empty)
# The signing key is ~/.tangled/update-signing-key.pem, or TANGLED_UPDATE_SIGNING_KEY.
# Set TANGLED_SKIP_UPDATE_PACKAGE=true to skip packaging, e.g. on machines
# without the key.
#
# Output: builds/update/<os>-<arch>/{manifest.json,manifest.json.sig,<v>/}. Upload
# <v>/ first, then the manifest and its signature, to
# https://tangled.com/browser/download/update/<os>-<arch>/.
set -e

OS=$1
ARCH=$2

if [[ -z "$OS" || -z "$ARCH" ]]; then
    echo "usage: setup_tangled_update.sh <win|linux|darwin> <x64|arm64>"
    exit 1
fi

if [[ "$TANGLED_SKIP_UPDATE_PACKAGE" == "true" ]]; then
    echo "TANGLED_SKIP_UPDATE_PACKAGE=true, skipping the in-app update package"
    exit 0
fi

cd "$(dirname "$0")"

VERSION=$(bash tangled_version.sh)
if [[ -z "$VERSION" ]]; then
    echo "could not read the release version (tangled_version.sh)"
    exit 1
fi

KEY=${TANGLED_UPDATE_SIGNING_KEY:-$HOME/.tangled/update-signing-key.pem}
MIN_VERSION_FILE=builds/minimum_version/$VERSION.txt
NOTES_FILE=builds/release_notes/$VERSION.txt
OUT=builds/update

missing=0
for required in "$KEY" "$MIN_VERSION_FILE" "$NOTES_FILE"; do
    if [[ ! -f "$required" ]]; then
        echo "missing $required"
        missing=1
    fi
done
if [[ $missing -ne 0 ]]; then
    echo "cannot package the in-app update for $VERSION (set TANGLED_SKIP_UPDATE_PACKAGE=true to skip it)"
    exit 1
fi

MIN_VERSION=$(tr -d '[:space:]' < "$MIN_VERSION_FILE")

# make_update.js refuses to overwrite a version; a rebuild of the same version
# replaces it.
rm -rf "$OUT/$OS-$ARCH/$VERSION"

echo "packaging in-app update $VERSION for $OS-$ARCH (minimum browser version $MIN_VERSION)"
TANGLED_UPDATE_SIGNING_KEY="$KEY" \
TANGLED_UPDATE_MIN_BROWSER_VERSION="$MIN_VERSION" \
TANGLED_UPDATE_NOTES="$NOTES_FILE" \
    bash package_update.sh "$OS" "$ARCH" "$OUT" --skip-build
