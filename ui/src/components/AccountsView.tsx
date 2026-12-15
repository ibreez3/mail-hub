import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Unlock,
  Upload,
  Wifi,
} from 'lucide-react';
import { bridge } from '../bridge.js';
import { formatBytes } from './mail/utils.js';
import type {
  AccountPolicy,
  AuthMode,
  BootstrapPayload,
  ProviderType,
  RedactedAccount,
} from '../types.js';

interface Props {
  bootstrap: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

const POLICY_ITEMS: Array<{ key: keyof AccountPolicy; label: string }> = [
  { key: 'allowRead', label: '读信/搜索' },
  { key: 'allowDraft', label: '保存草稿' },
  { key: 'allowMarkRead', label: '标记已读/星标' },
  { key: 'allowMove', label: '移动文件夹' },
  { key: 'allowSend', label: '允许发信' },
  { key: 'allowDelete', label: '允许删除' },
];

export const AccountsView: React.FC<Props> = ({ bootstrap, onRefresh, onNotify }) => {
  const { vault, onePassword, googleOAuthApp, accounts, presets, cacheStats, settings } = bootstrap;

  const [cacheMaxMB, setCacheMaxMB] = useState(settings?.cache?.maxCacheMB ?? 1024);
  const [cacheRetentionDays, setCacheRetentionDays] = useState(settings?.cache?.bodyRetentionDays ?? 180);
  const [cacheInitialSync, setCacheInitialSync] = useState(settings?.cache?.initialSyncCount ?? 300);
  const [busyCache, setBusyCache] = useState(false);

  useEffect(() => {
    if (settings?.cache) {
      setCacheMaxMB(settings.cache.maxCacheMB);
      setCacheRetentionDays(settings.cache.bodyRetentionDays);
      setCacheInitialSync(settings.cache.initialSyncCount);
    }
  }, [settings?.cache]);

  const runCacheAction = async (action: 'prune' | 'vacuum' | 'clear') => {
    if (action === 'clear' && !window.confirm('清空本地 SQLite 缓存将删除所有已缓存邮件列表、正文与附件（不影响服务器邮件和本地账号密钥）。确认清空？')) {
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

  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyValue, setNewKeyValue] = useState('');
  const [masterPassphrase, setMasterPassphrase] = useState('');
  const [busyVault, setBusyVault] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  // Google One-Click OAuth state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [oauthAlias, setOauthAlias] = useState('');
  const [oauthLabel, setOauthLabel] = useState('');
  const [oauthProxy, setOauthProxy] = useState('');
  const [importingOAuth, setImportingOAuth] = useState(false);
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
          setOauthAlias('');
          setOauthLabel('');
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

  // Add/Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [formId, setFormId] = useState('');
  const [formLabel, setFormLabel] = useState('');
  const [formProvider, setFormProvider] = useState<ProviderType>('163');
  const [formEmail, setFormEmail] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formAuthMode, setFormAuthMode] = useState<AuthMode>('password');
  const [secretMode, setSecretMode] = useState<'new-vault' | 'existing-ref'>('new-vault');
  const [formSecretValue, setFormSecretValue] = useState('');
  const [formSecretRef, setFormSecretRef] = useState('');
  const [formOpAccount, setFormOpAccount] = useState('');
  const [formProxy, setFormProxy] = useState('');
  const [formImapHost, setFormImapHost] = useState('imap.163.com');
  const [formImapPort, setFormImapPort] = useState(993);
  const [formSmtpHost, setFormSmtpHost] = useState('smtp.163.com');
  const [formSmtpPort, setFormSmtpPort] = useState(465);
  const [formSendId, setFormSendId] = useState(true);
  const [formClientIdRef, setFormClientIdRef] = useState('');
  const [formClientSecretRef, setFormClientSecretRef] = useState('');
  const [formRefreshTokenRef, setFormRefreshTokenRef] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);

  const applyPreset = (provider: ProviderType) => {
    setFormProvider(provider);
    const preset = presets[provider];
    if (preset) {
      setFormImapHost(preset.imap.host);
      setFormImapPort(preset.imap.port);
      setFormSmtpHost(preset.smtp.host);
      setFormSmtpPort(preset.smtp.port);
      setFormSendId(Boolean(preset.imap.sendId));
    }
  };

