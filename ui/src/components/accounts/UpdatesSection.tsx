import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Settings2,
  XCircle,
} from 'lucide-react';
import { bridge } from '../../bridge.js';
import { formatBytes } from '../mail/utils.js';
import type {
  UpdateBehavior,
  UpdateSettings,
  UpdateStatus,
} from '../../types.js';

interface Props {
  updateStatus: UpdateStatus;
  updateSettings: UpdateSettings;
  onUpdateStatusChange: (s: UpdateStatus) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  autoTriggerCheckCount?: number;
}

function formatCheckedTime(ms: number | null): string {
  if (!ms) return '尚未检查';
  try {
    return new Date(ms).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '已检查';
  }
}

function sourceLabel(source?: UpdateStatus['source']): string {
  if (source === 'custom-feed') return '自定义更新源';
  if (source === 'github-latest-json') return 'GitHub latest.json';
  if (source === 'github-api') return 'GitHub Releases API';
  return 'GitHub Releases';
}

export const UpdatesSection: React.FC<Props> = ({
  updateStatus,
  updateSettings,
  onUpdateStatusChange,
  onRefresh,
  onNotify,
  autoTriggerCheckCount = 0,
}) => {
  const [autoCheck, setAutoCheck] = useState(updateSettings.autoCheck);
  const [behavior, setBehavior] = useState<UpdateBehavior>(updateSettings.behavior);
  const [checkIntervalHours, setCheckIntervalHours] = useState(updateSettings.checkIntervalHours);
  const [proxy, setProxy] = useState(updateSettings.proxy || '');
  const [feedUrl, setFeedUrl] = useState(updateSettings.feedUrl || '');
  const [mirrorBaseUrl, setMirrorBaseUrl] = useState(updateSettings.mirrorBaseUrl || '');

  const [checking, setChecking] = useState(false);
  const [downloadingAction, setDownloadingAction] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const lastHandledTriggerRef = useRef(autoTriggerCheckCount);

  useEffect(() => {
    setAutoCheck(updateSettings.autoCheck);
    setBehavior(updateSettings.behavior);
    setCheckIntervalHours(updateSettings.checkIntervalHours);
    setProxy(updateSettings.proxy || '');
    setFeedUrl(updateSettings.feedUrl || '');
    setMirrorBaseUrl(updateSettings.mirrorBaseUrl || '');
  }, [updateSettings]);

  const handleCheck = async (force = true) => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await bridge.callTool<{ status: UpdateStatus }>('app_update_check', {
        force,
        trigger: 'manual',
      });
      onUpdateStatusChange(res.status);
      if (res.status.phase === 'error') {
        onNotify(res.status.error || '检查更新失败', true);
      } else if (res.status.phase === 'up_to_date') {
        onNotify(`当前已是最新版本 v${res.status.currentVersion}`);
      } else if (res.status.phase === 'available' || res.status.phase === 'ready_to_install') {
        onNotify(`发现新版本 v${res.status.latest?.version || ''}`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (autoTriggerCheckCount > lastHandledTriggerRef.current) {
      lastHandledTriggerRef.current = autoTriggerCheckCount;
      void handleCheck(true);
    }
  });

  const handleDownload = async () => {
    setDownloadingAction(true);
    try {
      const res = await bridge.callTool<{ status: UpdateStatus }>('app_update_download', {});
      onUpdateStatusChange(res.status);
      if (res.status.phase === 'ready_to_install') {
        onNotify(`安装包 v${res.status.latest?.version || ''} 已下载并通过 SHA-256 校验`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
      try {
        const snap = await bridge.callTool<{ status: UpdateStatus }>('app_update_get_status', {});
        onUpdateStatusChange(snap.status);
      } catch {
        // ignore
      }
    } finally {
      setDownloadingAction(false);
    }
  };

  const handleCancelDownload = async () => {
    try {
      const res = await bridge.callTool<{ status: UpdateStatus }>('app_update_cancel_download', {});
      onUpdateStatusChange(res.status);
      onNotify('已取消下载');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleInstall = async () => {
    setInstalling(true);
    try {
      const res = await bridge.callTool<{ status: UpdateStatus }>('app_update_install', {});
      onUpdateStatusChange(res.status);
      onNotify('正在验证并替换 Mail Hub.app，应用即将自动重启…');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
      setInstalling(false);
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const res = await bridge.callTool<{
        settings: UpdateSettings;
        status: UpdateStatus;
      }>('app_update_settings', {
        patch: {
          autoCheck,
          behavior,
          checkIntervalHours: Number(checkIntervalHours),
          proxy: proxy.trim(),
          feedUrl: feedUrl.trim(),
          mirrorBaseUrl: mirrorBaseUrl.trim(),
        },
      });
      onUpdateStatusChange(res.status);
      await onRefresh();
      onNotify('更新偏好设置已保存');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSkipVersion = async (versionToSkip: string) => {
    try {
      await bridge.callTool('app_update_settings', {
        patch: { skippedVersion: versionToSkip },
      });
      await onRefresh();
      onNotify(`已跳过 v${versionToSkip} 的自动提示`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const openReleasePage = async () => {
    const targetUrl =
      updateStatus.latest?.releaseUrl || 'https://github.com/ibreez3/mail-hub/releases';
    try {
      await bridge.callTool('app_open_external', { url: targetUrl });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const phase = updateStatus.phase;
  const isBusyChecking = checking || phase === 'checking';
  const latest = updateStatus.latest;
  const isDownloading = phase === 'downloading' || phase === 'verifying';

  return (
    <div className="settings-section-fill">
      <div className="settings-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>关于与更新</h2>
          <span className="badge badge-gmail">v{updateStatus.currentVersion}</span>
          <span className="badge">
            {updateStatus.installMode === 'macos-app'
              ? `macOS App · ${updateStatus.arch}`
              : `源码/CLI · ${updateStatus.arch}`}
          </span>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={isBusyChecking || isDownloading || phase === 'installing'}
          onClick={() => handleCheck(true)}
        >
          <RefreshCw size={13} />
          {isBusyChecking ? '正在检查...' : '检查更新'}
        </button>
      </div>

      <div className="settings-scroll-body">
        <div className="settings-max">
          {/* Update Status Card */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <ArrowUpCircle size={16} /> 版本状态
              </h3>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                上次检查：{formatCheckedTime(updateStatus.checkedAt)}
                {updateStatus.source ? ` · ${sourceLabel(updateStatus.source)}` : ''}
              </span>
            </div>

            {phase === 'idle' && (
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                当前版本 <strong>v{updateStatus.currentVersion}</strong>。点击右上角「检查更新」获取 GitHub Releases 最新版本。
              </div>
            )}

            {phase === 'checking' && (
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                正在从更新源获取最新版本信息...
              </div>
            )}

            {phase === 'up_to_date' && (
              <div className="detail-test-banner ok" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={15} />
                <span>
                  当前已运行最新版本 <strong>v{updateStatus.currentVersion}</strong>。
                </span>
              </div>
            )}

            {phase === 'error' && (
              <div className="detail-test-banner error" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={15} />
                  <strong>检查或下载更新失败：{updateStatus.error}</strong>
                </div>
                <div style={{ fontSize: 12 }}>
                  若网络无法直连 GitHub，可在下方填写「更新代理」或「下载镜像加速前缀」，也可选择官网 latest.json。
                </div>
                <div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBusyChecking}
                    onClick={() => handleCheck(true)}
                  >
                    <RefreshCw size={12} /> 重试检查
                  </button>
                </div>
              </div>
            )}

            {latest &&
              (phase === 'available' ||
                phase === 'downloading' ||
                phase === 'verifying' ||
                phase === 'ready_to_install' ||
                phase === 'installing') && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="badge badge-gmail">发现新版本 v{latest.version}</span>
                      {latest.asset && (
                        <span className="badge">
                          {latest.asset.filename}
                          {latest.asset.size ? ` (${formatBytes(latest.asset.size)})` : ''}
                        </span>
                      )}
                      {latest.publishedAt && (
                        <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                          发布于 {formatCheckedTime(Date.parse(latest.publishedAt))}
                        </span>
                      )}
                    </div>

                    <button type="button" className="btn btn-sm" onClick={openReleasePage}>
                      <ExternalLink size={12} /> Release 页面
                    </button>
                  </div>

                  {latest.notes && <pre className="update-notes-box">{latest.notes}</pre>}

                  {phase === 'available' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {latest.asset ? (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={downloadingAction}
                          onClick={handleDownload}
                        >
                          <Download size={14} />
                          {downloadingAction
                            ? '正在启动下载...'
                            : updateStatus.canAutoInstall
                            ? '下载更新包'
                            : '下载 DMG 安装包'}
                        </button>
                      ) : (
                        <button type="button" className="btn btn-primary" onClick={openReleasePage}>
                          <ExternalLink size={14} /> 前往 Release 下载
                        </button>
                      )}
                      {updateSettings.skippedVersion !== latest.version && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleSkipVersion(latest.version)}
                        >
                          跳过此版本
                        </button>
                      )}
                    </div>
                  )}

                  {(phase === 'downloading' || phase === 'verifying') && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                        <span>
                          {phase === 'verifying'
                            ? '正在校验 SHA-256 完整性...'
                            : `正在下载 ${latest.asset?.filename || ''}...`}
                        </span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>
                          {updateStatus.progress
                            ? `${updateStatus.progress.percent}% · ${formatBytes(updateStatus.progress.downloadedBytes)}${
                                updateStatus.progress.totalBytes
                                  ? ` / ${formatBytes(updateStatus.progress.totalBytes)}`
                                  : ''
                              } · ${formatBytes(updateStatus.progress.bytesPerSecond)}/s`
                            : '0%'}
                        </span>
                      </div>

                      <div className="update-progress-track">
                        <div
                          className="update-progress-fill"
                          style={{ width: `${updateStatus.progress?.percent ?? 0}%` }}
                        />
                      </div>

                      {phase === 'downloading' && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={handleCancelDownload}
                          >
                            <XCircle size={12} /> 取消下载
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {phase === 'ready_to_install' && (
                    <div className="detail-test-banner ok" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong>v{latest.version} 更新包已下载并完成 SHA-256 校验，重启以完成更新</strong>
                          {updateStatus.verifiedSha256 && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                              SHA-256: {updateStatus.verifiedSha256.slice(0, 20)}...
                            </span>
                          )}
                        </div>
                        {updateStatus.canAutoInstall ? (
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={installing}
                            onClick={handleInstall}
                          >
                            <RotateCcw size={14} />
                            {installing ? '正在重启安装...' : '立即重启并更新'}
                          </button>
                        ) : (
                          <span style={{ fontSize: 12 }}>
                            已保存至 <code>{updateStatus.downloadedFilePath}</code>（当前为源码模式，请手动打开 DMG 拖入安装）
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {phase === 'installing' && (
                    <div className="detail-test-banner ok">
                      正在校验并原子替换 Mail Hub.app，应用将在几秒内自动关闭并重启...
                    </div>
                  )}
                </div>
              )}

            {updateStatus.appBundlePath && (
              <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                当前应用包路径：<code>{updateStatus.appBundlePath}</code>（配置、本地 vault 与邮件缓存均保留在用户配置目录，升级不受影响）
              </div>
            )}
          </div>

          {/* Preferences Card */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Settings2 size={16} /> 更新策略与源配置
              </h3>
              {updateSettings.skippedVersion && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleSkipVersion('')}
                >
                  取消跳过 v{updateSettings.skippedVersion}
                </button>
              )}
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={autoCheck}
                onChange={(e) => setAutoCheck(e.target.checked)}
              />
              应用启动时自动在后台检查更新
            </label>

            <div className="form-field">
              <label className="form-label">更新行为模式</label>
              <div className="update-mode-grid">
                <label
                  className={`update-mode-option ${behavior === 'notify' ? 'active' : ''}`}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input
                      type="radio"
                      name="update-behavior"
                      checked={behavior === 'notify'}
                      onChange={() => setBehavior('notify')}
                    />
                    仅提醒，手动下载安装
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', paddingLeft: 20 }}>
                    发现新版本后仅在侧栏显示提示角标，由你确认后再下载并安装。
                  </div>
                </label>

                <label
                  className={`update-mode-option ${behavior === 'auto_download' ? 'active' : ''}`}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input
                      type="radio"
                      name="update-behavior"
                      checked={behavior === 'auto_download'}
                      onChange={() => setBehavior('auto_download')}
                    />
                    后台静默下载，就绪后提示重启
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', paddingLeft: 20 }}>
                    发现新版本后自动在后台下载并完成 SHA-256 校验，就绪后提示「重启以完成更新」。
                  </div>
                </label>
              </div>
            </div>

            <div className="grid-2">
              <div className="form-field">
                <label className="form-label">自动检查间隔（小时，1–168）</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={168}
                  value={checkIntervalHours}
                  onChange={(e) => setCheckIntervalHours(Number(e.target.value))}
                />
              </div>

              <div className="form-field">
                <label className="form-label">更新代理（可选）</label>
                <input
                  className="input"
                  value={proxy}
                  onChange={(e) => setProxy(e.target.value)}
                  placeholder="socks5://127.0.0.1:7890 或 http://127.0.0.1:7890"
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="form-field">
                <label className="form-label">自定义更新清单 URL（可选）</label>
                <input
                  className="input"
                  value={feedUrl}
                  onChange={(e) => setFeedUrl(e.target.value)}
                  placeholder="默认优先读取 GitHub Releases latest.json，可填官网 https://mail-hub.ibreez3.top/latest.json"
                />
              </div>

              <div className="form-field">
                <label className="form-label">GitHub 下载镜像加速前缀（可选）</label>
                <input
                  className="input"
                  value={mirrorBaseUrl}
                  onChange={(e) => setMirrorBaseUrl(e.target.value)}
                  placeholder="如 https://gh-proxy.com/ 或含 {url} 的模板"
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={savingSettings}
                onClick={handleSaveSettings}
              >
                {savingSettings ? '保存中...' : '保存更新设置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
