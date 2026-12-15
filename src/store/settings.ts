import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, ensureConfigDir, getConfigDir } from '../config.js';
import type { AppSettings, CacheSettings, UpdateSettings } from '../types.js';

export const DEFAULT_CACHE_SETTINGS: CacheSettings = {
  enabled: true,
  initialSyncCount: 300,
  olderPageSize: 200,
  prefetchBodyCount: 100,
  maxPrefetchBodyBytes: 2_000_000,
  maxCachedAttachmentBytes: 2_000_000,
  maxInlineImageBytes: 5_000_000,
  bodyRetentionDays: 180,
  maxCacheMB: 1024,
  staleAfterSeconds: 120,
};

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = {
  autoCheck: true,
  behavior: 'notify',
  checkIntervalHours: 12,
};

export function getSettingsFilePath(): string {
  return path.join(getConfigDir(), 'settings.json');
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeHttpUrl(raw: unknown, fieldName: string, strict: boolean): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      if (strict) {
        throw new Error(`${fieldName} must start with http:// or https://`);
      }
      return undefined;
    }
    return trimmed;
  } catch (err) {
    if (strict) {
      throw err instanceof Error ? err : new Error(`Invalid URL for ${fieldName}`);
    }
    return undefined;
  }
}

function normalizeOptionalString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeCacheSettings(raw?: Partial<CacheSettings>): CacheSettings {
  const src = raw || {};
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_CACHE_SETTINGS.enabled,
    initialSyncCount: clampInt(src.initialSyncCount, DEFAULT_CACHE_SETTINGS.initialSyncCount, 20, 5000),
    olderPageSize: clampInt(src.olderPageSize, DEFAULT_CACHE_SETTINGS.olderPageSize, 20, 2000),
    prefetchBodyCount: clampInt(src.prefetchBodyCount, DEFAULT_CACHE_SETTINGS.prefetchBodyCount, 0, 1000),
    maxPrefetchBodyBytes: clampInt(src.maxPrefetchBodyBytes, DEFAULT_CACHE_SETTINGS.maxPrefetchBodyBytes, 10_000, 50_000_000),
    maxCachedAttachmentBytes: clampInt(src.maxCachedAttachmentBytes, DEFAULT_CACHE_SETTINGS.maxCachedAttachmentBytes, 0, 50_000_000),
    maxInlineImageBytes: clampInt(src.maxInlineImageBytes, DEFAULT_CACHE_SETTINGS.maxInlineImageBytes, 0, 50_000_000),
    bodyRetentionDays: clampInt(src.bodyRetentionDays, DEFAULT_CACHE_SETTINGS.bodyRetentionDays, 1, 3650),
    maxCacheMB: clampInt(src.maxCacheMB, DEFAULT_CACHE_SETTINGS.maxCacheMB, 32, 65536),
    staleAfterSeconds: clampInt(src.staleAfterSeconds, DEFAULT_CACHE_SETTINGS.staleAfterSeconds, 5, 86400),
  };
}

function normalizeUpdateSettings(
  raw?: Partial<UpdateSettings>,
  strict = false
): UpdateSettings {
  const src = raw || {};
  const result: UpdateSettings = {
    autoCheck:
      typeof src.autoCheck === 'boolean' ? src.autoCheck : DEFAULT_UPDATE_SETTINGS.autoCheck,
    behavior: src.behavior === 'auto_download' ? 'auto_download' : 'notify',
    checkIntervalHours: clampInt(
      src.checkIntervalHours,
      DEFAULT_UPDATE_SETTINGS.checkIntervalHours,
      1,
      168
    ),
  };

  const feedUrl = normalizeHttpUrl(src.feedUrl, 'feedUrl', strict);
  if (feedUrl) result.feedUrl = feedUrl;

  const mirrorBaseUrl = normalizeHttpUrl(src.mirrorBaseUrl, 'mirrorBaseUrl', strict);
  if (mirrorBaseUrl) result.mirrorBaseUrl = mirrorBaseUrl;

  const proxy = normalizeOptionalString(src.proxy);
  if (proxy) result.proxy = proxy;

  const skippedVersion = normalizeOptionalString(src.skippedVersion);
  if (skippedVersion) result.skippedVersion = skippedVersion;

  return result;
}

export function getSettings(): AppSettings {
  const filePath = getSettingsFilePath();
  if (!fs.existsSync(filePath)) {
    return {
      version: 1,
      cache: { ...DEFAULT_CACHE_SETTINGS },
      update: { ...DEFAULT_UPDATE_SETTINGS },
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<AppSettings>;
    return {
      version: 1,
      cache: normalizeCacheSettings(parsed?.cache),
      update: normalizeUpdateSettings(parsed?.update, false),
    };
  } catch {
    return {
      version: 1,
      cache: { ...DEFAULT_CACHE_SETTINGS },
      update: { ...DEFAULT_UPDATE_SETTINGS },
    };
  }
}

export function updateCacheSettings(patch: Partial<CacheSettings>): AppSettings {
  ensureConfigDir();
  const current = getSettings();
  const next: AppSettings = {
    version: 1,
    cache: normalizeCacheSettings({
      ...current.cache,
      ...patch,
    }),
    update: current.update,
  };
  atomicWriteFile(getSettingsFilePath(), JSON.stringify(next, null, 2) + '\n', 0o600);
  return next;
}

export function updateUpdateSettings(patch: Partial<UpdateSettings>): AppSettings {
  ensureConfigDir();
  const current = getSettings();
  const next: AppSettings = {
    version: 1,
    cache: current.cache,
    update: normalizeUpdateSettings(
      {
        ...current.update,
        ...patch,
      },
      true
    ),
  };
  atomicWriteFile(getSettingsFilePath(), JSON.stringify(next, null, 2) + '\n', 0o600);
  return next;
}
