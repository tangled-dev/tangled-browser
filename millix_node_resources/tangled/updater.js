// In-app updates for the Tangled JS components (millix-node, tangled-advertisement,
// tangled-bot, the wallet UI and the millix bar). See CLAUDE.md "In-app updates".
//
// The updater downloads a signed release into ~/millix-tangled/update and points
// current.json at it. On the next start the browser
// (content/browser/millix/millix_bundle.cc) runs the node from that folder and
// serves the wallet and bar UIs from it. The browser increments
// current.json.attempts on every launch of an update; confirmHealthy() resets it.
import config from '../core/config/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import os from 'os';
import path from 'path';
import stream from 'stream';
import util from 'util';
import zlib from 'zlib';
import {UPDATE_BASE_URL, UPDATE_PUBLIC_KEY} from './update-config';

// Must match kMillixUpdateDir in content/browser/millix/millix_bundle.cc.
const UPDATE_ROOT       = path.join(os.homedir(), 'millix-tangled', 'update');
const CURRENT_FILE      = path.join(UPDATE_ROOT, 'current.json');
const VERSIONS_DIR      = path.join(UPDATE_ROOT, 'versions');
const STAGING_DIR       = path.join(UPDATE_ROOT, 'staging');
const COMPONENTS        = [
    'millix_node',
    'wallet_ui',
    'millix_bar_ui'
];
// The browser checks these exist before it uses an update.
const REQUIRED_FILES    = [
    'millix_node/index.dist.js',
    'wallet_ui/index.html',
    'millix_bar_ui/millix_bar.html'
];
const VERSION_REGEX     = /^\d+(\.\d+){1,3}$/;
const SHA256_REGEX      = /^[0-9a-f]{64}$/;
const CHECK_CACHE_TIME  = 60 * 60 * 1000;
const MAX_MANIFEST_SIZE = 4 * 1024 * 1024;
const MAX_REDIRECTS     = 3;
const REQUEST_TIMEOUT   = 60 * 1000;

const pipeline = util.promisify(stream.pipeline);

function normalizeVersion(version) {
    if (typeof version !== 'string') {
        return null;
    }
    version = version.replace(/-tangled$/, '');
    return VERSION_REGEX.test(version) ? version : null;
}

// Cloudflare in front of tangled.com answers 403 to requests without a User-Agent.
const USER_AGENT = `Tangled/${normalizeVersion(config.NODE_MILLIX_VERSION) || 'unknown'} (${process.platform}-${process.arch})`;

// Compares dotted versions numerically; missing parts count as 0.
function compareVersions(a, b) {
    const partsA = a.split('.').map(Number);
    const partsB = b.split('.').map(Number);
    for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
        const diff = (partsA[i] || 0) - (partsB[i] || 0);
        if (diff !== 0) {
            return diff;
        }
    }
    return 0;
}

// A manifest path must stay inside one of the component folders.
function isSafePath(filePath) {
    if (typeof filePath !== 'string' || filePath.length === 0 || filePath.length > 512) {
        return false;
    }
    const parts = filePath.split('/');
    return parts.length > 1 && COMPONENTS.includes(parts[0]) &&
           parts.every(part => part !== '' && part !== '.' && part !== '..' && !/[\\:*?"<>|\0]/.test(part));
}

function isLocalhost(hostname) {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

// Resolves with the response stream of a 200 response, following redirects.
function get(url, redirects = 0) {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        let client;
        if (parsed.protocol === 'https:') {
            client = https;
        }
        else if (parsed.protocol === 'http:' && isLocalhost(parsed.hostname)) {
            client = http;
        }
        else {
            return reject(new Error(`unsupported update url ${url}`));
        }

        const request = client.get(parsed, {
            timeout: REQUEST_TIMEOUT,
            headers: {'User-Agent': USER_AGENT}
        }, response => {
            if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
                response.resume();
                if (redirects >= MAX_REDIRECTS) {
                    return reject(new Error(`too many redirects for ${url}`));
                }
                return resolve(get(new URL(response.headers.location, url).toString(), redirects + 1));
            }
            if (response.statusCode !== 200) {
                response.resume();
                return reject(new Error(`http ${response.statusCode} for ${url}`));
            }
            resolve(response);
        });
        request.on('timeout', () => request.destroy(new Error(`timeout for ${url}`)));
        request.on('error', reject);
    });
}

