import React, { useRef, useState } from 'react';
import { ArrowRight, Copy, Globe, Upload } from 'lucide-react';
import { bridge } from '../../bridge.js';
import type { GoogleOAuthAppStatus, RedactedAccount } from '../../types.js';

interface OAuthSessionState {
  sessionId: string;
  status: string;
  authUrl: string;
}

interface Props {
  googleOAuthApp: GoogleOAuthAppStatus;
  accounts: RedactedAccount[];
  oauthSession: OAuthSessionState | null;
  onSetOAuthSession: (s: OAuthSessionState | null) => void;
  onJumpToAccount: (accountId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const OAuthSection: React.FC<Props> = ({
  googleOAuthApp,
  accounts,
  oauthSession,
  onSetOAuthSession,
  onJumpToAccount,
  onRefresh,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [oauthAlias, setOauthAlias] = useState('');
  const [oauthLabel, setOauthLabel] = useState('');
  const [oauthProxy, setOauthProxy] = useState('');
  const [importingOAuth, setImportingOAuth] = useState(false);

  const oauthAccounts = accounts.filter((a) => a.authMode === 'oauth2');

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
      const res = await bridge.callTool<OAuthSessionState>('app_google_oauth_start', {
        accountId: oauthAlias.trim() || undefined,
        label: oauthLabel.trim() || undefined,
        proxy: oauthProxy.trim() || undefined,
        openBrowser: true,
      });
      onSetOAuthSession(res);
      setOauthAlias('');
      setOauthLabel('');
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
      onSetOAuthSession(null);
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
    <div className="settings-section-fill">
      <div className="settings-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Google OAuth2</h2>
          <span
            className={`badge ${googleOAuthApp.configured ? 'badge-success' : 'badge-warning'}`}
          >
            {googleOAuthApp.configured ? '凭证已就绪' : '未导入凭证'}
          </span>
        </div>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          已接入 {oauthAccounts.length} 个 Gmail 账号
        </span>
      </div>

      <div className="settings-scroll-body">
        <div className="settings-max">
          {/* Card 1: Client Credentials */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Globe size={16} /> OAuth2 客户端凭证（`client_secret_*.json`）
              </h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                  <Upload size={13} />
                  {googleOAuthApp.configured ? '更换凭证 JSON' : '导入凭证 JSON'}
                </button>
              </div>
            </div>

            <div className="detail-kv-grid">
              <div className="detail-kv-item">
                <span className="detail-kv-label">凭证状态</span>
                <span className="detail-kv-value">
                  {googleOAuthApp.configured ? (
                    <span className="badge badge-success">
                      已就绪 · {googleOAuthApp.clientIdPreview}
                    </span>
                  ) : (
                    <span className="badge badge-warning">未导入</span>
                  )}
                </span>
              </div>
              <div className="detail-kv-item">
                <span className="detail-kv-label">项目 / 客户端类型</span>
                <span className="detail-kv-value">
                  {googleOAuthApp.configured
                    ? `${googleOAuthApp.projectId || 'Google Cloud'} (${googleOAuthApp.clientType || 'installed'})`
                    : '请从 Google Cloud Console 下载 Desktop OAuth JSON'}
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: One-Click Login */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">浏览器一键接入新 Gmail（Loopback + PKCE）</h3>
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary"
                  disabled={!googleOAuthApp.configured}
                  onClick={startGoogleLogin}
                >
                  <Globe size={14} /> 使用 Google 浏览器一键登录
                </button>
                {!googleOAuthApp.configured && (
                  <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                    请先在上方导入 Google Desktop `client_secret_*.json`
                  </span>
                )}
              </div>
            ) : (
              <div className="card" style={{ padding: 12, background: 'var(--bg-primary)', gap: 8 }}>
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

          {/* Card 3: Connected OAuth Accounts */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">已通过 OAuth2 接入的 Gmail 账号</h3>
              <span className="badge">{oauthAccounts.length} 个</span>
            </div>

            {oauthAccounts.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-tertiary)' }}>
                暂无通过 OAuth2 接入的 Gmail 账号。
              </div>
            ) : (
              <div className="vault-keys-list">
                {oauthAccounts.map((acc) => (
                  <button
                    type="button"
                    key={acc.id}
                    className="oauth-account-row"
                    onClick={() => onJumpToAccount(acc.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                      <span className="badge badge-gmail">GMAIL</span>
                      <strong style={{ fontSize: 13 }}>{acc.label || acc.id}</strong>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{acc.email}</span>
                      {acc.proxy && <span className="badge">代理: {acc.proxy}</span>}
                    </div>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--accent)', flexShrink: 0 }}>
                      查看账号 <ArrowRight size={13} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
