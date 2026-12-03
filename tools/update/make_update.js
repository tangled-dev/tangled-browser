#!/usr/bin/env node
'use strict';
/*
 * Builds and signs an in-app update from a staged tree. package_update.sh runs
 * it; see CLAUDE.md "In-app updates".
 *
 *   node make_update.js <stage-dir> <out-dir> --platform <os-arch> --version <v>
 *        --min-browser-version <v> --key <private.pem> [--notes <file>]
 *
 * <stage-dir> holds millix_node/, wallet_ui/ and millix_bar_ui/. Output:
 *   <out-dir>/<platform>/<version>/<path>.gz  every file, gzipped
 *   <out-dir>/<platform>/manifest.json        files with size and sha256 of the uncompressed bytes
 *   <out-dir>/<platform>/manifest.json.sig    base64 Ed25519 signature of manifest.json's bytes
 *
 * Upload <version>/ first, then manifest.json and manifest.json.sig, so clients
 * never see a manifest whose files are missing.
 */
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const zlib   = require('zlib');

const COMPONENTS     = ['millix_node', 'wallet_ui', 'millix_bar_ui'];
const VERSION_REGEX  = /^\d+(\.\d+){1,3}$/;
const PLATFORM_REGEX = /^(win|linux|darwin)-(x64|arm64)$/;
const CONFIG_FILE    = path.join(__dirname, '..', '..', 'millix_node_resources', 'tangled', 'update-config.js');

function fail(message) {
    console.error(`make_update: ${message}`);
    process.exit(1);
}

function parseArgs(argv) {
    const positional = [];
    const options    = {};
    for (let i = 0; i < argv.length; i++) {
        if (argv[i].startsWith('--')) {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith('--')) {
                fail(`missing value for ${argv[i]}`);
            }
            options[argv[i].substring(2)] = value;
            i++;
        }
        else {
            positional.push(argv[i]);
        }
    }
    return {
        positional,
        options
    };
}

// Lists every file under dir as a path relative to base, with "/" separators.
function listFiles(base, dir) {
    let files = [];
    for (const name of fs.readdirSync(dir).sort()) {
        if (name.startsWith('.')) {
            continue;
        }
        const full = path.join(dir, name);
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink()) {
            fail(`symbolic links are not supported: ${full}`);
        }
        if (stat.isDirectory()) {
            files = files.concat(listFiles(base, full));
        }
        else if (stat.isFile()) {
            files.push(path.relative(base, full).split(path.sep).join('/'));
        }
    }
    return files;
}

const MACHO_CPU_TYPES = {
    0x01000007: 'x64',
    0x0100000C: 'arm64'
};
const ELF_MACHINES    = {
    62 : 'x64',
    183: 'arm64'
};
const PE_MACHINES     = {
    0x8664: 'x64',
    0xAA64: 'arm64'
};

// The os and archs a native binary was built for, from its header, or null if
// it is not a 64-bit Mach-O, universal Mach-O, ELF or PE file.
function nativeBinaryPlatform(data) {
    if (data.length >= 8 && data.readUInt32LE(0) === 0xFEEDFACF) {
        return {
            os   : 'darwin',
            archs: [MACHO_CPU_TYPES[data.readUInt32LE(4)]]
        };
    }
    if (data.length >= 8 && (data.readUInt32BE(0) === 0xCAFEBABE || data.readUInt32BE(0) === 0xCAFEBABF)) {
        const entrySize = data.readUInt32BE(0) === 0xCAFEBABE ? 20 : 32;
        const count     = data.readUInt32BE(4);
        const archs     = [];
        for (let i = 0; i < count && 8 + (i + 1) * entrySize <= data.length; i++) {
            archs.push(MACHO_CPU_TYPES[data.readUInt32BE(8 + i * entrySize)]);
        }
        return {
            os: 'darwin',
            archs
        };
    }
    if (data.length >= 20 && data.readUInt32BE(0) === 0x7F454C46) {
        const machine = data[5] === 2 ? data.readUInt16BE(18) : data.readUInt16LE(18);
        return {
            os   : 'linux',
            archs: [ELF_MACHINES[machine]]
        };
    }
    if (data.length >= 0x40 && data.readUInt16LE(0) === 0x5A4D) {
        const peOffset = data.readUInt32LE(0x3C);
        if (peOffset + 6 <= data.length && data.readUInt32BE(peOffset) === 0x50450000) {
            return {
                os   : 'win',
                archs: [PE_MACHINES[data.readUInt16LE(peOffset + 4)]]
            };
        }
    }
    return null;
}

