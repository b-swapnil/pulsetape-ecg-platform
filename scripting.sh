#!/usr/bin/env bash
set -e

PROJ_ROOT_DIR=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")

LOG_DIR="${PROJ_ROOT_DIR}/logs"
APP_SOURCE_DIR="${PROJ_ROOT_DIR}/pulsetape-ecg"
BUILD_WORK_DIR="${PROJ_ROOT_DIR}/build/temp"
BUILD_OUT_DIR="${PROJ_ROOT_DIR}/build/out"
BUILD_OUT_META_FILES_DIR="${PROJ_ROOT_DIR}/build/out/meta"

# ! Final System Images !
BUILD_FINAL_SYSTEM_IMAGE_OUT_DIR="${PROJ_ROOT_DIR}/build/final_images"

# These should be populated by calling `compute_build_args`
DOCKER_IMAGE_NAMES=""
COMMON_DOCKER_BUILD_ARGS=()

# expo.name
APP_NAME=""
# expo.slug
APP_NAME_SLUG=""
# expo.scheme, CFBundleURLSchemes, android:scheme, etc.
APP_NAME_SCHEME=""
BUILD_NAME=""
BACKEND_VERSION=""
MOBILE_APP_VERSION=""
GIT_REF_NAME=""
GIT_HASH=""
BUILD_STAMP_SEC=""

VERSION_PATTERN="[0-9]+\.[0-9]+\.[0-9]+|[0-9]+\.[0-9]+\.[0-9]+-[a-z]+"

prep_build_dirs() {
    for build_dir in "$BUILD_WORK_DIR" "$BUILD_OUT_DIR" "$BUILD_OUT_META_FILES_DIR" "$BUILD_FINAL_SYSTEM_IMAGE_OUT_DIR" "$LOG_DIR"; do
        mkdir -p "$build_dir"
    done
}

get_docker_image_tarball_name() {
    local normalized_name=$(echo "$1" | sed 's/[@:.]/_/g')
    echo "$normalized_name.tar"
}

docker_escape() {
    echo "$1" | sed 's/[^a-zA-Z0-9-]/_/g'
}

set_version_string() {
    local version_string="$1"
    if ! [[ "$version_string" =~ $VERSION_PATTERN ]]; then
        echo "Error: Invalid version string format"
        exit 1
    fi
    if ! (check_version_string "$version_string"); then
        exit 1
    fi

    compute_build_args
    if [[ "$MOBILE_APP_VERSION" == "$version_string" ]]; then
        echo "WARNING: Version string is _already_ set to $version_string"
    else
        # Pyproject
        uv version "$version_string"
        pushd "$APP_SOURCE_DIR"
        # NPM
        npm version "$version_string" --no-git-tag-version
        # expo
        sed -i '' -r "s/\"version\": \"(${VERSION_PATTERN})\"/\"version\": \"$version_string\"/" "app.json"
        popd

        # Check that everything updated correctly
        compute_build_args

        # The version string ends up in several generated native files, so make sure to re-generate those directories
        task app:prebuild
    fi

    while true; do
        printf "Would you like to stage files containing the new version string?\n"
        read -r yn
        case $yn in
            [Yy]* ) break;;
            [Nn]* ) exit 0;;
        esac
    done

    git add \
        "${APP_SOURCE_DIR}/ios/pulsetapeecg/Info.plist" \
        "${APP_SOURCE_DIR}/**/project.pbxproj" \
        "${APP_SOURCE_DIR}/android/app/build.gradle" \
        "${APP_SOURCE_DIR}/package.json" \
        "${APP_SOURCE_DIR}/package-lock.json" \
        "${APP_SOURCE_DIR}/app.json" \
        "${PROJ_ROOT_DIR}/pyproject.toml"
}

check_version_string() {
    local version_string_to_check="$1"
    # Validate that version string conforms to standards
    # (CFBundleShortVersionString has extra restrictions and only
    # allows major.minor.patch)
    if ! (echo "$version_string_to_check" | grep --silent -E '^[0-9]+\.[0-9]+\.[0-9]+$'); then
        echo "Invalid version string: \"$version_string_to_check\". Must match major.minor.patch to be Apple compatible"
        echo "=== 💡 You can use set_version_string to bulk update versions ==="
        return 1
    fi

    return 0
}

