import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfigDir } from '../config.js';
import { getSettings } from '../store/settings.js';
import type {
  LatestReleaseManifest,
  ReleaseAssetInfo,
  UpdateSettings,
  UpdateStatus,
} from '../types.js';
import {
  applyMirrorUrl,
  computeFileSha256,
  downloadFileWithProxy,
  fetchTextWithProxy,
} from './http.js';
import { launchMacosAtomicInstall } from './macos-installer.js';

export const GITHUB_REPO = 'ibreez3/mail-hub';
export const DEFAULT_LATEST_JSON_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/latest.json`;
export const DEFAULT_GITHUB_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export function resolveCurrentVersion(): string {
  const fromEnv = process.env.MAIL_HUB_APP_VERSION?.trim();
  if (fromEnv) return fromEnv.replace(/^v/i, '');

  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(here, '../../../package.json'),
      path.resolve(here, '../../package.json'),
    ];
    for (const pkgPath of candidates) {
      if (fs.existsSync(pkgPath)) {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
        if (parsed.version) return parsed.version.replace(/^v/i, '');
      }
    }
  } catch {
    // ignore
  }
  return '0.0.0';
}

export function detectInstallEnvironment(): {
  platform: string;
  arch: string;
  installMode: 'macos-app' | 'source';
  appBundlePath?: string;
  canAutoInstall: boolean;
} {
  const platform = process.platform;
  const arch = process.arch === 'x64' ? 'x64' : process.arch;
  const bundleEnv = process.env.MAIL_HUB_APP_BUNDLE_PATH?.trim();
  const validBundle =
    bundleEnv && bundleEnv.endsWith('.app') && fs.existsSync(bundleEnv) ? bundleEnv : undefined;

  return {
    platform,
    arch,
    installMode: validBundle ? 'macos-app' : 'source',
    appBundlePath: validBundle,
    canAutoInstall: platform === 'darwin' && Boolean(validBundle),
  };
}

export function getUpdatesDir(): string {
  return path.join(getConfigDir(), 'updates');
}

export function sanitizeAssetFilename(name: string): string {
  const base = path.basename(name.trim());
  if (!/^[A-Za-z0-9._-]+\.dmg$/.test(base)) {
    throw new Error(`Invalid DMG filename in release manifest: ${name}`);
  }
  return base;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return a.localeCompare(b);
  }
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (pa.prerelease.length === 0 && pb.prerelease.length > 0) return 1;
  if (pa.prerelease.length > 0 && pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const segA = pa.prerelease[i];
    const segB = pb.prerelease[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;
    const numA = /^\d+$/.test(segA) ? Number(segA) : null;
    const numB = /^\d+$/.test(segB) ? Number(segB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (numA !== null && numB === null) {
      return -1;
    } else if (numA === null && numB !== null) {
      return 1;
    } else if (segA !== segB) {
      return segA > segB ? 1 : -1;
    }
  }
  return 0;
}

export function parseSha256Sums(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(trimmed);
    if (match) {
      result[path.basename(match[2].trim())] = match[1].toLowerCase();
    }
  }
  return result;
}

export function parseGithubReleaseFallback(
  releaseJson: Record<string, unknown>,
  sha256Map: Record<string, string>
): LatestReleaseManifest {
  const tag = String(releaseJson.tag_name || releaseJson.name || '').trim();
  const version = tag.replace(/^v/i, '');
  if (!version) {
    throw new Error('GitHub Release response is missing tag_name.');
  }

  const rawAssets = Array.isArray(releaseJson.assets)
    ? (releaseJson.assets as Array<Record<string, unknown>>)
    : [];

  let arm64: ReleaseAssetInfo | undefined;
  let x64: ReleaseAssetInfo | undefined;

  for (const asset of rawAssets) {
    const filename = String(asset.name || '');
    const url = String(asset.browser_download_url || '');
    const size = typeof asset.size === 'number' ? asset.size : undefined;
    if (!filename.endsWith('.dmg') || !url) continue;

    const info: ReleaseAssetInfo = {
      filename,
      url,
      sha256: sha256Map[filename] || '',
      size,
    };

    if (filename.includes('-arm64.dmg')) {
      arm64 = info;
    } else if (filename.includes('-x64.dmg') || filename.includes('-x86_64.dmg')) {
      x64 = info;
    }
  }

  return {
    version,
    tag: tag || `v${version}`,
    publishedAt:
      typeof releaseJson.published_at === 'string' ? releaseJson.published_at : undefined,
    notes: typeof releaseJson.body === 'string' ? releaseJson.body : undefined,
    releaseUrl:
      typeof releaseJson.html_url === 'string'
        ? releaseJson.html_url
        : `https://github.com/${GITHUB_REPO}/releases/tag/${tag}`,
    assets: { arm64, x64 },
  };
}