// Native Node modules (sqlite3) must be built for the update's platform: the
// installed Node binary can't load one built for another arch.
function checkNativeModules(stageDir, platform) {
    const [os, arch] = platform.split('-');
    for (const relativePath of listFiles(stageDir, path.join(stageDir, 'millix_node'))) {
        if (!relativePath.endsWith('.node')) {
            continue;
        }
        const built = nativeBinaryPlatform(fs.readFileSync(path.join(stageDir, relativePath)));
        if (!built) {
            fail(`${relativePath} is not a native module for ${platform}`);
        }
        if (built.os !== os || !built.archs.includes(arch)) {
            const archs = built.archs.map(a => a || 'unknown').join('+');
            fail(`${relativePath} is built for ${built.os}-${archs}, not ${platform}; rebuild millix-node for ${platform} (package_update.sh without --skip-build)`);
        }
    }
}

// The key the clients trust, read from the millix-node overlay.
function readConfiguredPublicKey() {
    const text  = fs.readFileSync(CONFIG_FILE, 'utf8');
    const match = /-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/.exec(text);
    if (!match) {
        fail(`no UPDATE_PUBLIC_KEY in ${CONFIG_FILE}; run tools/update/keygen.js and put the public key there`);
    }
    return crypto.createPublicKey(match[0]);
}

const {positional, options} = parseArgs(process.argv.slice(2));
if (positional.length !== 2 || !options.platform || !options.version || !options['min-browser-version'] || !options.key) {
    fail('usage: make_update.js <stage-dir> <out-dir> --platform <os-arch> --version <v> --min-browser-version <v> --key <private.pem> [--notes <file>]');
}

const [stageDir, outDir] = positional;
const platform           = options.platform;
const version            = options.version;
const minBrowserVersion  = options['min-browser-version'];

if (!PLATFORM_REGEX.test(platform)) {
    fail(`invalid platform "${platform}"`);
}
if (!VERSION_REGEX.test(version)) {
    fail(`invalid version "${version}"`);
}
if (!VERSION_REGEX.test(minBrowserVersion)) {
    fail(`invalid min browser version "${minBrowserVersion}"`);
}

const privateKey = crypto.createPrivateKey(fs.readFileSync(options.key));
if (privateKey.asymmetricKeyType !== 'ed25519') {
    fail('the signing key must be an Ed25519 key (see tools/update/keygen.js)');
}
const derivedPublicKey    = crypto.createPublicKey(privateKey).export({type: 'spki', format: 'der'});
const configuredPublicKey = readConfiguredPublicKey().export({type: 'spki', format: 'der'});
if (!derivedPublicKey.equals(configuredPublicKey)) {
    fail(`the signing key does not match UPDATE_PUBLIC_KEY in ${CONFIG_FILE}`);
}

const releaseNotes = options.notes ? fs.readFileSync(options.notes, 'utf8').trim() : '';

if (!fs.existsSync(path.join(stageDir, 'millix_node'))) {
    fail(`missing ${path.join(stageDir, 'millix_node')}`);
}
checkNativeModules(stageDir, platform);

const platformDir = path.join(outDir, platform);
const versionDir  = path.join(platformDir, version);
if (fs.existsSync(versionDir)) {
    fail(`${versionDir} already exists; remove it or bump the version`);
}

const files = [];
for (const component of COMPONENTS) {
    const componentDir = path.join(stageDir, component);
    if (!fs.existsSync(componentDir)) {
        fail(`missing ${componentDir}`);
    }
    for (const relativePath of listFiles(stageDir, componentDir)) {
        const data   = fs.readFileSync(path.join(stageDir, relativePath));
        const target = path.join(versionDir, relativePath + '.gz');
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, zlib.gzipSync(data, {level: 9}));
        files.push({
            path  : relativePath,
            size  : data.length,
            sha256: crypto.createHash('sha256').update(data).digest('hex')
        });
    }
}

const manifest = {
    format             : 1,
    version,
    min_browser_version: minBrowserVersion,
    platform,
    release_notes      : releaseNotes,
    created_at         : new Date().toISOString(),
    files
};

const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
const signature     = crypto.sign(null, manifestBytes, privateKey);
if (!crypto.verify(null, manifestBytes, crypto.createPublicKey(privateKey), signature)) {
    fail('signature self-check failed');
}

fs.writeFileSync(path.join(platformDir, 'manifest.json'), manifestBytes);
fs.writeFileSync(path.join(platformDir, 'manifest.json.sig'), signature.toString('base64') + '\n');

const totalSize = files.reduce((sum, file) => sum + file.size, 0);
console.log(`update ${version} for ${platform}: ${files.length} files, ${(totalSize / 1048576).toFixed(1)} MB uncompressed`);
console.log(`upload ${versionDir} first, then ${path.join(platformDir, 'manifest.json')} and manifest.json.sig`);