compute_build_args() {
    # Don't re-run
    if [[ -n "$BUILD_STAMP_SEC" ]]; then
        echo "Build args already computed at $BUILD_STAMP_SEC; skipping re-compute"
    fi
    # reset values (just in case these are accidentally set anywhere)
    DOCKER_IMAGE_NAMES=""
    COMMON_DOCKER_BUILD_ARGS=()
    APP_NAME=""
    APP_NAME_SCHEME=""
    APPLE_APP_ID=""
    APPLE_TEAM_ID=""
    BUILD_NAME=""
    MOBILE_APP_VERSION=""
    BACKEND_VERSION=""
    GIT_REF_NAME=""
    GIT_HASH=""
    BUILD_STAMP_SEC=""

    prep_build_dirs

    BUILD_STAMP_SEC=$(date +%s)

    GIT_HASH="$GITHUB_SHA"
    if [[ -z "$GIT_HASH" ]]; then
        GIT_HASH=$(git rev-parse HEAD)
    fi

    GIT_REF_NAME="$GITHUB_REF_NAME"
    if [[ -z "$GIT_REF_NAME" ]]; then
        GIT_REF_NAME=$(git describe --tags --abbrev=0 2>/dev/null || git rev-parse --abbrev-ref HEAD)
    fi

    # If any required inputs are undefined, exit with error
    if [[ -z "$GIT_HASH" || -z "$GIT_REF_NAME" ]]; then
        echo "Error: Missing required inputs"
        exit 1
    fi

    # Extract versioning info
    local PYPROJECT_APP_VERSION_LINE=$(cat pyproject.toml | head -n 3 | tail -n 1)
    local PYPROJECT_APP_VERSION=$(echo "$PYPROJECT_APP_VERSION_LINE" | sed -rn "s/^version = \"(${VERSION_PATTERN})\"$/\1/p")
    local PACKAGE_APP_VERSION=$(node -p "require('$APP_SOURCE_DIR/package.json').version")
    local PACKAGE_LOCK_APP_VERSION=$(node -p "require('$APP_SOURCE_DIR/package-lock.json').version")
    local EXPO_APP_JSON_VERSION=$(node -p "require('$APP_SOURCE_DIR/app.json').expo.version")

    if ! (check_version_string "$PYPROJECT_APP_VERSION"); then
        exit 1
    fi

    # We currently sync all versions together
    if ! [[ "$PYPROJECT_APP_VERSION" == "$PACKAGE_APP_VERSION" && "$PACKAGE_APP_VERSION" == "$EXPO_APP_JSON_VERSION" && "$EXPO_APP_JSON_VERSION" == "$PACKAGE_LOCK_APP_VERSION" ]]; then
        echo "Error: Versions do not match"
        echo "pyproject.toml = $PYPROJECT_APP_VERSION"
        echo "package.json = $PACKAGE_APP_VERSION"
        echo "package-lock.json = $PACKAGE_LOCK_APP_VERSION"
        echo "app.json = $EXPO_APP_JSON_VERSION"
        echo "== 💡 You can use set_version_string to bulk update versions ==="
        exit 1
    fi

    APP_NAME=$(node -p "require('$APP_SOURCE_DIR/app.json').expo.name")
    APP_NAME_SLUG=$(node -p "require('$APP_SOURCE_DIR/app.json').expo.slug")
    APP_NAME_SCHEME=$(node -p "require('$APP_SOURCE_DIR/app.json').expo.scheme")
    APPLE_TEAM_ID=$(node -p "require('$APP_SOURCE_DIR/app.json').expo.ios.appleTeamId")
    # This is different from the URL scheme, and is really the build scheme (should appear in `xcodebuild -project $PROJECT_PATH -list`)
    APPLE_APP_SCHEME="PulseTapeECG"
    APPLE_APP_ID=$(node -p "require('$APP_SOURCE_DIR/app.json').expo.ios.bundleIdentifier")

    MOBILE_APP_VERSION="$PACKAGE_APP_VERSION"
    BACKEND_VERSION="$PYPROJECT_APP_VERSION"

    BUILD_NAME=$(docker_escape "backend_$BACKEND_VERSION-app_$MOBILE_APP_VERSION-$GIT_REF_NAME-$GIT_HASH")
    COMMON_DOCKER_BUILD_ARGS=(
        --build-arg GIT_HASH="$GIT_HASH"
        --build-arg GIT_REF_NAME="$GIT_REF_NAME"
        --build-arg BUILD_STAMP_SEC="$BUILD_STAMP_SEC"
        --build-arg BACKEND_VERSION="$BACKEND_VERSION"
    )

    local all_image_names=$(./run-compose.sh config --format json | jq -r '.services[].image' | uniq)
    if [[ $? -ne 0 ]] || [[ -z "$all_image_names" ]]; then
        echo "❗️ Failed to get image names"
        exit 1
    fi
    DOCKER_IMAGE_NAMES=$all_image_names

    cat << EOF | tee "$BUILD_OUT_META_FILES_DIR/build_info.json"
{
    "GIT_HASH": "$GIT_HASH",
    "GIT_REF_NAME": "$GIT_REF_NAME",
    "BUILD_STAMP_SEC": "$BUILD_STAMP_SEC",
    "APP_NAME": "$APP_NAME",
    "APP_NAME_SCHEME": "$APP_NAME_SCHEME",
    "APP_NAME_SLUG": "$APP_NAME_SLUG",
    "MOBILE_APP_VERSION": "$MOBILE_APP_VERSION",
    "BACKEND_VERSION": "$BACKEND_VERSION",
    "APPLE_APP_ID": "$APPLE_APP_ID",
    "APPLE_APP_SCHEME": "$APPLE_APP_SCHEME",
    "APPLE_TEAM_ID": "$APPLE_TEAM_ID",
    "BUILD_NAME": "$BUILD_NAME",
    "EXPO_PUBLIC_BACKEND_API_BASE_URL": "$EXPO_PUBLIC_BACKEND_API_BASE_URL"
}
EOF

    cp "$BUILD_OUT_META_FILES_DIR/build_info.json" "$APP_SOURCE_DIR/"
}

