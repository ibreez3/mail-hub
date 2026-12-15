import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, ensureConfigDir, getConfigDir } from '../config.js';
import type { AppSettings, CacheSettings } from '../types.js';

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

export function getSettingsFilePath(): string {
  return path.join(getConfigDir(), 'settings.json');
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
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

export function getSettings(): AppSettings {
  const filePath = getSettingsFilePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, cache: { ...DEFAULT_CACHE_SETTINGS } };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<AppSettings>;
    return {
      version: 1,
      cache: normalizeCacheSettings(parsed?.cache),
    };
  } catch {
    return { version: 1, cache: { ...DEFAULT_CACHE_SETTINGS } };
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
  };
  atomicWriteFile(getSettingsFilePath(), JSON.stringify(next, null, 2) + '\n', 0o600);
  return next;
}