  const openAddModal = () => {
    setFormId('');
    setFormLabel('');
    applyPreset('163');
    setFormEmail('');
    setFormUsername('');
    setFormAuthMode('password');
    setSecretMode('new-vault');
    setFormSecretValue('');
    setFormSecretRef('');
    setFormOpAccount('');
    setFormProxy('');
    setFormClientIdRef('');
    setFormClientSecretRef('');
    setFormRefreshTokenRef('');
    setModalOpen(true);
  };

  const openEditModal = (acc: RedactedAccount) => {
    setFormId(acc.id);
    setFormLabel(acc.label || '');
    setFormProvider(acc.provider);
    setFormEmail(acc.email);
    setFormUsername(acc.username || '');
    setFormAuthMode(acc.authMode);
    setSecretMode('existing-ref');
    setFormSecretValue('');
    setFormSecretRef(acc.secretRefPreview || '');
    setFormClientIdRef(acc.oauth2?.clientIdRef || '');
    setFormClientSecretRef(acc.oauth2?.clientSecretRef || '');
    setFormRefreshTokenRef(acc.oauth2?.refreshTokenRef || '');
    setFormOpAccount(acc.opAccount || '');
    setFormProxy(acc.proxy || '');
    setFormImapHost(acc.imap.host);
    setFormImapPort(acc.imap.port);
    setFormSmtpHost(acc.smtp.host);
    setFormSmtpPort(acc.smtp.port);
    setFormSendId(Boolean(acc.imap.sendId));
    setModalOpen(true);
  };

  const initVaultMode = async (mode: 'keychain' | 'keyfile' | 'passphrase') => {
    if (mode === 'passphrase' && !masterPassphrase.trim()) {
      onNotify('请输入主口令', true);
      return;
    }
    setBusyVault(true);
    try {
      await bridge.callTool('app_vault_init', {
        unlockMode: mode,
        masterKey: mode === 'passphrase' ? masterPassphrase.trim() : undefined,
      });
      setMasterPassphrase('');
      await onRefresh();
      onNotify('本地加密库初始化成功');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyVault(false);
    }
  };

  const resetVault = async (mode: 'keychain' | 'keyfile') => {
    const ok = window.confirm(
      '重置本地加密库会清空旧 vault.enc 中无法解密的密钥，但会保留账号列表（之后重新填入授权码即可）。确认重置？'
    );
    if (!ok) return;
    setBusyVault(true);
    try {
      await bridge.callTool('app_vault_init', {
        unlockMode: mode,
        overwrite: true,
      });
      await onRefresh();
      onNotify('已重新初始化本地加密库，请重新填入各账号授权码或导入 Google OAuth 凭证');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyVault(false);
    }
  };

  const saveSecretToVault = async () => {
    if (!newKeyName.trim() || !newKeyValue.trim()) {
      onNotify('请填写密钥名称和密钥值', true);
      return;
    }
    setBusyVault(true);
    try {
      await bridge.callTool('app_vault_set', {
        key: newKeyName.trim(),
        value: newKeyValue.trim(),
        masterKey: masterPassphrase.trim() || undefined,
      });
      setNewKeyName('');
      setNewKeyValue('');
      await onRefresh();
      onNotify('已加密存入本地 Vault');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyVault(false);
    }
  };