clean() {
    echo "🧹 Cleaning build directories"
    for build_dir in "$BUILD_WORK_DIR" "$BUILD_OUT_DIR"; do
        if [[ -d "$build_dir" ]]; then
            rm -rf "$build_dir"
        fi
    done
    echo "✅ Build directories cleaned"
}

build_sboms() {
    if ! (which syft > /dev/null); then
        echo "Syft must be installed in order to generate SBOMs"
        local run_auto_install=0
        local found_syft=0
        if [[ $IS_CI -ne 1 ]]; then
            while true; do
                printf "Would you like to run the auto-installer?\n(https://raw.githubusercontent.com/anchore/syft/main/install.sh)\nAre you sure you want to Continue? [Yy]es, [Nn]o / [Cc]ancel\n"
                read -r answer
                case $answer in
                    [Yy]*) run_auto_install=1 && break ;;
                    [Nn]*) break ;;
                    [Cc]*) break ;;
                esac
            done
            if [[ $run_auto_install -eq 1 ]]; then
                curl -sSfL https://raw.githubusercontent.com/anchore/syft/main/install.sh | sudo sh -s -- -b /usr/local/bin
                if [[ $? -ne 0 ]] || ! (which syft > /dev/null); then
                    echo "❗️ Failed to auto-install Syft"
                    return 1
                else
                    found_syft=1
                fi
            fi
        fi

        if [[ $found_syft -eq 0 ]]; then
            echo "Could not find syft"
            echo "Visit https://github.com/anchore/syft for details"
            return 1
        fi
    fi

    # Check syft version (we need >= 1.29.0, to support uv.lock files)
    local MINIMUM_SYFT_VERSION="1.29.0"
    local syft_version
    syft_version=$(syft --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+')
    if [[ -z "$syft_version" ]]; then
        echo "❗️ Could not determine syft version"
        return 1
    fi

    # Compare versions using sort -V (version sort)
    local oldest_version
    oldest_version=$(printf '%s\n%s\n' "$MINIMUM_SYFT_VERSION" "$syft_version" | sort --version-sort | head -n 1)
    if [[ "$oldest_version" != "$MINIMUM_SYFT_VERSION" ]]; then
        echo "❗️ syft version $syft_version is below the minimum required version $MINIMUM_SYFT_VERSION"
        echo "   uv.lock support requires syft >= $MINIMUM_SYFT_VERSION"
        echo "   Visit https://github.com/anchore/syft to upgrade"
        return 1
    fi

    compute_build_args

    local TEMP_DIR
    TEMP_DIR=$(mktemp -d)

    # Generate SBOMs for each ecosystem
    echo "🔨 Generating App - Node.js / NPM SBOM (JS/TS)"
    syft "${APP_SOURCE_DIR}/package-lock.json" -o spdx-json > "$TEMP_DIR/app-node.spdx.temp.json"

    echo "🔨 Generating App - Native / Framework Deps SBOM (e.g. Hermes, etc.)"
    syft "${APP_SOURCE_DIR}/ios/Podfile.lock" -o spdx-json > "$TEMP_DIR/app-native.spdx.temp.json"

    echo "🔨 Generating backend SBOM (Python)"
    syft uv.lock -o spdx-json > "$TEMP_DIR/python.spdx.temp.json"

    # Make sure that firmware SPDX is present
    local FIRMWARE_SDPX_JSON_PATH="$PROJ_ROOT_DIR/vendored/zephyr.spdx.json"
    stat "$FIRMWARE_SDPX_JSON_PATH" > /dev/null
    cp "$FIRMWARE_SDPX_JSON_PATH" "$TEMP_DIR/firmware.spdx.temp.json"

    # Combine the SBOMs into a single JSON file
    echo "📦 Combining SBOMs"
    uv run dul-cli generate-combined-spdx-sbom-json \
        "$TEMP_DIR"/*.spdx.temp.json \
        --out "$TEMP_DIR/combined_sbom.spdx.json" \
        --merged-name "$APP_NAME Combined SBOM" \
        --merged-namespace "https://dandelionmd.com"

    cp "$TEMP_DIR/combined_sbom.spdx.json" "$BUILD_OUT_META_FILES_DIR/"
    # Also generate a .txt version (same exact content, but explicitly plain text)
    cp "$TEMP_DIR/combined_sbom.spdx.json" "$BUILD_OUT_META_FILES_DIR/combined_sbom.spdx.txt"
    echo "✅ Combined SBOM exported to $BUILD_OUT_META_FILES_DIR/combined_sbom.spdx.{json|txt}"
}

build_app_ios() {
    # Arg parsing
    local BUILD_TARGET=""
    local PROVISIONING_PROFILE_NAME="Default Dandelion App Store Connect Provisioning"
    local CERT_NAME=""
    local USE_BUILD_CACHE=0
    local BACKEND_API_BASE_URL="https://dev.dandelionmd.com"

    while [[ ! $# -eq 0 ]]
    do
        case "$1" in
            --build-target|-bt)
                BUILD_TARGET="$2"
                shift
                ;;
            --apple-cert)
                CERT_NAME="$2"
                shift
                ;;
            --apple-provisioning-profile)
                PROVISIONING_PROFILE_NAME="$2"
                shift
                ;;
            --use-cache|-c)
                USE_BUILD_CACHE=1
                ;;
            --backend-api-base-url)
                BACKEND_API_BASE_URL="$2"
                shift
                ;;
            # You could leave off this case if you want to allow extra options
            *)
                echo "invalid option ${1}"
                ;;
        esac
        shift
    done

    export EXPO_PUBLIC_BACKEND_API_BASE_URL="$BACKEND_API_BASE_URL"

    # Confirm build target (see values in pbxproj)
    if [[ "$BUILD_TARGET" != "Release" ]] && [[ "$BUILD_TARGET" != "Debug" ]] && [[ "$BUILD_TARGET" != "Dev" ]]; then
        BUILD_TARGET="Release"
        while true; do
            printf "What build target do you want to use? Debu[Gg], [Dd]ev, [Rr]elease / [Pp]rod, [Cc]ancel\n"
            read -r target
            case $target in
            [Dd]* ) BUILD_TARGET="Dev" && break;;
            [Gg]* ) BUILD_TARGET="Debug" && break;;
            [Pp]* ) break;;
            [Rr]* ) break;;
            [Cc]* ) exit 1;;
            esac
        done
    fi

    echo "🤖 Computing build args"
    compute_build_args

    local IPA_NAME="${APP_NAME_SLUG}.${GIT_HASH}.${BUILD_TARGET}.${BUILD_STAMP_SEC}.ipa"
    local ARCHIVE_PATH="$BUILD_WORK_DIR/ios/$APP_NAME_SLUG.xcarchive"

    # Put any common args for xcodebuild here
    local COMMON_XCODEBUILD_FLAGS=()

    local SHORT_CERT_NAME=""
    local PLIST_EXPORT_METHOD=""
    case "$PROVISIONING_PROFILE_NAME" in
        "Default Dandelion App Store Connect Provisioning")
            PLIST_EXPORT_METHOD="app-store-connect"
            CERT_NAME="Apple Distribution: Dandelion Medical Devices, Inc."
            SHORT_CERT_NAME="Apple Distribution"
            ;;
        "PulseTape Development")
            PLIST_EXPORT_METHOD="development"
            CERT_NAME="Apple Development: Joshua Tzucker"
            SHORT_CERT_NAME="Apple Development"
            ;;
        *)
            echo "❌ Unknown provisioning profile: \"$PROVISIONING_PROFILE_NAME\""
            return 1
            ;;
    esac

    if [[ $UNSIGNED_BUILD -eq 1 ]]; then
        COMMON_XCODEBUILD_FLAGS+=(CODE_SIGN_STYLE="Manual" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="")
    else
        # Cert must be set at this point, for a signed build
        if [[ -z "$CERT_NAME" ]] || [[ -z "$SHORT_CERT_NAME" ]]; then
            echo "❌ Cert name is required for signed builds"
            return 1
        fi

        COMMON_XCODEBUILD_FLAGS+=(CODE_SIGN_STYLE="Manual" PROVISIONING_PROFILE_SPECIFIER="$PROVISIONING_PROFILE_NAME" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_IDENTITY="$CERT_NAME")
    fi

    declare -p COMMON_XCODEBUILD_FLAGS

    if [[ -d "$ARCHIVE_PATH" && $USE_BUILD_CACHE -eq 1 ]]; then
        echo "⏩ Skipping archive creation; $ARCHIVE_PATH already exists"
    else
        echo "🧹 Clearing cache"
        task app:clear_cache:transformer | true


        mkdir -p "$ARCHIVE_PATH"

        local XCWORKSPACE_PATH="${APP_SOURCE_DIR}/ios/${APP_NAME_SCHEME}.xcworkspace"

        if [[ "$BUILD_TARGET" == "Dev" ]] || [[ "$BUILD_TARGET" == "Debug" ]]; then
            export EXPO_PUBLIC_ENABLE_DEBUG="true"
            echo "⚠️ WARNING: Building app with IS_DEV / dev mode ON!" 1>&2
        fi

        # Remap Dev->Release (since it is really a release build, but with dev flag set)
        if [[ "$BUILD_TARGET" == "Dev" ]]; then
            BUILD_TARGET="Release"
        fi

        echo "🛠️ Building and exporting archive to $ARCHIVE_PATH"
        xcodebuild \
            -sdk iphoneos \
            -configuration "$BUILD_TARGET" \
            -workspace "$XCWORKSPACE_PATH" \
            -scheme "$APPLE_APP_SCHEME" \
            -archivePath "$ARCHIVE_PATH" \
            -parallelizeTargets \
                "${COMMON_XCODEBUILD_FLAGS[@]}" \
                archive \
            2>&1 | tee "$LOG_DIR/build.log"

        if (grep --silent ' FAILED ' $LOG_DIR/build.log); then
            echo "Build of archive FAILED! Exiting early!"
            exit 1
        fi
    fi

    echo "🛠️🎉 Archive Build Completed!"

    echo "📦 Export method: $PLIST_EXPORT_METHOD (profile: $PROVISIONING_PROFILE_NAME)"
    local EXPORT_PLIST_PATH="$BUILD_WORK_DIR/ios/exportOptions.plist"
    cat > "$EXPORT_PLIST_PATH" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>method</key>
    <string>${PLIST_EXPORT_METHOD}</string>
    <key>teamID</key>
    <string>${APPLE_TEAM_ID}</string>
    <key>provisioningProfiles</key>
    <dict>
      <key>${APPLE_APP_ID}</key>
      <string>${PROVISIONING_PROFILE_NAME}</string>
    </dict>
    <key>signingCertificate</key>
    <string>${SHORT_CERT_NAME}</string>
  </dict>
</plist>
EOF

    local IPA_OUT_DIR="$BUILD_OUT_DIR/mobile_apps"
    mkdir -p "$IPA_OUT_DIR"
    local IPA_OUT_PATH="$IPA_OUT_DIR/$IPA_NAME"
    if [[ $UNSIGNED_BUILD -eq 1 ]]; then
        echo "📦 Unsigned build: We have to manually pack the IPA ourselves"
        local PAYLOAD_DIR="$BUILD_WORK_DIR/ios/Payload"
        mkdir -p "$PAYLOAD_DIR"
        cp -R "$ARCHIVE_PATH/Products/Applications/${APP_NAME_SCHEME}.app" "$PAYLOAD_DIR/"
        (cd "$BUILD_WORK_DIR/ios" && zip -r "$IPA_OUT_PATH" Payload)
        echo "💾 Exported unsigned IPA to $IPA_OUT_PATH"
    else
        echo "💾 Building IPA from archive"
        echo "Export options:"
        cat "$EXPORT_PLIST_PATH"
        xcodebuild -exportArchive \
            -archivePath "$ARCHIVE_PATH" \
            -exportPath "$BUILD_WORK_DIR/ios" \
            -exportOptionsPlist "$EXPORT_PLIST_PATH" \
            "${COMMON_XCODEBUILD_FLAGS[@]}" 2>&1 | tee "$LOG_DIR/export.log"

        if (grep --silent ' FAILED ' $LOG_DIR/export.log); then
            echo "Export of archive FAILED! Exiting early!"
            exit 1
        fi

        echo "💾 Exporting IPA, to $IPA_OUT_PATH"
        # Rename and move
        mv "$BUILD_WORK_DIR/ios/${APP_NAME_SCHEME}.ipa" "$IPA_OUT_PATH"
    fi

    echo "🎉 Build complete!"
}

build_backend_prod() {
    echo "🤔 Computing build args"
    compute_build_args
    declare -p COMMON_DOCKER_BUILD_ARGS

    echo "🛠️ Building SBOMs"
    build_sboms
    echo "✅ SBOMs built"

    # Build all Docker service images
    echo "🛠️ Building Docker images..."
    RUNTIME_ENV=prod ./run-compose.sh build "${COMMON_DOCKER_BUILD_ARGS[@]}"
    echo "✅ Docker images built"

    # Pull any images where we don't actually build our own version (we just use the base as-is)
    for service_name in "db" "heartkey-rhythm"; do
        echo "⬇️ Pulling image for $service_name"
        ./run-compose.sh pull "$service_name"
    done

    # Export all images, as separate exports
    echo "🛠️ Building and tagging images..."
    local DOCKER_IMAGE_OUT_DIR="$BUILD_OUT_DIR/docker-images"
    mkdir -p "$DOCKER_IMAGE_OUT_DIR"
    pushd "$DOCKER_IMAGE_OUT_DIR" || exit 1

    for image_name in $DOCKER_IMAGE_NAMES; do
        # normalize filename
        local tarball_name="$(get_docker_image_tarball_name "$image_name")"
        local untagged_name="$(echo "$image_name" | sed -r 's/^([^:@]+).*/\1/g')"
        # Special handling for HeartKey naming
        if (echo "$image_name" | grep --silent 'heartkey-rhythm@sha256:'); then
            untagged_name="dandelion-heartkey-rhythm"
            tarball_name="$untagged_name.tar"
        fi
        cat << EOF
🛠️ Processing image: $image_name
    (untagged = $untagged_name)
    (tarball = $tarball_name)
EOF

        if [[ -f $tarball_name ]] && [[ $SKIP_EXISTING_IMAGES -eq 1 ]]; then
            echo "⚠️ WARNING: Skipping image creation for $tarball_name (already exists)" 1>&2
            continue
        fi

        local image_size=$(docker image inspect "$image_name" --format='{{.Size}}')
        local image_size_human_readable=$(numfmt --to=iec-i --suffix=B --format="%.3f" "$image_size")
        echo "    📐 Image size = $image_size_human_readable"

        echo "    🏷️ Tagging image"
        # Special handling for HeartKey naming
        if (echo "$image_name" | grep --silent 'heartkey-rhythm@sha256:'); then
            local SHA_TAG=$(echo "$image_name" | sed -r 's/^(.+\/dandelion-md\/heartkey-rhythm)@sha256:([a-z0-9]+)$/sha256-\2/g')
            docker tag "$image_name" "$untagged_name:$SHA_TAG"
        fi

        docker tag "$image_name" "$untagged_name:$BUILD_NAME"
        docker tag "$image_name" "$untagged_name:backend-$BACKEND_VERSION"

        echo "    💾 Exporting image $image_name to $tarball_name"
        echo "     -> This might take a while..."
        if (which pv > /dev/null); then
            docker save "$image_name" | pv -s "$image_size" > "$tarball_name"
        else
            echo "    Can't find PV command; this might take a while, without visible progress..."
            docker save "$image_name" -o "$tarball_name"
        fi
    done

    echo "✅ Docker images exported"
    popd || exit 1
}

