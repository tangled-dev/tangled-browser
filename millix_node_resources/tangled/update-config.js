// In-app update settings. See CLAUDE.md "In-app updates".

// Where signed updates are published: <base>/<os>-<arch>/manifest.json(.sig)
// and <base>/<os>-<arch>/<version>/<path>.gz. TANGLED_UPDATE_URL overrides it
// for testing; plain http is only accepted for localhost.
export const UPDATE_BASE_URL = process.env.TANGLED_UPDATE_URL || 'https://tangled.com/browser/download/update';

// Ed25519 public key that update manifests must be signed with. Generate the
// pair with tools/update/keygen.js and paste the PEM here. While it is empty,
// in-app updates are disabled.
export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAVo8PGNGLC/OF9pJk7UjVd9UAmkYVuuG0zN8QOTpCoxI=
-----END PUBLIC KEY-----`;
