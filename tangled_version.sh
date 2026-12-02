#!/bin/bash
# Prints the Tangled release version: NODE_MILLIX_VERSION from the millix-node
# overlay, without the "-tangled" suffix (e.g. 1.26.1.0).
ROOT=$(cd "$(dirname "$0")" && pwd)
sed -n "s/.*NODE_MILLIX_VERSION *= *'\([^']*\)'.*/\1/p" "$ROOT/millix_node_resources/core/config/environment.js" | sed 's/-tangled$//'