bundle_release() {
    compute_build_args
    # Combine all built images, artifacts, etc - all into one final release tarball
    # (but first copy any standalone files in intermediate dir to make it easier for packing)
    echo "🛠️ Preparing release bundle..."
    EXTRA_FILES=(README.md docker-compose.yml docker-compose.prod.yml Taskfile.yml Taskfile.app.yml Taskfile.backend.yml scripting.sh run-compose.sh .env.example)
    for extra_file in "${EXTRA_FILES[@]}"; do
        echo "    🔁 Copying $extra_file to release bundle"
        cp "$extra_file" "$BUILD_OUT_DIR/"
    done

    # Pack the entire output directory
    echo "📦 Packing and compressing release bundle"
    local FINAL_TAR_PATH="$BUILD_FINAL_SYSTEM_IMAGE_OUT_DIR/release-bundle__$BUILD_NAME.tar.gz"

    if (which pigz > /dev/null); then
        COPYFILE_DISABLE=1 tar --directory "$BUILD_OUT_DIR" -cvf - . | pigz > "$FINAL_TAR_PATH"
    else
        COPYFILE_DISABLE=1 tar --directory "$BUILD_OUT_DIR" -czvf "$FINAL_TAR_PATH" . 2>&1
    fi

    local tar_file_list=$(tar -tvf "$FINAL_TAR_PATH")
    echo "Tar file list:"
    echo "$tar_file_list"

    if [[ $? -ne 0 ]]; then
        echo "❗️ Failed to pack release bundle"
        exit 1
    fi

    echo "💾 Release bundle saved to $FINAL_TAR_PATH"

    echo "    🔎 Checking release bundle contents"
    local bundled_image_count=$(($(grep -c "/docker-images/.*.tar" <<< "$tar_file_list")))
    # Note: Make sure to pass to uniq to remove duplicates, as multiple services
    # can reuse the same image
    local expected_image_count=$(($(echo "$DOCKER_IMAGE_NAMES" | uniq | wc -w)))
    if [[ $bundled_image_count -ne $expected_image_count ]]; then
        echo "❗️ Error: Not all images were bundled"
        echo "Expected to find $expected_image_count images, but found $bundled_image_count"
        exit 1
    fi

    echo "🎉 Build complete!"
}

