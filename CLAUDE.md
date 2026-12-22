# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

Tangled is a rebranded Chromium fork that bundles a [millix](https://github.com/millix/millix-node) crypto node and wallet UI. This repo does **not** contain Chromium itself. It holds the overlay that turns a stock Chromium checkout into Tangled:

- `patches/`: `git apply` diffs, mirroring Chromium's source tree (`patches/chrome/browser/...` patches `src/chrome/browser/...`).
- `chromium_resources/`: whole new or replacement files copied over `src/` (branding icons, the millix WebUI C++ controllers in `chrome/browser/ui/webui/millix/`, the millix bar view, the custom new-tab page).
- `millix_node_resources/` and `millix_wallet_ui_resources/`: files copied over the matching submodules before they are built (Tangled-specific `index.js`, environment/config, the wallet's update modal). `millix_wallet_ui_resources/patches/` also holds `git apply` diffs against `millix-wallet-ui`. Tangled-only wallet changes go there, not into the submodule, which is shared with the plain millix client.
- Git submodules (JS projects): `millix-node`, `millix-wallet-ui` (React), `tangled-millix-bar-ui` (static HTML/JS for the toolbar bar), `tangled-advertisement`, `tangled-bot`. Most commits here just bump a submodule pointer.

`src/` (the Chromium checkout, managed by `gclient` through `.gclient`), `nodejs/`, `.cipd/` and `applied_patches.log` are gitignored.

## Build

```sh
git submodule init && git submodule update
fetch --nohooks --no-history chromium     # once; creates src/ (needs depot_tools)
sh upgrade_tangled.sh <chromium-tag> <win|linux|darwin> <x64|arm64> <build-dir> <full-upgrade:true|false> [skip-browser-build:true|false]
# e.g. sh upgrade_tangled.sh 110.0.5481.38 linux x64 out/Default true
```

`upgrade_tangled.sh` runs these steps in order. Each `setup_*.sh` can also be run alone from the repo root:

1. Only when `full-upgrade=true`: delete `applied_patches.log`, then run `setup_chromium.sh <tag>`. **This runs `git reset --hard` and `git clean -fd` in `src/`**, checks out the tag and runs `gclient sync -D -f`.
2. `setup_nodejs.sh <os>-<arch>` downloads Node v20.19.5 into `nodejs/` and checks it against nodejs.org's `SHASUMS256.txt`. A cached `nodejs/` is kept only if it is that version and built for `<os>-<arch>`. Otherwise it is replaced, so building another arch in the same checkout swaps it.
3. `setup_tangled_advertisement.sh` and `setup_tangled_bot.sh` run `npm install` and `npm run build`. The output is `lib/*.js`.
4. `setup_millix_node.sh` copies the overlay, runs `npm install` and a webpack prod build into `dist/`.
5. `setup_millix_wallet_ui.sh` copies the overlay (everything but `patches/`), applies `millix_wallet_ui_resources/patches/**/*.patch` and runs `react-app-rewired build` into `build/`. The submodule isn't reset, so a patch that is already applied is skipped; any other patch failure stops the script.
6. `setup_tangled_update.sh <os> <arch>` signs the in-app update package from those JS builds into `builds/update/<os>-<arch>/` (see "In-app updates"). It needs the signing key and the release's `builds/minimum_version/<v>.txt` and `builds/release_notes/<v>.txt`. If any of them is missing, `upgrade_tangled.sh` stops here, before the Chromium build. Set `TANGLED_SKIP_UPDATE_PACKAGE=true` to skip this step, for example on a machine without the key.
7. `setup_tangled.sh <os> <arch> <build-dir> <full>` builds the browser. Pass `true` as `upgrade_tangled.sh`'s optional 6th argument (`skip-browser-build`, default `false`) to skip this step, for example to build only the JS and the in-app update package. `<build-dir>` is still required then, and `full-upgrade=true` still runs step 1. The step does the following inside `src/`:
   - Only when `full=true`: a global regex rebrand using the `replace-in-file` npm package and `replace_in_file.template`. It changes `chrome://` to `tangled://`, the `"chrome"` URL scheme to `"tangled"`, and "Chromium" to "Tangled" in `.grd`/`.grdp`/`.xtb` strings, plus a few `sed` edits.
   - Applies every `patches/**/*.patch`, checking each one against `src/` itself:
     - If the current version is already in `src/` (`git apply --check -R` succeeds), it is skipped.
     - If `src/` has an earlier committed version, because the patch was edited since the last build, that version is reverted before the current one is applied. The script looks for it in the patch's git history.
     - If a patch matches neither but is listed in `applied_patches.log` (the file was edited by hand after patching), the script prints a `WARNING:` and leaves the file alone. The log only records which patches were applied to this tree.
     - Any other patch that fails stops the script.
   - Copies `chromium_resources/*`, the millix bar UI and the wallet UI build into `src/`.
   - Runs `gn gen` (release, ccache, proprietary codecs, widevine, no field trial testing config) and stops if it fails. Then it copies the millix node bundle, the bot and advertisement bundles (`copy_millix_node.sh`), and the Node runtime into `src/millix_node/`. It also writes `src/millix_node/tangled_bundle.json` with the installed version (`tangled_version.sh`), which in-app updates are compared against.
   - Runs `autoninja -C <build-dir> chrome`, plus `installer` (linux) or `mini_installer` (win). On macOS it copies `millix_node` into `Tangled.app/Contents/Resources/`.

To limit the number of parallel compile jobs, set `TANGLED_BUILD_JOBS`, for example `TANGLED_BUILD_JOBS=4 sh upgrade_tangled.sh …`. It is passed to `autoninja` as `-j`. On an 8 GB machine, autoninja's default of 8 jobs fills swap and stalls the build.

All JS builds use the bundled `nodejs/` binary, not the system Node. npm and npx start `node` from `PATH` (node-gyp, webpack, every `#!/usr/bin/env node` script), so the four JS `setup_*.sh` scripts put `nodejs/` first on `PATH`. They also point node-gyp at the headers in `nodejs/include/node` (`npm_config_nodedir`), because npm runs the native addons' install scripts in parallel and node-gyps downloading headers into the same cache race (`common.gypi ... unexpected EOF`). The Windows zip has no headers, so there the scripts set `npm_config_foreground_scripts=true` instead, which runs them one at a time. On Windows, Node 20.12.2+ also refuses to spawn a `.cmd` file without a shell, which node-gyp-build before 4.8.1 does (`spawn EINVAL` in `node-gyp-build/bin.js`), so the JS projects' lockfiles must keep node-gyp-build at 4.8.1 or later. The wallet UI (react-scripts 4, webpack 4) needs `NODE_OPTIONS=--openssl-legacy-provider` on Node 17+, which `setup_millix_wallet_ui.sh` sets. There are no tests or linters in this repo (`npm test` is a stub). `tangled.iss` is an Inno Setup script for an alternative Windows installer.

## Runtime architecture

- **Node process launch**: `patches/content/browser/browser_main_loop.cc.patch` adds `BrowserMainLoop::CreateMillixNode()` as a startup task. It launches `millix_node/nodejs/bin/node index.dist.js --pid-file ./millix-node.pid --tangled-bundle-dir <installed millix_node>`, and the matching shutdown code kills it. The working directory is the installed `millix_node` next to the executable (`../Resources/millix_node` on macOS), or an in-app update's `millix_node` (see "In-app updates").
- **Child processes**: `millix_node_resources/index.js` (the Tangled entry point for millix-node) spawns `tangled-advertisement.js` and `tangled-bot.js` as child Node processes.
- **Browser UI**:
  - `chromium_resources/chrome/browser/ui/views/millix/millix_bar_view.*` adds a bar to the browser window. The `browser_view*` and `browser_view_layout*` patches wire it in, and it hosts `tangled://millix-bar` (from `tangled-millix-bar-ui`).
  - `tangled://millix` hosts the wallet (`millix-wallet-ui` build, copied to `chrome/browser/resources/millix/app/`).
  - `chrome-untrusted://millix` and `chrome-untrusted://millix-ws` are untrusted WebUIs for the app and the websocket bridge.
  - The URL constants are in the `webui_url_constants.*` patches. Registration is done by the `chrome_web_ui_controller_factory.cc` and `chrome_untrusted_web_ui_configs_desktop.cc` patches.
- **Other patches**: these cover branding and installer metadata, the user agent, extension permission tweaks, disabled update/crash/cleaner pieces, and the polymer tooling changes needed for the custom resources.

## In-app updates

The wallet can update millix-node, tangled-advertisement, tangled-bot, the wallet UI and the millix bar without a new installer. Changes to Chromium, the Chromium `patches/`, the `chromium_resources/` C++, the Node runtime or the sqlite3 module still need a full release.

- **Download:** `millix_node_resources/tangled/updater.js` fetches `<UPDATE_BASE_URL>/<os>-<arch>/manifest.json` and `manifest.json.sig` (`tangled/update-config.js`). It checks the Ed25519 signature against `UPDATE_PUBLIC_KEY`, downloads every file as `<version>/<path>.gz`, checks its size and SHA-256, and stages it in `~/millix-tangled/update/versions/<version>/{millix_node,wallet_ui,millix_bar_ui}`. Then it atomically rewrites `~/millix-tangled/update/current.json` to point at it. While `UPDATE_PUBLIC_KEY` is empty, updates are disabled. Every request sends a `Tangled/<version> (<platform>)` User-Agent, because Cloudflare in front of tangled.com answers 403 to requests without one.
- **UI:** the wallet's update modal is an overlay file, `millix_wallet_ui_resources/src/js/components/tangled/update-modal.jsx`. The overlay patches mount it in `app-container.jsx` and make the sidebar's "new version" badge open it (`showTangledUpdate()`). The modal calls the `get_tangled_update` and `start_tangled_update` endpoints. Those are overlay files in `millix_node_resources/api/`, added to the endpoint list in `millix_node_resources/index.js`. When the update is staged, the modal posts `tangled_restart_browser`, `millix_app.js` sends `restartBrowser`, and the browser calls `chrome::AttemptRestart()`, which reopens the tabs. The millix bar's "new version" link opens the wallet with `?tangled_update=1`.
- **Loading:** `chromium_resources/content/browser/millix/millix_bundle.cc` decides once per session, in `BrowserMainLoop::CreateStartupTasks`, where blocking IO is still allowed and a second launch has already been handed to the running browser. It uses the update only if all of these hold:
  - `current.json` is valid and not `failed`.
  - The update's version is greater than `tangled_bundle.json`'s.
  - Its `min_browser_version` is not greater than that.
  - Its entry files exist.
  When it does, the node runs from the update's `millix_node/` (still with the installed Node binary), and `chrome/browser/ui/webui/millix/millix_update_source.cc` serves the wallet and bar files from the update folder through `WebUIDataSource::SetRequestFilter`. Anything not in the update (`strings.js`, the mp3s) still comes from the `.pak`.
- **Fallback:** each launch of an update increments `attempts` in `current.json`. The node resets it to 0 once its API server listens. After 3 launches in a row without that, the browser sets `failed` and uses the installed files, and that version is not offered again. Installing a full release with a higher version makes the installed files win, and the node deletes the stale update folders. A rollback doesn't undo database migrations, so keep migrations readable by the previous release, or ship them as a full release.
- **Releasing:**
  1. Once: `nodejs/bin/node tools/update/keygen.js <key.pem>`. Put the printed public key in `update-config.js` and keep the private key out of the repo. The first release with the key must be a full installer.
  2. Bump `NODE_MILLIX_VERSION`. Add `builds/minimum_version/<v>.txt` (the minimum browser version, e.g. `1.26.1.1`) and `builds/release_notes/<v>.txt`. `upgrade_tangled.sh` then packages the update for its os/arch through `setup_tangled_update.sh`. It signs with `~/.tangled/update-signing-key.pem` (override with `TANGLED_UPDATE_SIGNING_KEY`) and writes to `builds/update/` (gitignored). `sqlite3` is native, so build on (or for) each target. `millix-node/dist` holds whichever arch was built last, so `--skip-build` after another arch's build would package the wrong module; `make_update.js` refuses a `.node` file that doesn't match `--platform`.
     - To package by hand: `TANGLED_UPDATE_SIGNING_KEY=<key.pem> TANGLED_UPDATE_MIN_BROWSER_VERSION=<v> TANGLED_UPDATE_NOTES=builds/release_notes/<v>.txt sh package_update.sh <os> <arch> <out-dir> [--skip-build]`. Note that `TANGLED_UPDATE_MIN_BROWSER_VERSION` takes the version itself, not the file.
     - The notes file is plain text, shown as-is in the update modal. Put each item on one line, without hard wrapping. A relative path is resolved from the repo root, since `package_update.sh` changes to it.
  3. The minimum browser version (`builds/minimum_version/<v>.txt`) is the oldest installed release that can run the update. Raise it to the new version when anything outside the JS changed, including new `chrome.send` handlers the JS relies on.
     - Updates run on the installed Node. Releases up to 1.26.4.0 ship Node 16.18.0, and releases from 1.27.4.0 ship 20.19.5. So while the minimum browser version is below 1.27.4.0, an update must still run on Node 16: no Node 17+ APIs (`fetch`, `structuredClone`, `findLast`, ...). Native modules built with Node 20 load on Node 16 as long as they use N-API, as sqlite3 and the secp256k1 verifier do.
  4. Upload `builds/update/<os>-<arch>/<version>/` first, then `manifest.json` and `manifest.json.sig`, to `https://tangled.com/browser/download/update/<os>-<arch>/`.
- **Testing:** `make_update.js` refuses keys that don't match `update-config.js`. To test against a local server, start the browser with `TANGLED_UPDATE_URL=http://localhost:<port>`; plain http is only accepted for localhost.

## Working on patches

- Patches are diffs against the **rebranded** tree, not against stock Chromium. To regenerate them for a new Chromium version:
  1. Run the rebrand block of `setup_tangled.sh`.
  2. Stage the result with `git add -u` in `src/`. This makes the index the baseline.
  3. Port or fix the patches, then run `git diff -- <path> > ../patches/<path>.patch` from inside `src/`.
  4. Check every patch applies against the baseline: `git checkout -- .`, then `git apply --check` on each.

  Keep one patch per file, at the mirrored path. One exception: `patches/chrome/browser/ui/views/BUILD.gn.patch` targets `ui/views/BUILD.gn`.
- Wallet UI patches (`millix_wallet_ui_resources/patches/`) are diffs against the pinned `millix-wallet-ui` commit. Keep them small: put new code in overlay files and patch only the hooks into upstream files.
  - To regenerate one, edit the file inside `millix-wallet-ui`, then run `git diff -- <path> > ../millix_wallet_ui_resources/patches/<path>.patch` from there.
  - After bumping the submodule, run `git checkout -- src` in it, then `git apply --check` on each patch.
  - The top-level `.gitignore` ignores every `src` directory, with exceptions for `millix_wallet_ui_resources/src` and `millix_wallet_ui_resources/patches/src`. Overlay files under any other `src` need another exception or `git add -f`.
- The rebrand only rewrites `"chrome:` (with a double quote) and `chrome://`. A bare single-quoted `'chrome:'` survives it. Two places where that broke the WebUI TypeScript build have explicit patches: the mojom generators (`_CHROME_SCHEME_PREFIX`) and `tools/typescript/path_mappings.py`. If TS builds fail with unresolved `tangled://resources/...` imports, look for more of these.
- The millix bar is laid out by the tabbed-window layout (`frame/layout/browser_view_tabbed_layout_impl.cc`, `views().millix_bar`). It is not laid out in app or popup windows.
- Trusted millix pages are registered as `WebUIConfig`s in `chrome_web_ui_configs.cc`. Untrusted ones are registered in `chrome_untrusted_web_ui_configs.cc`. The configs themselves are defined in `chromium_resources/.../webui/millix/`.
- Tangled replaces `new_tab_page/app.html` (in `chromium_resources/`) with a trimmed copy of Chromium's Lit template. When upgrading, regenerate it from the new upstream `app.html`. Keep every element `app.ts` references through `this.$` (logo, customize buttons, undo toast, OneGoogleBar clip path). Hide those elements rather than deleting them.
- Branding resources in `chromium_resources/` only take effect if their paths match the current Chromium tree. After an upgrade, check for overlay files with no counterpart in stock `src/`. Known locations in 146:
  - **macOS app icon:** comes from the precompiled `chrome/app/theme/chromium/mac/Assets.car` (`CFBundleIconName` is `AppIcon`). `app.icns` is only the fallback. Tangled ships its own `Assets.car`, compiled from `mac/Assets.xcassets/AppIcon.appiconset`. To regenerate it: `xcrun actool Assets.xcassets --compile <out> --platform macosx --minimum-deployment-target 12.0 --app-icon AppIcon --output-partial-info-plist <out>/p.plist`. That command also produces a multi-size `AppIcon.icns` to use as `app.icns`.
  - **Product vector icons:** `components/vector_icons/chromium/product.icon` and `product_refresh.icon`. They used to be in `chrome/app/vector_icons/`.
  - **High-DPI images:** images in `default_200_percent`/`default_300_percent` must be exactly 2× or 3× the 100% size. A 1×-sized file there makes Chromium rescale it, which crashed the browser on 1× displays (`image_skia_rep_default.cc` CHECK).
- The millix bar only becomes visible once `millix_bar.js` receives a session from the node API at `https://localhost:5500`, which uses a self-signed certificate. `chrome_feature_list_creator.cc.patch` appends `--allow-insecure-localhost` directly, because the about:flags entry expired in M130.
- macOS keychain names ("Tangled Safe Storage" / "Tangled") must not change. If they did, existing users would lose their encrypted passwords and cookies.
- `base::ReadFileToString*`, `base::CopyFile` and some other `base` file helpers return false for any path containing `..`. Build paths with `DirName()` instead (the macOS `millix_node` path once read as `MacOS/../Resources`, which silently disabled in-app updates).
- To check C++ changes quickly without a full build, use `gn outputs out/<dir> <file.cc>` to get the object file, then run `autoninja -C out/<dir> <obj>`.
- To bump the release version, change `NODE_MILLIX_VERSION` in `millix_node_resources/core/config/environment.js` (e.g. `1.25.6.0-tangled`). Also change the `Tangled/<version>` user-agent suffix in `patches/components/embedder_support/user_agent_utils.cc.patch`. An incremental build replaces the old version in `src/`, so don't edit `src/` by hand. Add the release's `builds/minimum_version/<v>.txt` and `builds/release_notes/<v>.txt` too, or `upgrade_tangled.sh` stops. Past commits did not bump `package.json`. `get_versions.sh` lists the release tags.
