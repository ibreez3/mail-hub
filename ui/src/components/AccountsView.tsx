import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpCircle, Copy, Database, FolderCog, Globe, KeyRound, Mail } from 'lucide-react';
import { bridge } from '../bridge.js';
import { formatBytes } from './mail/utils.js';
import { AccountModal } from './accounts/AccountModal.js';
import { AccountsSection } from './accounts/AccountsSection.js';
import { OAuthSection } from './accounts/OAuthSection.js';
import { StorageSection } from './accounts/StorageSection.js';
import { UpdatesSection } from './accounts/UpdatesSection.js';
import { VaultSection } from './accounts/VaultSection.js';
import type { BootstrapPayload, RedactedAccount, UpdateStatus } from '../types.js';

export type SettingsSection = 'accounts' | 'vault' | 'oauth' | 'storage' | 'updates';

interface Props {
  bootstrap: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  updateStatus?: UpdateStatus;
  onUpdateStatusChange?: (s: UpdateStatus) => void;
  requestedSection?: SettingsSection | null;
  onClearRequestedSection?: () => void;
  updateCheckNonce?: number;
}

export const AccountsView: React.FC<Props> = ({
  bootstrap,
  onRefresh,
  onNotify,
  updateStatus: propUpdateStatus,
  onUpdateStatusChange,
  requestedSection,
  onClearRequestedSection,
  updateCheckNonce = 0,
}) => {
  const { vault, onePassword, googleOAuthApp, accounts, presets, cacheStats, settings } =
    bootstrap;

  const [activeSection, setActiveSection] = useState<SettingsSection>('accounts');

  useEffect(() => {
    if (requestedSection) {
      setActiveSection(requestedSection);
      onClearRequestedSection?.();
    }
  }, [requestedSection, onClearRequestedSection]);

  const effectiveUpdateStatus: UpdateStatus = propUpdateStatus ??
    bootstrap.updateStatus ?? {
      currentVersion: '0.3.0',
      platform: bootstrap.platform,
      arch: 'arm64',
      installMode: 'source',
      canAutoInstall: false,
      phase: 'idle',
      checkedAt: null,
    };
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    () => accounts[0]?.id ?? null
  );
  const [vaultSearchJump, setVaultSearchJump] = useState('');

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  const [modalOpen, setModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<RedactedAccount | null>(null);

  const [oauthSession, setOauthSession] = useState<{
    sessionId: string;
    status: string;
    authUrl: string;
  } | null>(null);

  useEffect(() => {
    if (!oauthSession || (oauthSession.status !== 'pending' && oauthSession.status !== 'exchanging')) {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const snap = await bridge.callTool<{
          sessionId: string;
          status: string;
          authUrl: string;
          email?: string;
          error?: string;
        }>('app_google_oauth_status', { sessionId: oauthSession.sessionId });

        if (snap.status === 'succeeded') {
          window.clearInterval(timer);
          setOauthSession(null);
          await onRefresh();
          onNotify(`Gmail 账号 ${snap.email || ''} 已完成授权接入`);
        } else if (snap.status === 'failed' || snap.status === 'cancelled') {
          window.clearInterval(timer);
          setOauthSession(null);
          if (snap.status === 'failed') {
            onNotify(snap.error || 'Google 授权失败', true);
          }
        } else {
          setOauthSession((prev) => (prev ? { ...prev, status: snap.status } : null));
        }
      } catch (err) {
        window.clearInterval(timer);
        setOauthSession(null);
        onNotify(err instanceof Error ? err.message : String(err), true);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [oauthSession, onRefresh, onNotify]);

  const runAccountTest = async (id: string) => {
    setTestingId(id);
    try {
      const res = await bridge.callTool<{
        folderCount: number;
        inboxMessages?: number;
        smtpOk: boolean;
      }>('test_account', { account: id });
      setTestResults((prev) => ({
        ...prev,
        [id]: `IMAP 正常（${res.folderCount} 个文件夹，收件箱 ${res.inboxMessages ?? '?'} 封），SMTP ${res.smtpOk ? '正常' : '失败'}`,
      }));
      onNotify(`账号 ${id} 连通性测试通过`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTestResults((prev) => ({ ...prev, [id]: `失败: ${msg}` }));
      onNotify(msg, true);
    } finally {
      setTestingId(null);
    }
  };

  const handleJumpToVaultKey = useCallback((keyName: string) => {
    setVaultSearchJump(keyName);
    setActiveSection('vault');
  }, []);

  const handleJumpToAccount = useCallback((accountId: string) => {
    setSelectedAccountId(accountId);
    setActiveSection('accounts');
  }, []);

  const clearVaultSearchJump = useCallback(() => {
    setVaultSearchJump('');
  }, []);

  const copyConfigDir = async () => {
    try {
      await navigator.clipboard.writeText(bootstrap.configDir);
      onNotify('已复制配置目录路径');
    } catch {
      onNotify('复制失败，请手动查看路径', true);
    }
  };

  const vaultBadgeText = !vault.exists
    ? '未初始化'
    : !vault.canUnlock
    ? '已锁定'
    : String(vault.keys.length);
  const vaultBadgeClass = !vault.exists
    ? 'badge-warning'
    : !vault.canUnlock
    ? 'badge-danger'
    : '';

  const oauthBadgeText = oauthSession
    ? '授权中'
    : googleOAuthApp.configured
    ? '已就绪'
    : '未配置';
  const oauthBadgeClass = oauthSession
    ? 'badge-gmail'
    : googleOAuthApp.configured
    ? 'badge-success'
    : 'badge-warning';

  const updateBadgeText =
    effectiveUpdateStatus.phase === 'ready_to_install'
      ? '重启更新'
      : effectiveUpdateStatus.phase === 'downloading'
      ? `${effectiveUpdateStatus.progress?.percent ?? 0}%`
      : effectiveUpdateStatus.phase === 'available' && effectiveUpdateStatus.latest
      ? `v${effectiveUpdateStatus.latest.version}`
      : `v${effectiveUpdateStatus.currentVersion}`;
  const updateBadgeClass =
    effectiveUpdateStatus.phase === 'ready_to_install'
      ? 'badge-success'
      : effectiveUpdateStatus.phase === 'available' || effectiveUpdateStatus.phase === 'downloading'
      ? 'badge-gmail'
      : '';

  return (
    <div className="settings-shell">
      {/* L1: Settings Navigation Sidebar */}
      <aside className="settings-nav">
        <div className="settings-nav-title">账号与设置</div>

        <div className="settings-nav-group">邮箱管理</div>
        <button
          type="button"
          className={`settings-nav-item ${activeSection === 'accounts' ? 'active' : ''}`}
          onClick={() => setActiveSection('accounts')}
        >
          <span className="settings-nav-item-label">
            <Mail size={15} />
            <span>邮箱账号</span>
          </span>
          <span className="badge">{accounts.length}</span>
        </button>

        <div className="settings-nav-group">安全与授权</div>
        <button
          type="button"
          className={`settings-nav-item ${activeSection === 'vault' ? 'active' : ''}`}
          onClick={() => setActiveSection('vault')}
        >
          <span className="settings-nav-item-label">
            <KeyRound size={15} />
            <span>密钥与 1Password</span>
          </span>
          <span className={`badge ${vaultBadgeClass}`}>{vaultBadgeText}</span>
        </button>

        <button
          type="button"
          className={`settings-nav-item ${activeSection === 'oauth' ? 'active' : ''}`}
          onClick={() => setActiveSection('oauth')}
        >
          <span className="settings-nav-item-label">
            <Globe size={15} />
            <span>Google OAuth2</span>
          </span>
          <span className={`badge ${oauthBadgeClass}`}>{oauthBadgeText}</span>
        </button>

        <div className="settings-nav-group">系统与更新</div>
        <button
          type="button"
          className={`settings-nav-item ${activeSection === 'storage' ? 'active' : ''}`}
          onClick={() => setActiveSection('storage')}
        >
          <span className="settings-nav-item-label">
            <Database size={15} />
            <span>本地缓存与同步</span>
          </span>
          <span className="badge">
            {cacheStats ? formatBytes(cacheStats.totalDiskBytes) : '-'}
          </span>
        </button>

        <button
          type="button"
          className={`settings-nav-item ${activeSection === 'updates' ? 'active' : ''}`}
          onClick={() => setActiveSection('updates')}
        >
          <span className="settings-nav-item-label">
            <ArrowUpCircle size={15} />
            <span>关于与更新</span>
          </span>
          <span className={`badge ${updateBadgeClass}`}>{updateBadgeText}</span>
        </button>

        <div className="rail-spacer" />

        <button
          type="button"
          className="settings-config-footer"
          title={`点击复制配置目录：${bootstrap.configDir}（所有授权码仅本地加密保存或由 1Password 读取，永不经过 AI 模型）`}
          onClick={copyConfigDir}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
              <FolderCog size={12} /> 本地配置目录
            </span>
            <Copy size={11} />
          </div>
          <div className="settings-config-path">{bootstrap.configDir}</div>
        </button>
      </aside>

      {/* L2 / L3 Content Area */}
      <section className="settings-content">
        {activeSection === 'accounts' && (
          <AccountsSection
            accounts={accounts}
            selectedAccountId={selectedAccountId}
            onSelectAccount={setSelectedAccountId}
            testingId={testingId}
            testResults={testResults}
            onTestAccount={runAccountTest}
            onEditAccount={(acc) => {
              setEditingAccount(acc);
              setModalOpen(true);
            }}
            onAddAccount={() => {
              setEditingAccount(null);
              setModalOpen(true);
            }}
            onGoOAuth={() => setActiveSection('oauth')}
            onJumpToVaultKey={handleJumpToVaultKey}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        )}

        {activeSection === 'vault' && (
          <VaultSection
            vault={vault}
            onePassword={onePassword}
            accounts={accounts}
            initialSearch={vaultSearchJump}
            onClearInitialSearch={clearVaultSearchJump}
            onJumpToAccount={handleJumpToAccount}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        )}

        {activeSection === 'oauth' && (
          <OAuthSection
            googleOAuthApp={googleOAuthApp}
            accounts={accounts}
            oauthSession={oauthSession}
            onSetOAuthSession={setOauthSession}
            onJumpToAccount={handleJumpToAccount}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        )}

        {activeSection === 'storage' && (
          <StorageSection
            cacheStats={cacheStats}
            settings={settings}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        )}

        {activeSection === 'updates' && (
          <UpdatesSection
            updateStatus={effectiveUpdateStatus}
            updateSettings={
              settings?.update ?? {
                autoCheck: true,
                behavior: 'notify',
                checkIntervalHours: 12,
              }
            }
            onUpdateStatusChange={(s) => onUpdateStatusChange?.(s)}
            onRefresh={onRefresh}
            onNotify={onNotify}
            autoTriggerCheckCount={updateCheckNonce}
          />
        )}
      </section>

      <AccountModal
        open={modalOpen}
        editingAccount={editingAccount}
        presets={presets}
        googleOAuthConfigured={googleOAuthApp.configured}
        onClose={() => setModalOpen(false)}
        onSaved={async (savedId) => {
          setSelectedAccountId(savedId);
          await onRefresh();
        }}
        onNotify={onNotify}
        onSwitchToGoogleOAuth={() => setActiveSection('oauth')}
      />
    </div>
  );
};
