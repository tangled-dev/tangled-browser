#!/bin/bash

git_apply() {
    echo "appling patch $1"

    patch_file=../applied_patches.log

    if [ -f $patch_file ]; then
        grep -Fxq "$1" $patch_file
        if [ $? -eq 0 ]; then
            echo "patch already applied"
            return
        fi
    fi

    # Applied but not logged (e.g. applied by hand or by an interrupted run):
    # record it instead of failing on a second apply.
    if git apply --check -R $1 2>/dev/null; then
        echo "patch already applied (not logged)"
        echo "$1" >> ../applied_patches.log
        return
    fi

    git apply -v $1
    if [ $? -ne 0 ]; then
        echo "git apply failed"
        exit 1
    fi

    echo "$1" >> ../applied_patches.log 
}

replace_in_file() {
    # .cjs: src/package.json declares "type": "module", so a .js config fails to load
    cp ../replace_in_file.template options.cjs;
    npx replace-in-file "#FROM" "$1"  options.cjs
    npx replace-in-file "#TO" "$2"  options.cjs
    npx replace-in-file "#FILES" "$3"  options.cjs
    npx replace-in-file --configFile=options.cjs  --verbose
    rm -f options.cjs
}

if [[ "$OSTYPE" == "darwin"* ]]; then
  SEDOPTION="-i ''"
else
  SEDOPTION="-i"
fi

cd src

if [[ $4 == "true" ]]; then
    echo "replace chrome: with tangled: in the following folders"
    echo "base build chrome chromecast chromeos components content device docs extensions fuchsia_web gin google_apis gpu headless ios media mojo native_client_sdk net pdf ppapi sandbox services skia sql storage styleguide testing third_party/blink third_party/closure_compiler third_party/wpt_tools tools ui url weblayer "

    for folder in base build chrome components content extensions media mojo skia sandbox tools ui url; do
        echo "processing folder $folder"
        replace_in_file "/\"chrome:/gi" "'\"tangled:'" "'$folder/**'"
        replace_in_file "/chrome:\/\//gi" "'tangled://'" "'$folder/**'"
    done

    echo "activate tangled: schema"

    for folder in chrome components content; do
        echo "processing folder $folder"
        replace_in_file "/Scheme\[\] = \"chrome\"/g" "'Scheme[] = \"tangled\"'" "['$folder/**/*.cc','$folder/**/*.h']"
    done


    echo "rebranding: rename app"

    sed $SEDOPTION 's/PRODUCT_STRING "Chromium"/PRODUCT_STRING "Tangled"/g' chrome/common/chrome_constants.cc
    sed $SEDOPTION "s/'Chromium/'Tangled/g" tools/mb/mb.py

    echo "regranding: update texts"
    for folder in chrome components content; do
        echo "processing folder $folder"
        replace_in_file "/[C]hromium/g" "'Tangled'" "['$folder/**/*.grdp','$folder/**/*.grd','$folder/**/*.xtb']" --verbose
    done

    echo "regranding: fix chrominum link"
    sed $SEDOPTION 's/Tangled<ph name="END_LINK_CHROMIUM"/Chromium<ph name="END_LINK_CHROMIUM"/g' components/components_chromium_strings.grd
    replace_in_file "/[C]hromium/g" "'Tangled'" "['$folder/**/*.grdp','$folder/**/*.grd','$folder/**/*.xtb']" --verbose

    echo "regranding: fix default data folder"
    sed $SEDOPTION 's/"Chromium"/"Tangled"/g' chrome/browser/mac/initial_prefs.mm
    sed $SEDOPTION 's/"Chromium"/"Tangled"/g' chrome/common/chrome_paths_mac.mm
fi    

echo "apply tangled patches"
# read from process substitution (not a pipe) so a failed patch exits the script
while read fpatch; do
    git_apply $fpatch
done < <(LC_ALL=C find ../patches -not -path '*/.*' -type f -name "*.patch" | sort)

cp -p -r ../chromium_resources/* .
cp -p -r ../tangled-millix-bar-ui/* chrome/browser/resources/millix/
cp -p -r ../millix-wallet-ui/build/* chrome/browser/resources/millix/app/

BUILD_FOLDER=$3

# Optional: limit parallel build jobs, e.g. TANGLED_BUILD_JOBS=4 on low-memory machines.
NINJA_JOBS=()
if [[ -n "$TANGLED_BUILD_JOBS" ]]; then
    NINJA_JOBS=(-j "$TANGLED_BUILD_JOBS")
fi
gn gen $BUILD_FOLDER --args="cc_wrapper=\"ccache\" target_cpu = \"$2\" is_debug = false dcheck_always_on = false is_component_build = false ffmpeg_branding = \"Chrome\" proprietary_codecs = true enable_widevine = true"

echo "copy millix node to the tangled browser app"
rm -rf millix_node
mkdir -p millix_node
bash ../copy_millix_node.sh millix_node
cp -r ../nodejs millix_node
# The browser compares in-app updates against this version (see
# content/browser/millix/millix_bundle.cc). Without it, updates are ignored.
echo "{\"version\": \"$(bash ../tangled_version.sh)\", \"platform\": \"$1-$2\"}" > millix_node/tangled_bundle.json

if [[ "$1" == "darwin" ]]; then
    echo "build tangled for macos"
    autoninja -C $BUILD_FOLDER "${NINJA_JOBS[@]}" chrome
    rm -rf $BUILD_FOLDER/Tangled.app/Contents/Resources/millix_node
    cp -r millix_node $BUILD_FOLDER/Tangled.app/Contents/Resources/millix_node
elif [[ "$1" == "linux" ]]; then
    echo "build tangled for linux"
    autoninja -C $BUILD_FOLDER "${NINJA_JOBS[@]}" chrome
    autoninja -C $BUILD_FOLDER "${NINJA_JOBS[@]}" installer
elif [[ "$1" == "win" ]]; then
    echo "build tangled for windows"
    autoninja -C $BUILD_FOLDER "${NINJA_JOBS[@]}" chrome
    autoninja -C $BUILD_FOLDER "${NINJA_JOBS[@]}" mini_installer
fi