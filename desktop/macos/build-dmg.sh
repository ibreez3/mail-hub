#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

APP_VERSION="${APP_VERSION:-$(node -p "require('${PROJECT_DIR}/package.json').version")}"
TARGET_ARCH="${TARGET_ARCH:-$(uname -m)}"
if [[ "${TARGET_ARCH}" == "x64" ]]; then
  TARGET_ARCH="x86_64"
fi

case "${TARGET_ARCH}" in
  arm64) ARCH_LABEL="arm64" ;;
  x86_64) ARCH_LABEL="x64" ;;
  *) ARCH_LABEL="${TARGET_ARCH}" ;;
esac

CODESIGN_IDENTITY="${CODESIGN_IDENTITY:--}"
SKIP_APP_BUILD="${SKIP_APP_BUILD:-0}"

if [[ "${SKIP_APP_BUILD}" != "1" ]]; then
  APP_VERSION="${APP_VERSION}" \
  TARGET_ARCH="${TARGET_ARCH}" \
  CODESIGN_IDENTITY="${CODESIGN_IDENTITY}" \
    bash "${SCRIPT_DIR}/build.sh"
fi

BUILD_APP="${PROJECT_DIR}/desktop/Mail Hub.app"
if [[ ! -d "${BUILD_APP}" ]]; then
  echo "Error: ${BUILD_APP} does not exist." >&2
  exit 1
fi

OUT_DIR="${PROJECT_DIR}/release"
mkdir -p "${OUT_DIR}"
DMG_NAME="Mail-Hub-${APP_VERSION}-macos-${ARCH_LABEL}.dmg"
DMG_PATH="${OUT_DIR}/${DMG_NAME}"
rm -f "${DMG_PATH}" "${DMG_PATH}.sha256"

STAGING_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

ditto "${BUILD_APP}" "${STAGING_DIR}/Mail Hub.app"
ln -s /Applications "${STAGING_DIR}/Applications"

echo "Creating compressed DMG: ${DMG_PATH}..."
hdiutil create \
  -volname "Mail Hub ${APP_VERSION}" \
  -srcfolder "${STAGING_DIR}" \
  -ov \
  -format UDZO \
  -imagekey zlib-level=9 \
  "${DMG_PATH}"

if [[ "${CODESIGN_IDENTITY}" == "-" ]]; then
  codesign --force --sign - "${DMG_PATH}"
else
  codesign --force --timestamp --sign "${CODESIGN_IDENTITY}" "${DMG_PATH}"
fi

echo "Verifying DMG integrity..."
hdiutil verify "${DMG_PATH}"

(
  cd "${OUT_DIR}"
  shasum -a 256 "${DMG_NAME}" > "${DMG_NAME}.sha256"
)

DMG_SIZE="$(du -sh "${DMG_PATH}" | awk '{print $1}')"
SHA256_VAL="$(cat "${DMG_PATH}.sha256")"
echo "DMG ready: ${DMG_PATH} (${DMG_SIZE})"
echo "SHA-256: ${SHA256_VAL}"
