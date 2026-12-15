import React, { useEffect, useState } from 'react';
import { Database, HardDrive, RefreshCw, Sliders, Trash2 } from 'lucide-react';
import { bridge } from '../../bridge.js';
import { formatBytes } from '../mail/utils.js';
import type { AppSettings, CacheStats } from '../../types.js';

interface Props {
  cacheStats?: CacheStats;
  settings?: AppSettings;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const StorageSection: React.FC<Props> = ({
  cacheStats,
  settings,
  onRefresh,
  onNotify,
}) => {
  const [cacheMaxMB, setCacheMaxMB] = useState(settings?.cache?.maxCacheMB ?? 1024);
  const [cacheRetentionDays, setCacheRetentionDays] = useState(
    settings?.cache?.bodyRetentionDays ?? 180
  );
  const [cacheInitialSync, setCacheInitialSync] = useState(
    settings?.cache?.initialSyncCount ?? 300
  );
  const [busyCache, setBusyCache] = useState(false);

  useEffect(() => {
    if (settings?.cache) {
      setCacheMaxMB(settings.cache.maxCacheMB);
      setCacheRetentionDays(settings.cache.bodyRetentionDays);
      setCacheInitialSync(settings.cache.initialSyncCount);
    }
  }, [settings?.cache]);

  const runCacheAction = async (action: 'prune' | 'vacuum' | 'clear') => {
    if (
      action === 'clear' &&
      !window.confirm(
        '清空本地 SQLite 缓存将删除所有已缓存邮件列表、正文与附件（不影响服务器邮件和本地账号密钥）。确认清空？'
      )
    ) {
      return;
    }
    setBusyCache(true);
    try {
      await bridge.callTool('app_cache_maintenance', { action });
      await onRefresh();
      onNotify(
        action === 'prune'
          ? '已完成过期正文清理与配额裁剪'
          : action === 'vacuum'
          ? '已完成 SQLite 压缩整理'
          : '已清空本地邮件缓存'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyCache(false);
    }
  };

  const saveCacheConfig = async () => {
    setBusyCache(true);
    try {
      await bridge.callTool('app_update_cache_settings', {
        patch: {
          maxCacheMB: Number(cacheMaxMB),
          bodyRetentionDays: Number(cacheRetentionDays),
          initialSyncCount: Number(cacheInitialSync),
        },
      });
      await onRefresh();
      onNotify('缓存配置已保存');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyCache(false);
    }
  };

  return (
    <div className="settings-section-fill">
      <div className="settings-pane-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 17 }}>本地缓存与同步</h2>
            <span className="badge">SQLite + Brotli</span>
          </div>
          {cacheStats && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
              <HardDrive size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              <code>{cacheStats.dbPath}</code>
            </div>
          )}
        </div>
      </div>

      <div className="settings-scroll-body">
        <div className="settings-max">
          {cacheStats ? (
            <div className="storage-kpi-grid">
              <div className="storage-kpi-card">
                <span className="storage-kpi-label">磁盘占用</span>
                <strong className="storage-kpi-value">
                  {formatBytes(cacheStats.totalDiskBytes)}
                </strong>
                <span className="storage-kpi-sub">
                  DB {formatBytes(cacheStats.dbBytes)} · WAL {formatBytes(cacheStats.walBytes)}
                </span>
              </div>

              <div className="storage-kpi-card">
                <span className="storage-kpi-label">已缓存邮件</span>
                <strong className="storage-kpi-value">{cacheStats.messagesCount} 封</strong>
                <span className="storage-kpi-sub">{cacheStats.bodiesCount} 篇已缓存正文</span>
              </div>

              <div className="storage-kpi-card">
                <span className="storage-kpi-label">去重附件块</span>
                <strong className="storage-kpi-value">{cacheStats.blobsCount} 个</strong>
                <span className="storage-kpi-sub">
                  压缩后 {formatBytes(cacheStats.compressedBlobBytes)}
                </span>
              </div>

              <div className="storage-kpi-card">
                <span className="storage-kpi-label">Brotli 压缩率</span>
                <strong className="storage-kpi-value">
                  {Math.round(cacheStats.compressionRatio * 100)}%
                </strong>
                <span className="storage-kpi-sub">正文与附件自动压缩去重</span>
              </div>
            </div>
          ) : (
            <div className="card" style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
              暂未获取到缓存统计信息。
            </div>
          )}

          {/* Policy config */}
          <div className="card">
            <h3 className="card-title">
              <Sliders size={15} /> 缓存策略配置
            </h3>
            <div className="grid-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
              <div className="form-field">
                <label className="form-label">缓存空间上限 (MB)</label>
                <input
                  className="input"
                  type="number"
                  min={32}
                  value={cacheMaxMB}
                  onChange={(e) => setCacheMaxMB(Number(e.target.value))}
                />
              </div>
              <div className="form-field">
                <label className="form-label">正文保留天数</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  value={cacheRetentionDays}
                  onChange={(e) => setCacheRetentionDays(Number(e.target.value))}
                />
              </div>
              <div className="form-field">
                <label className="form-label">每文件夹首次同步封数</label>
                <input
                  className="input"
                  type="number"
                  min={20}
                  value={cacheInitialSync}
                  onChange={(e) => setCacheInitialSync(Number(e.target.value))}
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                className="btn btn-primary btn-sm"
                disabled={busyCache}
                onClick={saveCacheConfig}
              >
                保存缓存策略
              </button>
            </div>
          </div>

          {/* Maintenance actions */}
          <div className="card">
            <h3 className="card-title">
              <Database size={15} /> 缓存维护操作
            </h3>

            <div className="maintenance-list">
              <div className="maintenance-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>清理过期正文与孤立附件</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    按保留天数与空间上限裁剪超期正文，并清理无引用的附件块。
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  disabled={busyCache}
                  onClick={() => runCacheAction('prune')}
                >
                  清理过期
                </button>
              </div>

              <div className="maintenance-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>SQLite 压缩整理</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    执行数据库整理（VACUUM）回收空闲页，进一步降低磁盘空间占用。
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  disabled={busyCache}
                  onClick={() => runCacheAction('vacuum')}
                >
                  <RefreshCw size={12} /> 压缩整理
                </button>
              </div>

              <div className="maintenance-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--danger)' }}>
                    清空本地邮件缓存
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    清空所有本地缓存的邮件头、正文及附件块，不影响服务器邮件与 Vault 密钥。
                  </div>
                </div>
                <button
                  className="btn btn-sm btn-danger"
                  disabled={busyCache}
                  onClick={() => runCacheAction('clear')}
                >
                  <Trash2 size={12} /> 清空缓存
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
