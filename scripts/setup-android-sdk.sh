#!/usr/bin/env bash
# Installs a minimal Android SDK (no emulator, no IDE) for headless builds.
# Usage: scripts/setup-android-sdk.sh   (idempotent; set ANDROID_HOME to choose the location)
set -euo pipefail

SDK="${ANDROID_HOME:-$HOME/android-sdk}"
PLATFORM="platforms;android-37.0"
BUILD_TOOLS="build-tools;37.0.0"
# Any recent cmdline-tools zip works; sdkmanager can update itself afterwards.
CMDLINE_ZIP="https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip"

if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "Installing Android cmdline-tools into $SDK"
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/cmdline-tools.zip" "$CMDLINE_ZIP"
  unzip -q "$tmp/cmdline-tools.zip" -d "$tmp"
  mkdir -p "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$tmp/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$tmp"
fi

SDKMANAGER="$SDK/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDKMANAGER" --sdk_root="$SDK" --licenses >/dev/null || true
"$SDKMANAGER" --sdk_root="$SDK" --install "platform-tools" "$PLATFORM" "$BUILD_TOOLS"

# Tell Gradle where the SDK is (local.properties is gitignored).
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
echo "sdk.dir=$SDK" > "$repo_root/android/local.properties"

echo "Android SDK ready at $SDK"
