#!/usr/bin/env node
'use strict';
/*
 * Generates the Ed25519 key pair that signs in-app update manifests.
 *
 *   nodejs/bin/node tools/update/keygen.js <private-key-out.pem>
 *
 * The private key is written with mode 600 and must never be committed. The
 * public key is printed; put it in millix_node_resources/tangled/update-config.js.
 */
const crypto = require('crypto');
const fs     = require('fs');

const out = process.argv[2];
if (!out) {
    console.error('usage: keygen.js <private-key-out.pem>');
    process.exit(1);
}
if (fs.existsSync(out)) {
    console.error(`${out} already exists, refusing to overwrite it`);
    process.exit(1);
}

const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(out, privateKey.export({
    type  : 'pkcs8',
    format: 'pem'
}), {
    mode: 0o600,
    flag: 'wx'
});

console.log(publicKey.export({
    type  : 'spki',
    format: 'pem'
}).trim());
console.log(`\nprivate key written to ${out}`);
console.log('put the public key above in millix_node_resources/tangled/update-config.js (UPDATE_PUBLIC_KEY)');