load_release() {
    local tarball_path="$1"

    # --- Validate input ---
    if [[ -z "$tarball_path" ]]; then
        echo "❌ Usage: load_release <path-to-release-tarball>"
        echo "   Example: load_release ./build/final_images/release-bundle__my_build.tar.gz"
        exit 1
    fi

    if [[ ! -f "$tarball_path" ]]; then
        echo "❌ Release tarball not found: $tarball_path"
        exit 1
    fi

    # --- Extract to a temporary directory ---
    local extract_dir
    extract_dir=$(mktemp -d)
    echo "📦 Extracting release bundle to $extract_dir"

    if ! tar -xzf "$tarball_path" --directory "$extract_dir"; then
        echo "❌ Failed to extract tarball"
        rm -rf "$extract_dir"
        exit 1
    fi

    # --- Print build metadata if available ---
    local build_info_path="$extract_dir/meta/build_info.json"
    if [[ -f "$build_info_path" ]]; then
        echo "📋 Release bundle build info:"
        cat "$build_info_path"
        echo ""
    fi

    # --- Deploy bundled files to /opt/dandelion ---
    local deploy_dir="/opt/dandelion"
    echo "📂 Deploying release files to $deploy_dir"
    mkdir -p "$deploy_dir"
    rsync --archive --exclude='docker-images/' "$extract_dir/" "$deploy_dir/"
    echo "✅ Release files deployed to $deploy_dir"

    # --- Validate that docker-images directory exists and contains .tar files ---
    local docker_images_dir="$extract_dir/docker-images"
    if [[ ! -d "$docker_images_dir" ]]; then
        echo "❌ Release bundle does not contain a docker-images/ directory"
        echo "   Contents of extracted bundle:"
        ls -la "$extract_dir"
        rm -rf "$extract_dir"
        exit 1
    fi

    local image_tarballs=()
    while IFS= read -r -d '' tar_file; do
        image_tarballs+=("$tar_file")
    done < <(find "$docker_images_dir" -maxdepth 1 -name '*.tar' -print0)

    if [[ ${#image_tarballs[@]} -eq 0 ]]; then
        echo "❌ No Docker image .tar files found in docker-images/"
        rm -rf "$extract_dir"
        exit 1
    fi

    echo "🔎 Found ${#image_tarballs[@]} Docker image(s) to load:"
    for tar_file in "${image_tarballs[@]}"; do
        echo "    - $(basename "$tar_file")"
    done

    # --- Load each image into Docker ---
    local loaded_count=0
    for tar_file in "${image_tarballs[@]}"; do
        local tar_basename
        tar_basename=$(basename "$tar_file")
        local tar_size
        tar_size=$(stat -f%z "$tar_file" 2>/dev/null || stat --format=%s "$tar_file" 2>/dev/null)

        echo "🐳 Loading $tar_basename..."
        local load_succeeded=0
        if (which pv > /dev/null) && [[ -n "$tar_size" ]]; then
            if pv -s "$tar_size" "$tar_file" | docker load; then
                load_succeeded=1
            fi
        else
            if docker load --input "$tar_file"; then
                load_succeeded=1
            fi
        fi

        if [[ $load_succeeded -eq 0 ]]; then
            echo "❌ Failed to load image from $tar_basename"
            rm -rf "$extract_dir"
            exit 1
        fi

        loaded_count=$((loaded_count + 1))
        echo "    ✅ Loaded ($loaded_count/${#image_tarballs[@]})"
    done

    # --- Clean up ---
    echo "🧹 Cleaning up temporary extraction directory"
    rm -rf "$extract_dir"

    echo "🎉 Successfully loaded $loaded_count Docker image(s) from release bundle"
    echo ""
    echo "💡 To start the production stack, run:"
    echo "   task backend:run:prod"
}

build_all_prod() {
    local SKIP_APP=0

    while [[ $# -gt 0 ]]; do
        case "$1" in
            --skip-app)
                SKIP_APP=1
                ;;
            *)
                echo "Unknown option for build_all_prod: $1"
                exit 1
                ;;
        esac
        shift
    done

    clean

    if [[ $SKIP_APP -eq 1 ]]; then
        echo $'===============\n⏩ Skipping mobile app build (--skip-app)\n==============='
    else
        echo $'===============\n🛠️ Building mobile app\n==============='
        build_app_ios --build-target Release
    fi

    echo $'===============\n🛠️ Building backend (docker)\n==============='
    build_backend_prod
    echo $'===============\n🛠️ Bundling builds into final release bundle\n==============='
    bundle_release
}

HELP_TEXT=$(cat << "EOF"
Your available options are:
|-------------------------------------------------------------------------|
| build_sboms            | Build (combined) SBOMs                         |
| build_app              | Build the app packages (prod)                  |
| build_backend_prod     | Build the backend Docker image                 |
| bundle_release         | Packs all built outputs as a single tarball    |
| load_release           | Loads a release tarball into Docker            |
| build_all_prod         | Builds everything *and* bundles release        |
|   [--skip-app]         |   Skip mobile app build for server-only deploy |
| compute_build_args     | Compute, show, and save build args             |
| set_version_string     | Update the app version, in bulk                |
| clean                  | Deletes temporary and intermediate build files |
|-------------------------------------------------------------------------|
EOF
)

if [[ -z "$1" ]]; then
    echo $'You must supply a command to execute\n'
    echo "$HELP_TEXT"
    exit 1
fi

if [[ -z "$CI" ]]; then
    task check_dev_env
fi

cmd=$1
shift

case "$cmd" in
    "build_sboms")
        build_sboms
        ;;
    "build_app")
        build_app_ios "$@"
        ;;
    "build_backend_prod")
        build_backend_prod
        ;;
    "build_all_prod")
        build_all_prod "$@"
        ;;
    "bundle_release")
        bundle_release
        ;;
    "load_release")
        load_release "$@"
        ;;
    "compute_build_args")
        compute_build_args
        ;;
    "clean")
        clean
        ;;
    "set_version_string")
        set_version_string "$@"
        ;;
    *)
        echo "Unknown command: $cmd"
        echo "$HELP_TEXT"
        exit 1
        ;;
esac