function normalizeManifest(raw: unknown): LatestReleaseManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid update manifest JSON.');
  }
  const obj = raw as Record<string, unknown>;
  const tag = String(obj.tag || obj.version || '').trim();
  const version = String(obj.version || tag).replace(/^v/i, '').trim();
  if (!version) {
    throw new Error('Update manifest is missing version field.');
  }
  const rawAssets =
    obj.assets && typeof obj.assets === 'object'
      ? (obj.assets as Record<string, unknown>)
      : {};

  const parseAsset = (item: unknown): ReleaseAssetInfo | undefined => {
    if (!item || typeof item !== 'object') return undefined;
    const a = item as Record<string, unknown>;
    if (typeof a.filename !== 'string' || typeof a.url !== 'string') return undefined;
    return {
      filename: a.filename,
      url: a.url,
      sha256: typeof a.sha256 === 'string' ? a.sha256.toLowerCase() : '',
      size: typeof a.size === 'number' ? a.size : undefined,
    };
  };

  return {
    version,
    tag: tag || `v${version}`,
    publishedAt: typeof obj.publishedAt === 'string' ? obj.publishedAt : undefined,
    notes: typeof obj.notes === 'string' ? obj.notes : undefined,
    releaseUrl:
      typeof obj.releaseUrl === 'string'
        ? obj.releaseUrl
        : `https://github.com/${GITHUB_REPO}/releases/tag/${tag || `v${version}`}`,
    assets: {
      arm64: parseAsset(rawAssets.arm64),
      x64: parseAsset(rawAssets.x64),
    },
  };
}

export interface CheckUpdateOptions {
  trigger?: 'manual' | 'auto';
  force?: boolean;
  overrides?: {
    feedUrl?: string;
    proxy?: string;
    mirrorBaseUrl?: string;
  };
}

function buildInitialStatus(): UpdateStatus {
  const env = detectInstallEnvironment();
  return {
    currentVersion: resolveCurrentVersion(),
    platform: env.platform,
    arch: env.arch,
    installMode: env.installMode,
    appBundlePath: env.appBundlePath,
    canAutoInstall: env.canAutoInstall,
    phase: 'idle',
    checkedAt: null,
  };
}

export class UpdateManager {
  private status: UpdateStatus = buildInitialStatus();
  private downloadAbort: AbortController | null = null;
  private activeMirrorBaseUrl: string | undefined;
  private activeProxy: string | undefined;

  getStatus(): UpdateStatus {
    const env = detectInstallEnvironment();
    const currentVersion = resolveCurrentVersion();
    this.status = {
      ...this.status,
      currentVersion,
      platform: env.platform,
      arch: env.arch,
      installMode: env.installMode,
      appBundlePath: env.appBundlePath,
      canAutoInstall: env.canAutoInstall,
    };
    return {
      ...this.status,
      latest: this.status.latest
        ? {
            ...this.status.latest,
            asset: this.status.latest.asset ? { ...this.status.latest.asset } : undefined,
          }
        : undefined,
      progress: this.status.progress ? { ...this.status.progress } : undefined,
    };
  }

