#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

APP_NAME="Mail Hub.app"
BUILD_APP="${PROJECT_DIR}/desktop/${APP_NAME}"
USER_APP="${HOME}/Applications/${APP_NAME}"

APP_VERSION="${APP_VERSION:-$(node -p "require('${PROJECT_DIR}/package.json').version")}"
APP_BUILD_NUMBER="${APP_BUILD_NUMBER:-${GITHUB_RUN_NUMBER:-2}}"
TARGET_ARCH="${TARGET_ARCH:-$(uname -m)}"
BUNDLE_NODE="${BUNDLE_NODE:-1}"
INSTALL_TO_USER_APPS="${INSTALL_TO_USER_APPS:-1}"
SKIP_NPM_BUILD="${SKIP_NPM_BUILD:-0}"
CODESIGN_IDENTITY="${CODESIGN_IDENTITY:--}"
CODESIGN_EXTRA_FLAGS="${CODESIGN_EXTRA_FLAGS:-}"

if [[ "${TARGET_ARCH}" == "x64" ]]; then
  TARGET_ARCH="x86_64"
fi

if [[ "${SKIP_NPM_BUILD}" != "1" ]] || [[ ! -f "${PROJECT_DIR}/dist/src/server.js" ]] || [[ ! -f "${PROJECT_DIR}/dist/ui/app.html" ]]; then
  echo "Building TypeScript backend and single-file React UI..."
  (cd "${PROJECT_DIR}" && npm run build)
fi

rm -rf "${BUILD_APP}"
mkdir -p "${BUILD_APP}/Contents/MacOS" \
  "${BUILD_APP}/Contents/Resources/app/dist" \
  "${BUILD_APP}/Contents/Resources/app/scripts"

echo "Compiling MailHub macOS native binary (${TARGET_ARCH}-apple-macosx13.0)..."
swiftc -O \
  -target "${TARGET_ARCH}-apple-macosx13.0" \
  -framework Cocoa \
  -framework WebKit \
  "${SCRIPT_DIR}/main.swift" \
  -o "${BUILD_APP}/Contents/MacOS/MailHub"

ICONSET_DIR="$(mktemp -d)/MailHub.iconset"
mkdir -p "${ICONSET_DIR}"
swift "${SCRIPT_DIR}/make_icon.swift" "${ICONSET_DIR}"
iconutil -c icns "${ICONSET_DIR}" -o "${BUILD_APP}/Contents/Resources/AppIcon.icns"
rm -rf "$(dirname "${ICONSET_DIR}")"

APP_PAYLOAD="${BUILD_APP}/Contents/Resources/app"
cp "${PROJECT_DIR}/package.json" "${APP_PAYLOAD}/package.json"
cp "${PROJECT_DIR}/package-lock.json" "${APP_PAYLOAD}/package-lock.json"
cp -R "${PROJECT_DIR}/dist/src" "${APP_PAYLOAD}/dist/src"
cp -R "${PROJECT_DIR}/dist/ui" "${APP_PAYLOAD}/dist/ui"
cp "${PROJECT_DIR}/scripts/run-server.sh" "${APP_PAYLOAD}/scripts/run-server.sh"
cp "${PROJECT_DIR}/scripts/run-mcp.sh" "${APP_PAYLOAD}/scripts/run-mcp.sh"
chmod +x "${APP_PAYLOAD}/scripts/run-server.sh" "${APP_PAYLOAD}/scripts/run-mcp.sh"

echo "Installing production Node.js dependencies into app bundle..."
(
  cd "${APP_PAYLOAD}"
  npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund >/dev/null 2>&1 || \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund
)
rm -f "${APP_PAYLOAD}/package-lock.json"

if [[ "${BUNDLE_NODE}" == "1" ]]; then
  if [[ -z "${NODE_BIN:-}" ]]; then
    NODE_BIN="$(node -p "process.execPath")"
  fi
  if [[ ! -x "${NODE_BIN}" ]]; then
    echo "Error: NODE_BIN is not executable: ${NODE_BIN}" >&2
    exit 1
  fi

  NODE_ARCHS="$(lipo -archs "${NODE_BIN}" 2>/dev/null || file "${NODE_BIN}")"
  if [[ "${NODE_ARCHS}" != *"${TARGET_ARCH}"* ]]; then
    echo "Error: NODE_BIN (${NODE_BIN}) architecture '${NODE_ARCHS}' does not match TARGET_ARCH '${TARGET_ARCH}'." >&2
    exit 1
  fi

  mkdir -p "${BUILD_APP}/Contents/Resources/runtime/bin"
  cp "${NODE_BIN}" "${BUILD_APP}/Contents/Resources/runtime/bin/node"
  chmod 0755 "${BUILD_APP}/Contents/Resources/runtime/bin/node"
  echo "Bundled Node.js runtime ($(${NODE_BIN} -v 2>/dev/null || echo "${TARGET_ARCH}")) into Contents/Resources/runtime/bin/node"
fi

cat > "${BUILD_APP}/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleExecutable</key>
  <string>MailHub</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>top.ibreez3.mailhub</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Mail Hub</string>
  <key>CFBundleDisplayName</key>
  <string>Mail Hub</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${APP_BUILD_NUMBER}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

sign_item() {
  local target="$1"
  local extra_flags=()
  if [[ -n "${CODESIGN_EXTRA_FLAGS}" ]]; then
    # shellcheck disable=SC2206
    extra_flags=(${CODESIGN_EXTRA_FLAGS})
  fi

  if [[ "${CODESIGN_IDENTITY}" == "-" ]]; then
    codesign --force --sign - ${extra_flags[@]+"${extra_flags[@]}"} "${target}"
  else
    codesign --force --options runtime --timestamp --sign "${CODESIGN_IDENTITY}" ${extra_flags[@]+"${extra_flags[@]}"} "${target}"
  fi
}

echo "Code signing Mail Hub.app (identity: ${CODESIGN_IDENTITY})..."
xattr -cr "${BUILD_APP}"

if [[ -f "${BUILD_APP}/Contents/Resources/runtime/bin/node" ]]; then
  sign_item "${BUILD_APP}/Contents/Resources/runtime/bin/node"
fi

while IFS= read -r -d '' bin_file; do
  sign_item "${bin_file}"
done < <(find "${BUILD_APP}/Contents/Resources" -type f \( -name "*.dylib" -o -name "*.node" \) -print0 2>/dev/null)

sign_item "${BUILD_APP}/Contents/MacOS/MailHub"
sign_item "${BUILD_APP}"

echo "Verifying app bundle signature..."
codesign --verify --deep --strict --verbose=2 "${BUILD_APP}"

if [[ "${INSTALL_TO_USER_APPS}" == "1" ]]; then
  mkdir -p "${HOME}/Applications"
  rm -rf "${USER_APP}"
  ditto "${BUILD_APP}" "${USER_APP}"
  echo "Installed to: ${USER_APP}"
fi

echo "Built: ${BUILD_APP}"
