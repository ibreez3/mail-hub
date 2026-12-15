import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { computeFileSha256 } from './http.js';

const execFileAsync = promisify(execFile);

export async function verifyDmgBeforeInstall(
  dmgPath: string,
  expectedSha256: string
): Promise<void> {
  if (!fs.existsSync(dmgPath)) {
    throw new Error(`安装包不存在: ${dmgPath}`);
  }

  const actualSha = await computeFileSha256(dmgPath);
  if (actualSha.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
    throw new Error(`安装包 SHA-256 校验不匹配 (expected ${expectedSha256}, got ${actualSha})`);
  }

  if (process.platform !== 'darwin') {
    throw new Error('仅 macOS 支持自动安装 .dmg 更新包。');
  }

  const mountDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-verify-'));
  let attached = false;
  try {
    await execFileAsync('hdiutil', [
      'attach',
      '-nobrowse',
      '-readonly',
      '-mountpoint',
      mountDir,
      dmgPath,
    ]);
    attached = true;

    const appInDmg = path.join(mountDir, 'Mail Hub.app');
    if (!fs.existsSync(appInDmg)) {
      throw new Error('DMG 镜像中未找到 Mail Hub.app');
    }

    await execFileAsync('codesign', ['--verify', '--deep', '--strict', appInDmg]);
  } finally {
    if (attached) {
      try {
        await execFileAsync('hdiutil', ['detach', mountDir, '-force']);
      } catch {
        // ignore best-effort detach
      }
    }
    try {
      fs.rmSync(mountDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export function buildMacosApplyScript(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

DMG_PATH="\${MAIL_HUB_UPD_DMG:?missing MAIL_HUB_UPD_DMG}"
TARGET_APP="\${MAIL_HUB_UPD_TARGET_APP:?missing MAIL_HUB_UPD_TARGET_APP}"
APP_PID="\${MAIL_HUB_UPD_APP_PID:-}"
BACKEND_PID="\${MAIL_HUB_UPD_BACKEND_PID:-}"
LOG_PATH="\${MAIL_HUB_UPD_LOG:-/tmp/mail-hub-update.log}"
SCRIPT_SELF="\${BASH_SOURCE[0]}"

exec >>"\${LOG_PATH}" 2>&1
echo "=== [Mail Hub Updater] \$(date '+%Y-%m-%d %H:%M:%S') ==="
echo "DMG: \${DMG_PATH}"
echo "Target: \${TARGET_APP}"

if [[ -n "\${APP_PID}" ]]; then
  echo "Waiting for Mail Hub.app PID \${APP_PID} to exit..."
  kill -TERM "\${APP_PID}" >/dev/null 2>&1 || true
  for _ in \$(seq 1 60); do
    if ! kill -0 "\${APP_PID}" >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done
  if kill -0 "\${APP_PID}" >/dev/null 2>&1; then
    echo "PID \${APP_PID} did not exit in time, forcing..."
    kill -KILL "\${APP_PID}" >/dev/null 2>&1 || true
    sleep 0.5
  fi
fi

if [[ -n "\${BACKEND_PID}" ]] && kill -0 "\${BACKEND_PID}" >/dev/null 2>&1; then
  for _ in \$(seq 1 20); do
    if ! kill -0 "\${BACKEND_PID}" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

MOUNT_DIR="\$(mktemp -d /tmp/mail-hub-upd-mnt.XXXXXX)"
ATTACHED="0"
PRIV_SCRIPT=""

cleanup() {
  if [[ "\${ATTACHED}" == "1" ]]; then
    hdiutil detach "\${MOUNT_DIR}" -force >/dev/null 2>&1 || true
  fi
  rm -rf "\${MOUNT_DIR}" >/dev/null 2>&1 || true
  if [[ -n "\${PRIV_SCRIPT}" ]]; then
    rm -f "\${PRIV_SCRIPT}" >/dev/null 2>&1 || true
  fi
  rm -f "\${SCRIPT_SELF}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

hdiutil attach -nobrowse -readonly -mountpoint "\${MOUNT_DIR}" "\${DMG_PATH}"
ATTACHED="1"

SOURCE_APP="\${MOUNT_DIR}/Mail Hub.app"
if [[ ! -d "\${SOURCE_APP}" ]]; then
  echo "Error: Mail Hub.app not found inside DMG"
  exit 1
fi

PARENT_DIR="\$(dirname "\${TARGET_APP}")"
BACKUP_APP="\${TARGET_APP}.bak.\$\$"

if [[ -w "\${PARENT_DIR}" && ( ! -e "\${TARGET_APP}" || -w "\${TARGET_APP}" ) ]]; then
  if [[ -e "\${TARGET_APP}" ]]; then
    mv "\${TARGET_APP}" "\${BACKUP_APP}"
  fi
  if ditto "\${SOURCE_APP}" "\${TARGET_APP}"; then
    xattr -dr com.apple.quarantine "\${TARGET_APP}" >/dev/null 2>&1 || true
    rm -rf "\${BACKUP_APP}" >/dev/null 2>&1 || true
  else
    echo "ditto failed; rolling back..."
    rm -rf "\${TARGET_APP}" >/dev/null 2>&1 || true
    if [[ -e "\${BACKUP_APP}" ]]; then
      mv "\${BACKUP_APP}" "\${TARGET_APP}" || true
    fi
    exit 1
  fi
else
  echo "Target not writable directly; requesting administrator privileges..."
  PRIV_SCRIPT="\$(mktemp /tmp/mail-hub-priv-swap.XXXXXX.sh)"
  cat >"\${PRIV_SCRIPT}" <<'PRIV_EOF'
#!/usr/bin/env bash
set -euo pipefail
SRC="\$1"
DST="\$2"
BAK="\${DST}.bak.\$\$"
if [[ -e "\${DST}" ]]; then
  mv "\${DST}" "\${BAK}"
fi
if ditto "\${SRC}" "\${DST}"; then
  xattr -dr com.apple.quarantine "\${DST}" >/dev/null 2>&1 || true
  rm -rf "\${BAK}" >/dev/null 2>&1 || true
else
  rm -rf "\${DST}" >/dev/null 2>&1 || true
  if [[ -e "\${BAK}" ]]; then
    mv "\${BAK}" "\${DST}" || true
  fi
  exit 1
fi
PRIV_EOF
  chmod 0700 "\${PRIV_SCRIPT}"
  osascript \\
    -e 'on run argv' \\
    -e 'do shell script (quoted form of item 1 of argv) & " " & (quoted form of item 2 of argv) & " " & (quoted form of item 3 of argv) with administrator privileges' \\
    -e 'end run' \\
    -- "\${PRIV_SCRIPT}" "\${SOURCE_APP}" "\${TARGET_APP}"
fi

hdiutil detach "\${MOUNT_DIR}" -force >/dev/null 2>&1 || true
ATTACHED="0"
rm -f "\${DMG_PATH}" >/dev/null 2>&1 || true

echo "Relaunching \${TARGET_APP}..."
open -n "\${TARGET_APP}"
echo "Update completed successfully."
`;
}

export async function launchMacosAtomicInstall(opts: {
  dmgPath: string;
  expectedSha256: string;
  targetAppPath: string;
  appPid?: number;
  backendPid?: number;
  logPath: string;
}): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error('仅 macOS 支持自动安装更新。');
  }
  if (!opts.targetAppPath.endsWith('.app') || !fs.existsSync(opts.targetAppPath)) {
    throw new Error(`未找到可更新的 macOS 应用目录: ${opts.targetAppPath}`);
  }

  await verifyDmgBeforeInstall(opts.dmgPath, opts.expectedSha256);

  fs.mkdirSync(path.dirname(opts.logPath), { recursive: true, mode: 0o700 });
  const scriptPath = path.join(
    os.tmpdir(),
    `mail-hub-apply-update-${crypto.randomBytes(6).toString('hex')}.sh`
  );
  fs.writeFileSync(scriptPath, buildMacosApplyScript(), { encoding: 'utf8', mode: 0o700 });

  const child = spawn('/bin/bash', [scriptPath], {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      MAIL_HUB_UPD_DMG: opts.dmgPath,
      MAIL_HUB_UPD_TARGET_APP: opts.targetAppPath,
      MAIL_HUB_UPD_APP_PID: opts.appPid ? String(opts.appPid) : '',
      MAIL_HUB_UPD_BACKEND_PID: opts.backendPid ? String(opts.backendPid) : '',
      MAIL_HUB_UPD_LOG: opts.logPath,
    },
  });
  child.unref();
}
