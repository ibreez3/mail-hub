import React, { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import { bridge } from '../../bridge.js';
import type {
  AuthMode,
  ProviderPreset,
  ProviderType,
  RedactedAccount,
} from '../../types.js';

interface Props {
  open: boolean;
  editingAccount: RedactedAccount | null;
  presets: Record<ProviderType, ProviderPreset>;
  googleOAuthConfigured: boolean;
  onClose: () => void;
  onSaved: (accountId: string) => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  onSwitchToGoogleOAuth: () => void;
}

export const AccountModal: React.FC<Props> = ({
  open,
  editingAccount,
  presets,
  googleOAuthConfigured,
  onClose,
  onSaved,
  onNotify,
  onSwitchToGoogleOAuth,
}) => {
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

  useEffect(() => {
    if (!open) return;

    if (editingAccount) {
      setFormId(editingAccount.id);
      setFormLabel(editingAccount.label || '');
      setFormProvider(editingAccount.provider);
      setFormEmail(editingAccount.email);
      setFormUsername(editingAccount.username || '');
      setFormAuthMode(editingAccount.authMode);
      setSecretMode('existing-ref');
      setFormSecretValue('');
      setFormSecretRef(editingAccount.secretRefPreview || '');
      setFormClientIdRef(editingAccount.oauth2?.clientIdRef || '');
      setFormClientSecretRef(editingAccount.oauth2?.clientSecretRef || '');
      setFormRefreshTokenRef(editingAccount.oauth2?.refreshTokenRef || '');
      setFormOpAccount(editingAccount.opAccount || '');
      setFormProxy(editingAccount.proxy || '');
      setFormImapHost(editingAccount.imap.host);
      setFormImapPort(editingAccount.imap.port);
      setFormSmtpHost(editingAccount.smtp.host);
      setFormSmtpPort(editingAccount.smtp.port);
      setFormSendId(Boolean(editingAccount.imap.sendId));
    } else {
      setFormId('');
      setFormLabel('');
      const preset163 = presets['163'];
      setFormProvider('163');
      setFormImapHost(preset163?.imap.host ?? 'imap.163.com');
      setFormImapPort(preset163?.imap.port ?? 993);
      setFormSmtpHost(preset163?.smtp.host ?? 'smtp.163.com');
      setFormSmtpPort(preset163?.smtp.port ?? 465);
      setFormSendId(Boolean(preset163?.imap.sendId ?? true));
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
    }
  }, [open, editingAccount, presets]);

  if (!open) return null;

  const saveAccount = async () => {
    const cleanId = formId.trim();
    if (!cleanId || !formEmail.trim()) {
      onNotify('请填写账号别名和邮箱地址', true);
      return;
    }
    setSavingAccount(true);
    try {
      await bridge.callTool('app_save_account', {
        id: cleanId,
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
      onClose();
      await onSaved(cleanId);
      onNotify(`账号 ${cleanId} 已保存`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSavingAccount(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <strong style={{ fontSize: 16 }}>
            {editingAccount ? `编辑账号 · ${editingAccount.label || editingAccount.id}` : '添加邮箱账号'}
          </strong>
          <button className="btn btn-sm" onClick={onClose}>
            关闭
          </button>
        </div>

        {!editingAccount && (
          <div className="modal-shortcut-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <Globe size={15} style={{ flexShrink: 0, color: 'var(--accent)' }} />
              <span style={{ fontSize: 12.5 }}>
                接入 Gmail 账号？推荐使用 Google 浏览器一键登录
                {googleOAuthConfigured ? '（已就绪，自动保存 Refresh Token）' : '（需先导入 OAuth 凭证 JSON）'}
              </span>
            </div>
            <button
              className="btn btn-sm"
              style={{ flexShrink: 0 }}
              onClick={() => {
                onClose();
                onSwitchToGoogleOAuth();
              }}
            >
              前往一键登录
            </button>
          </div>
        )}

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
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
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
                placeholder="vault://google_oauth_client_id 或 op://..."
              />
            </div>
            <div className="form-field">
              <label className="form-label">Client Secret 引用</label>
              <input
                className="input"
                value={formClientSecretRef}
                onChange={(e) => setFormClientSecretRef(e.target.value)}
                placeholder="vault://google_oauth_client_secret"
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
          <button className="btn" onClick={onClose}>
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
  );
};