  const deleteVaultSecret = async (key: string) => {
    setBusyVault(true);
    try {
      await bridge.callTool('app_vault_delete', { key });
      await onRefresh();
      onNotify(`已删除密钥 ${key}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyVault(false);
    }
  };

  const saveAccount = async () => {
    if (!formId.trim() || !formEmail.trim()) {
      onNotify('请填写账号别名和邮箱地址', true);
      return;
    }
    setSavingAccount(true);
    try {
      await bridge.callTool('app_save_account', {
        id: formId.trim(),
        label: formLabel.trim() || undefined,
        provider: formProvider,
        email: formEmail.trim(),
        username: formUsername.trim() || undefined,
        authMode: formAuthMode,
        secretValue:
          formAuthMode === 'password' && secretMode === 'new-vault'
            ? formSecretValue
            : undefined,
        secretRef:
          formAuthMode === 'password' && secretMode === 'existing-ref'
            ? formSecretRef.trim()
            : undefined,
        oauth2:
          formAuthMode === 'oauth2'
            ? {
                clientIdRef: formClientIdRef.trim(),
                clientSecretRef: formClientSecretRef.trim(),
                refreshTokenRef: formRefreshTokenRef.trim(),
              }
            : undefined,
        opAccount: formOpAccount.trim() || undefined,
        imapHost: formImapHost.trim(),
        imapPort: Number(formImapPort),
        sendId: formSendId,
        smtpHost: formSmtpHost.trim(),
        smtpPort: Number(formSmtpPort),
        proxy: formProxy.trim() || undefined,
      });
      setModalOpen(false);
      await onRefresh();
      onNotify(`账号 ${formId.trim()} 已保存`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSavingAccount(false);
    }
  };

  const togglePolicy = async (acc: RedactedAccount, key: keyof AccountPolicy) => {
    try {
      await bridge.callTool('app_update_policy', {
        id: acc.id,
        policy: { [key]: !acc.policy[key] },
      });
      await onRefresh();
      onNotify(`已更新 ${acc.id} 权限策略`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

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

  const removeAccount = async (id: string) => {
    try {
      await bridge.callTool('app_remove_account', { id });
      await onRefresh();
      onNotify(`已移除账号 ${id}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleUploadOAuthJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingOAuth(true);
    try {
      const jsonContent = await file.text();
      await bridge.callTool('app_google_import_oauth', { jsonContent });
      await onRefresh();
      onNotify('Google OAuth2 客户端凭证已加密导入本地 Vault');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setImportingOAuth(false);
    }
  };

  const startGoogleLogin = async () => {
    try {
      const res = await bridge.callTool<{
        sessionId: string;
        status: string;
        authUrl: string;
      }>('app_google_oauth_start', {
        accountId: oauthAlias.trim() || undefined,
        label: oauthLabel.trim() || undefined,
        proxy: oauthProxy.trim() || undefined,
        openBrowser: true,
      });
      setOauthSession(res);
      onNotify('已拉起浏览器进行 Google 授权，请在浏览器中完成确认');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const cancelGoogleLogin = async () => {
    if (!oauthSession) return;
    try {
      await bridge.callTool('app_google_oauth_cancel', {
        sessionId: oauthSession.sessionId,
      });
      setOauthSession(null);
      onNotify('已取消本次 Google 授权');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const copyAuthUrl = async () => {
    if (!oauthSession) return;
    try {
      await navigator.clipboard.writeText(oauthSession.authUrl);
      onNotify('已复制授权链接，可粘贴到其他 Chrome 账号窗口打开');
    } catch {
      onNotify('请手动复制下方链接', true);
    }
  };

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="card-header">
          <div>
            <h2 style={{ margin: 0, fontSize: 19 }}>账号与本地密钥管理中心</h2>
            <div style={{ color: 'var(--text-secondary)', fontSize: 12.5, marginTop: 2 }}>
              配置目录：{bootstrap.configDir}（所有授权码仅本地加密保存或由 1Password 读取，永不经过 AI 模型）
            </div>
          </div>
          <button className="btn btn-primary" onClick={openAddModal}>
            <Plus size={15} /> 添加邮箱账号
          </button>
        </div>

        {/* Secret backends */}
        <div className="grid-2">
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                {vault.canUnlock ? <Unlock size={16} /> : <Lock size={16} />}
                本地 AES-256-GCM 加密库
              </h3>
              <span
                className={`badge ${
                  !vault.exists
                    ? 'badge-warning'
                    : vault.canUnlock
                    ? 'badge-success'
                    : 'badge-danger'
                }`}
              >
                {!vault.exists ? '未初始化' : vault.canUnlock ? '已解锁' : '已锁定'}
              </span>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              文件：{vault.vaultPath}
            </div>

            {!vault.exists ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12.5 }}>选择本地加密库主密钥托管方式：</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {vault.keychainSupported && (
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={busyVault}
                      onClick={() => initVaultMode('keychain')}
                    >
                      初始化 + macOS 钥匙串（推荐）
                    </button>
                  )}
                  <button
                    className="btn btn-sm"
                    disabled={busyVault}
                    onClick={() => initVaultMode('keyfile')}
                  >
                    初始化 + 本地 0600 密钥文件
                  </button>
                </div>
              </div>
            ) : (
              <>
                {vault.unlockError && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, color: 'var(--danger)' }}>
                      {vault.unlockError}
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {vault.keychainSupported && (
                        <button
                          className="btn btn-sm btn-danger"
                          disabled={busyVault}
                          onClick={() => resetVault('keychain')}
                        >
                          重新初始化加密库（macOS 钥匙串）
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-danger"
                        disabled={busyVault}
                        onClick={() => resetVault('keyfile')}
                      >
                        重新初始化加密库（本地密钥文件）
                      </button>
                    </div>
                  </div>
                )}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    placeholder="密钥名称，如 163_main_password"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                  />
                  <input
                    className="input"
                    type="password"
                    placeholder="授权码 / App Password"
                    value={newKeyValue}
                    onChange={(e) => setNewKeyValue(e.target.value)}
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={busyVault}
                    onClick={saveSecretToVault}
                  >
                    存入
                  </button>
                </div>
                {vault.keys.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {vault.keys.map((k) => (
                      <span
                        key={k}
                        className="badge"
                        style={{ padding: '4px 8px', gap: 6 }}
                      >
                        <KeyRound size={11} />
                        vault://{k}
                        <button
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: 0,
                            display: 'inline-flex',
                            color: 'var(--danger)',
                          }}
                          title="删除该密钥"
                          onClick={() => deleteVaultSecret(k)}
                        >
                          <Trash2 size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Shield size={16} /> 1Password CLI (`op://`)
              </h3>
              <span
                className={`badge ${onePassword.available ? 'badge-success' : 'badge-warning'}`}
              >
                {onePassword.available ? `可用 v${onePassword.version}` : '未检测到 op'}
              </span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              {onePassword.available
                ? '可在添加账号时直接填写 op://<Vault>/<Item>/<Field> 引用 1Password 中的授权码。'
                : '本机尚未安装 1Password CLI。如需使用 1Password 托管，可先在终端运行 brew install --cask 1password-cli 并在桌面端开启 CLI 集成。'}
            </div>
            <pre className="code-block" style={{ fontSize: 11.5 }}>
              {`op://Private/163-Main/password\nop://Private/Gmail-Work/app-password`}
            </pre>
          </div>
        </div>

        {/* Google One-Click OAuth2 Card */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Globe size={16} /> Google 一键 OAuth2 登录（免填 Refresh Token）
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                className={`badge ${googleOAuthApp.configured ? 'badge-success' : 'badge-warning'}`}
              >
                {googleOAuthApp.configured
                  ? `已就绪 · ${googleOAuthApp.clientIdPreview}`
                  : '未导入 OAuth 凭证'}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={handleUploadOAuthJson}
              />
              <button
                className="btn btn-sm"
                disabled={importingOAuth}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} /> {googleOAuthApp.configured ? '更换凭证 JSON' : '导入凭证 JSON'}
              </button>
            </div>
          </div>

          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            基于本地随机回环端口（Loopback + PKCE）：点击登录拉起浏览器授权后，Refresh Token 会自动加密写入本机 `vault.enc` 并接入 Gmail 账号，支持反复添加多个 Gmail。
          </div>

          <div className="grid-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            <div className="form-field">
              <label className="form-label">账号别名（可选，留空自动按邮箱生成）</label>
              <input
                className="input"
                value={oauthAlias}
                onChange={(e) => setOauthAlias(e.target.value)}
                placeholder="如 gmail_work"
                disabled={Boolean(oauthSession)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">显示名称（可选）</label>
              <input
                className="input"
                value={oauthLabel}
                onChange={(e) => setOauthLabel(e.target.value)}
                placeholder="如 工作 Gmail"
                disabled={Boolean(oauthSession)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">代理地址（换取 Token 与收发均走此代理）</label>
              <input
                className="input"
                value={oauthProxy}
                onChange={(e) => setOauthProxy(e.target.value)}
                placeholder="socks5://127.0.0.1:7890 或 http://..."
                disabled={Boolean(oauthSession)}
              />
            </div>
          </div>

          {!oauthSession ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                className="btn btn-primary"
                disabled={!googleOAuthApp.configured}
                onClick={startGoogleLogin}
              >
                <Globe size={14} /> 使用 Google 浏览器一键登录
              </button>
              {!googleOAuthApp.configured && (
                <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                  请先点击右上角导入 Google Desktop `client_secret_*.json`
                </span>
              )}
            </div>
          ) : (
            <div
              className="card"
              style={{ padding: 12, background: 'var(--bg-primary)', gap: 8 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>
                  {oauthSession.status === 'exchanging'
                    ? '正在通过本地代理换取 Refresh Token...'
                    : '等待浏览器完成 Google 授权...'}
                </strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm" onClick={copyAuthUrl}>
                    <Copy size={13} /> 复制授权链接（换浏览器窗口用）
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={cancelGoogleLogin}>
                    取消
                  </button>
                </div>
              </div>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  wordBreak: 'break-all',
                }}
              >
                {oauthSession.authUrl}
              </div>
            </div>
          )}
        </div>

        {/* Storage & Cache Card */}
        {cacheStats && (
          <div className="card">
            <div className="card-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Database size={16} />
                <h3 className="card-title">存储与缓存（SQLite + Brotli 增量同步）</h3>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-sm"
                  disabled={busyCache}
                  onClick={() => runCacheAction('prune')}
                >
                  清理过期
                </button>
                <button
                  className="btn btn-sm"
                  disabled={busyCache}
                  onClick={() => runCacheAction('vacuum')}
                >
                  <RefreshCw size={12} /> 压缩整理
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  disabled={busyCache}
                  onClick={() => runCacheAction('clear')}
                >
                  清空缓存
                </button>
              </div>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <span>
                <HardDrive size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                数据库：<code>{cacheStats.dbPath}</code>
              </span>
              <span>
                磁盘占用：<strong>{formatBytes(cacheStats.totalDiskBytes)}</strong>
              </span>
              <span>
                已缓存：<strong>{cacheStats.messagesCount}</strong> 封信头 /{' '}
                <strong>{cacheStats.bodiesCount}</strong> 篇正文 /{' '}
                <strong>{cacheStats.blobsCount}</strong> 个去重附件块
              </span>
              <span>
                Brotli 压缩率：<strong>{Math.round(cacheStats.compressionRatio * 100)}%</strong>
              </span>
            </div>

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
              <div className="form-field" style={{ justifyContent: 'flex-end' }}>
                <button
                  className="btn btn-primary"
                  disabled={busyCache}
                  onClick={saveCacheConfig}
                >
                  保存缓存策略
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Account Cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {accounts.map((acc) => (
            <div key={acc.id} className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span
                    className={`badge ${acc.provider === 'gmail' ? 'badge-gmail' : 'badge-163'}`}
                  >
                    {acc.provider.toUpperCase()}
                  </span>
                  <strong style={{ fontSize: 15 }}>
                    {acc.label ? `${acc.label} (${acc.id})` : acc.id}
                  </strong>
                  <span style={{ color: 'var(--text-secondary)' }}>{acc.email}</span>
                  <span className="badge">{acc.secretRefPreview || acc.secretBackend}</span>
                  {acc.proxy && <span className="badge">代理: {acc.proxy}</span>}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="btn btn-sm"
                    disabled={testingId === acc.id}
                    onClick={() => runAccountTest(acc.id)}
                  >
                    <Wifi size={13} /> {testingId === acc.id ? '测试中...' : '测试连接'}
                  </button>
                  <button className="btn btn-sm" onClick={() => openEditModal(acc)}>
                    编辑
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => removeAccount(acc.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                IMAP: {acc.imap.host}:{acc.imap.port}
                {acc.imap.sendId ? '（自动发送 IMAP ID）' : ''} · SMTP: {acc.smtp.host}:{acc.smtp.port}
              </div>

              <div className="policy-row">
                {POLICY_ITEMS.map((p) => {
                  const enabled = acc.policy[p.key];
                  return (
                    <button
                      key={p.key}
                      className={`policy-chip ${enabled ? 'on' : ''}`}
                      onClick={() => togglePolicy(acc, p.key)}
                    >
                      {enabled && <Check size={12} />}
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {testResults[acc.id] && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  最近测试：{testResults[acc.id]}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <strong style={{ fontSize: 16 }}>添加 / 更新邮箱账号</strong>
              <button className="btn btn-sm" onClick={() => setModalOpen(false)}>
                关闭
              </button>
            </div>

            <div className="grid-2">
              <div className="form-field">
                <label className="form-label">账号别名 ID（英文/数字）</label>
                <input
                  className="input"
                  value={formId}
                  onChange={(e) => setFormId(e.target.value)}
                  placeholder="163_main 或 gmail_work"
                />
              </div>
              <div className="form-field">
                <label className="form-label">显示名称（可选）</label>
                <input
                  className="input"
                  value={formLabel}
                  onChange={(e) => setFormLabel(e.target.value)}
                  placeholder="个人163 / 工作Gmail"
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="form-field">
                <label className="form-label">邮箱类型</label>
                <select
                  className="select"
                  value={formProvider}
                  onChange={(e) => applyPreset(e.target.value as ProviderType)}
                >
                  <option value="163">网易 163 邮箱</option>
                  <option value="126">网易 126 邮箱</option>
                  <option value="yeah">网易 Yeah 邮箱</option>
                  <option value="gmail">Gmail</option>
                  <option value="qq">QQ 邮箱</option>
                  <option value="custom">自定义 IMAP/SMTP</option>
                </select>
              </div>
              <div className="form-field">
                <label className="form-label">认证方式</label>
                <select
                  className="select"
                  value={formAuthMode}
                  onChange={(e) => setFormAuthMode(e.target.value as AuthMode)}
                >
                  <option value="password">授权码 / App Password</option>
                  <option value="oauth2">Gmail OAuth2 Refresh Token</option>
                </select>
              </div>
            </div>

            <div className="grid-2">
              <div className="form-field">
                <label className="form-label">邮箱地址</label>
                <input
                  className="input"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="name@163.com"
                />
              </div>
              <div className="form-field">
                <label className="form-label">按账号代理（可选）</label>
                <input
                  className="input"
                  value={formProxy}
                  onChange={(e) => setFormProxy(e.target.value)}
                  placeholder="socks5://127.0.0.1:7890"
                />
              </div>
            </div>

            {formAuthMode === 'password' ? (
              <div className="card" style={{ padding: 12, background: 'var(--bg-primary)' }}>
                <div style={{ display: 'flex', gap: 12 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="radio"
                      checked={secretMode === 'new-vault'}
                      onChange={() => setSecretMode('new-vault')}
                    />
                    直接加密存入本地 Vault
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="radio"
                      checked={secretMode === 'existing-ref'}
                      onChange={() => setSecretMode('existing-ref')}
                    />
                    使用已有引用 (vault:// / op:// / env://)
                  </label>
                </div>
                {secretMode === 'new-vault' ? (
                  <div className="form-field">
                    <label className="form-label">
                      客户端授权码 / App Password（加密后存入 vault.enc）
                    </label>
                    <input
                      className="input"
                      type="password"
                      value={formSecretValue}
                      onChange={(e) => setFormSecretValue(e.target.value)}
                      placeholder="输入授权码，不会经过任何 AI 模型"
                    />
                  </div>
                ) : (
                  <div className="grid-2">
                    <div className="form-field">
                      <label className="form-label">密钥引用</label>
                      <input
                        className="input"
                        value={formSecretRef}
                        onChange={(e) => setFormSecretRef(e.target.value)}
                        placeholder="op://Private/163/password 或 vault://..."
                      />
                    </div>
                    <div className="form-field">
                      <label className="form-label">1Password Account（可选）</label>
                      <input
                        className="input"
                        value={formOpAccount}
                        onChange={(e) => setFormOpAccount(e.target.value)}
                        placeholder="my"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="card" style={{ padding: 12, background: 'var(--bg-primary)' }}>
                <div className="form-field">
                  <label className="form-label">Client ID 引用</label>
                  <input
                    className="input"
                    value={formClientIdRef}
                    onChange={(e) => setFormClientIdRef(e.target.value)}
                    placeholder="vault://gmail_client_id 或 op://..."
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Client Secret 引用</label>
                  <input
                    className="input"
                    value={formClientSecretRef}
                    onChange={(e) => setFormClientSecretRef(e.target.value)}
                    placeholder="vault://gmail_client_secret"
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Refresh Token 引用</label>
                  <input
                    className="input"
                    value={formRefreshTokenRef}
                    onChange={(e) => setFormRefreshTokenRef(e.target.value)}
                    placeholder="vault://gmail_refresh_token"
                  />
                </div>
              </div>
            )}

            <div className="grid-2">
              <div className="form-field">
                <label className="form-label">IMAP Host : Port</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    value={formImapHost}
                    onChange={(e) => setFormImapHost(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ width: 84 }}
                    type="number"
                    value={formImapPort}
                    onChange={(e) => setFormImapPort(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="form-field">
                <label className="form-label">SMTP Host : Port</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    value={formSmtpHost}
                    onChange={(e) => setFormSmtpHost(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ width: 84 }}
                    type="number"
                    value={formSmtpPort}
                    onChange={(e) => setFormSmtpPort(Number(e.target.value))}
                  />
                </div>
              </div>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={formSendId}
                onChange={(e) => setFormSendId(e.target.checked)}
              />
              登录后发送 RFC 2971 IMAP ID（网易 163/126/Yeah 必选，防止 Unsafe Login）
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button className="btn" onClick={() => setModalOpen(false)}>
                取消
              </button>
              <button
                className="btn btn-primary"
                disabled={savingAccount}
                onClick={saveAccount}
              >
                {savingAccount ? '保存中...' : '保存账号'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