function getBuffer(url, maxSize) {
    return get(url).then(response => new Promise((resolve, reject) => {
        const chunks = [];
        let size     = 0;
        response.on('data', chunk => {
            size += chunk.length;
            if (size > maxSize) {
                response.destroy(new Error(`${url} is larger than ${maxSize} bytes`));
                return;
            }
            chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
        response.on('aborted', () => reject(new Error(`download of ${url} aborted`)));
    }));
}

function readJSON(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    catch (e) {
        return null;
    }
}

// Writes next to the target and renames, so readers never see a partial file.
function writeJSONAtomically(file, data) {
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(data, null, 2));
    fs.renameSync(temp, file);
}

function removeDir(dir) {
    return fs.promises.rm(dir, {
        recursive: true,
        force    : true
    }).catch(e => console.log(`[tangled-update] could not remove ${dir}: ${e.message}`));
}

class Updater {
    constructor() {
        this.state           = 'disabled';
        this.error           = null;
        this.manifest        = null;
        this.downloadedBytes = 0;
        this.totalBytes      = 0;
        this.lastCheck       = 0;
        this.checkPromise    = null;
        this.runningVersion  = normalizeVersion(config.NODE_MILLIX_VERSION);
        this.browserVersion  = null;
        this.platform        = null;
        this.publicKey       = null;
    }

    // bundleDir is the millix_node folder inside the installed browser; the
    // browser passes it as --tangled-bundle-dir.
    initialize({bundleDir}) {
        const bundle = bundleDir ? readJSON(path.join(bundleDir, 'tangled_bundle.json')) : null;
        this.browserVersion = bundle && normalizeVersion(bundle.version);
        this.platform       = (bundle && bundle.platform) || `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;

        if (!this.browserVersion || !this.runningVersion) {
            console.log('[tangled-update] disabled: browser bundle version unknown');
            return;
        }
        if (!UPDATE_PUBLIC_KEY.trim()) {
            console.log('[tangled-update] disabled: no update public key configured');
            return;
        }
        try {
            this.publicKey = crypto.createPublicKey(UPDATE_PUBLIC_KEY);
        }
        catch (e) {
            console.error('[tangled-update] disabled: invalid update public key', e.message);
            return;
        }

        this.state = 'idle';
        this._removeStaleFiles().catch(e => console.log('[tangled-update] cleanup failed', e.message));
    }

    getStatus() {
        return {
            state           : this.state,
            current_version : this.runningVersion,
            browser_version : this.browserVersion,
            version         : this.manifest ? this.manifest.version : null,
            release_notes   : this.manifest ? this.manifest.release_notes : null,
            total_bytes     : this.totalBytes,
            downloaded_bytes: this.downloadedBytes,
            error           : this.error
        };
    }

    // Called once the node started; resets the browser's failed-launch counter.
    confirmHealthy() {
        const current = readJSON(CURRENT_FILE);
        if (!current || !current.path || current.version !== this.runningVersion) {
            return;
        }
        if (path.resolve(process.cwd()) !== path.resolve(UPDATE_ROOT, current.path, 'millix_node')) {
            return;
        }
        if (current.attempts !== 0) {
            current.attempts = 0;
            try {
                writeJSONAtomically(CURRENT_FILE, current);
            }
            catch (e) {
                console.error('[tangled-update] could not confirm healthy start', e.message);
            }
        }
    }

    check(force = false) {
        if (this.state === 'disabled' || this.state === 'downloading') {
            return Promise.resolve(this.getStatus());
        }
        if (this.checkPromise) {
            return this.checkPromise;
        }
        if (!force && this.state !== 'idle' && this.state !== 'error' && Date.now() - this.lastCheck < CHECK_CACHE_TIME) {
            return Promise.resolve(this.getStatus());
        }

        this.checkPromise = this._fetchManifest()
                                .then(manifest => {
                                    this.manifest   = manifest;
                                    this.state      = this._stateFor(manifest);
                                    this.error      = null;
                                    this.lastCheck  = Date.now();
                                    this.totalBytes = manifest.files.reduce((total, file) => total + file.size, 0);
                                })
                                .catch(e => {
                                    console.log('[tangled-update] check failed', e.message);
                                    this.state = 'error';
                                    this.error = e.message;
                                })
                                .then(() => {
                                    this.checkPromise = null;
                                    return this.getStatus();
                                });
        return this.checkPromise;
    }

    // Checks again, then starts downloading in the background if an update is
    // available. Poll getStatus() for progress.
    start() {
        if (this.state === 'downloading') {
            return Promise.resolve(this.getStatus());
        }
        return this.check(true).then(() => {
            if (this.state !== 'available') {
                return this.getStatus();
            }
            const manifest       = this.manifest;
            this.state           = 'downloading';
            this.error           = null;
            this.downloadedBytes = 0;
            this.totalBytes      = manifest.files.reduce((total, file) => total + file.size, 0);
            this._download(manifest)
                .then(() => {
                    this.state = 'ready';
                    console.log(`[tangled-update] ${manifest.version} is ready`);
                })
                .catch(e => {
                    console.error('[tangled-update] download failed', e.message);
                    this.state = 'error';
                    this.error = e.message;
                });
            return this.getStatus();
        });
    }

    _platformURL() {
        return `${UPDATE_BASE_URL.replace(/\/+$/, '')}/${this.platform}`;
    }

    _fetchManifest() {
        const base = this._platformURL();
        const t    = Date.now();
        return Promise.all([
            getBuffer(`${base}/manifest.json?t=${t}`, MAX_MANIFEST_SIZE),
            getBuffer(`${base}/manifest.json.sig?t=${t}`, 1024)
        ]).then(([manifestBytes, signature]) => {
            const signatureBytes = Buffer.from(signature.toString('utf8').trim(), 'base64');
            if (!crypto.verify(null, manifestBytes, this.publicKey, signatureBytes)) {
                throw new Error('invalid update manifest signature');
            }
            return this._validateManifest(JSON.parse(manifestBytes.toString('utf8')), manifestBytes, signature);
        });
    }

    _validateManifest(manifest, manifestBytes, signature) {
        if (!manifest || manifest.format !== 1) {
            throw new Error('unsupported update manifest format');
        }
        if (!normalizeVersion(manifest.version) || manifest.version !== normalizeVersion(manifest.version) || !normalizeVersion(manifest.min_browser_version)) {
            throw new Error('invalid version in update manifest');
        }
        if (manifest.platform !== this.platform) {
            throw new Error(`update manifest is for ${manifest.platform}, not ${this.platform}`);
        }
        if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
            throw new Error('update manifest has no files');
        }
        const seen = new Set();
        for (const file of manifest.files) {
            if (!file || !isSafePath(file.path) || seen.has(file.path.toLowerCase()) ||
                !Number.isSafeInteger(file.size) || file.size < 0 || !SHA256_REGEX.test(file.sha256)) {
                throw new Error(`invalid file entry in update manifest: ${file && file.path}`);
            }
            seen.add(file.path.toLowerCase());
        }
        for (const required of REQUIRED_FILES) {
            if (!seen.has(required)) {
                throw new Error(`update manifest is missing ${required}`);
            }
        }
        return {
            version            : manifest.version,
            min_browser_version: normalizeVersion(manifest.min_browser_version),
            release_notes      : typeof manifest.release_notes === 'string' ? manifest.release_notes : '',
            files              : manifest.files,
            manifestBytes,
            signature
        };
    }

    _stateFor(manifest) {
        if (compareVersions(manifest.version, this.runningVersion) <= 0) {
            return 'up_to_date';
        }
        if (compareVersions(manifest.min_browser_version, this.browserVersion) > 0) {
            return 'requires_installer';
        }
        const current = readJSON(CURRENT_FILE);
        if (current && current.version === manifest.version) {
            if (current.failed) {
                // The browser gave up on this version after repeated failed starts.
                return 'up_to_date';
            }
            if (fs.existsSync(path.join(VERSIONS_DIR, manifest.version, 'millix_node', 'index.dist.js'))) {
                return 'ready';
            }
        }
        return 'available';
    }

    async _download(manifest) {
        const stagingDir = path.join(STAGING_DIR, manifest.version);
        const versionDir = path.join(VERSIONS_DIR, manifest.version);
        const baseURL    = `${this._platformURL()}/${manifest.version}`;
        await removeDir(stagingDir);
        try {
            for (const file of manifest.files) {
                const url = `${baseURL}/${file.path.split('/').map(encodeURIComponent).join('/')}.gz`;
                await this._downloadFile(url, path.join(stagingDir, ...file.path.split('/')), file);
            }
            fs.writeFileSync(path.join(stagingDir, 'manifest.json'), manifest.manifestBytes);
            fs.writeFileSync(path.join(stagingDir, 'manifest.json.sig'), manifest.signature);

            await removeDir(versionDir);
            await fs.promises.mkdir(VERSIONS_DIR, {recursive: true});
            await fs.promises.rename(stagingDir, versionDir);
        }
        catch (e) {
            await removeDir(stagingDir);
            throw e;
        }

        writeJSONAtomically(CURRENT_FILE, {
            version            : manifest.version,
            path               : `versions/${manifest.version}`,
            min_browser_version: manifest.min_browser_version,
            attempts           : 0,
            failed             : false
        });
    }

    // Streams url through gunzip into target, checking size and sha256 of the
    // uncompressed bytes.
    async _downloadFile(url, target, file) {
        await fs.promises.mkdir(path.dirname(target), {recursive: true});
        const response = await get(url);
        const hash     = crypto.createHash('sha256');
        let size       = 0;
        const updater  = this;
        const verifier = new stream.Transform({
            transform(chunk, encoding, callback) {
                size += chunk.length;
                if (size > file.size) {
                    return callback(new Error(`${file.path} is larger than expected`));
                }
                hash.update(chunk);
                updater.downloadedBytes += chunk.length;
                callback(null, chunk);
            }
        });
        await pipeline(response, zlib.createGunzip(), verifier, fs.createWriteStream(target));
        if (size !== file.size || hash.digest('hex') !== file.sha256) {
            throw new Error(`checksum mismatch for ${file.path}`);
        }
    }

    // Removes interrupted downloads and versions that are no longer used: not
    // the running one, and not the one current.json points to unless the
    // installed browser is already newer or the browser marked it failed.
    async _removeStaleFiles() {
        await removeDir(STAGING_DIR);

        const current       = readJSON(CURRENT_FILE);
        const currentUsable = current && normalizeVersion(current.version) && !current.failed &&
                              compareVersions(current.version, this.browserVersion) > 0;
        if (current && !currentUsable && !current.failed) {
            // Superseded by a newer browser install.
            fs.promises.unlink(CURRENT_FILE).catch(() => {
            });
        }

        let versions;
        try {
            versions = await fs.promises.readdir(VERSIONS_DIR);
        }
        catch (e) {
            return;
        }
        const runningDir = path.resolve(process.cwd());
        for (const version of versions) {
            const versionDir = path.resolve(VERSIONS_DIR, version);
            const isRunning  = runningDir === versionDir || runningDir.startsWith(versionDir + path.sep);
            if (isRunning || (currentUsable && version === current.version)) {
                continue;
            }
            await removeDir(versionDir);
        }
    }
}


export default new Updater();