  resetForTests(): void {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      this.downloadAbort = null;
    }
    this.activeMirrorBaseUrl = undefined;
    this.activeProxy = undefined;
    this.status = buildInitialStatus();
  }

  private resolveEffectiveSettings(overrides?: CheckUpdateOptions['overrides']): UpdateSettings {
    const stored = getSettings().update;
    return {
      ...stored,
      feedUrl: overrides?.feedUrl !== undefined ? overrides.feedUrl : stored.feedUrl,
      proxy: overrides?.proxy !== undefined ? overrides.proxy : stored.proxy,
      mirrorBaseUrl:
        overrides?.mirrorBaseUrl !== undefined ? overrides.mirrorBaseUrl : stored.mirrorBaseUrl,
    };
  }

  private async fetchLatestManifest(settings: UpdateSettings): Promise<{
    manifest: LatestReleaseManifest;
    source: NonNullable<UpdateStatus['source']>;
  }> {
    const proxy = settings.proxy;
    const mirror = settings.mirrorBaseUrl;

    if (settings.feedUrl) {
      const res = await fetchTextWithProxy(settings.feedUrl, {
        proxy,
        headers: { Accept: 'application/json' },
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`自定义更新源返回 HTTP ${res.status}`);
      }
      return {
        manifest: normalizeManifest(JSON.parse(res.text)),
        source: 'custom-feed',
      };
    }

    // Primary: GitHub Releases latest.json (zero API rate limit)
    const latestJsonUrl = applyMirrorUrl(DEFAULT_LATEST_JSON_URL, mirror);
    try {
      const res = await fetchTextWithProxy(latestJsonUrl, {
        proxy,
        headers: { Accept: 'application/json' },
      });
      if (res.status >= 200 && res.status < 300) {
        return {
          manifest: normalizeManifest(JSON.parse(res.text)),
          source: 'github-latest-json',
        };
      }
    } catch {
      // Fallback to GitHub Releases API below
    }

    // Fallback: GitHub Releases API + SHA256SUMS.txt
    const apiRes = await fetchTextWithProxy(DEFAULT_GITHUB_API_URL, {
      proxy,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (apiRes.status < 200 || apiRes.status >= 300) {
      throw new Error(`检查 GitHub Releases 失败 (HTTP ${apiRes.status})`);
    }
    const releaseJson = JSON.parse(apiRes.text) as Record<string, unknown>;
    const rawAssets = Array.isArray(releaseJson.assets)
      ? (releaseJson.assets as Array<Record<string, unknown>>)
      : [];
    const shaAsset = rawAssets.find((a) => a.name === 'SHA256SUMS.txt');

    let sha256Map: Record<string, string> = {};
    if (shaAsset && typeof shaAsset.browser_download_url === 'string') {
      try {
        const shaUrl = applyMirrorUrl(shaAsset.browser_download_url, mirror);
        const shaRes = await fetchTextWithProxy(shaUrl, { proxy });
        if (shaRes.status >= 200 && shaRes.status < 300) {
          sha256Map = parseSha256Sums(shaRes.text);
        }
      } catch {
        // leave empty; download verification will report missing sha256 if needed
      }
    }

    return {
      manifest: parseGithubReleaseFallback(releaseJson, sha256Map),
      source: 'github-api',
    };
  }

  async checkForUpdates(options: CheckUpdateOptions = {}): Promise<UpdateStatus> {
    if (
      this.status.phase === 'checking' ||
      this.status.phase === 'downloading' ||
      this.status.phase === 'verifying' ||
      this.status.phase === 'installing'
    ) {
      return this.getStatus();
    }

    const env = detectInstallEnvironment();
    const currentVersion = resolveCurrentVersion();
    const settings = this.resolveEffectiveSettings(options.overrides);
    this.activeProxy = settings.proxy;
    this.activeMirrorBaseUrl = settings.mirrorBaseUrl;

    const trigger = options.trigger ?? 'manual';
    if (
      trigger === 'auto' &&
      !options.force &&
      this.status.checkedAt !== null &&
      Date.now() - this.status.checkedAt < settings.checkIntervalHours * 3_600_000
    ) {
      return this.getStatus();
    }

    this.status = {
      ...this.status,
      currentVersion,
      platform: env.platform,
      arch: env.arch,
      installMode: env.installMode,
      appBundlePath: env.appBundlePath,
      canAutoInstall: env.canAutoInstall,
      phase: 'checking',
      error: undefined,
    };

    try {
      const { manifest, source } = await this.fetchLatestManifest(settings);
      const asset =
        env.arch === 'arm64'
          ? manifest.assets.arm64
          : env.arch === 'x64'
          ? manifest.assets.x64
          : undefined;

      const cmp = compareSemver(manifest.version, currentVersion);
      if (cmp <= 0) {
        this.status = {
          ...this.status,
          phase: 'up_to_date',
          checkedAt: Date.now(),
          source,
          latest: {
            version: manifest.version,
            tag: manifest.tag,
            publishedAt: manifest.publishedAt,
            notes: manifest.notes,
            releaseUrl: manifest.releaseUrl,
            asset,
          },
          progress: undefined,
          downloadedFilePath: undefined,
          verifiedSha256: undefined,
          error: undefined,
        };
        return this.getStatus();
      }

      let readyDmgPath: string | undefined;
      let verifiedSha256: string | undefined;
      if (asset?.filename && asset?.sha256) {
        try {
          const safeFilename = sanitizeAssetFilename(asset.filename);
          const candidatePath = path.join(getUpdatesDir(), safeFilename);
          if (fs.existsSync(candidatePath)) {
            const actualSha = await computeFileSha256(candidatePath);
            if (actualSha === asset.sha256.toLowerCase()) {
              readyDmgPath = candidatePath;
              verifiedSha256 = actualSha;
            }
          }
        } catch {
          // ignore malformed filename/hash checks here
        }
      }

      this.status = {
        ...this.status,
        phase: readyDmgPath ? 'ready_to_install' : 'available',
        checkedAt: Date.now(),
        source,
        latest: {
          version: manifest.version,
          tag: manifest.tag,
          publishedAt: manifest.publishedAt,
          notes: manifest.notes,
          releaseUrl: manifest.releaseUrl,
          asset,
        },
        progress: undefined,
        downloadedFilePath: readyDmgPath,
        verifiedSha256,
        error: undefined,
      };

      const shouldAutoDownload =
        !readyDmgPath &&
        settings.behavior === 'auto_download' &&
        Boolean(asset?.url) &&
        Boolean(asset?.sha256) &&
        !(trigger === 'auto' && settings.skippedVersion === manifest.version) &&
        (env.canAutoInstall || process.env.MAIL_HUB_FORCE_AUTO_DOWNLOAD === '1');

      if (shouldAutoDownload) {
        void this.startDownload().catch(() => {
          // Error is already captured in this.status.error
        });
      }

      return this.getStatus();
    } catch (err) {
      this.status = {
        ...this.status,
        phase: 'error',
        checkedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      };
      return this.getStatus();
    }
  }

  async startDownload(): Promise<UpdateStatus> {
    if (this.status.phase === 'downloading' || this.status.phase === 'verifying') {
      return this.getStatus();
    }

    const asset = this.status.latest?.asset;
    if (!asset?.url) {
      throw new Error('当前架构没有可用的 DMG 安装包，请前往 GitHub Release 页面手动下载。');
    }
    if (!asset.sha256) {
      throw new Error('更新清单缺少 SHA-256 校验值，已拒绝下载未校验的安装包。');
    }

    const settings = getSettings().update;
    const proxy = this.activeProxy ?? settings.proxy;
    const mirror = this.activeMirrorBaseUrl ?? settings.mirrorBaseUrl;
    const safeFilename = sanitizeAssetFilename(asset.filename);
    const updatesDir = getUpdatesDir();
    fs.mkdirSync(updatesDir, { recursive: true, mode: 0o700 });

    const finalDmgPath = path.join(updatesDir, safeFilename);
    const tmpPartPath = path.join(updatesDir, `${safeFilename}.part`);

    if (fs.existsSync(finalDmgPath)) {
      const existingSha = await computeFileSha256(finalDmgPath);
      if (existingSha === asset.sha256.toLowerCase()) {
        this.status = {
          ...this.status,
          phase: 'ready_to_install',
          downloadedFilePath: finalDmgPath,
          verifiedSha256: existingSha,
          progress: {
            downloadedBytes: asset.size || fs.statSync(finalDmgPath).size,
            totalBytes: asset.size || fs.statSync(finalDmgPath).size,
            percent: 100,
            bytesPerSecond: 0,
          },
          error: undefined,
        };
        return this.getStatus();
      }
      fs.unlinkSync(finalDmgPath);
    }

    // Clean old cached update files
    for (const entry of fs.readdirSync(updatesDir)) {
      if ((entry.endsWith('.dmg') || entry.endsWith('.part')) && entry !== safeFilename) {
        try {
          fs.unlinkSync(path.join(updatesDir, entry));
        } catch {
          // ignore
        }
      }
    }

    const controller = new AbortController();
    this.downloadAbort = controller;
    this.status = {
      ...this.status,
      phase: 'downloading',
      downloadedFilePath: undefined,
      verifiedSha256: undefined,
      progress: {
        downloadedBytes: 0,
        totalBytes: asset.size || 0,
        percent: 0,
        bytesPerSecond: 0,
      },
      error: undefined,
    };

    try {
      const downloadUrl = applyMirrorUrl(asset.url, mirror);
      const { totalBytes, sha256 } = await downloadFileWithProxy(downloadUrl, tmpPartPath, {
        proxy,
        signal: controller.signal,
        onProgress: (p) => {
          this.status = {
            ...this.status,
            progress: p,
          };
        },
      });

      this.status = {
        ...this.status,
        phase: 'verifying',
      };

      if (sha256.toLowerCase() !== asset.sha256.toLowerCase()) {
        try {
          if (fs.existsSync(tmpPartPath)) fs.unlinkSync(tmpPartPath);
        } catch {
          // ignore
        }
        throw new Error('SHA-256 校验失败，已自动删除损坏的安装包。');
      }

      fs.renameSync(tmpPartPath, finalDmgPath);
      fs.chmodSync(finalDmgPath, 0o600);

      this.status = {
        ...this.status,
        phase: 'ready_to_install',
        downloadedFilePath: finalDmgPath,
        verifiedSha256: sha256,
        progress: {
          downloadedBytes: totalBytes,
          totalBytes: totalBytes,
          percent: 100,
          bytesPerSecond: 0,
        },
        error: undefined,
      };
      return this.getStatus();
    } catch (err) {
      const isAbort =
        (err instanceof Error && err.name === 'AbortError') || controller.signal.aborted;
      if (isAbort) {
        this.status = {
          ...this.status,
          phase: 'available',
          progress: undefined,
          error: undefined,
        };
        return this.getStatus();
      }
      const message = err instanceof Error ? err.message : String(err);
      this.status = {
        ...this.status,
        phase: 'error',
        progress: undefined,
        error: message,
      };
      throw err;
    } finally {
      if (this.downloadAbort === controller) {
        this.downloadAbort = null;
      }
    }
  }

  cancelDownload(): UpdateStatus {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      this.downloadAbort = null;
    }
    if (this.status.phase === 'downloading') {
      this.status = {
        ...this.status,
        phase: this.status.latest ? 'available' : 'idle',
        progress: undefined,
      };
    }
    return this.getStatus();
  }

  async installDownloadedUpdate(): Promise<UpdateStatus> {
    const env = detectInstallEnvironment();
    if (!env.canAutoInstall || !env.appBundlePath) {
      throw new Error('仅在 Mail Hub.app 桌面应用内支持一键重启更新，请手动下载 DMG 安装。');
    }
    const dmgPath = this.status.downloadedFilePath;
    const expectedSha = this.status.verifiedSha256 || this.status.latest?.asset?.sha256;
    if (!dmgPath || !expectedSha) {
      throw new Error('尚未下载并校验完成可用的安装包。');
    }

    this.status = {
      ...this.status,
      phase: 'installing',
      error: undefined,
    };

    try {
      await launchMacosAtomicInstall({
        dmgPath,
        expectedSha256: expectedSha,
        targetAppPath: env.appBundlePath,
        appPid: Number(process.env.MAIL_HUB_APP_PID) || undefined,
        backendPid: process.pid,
        logPath: path.join(getUpdatesDir(), 'install.log'),
      });
      return this.getStatus();
    } catch (err) {
      this.status = {
        ...this.status,
        phase: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    }
  }
}

const defaultManager = new UpdateManager();

export function getUpdateStatus(): UpdateStatus {
  return defaultManager.getStatus();
}

export function checkForUpdates(options?: CheckUpdateOptions): Promise<UpdateStatus> {
  return defaultManager.checkForUpdates(options);
}

export function startUpdateDownload(): Promise<UpdateStatus> {
  return defaultManager.startDownload();
}

export function cancelUpdateDownload(): UpdateStatus {
  return defaultManager.cancelDownload();
}

export function installDownloadedUpdate(): Promise<UpdateStatus> {
  return defaultManager.installDownloadedUpdate();
}

export function resetUpdaterStateForTests(): void {
  defaultManager.resetForTests();
}
