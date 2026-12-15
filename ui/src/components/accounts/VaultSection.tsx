import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  KeyRound,
  Lock,
  Search,
  Shield,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { bridge } from '../../bridge.js';
import type {
  OnePasswordStatus,
  RedactedAccount,
  VaultStatus,
} from '../../types.js';

interface Props {
  vault: VaultStatus;
  onePassword: OnePasswordStatus;
  accounts: RedactedAccount[];
  initialSearch: string;
  onClearInitialSearch: () => void;
  onJumpToAccount: (accountId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

type KeyCategory = 'all' | 'account' | 'oauth' | 'unused';

interface KeyUsage {
  key: string;
  ref: string;
  category: Exclude<KeyCategory, 'all'>;
  isSystemOAuth: boolean;
  accounts: RedactedAccount[];
}

export const VaultSection: React.FC<Props> = ({
  vault,
  onePassword,
  accounts,
  initialSearch,
  onClearInitialSearch,
  onJumpToAccount,
  onRefresh,
  onNotify,
}) => {
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyValue, setNewKeyValue] = useState('');
  const [masterPassphrase, setMasterPassphrase] = useState('');
  const [busyVault, setBusyVault] = useState(false);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<KeyCategory>('all');

  useEffect(() => {
    if (initialSearch) {
      setSearch(initialSearch);
      setCategoryFilter('all');
      onClearInitialSearch();
    }
  }, [initialSearch, onClearInitialSearch]);

  const keyUsages = useMemo<KeyUsage[]>(() => {
    return vault.keys.map((k) => {
      const ref = `vault://${k}`;
      const isSystemOAuth =
        k === 'google_oauth_client_id' || k === 'google_oauth_client_secret';

      const linkedPasswordAccounts: RedactedAccount[] = [];
      const linkedOAuthAccounts: RedactedAccount[] = [];

      for (const acc of accounts) {
        const matchedPassword = acc.secretRefPreview === ref;
        const matchedOAuth =
          acc.oauth2?.clientIdRef === ref ||
          acc.oauth2?.clientSecretRef === ref ||
          acc.oauth2?.refreshTokenRef === ref;

        if (matchedOAuth) {
          linkedOAuthAccounts.push(acc);
        } else if (matchedPassword) {
          linkedPasswordAccounts.push(acc);
        }
      }

      const linkedAll = [...linkedOAuthAccounts, ...linkedPasswordAccounts];
      const category: Exclude<KeyCategory, 'all'> =
        isSystemOAuth || linkedOAuthAccounts.length > 0
          ? 'oauth'
          : linkedPasswordAccounts.length > 0
          ? 'account'
          : 'unused';

      return {
        key: k,
        ref,
        category,
        isSystemOAuth,
        accounts: linkedAll,
      };
    });
  }, [vault.keys, accounts]);

  const categoryCounts = useMemo(() => {
    const counts = { all: keyUsages.length, account: 0, oauth: 0, unused: 0 };
    for (const item of keyUsages) {
      counts[item.category] += 1;
    }
    return counts;
  }, [keyUsages]);

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    return keyUsages.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      if (item.key.toLowerCase().includes(q) || item.ref.toLowerCase().includes(q)) {
        return true;
      }
      return item.accounts.some(
        (acc) =>
          acc.id.toLowerCase().includes(q) ||
          (acc.label && acc.label.toLowerCase().includes(q)) ||
          acc.email.toLowerCase().includes(q)
      );
    });
  }, [keyUsages, categoryFilter, search]);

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

  const deleteVaultSecret = async (usage: KeyUsage) => {
    const affected = usage.accounts
      .map((a) => (a.label ? `${a.label} (${a.id})` : a.id))
      .join('、');

    let message = `确认从本地加密库删除密钥 ${usage.ref}？`;
    if (usage.isSystemOAuth && usage.accounts.length > 0) {
      message = `${usage.ref} 是 Google OAuth 客户端凭证，且正被账号「${affected}」使用。删除后这些账号将无法刷新 Token，确认删除？`;
    } else if (usage.isSystemOAuth) {
      message = `${usage.ref} 是 Google OAuth2 客户端凭证。删除后需重新导入凭证 JSON 才能使用一键登录，确认删除？`;
    } else if (usage.accounts.length > 0) {
      message = `密钥 ${usage.ref} 当前正在被以下账号引用：${affected}。删除后这些账号将无法收发邮件，确认删除？`;
    }

    if (!window.confirm(message)) return;

    setBusyVault(true);
    try {
      await bridge.callTool('app_vault_delete', { key: usage.key });
      await onRefresh();
      onNotify(`已删除密钥 ${usage.key}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyVault(false);
    }
  };

  const copyRef = async (ref: string) => {
    try {
      await navigator.clipboard.writeText(ref);
      onNotify(`已复制引用 ${ref}`);
    } catch {
      onNotify('复制失败，请手动复制', true);
    }
  };

  return (
    <div className="settings-section-fill">
      <div className="settings-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>密钥与 1Password</h2>
          <span
            className={`badge ${
              !vault.exists
                ? 'badge-warning'
                : vault.canUnlock
                ? 'badge-success'
                : 'badge-danger'
            }`}
          >
            {!vault.exists ? '未初始化' : vault.canUnlock ? 'Vault 已解锁' : 'Vault 已锁定'}
          </span>
        </div>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          共 {vault.keys.length} 条本地密钥
        </span>
      </div>

      <div className="settings-scroll-body">
        <div className="settings-max">
          {/* Card 1: Local AES-256-GCM Vault */}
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
              文件：<code>{vault.vaultPath}</code>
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

                <div className="vault-add-row">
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
                    className="btn btn-primary btn-sm vault-save-btn"
                    disabled={busyVault}
                    onClick={saveSecretToVault}
                  >
                    存入
                  </button>
                </div>

                {vault.keys.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div className="vault-filter-bar">
                      <div className="search-input-wrap" style={{ flex: 1, minWidth: 200 }}>
                        <Search size={13} className="search-input-icon" />
                        <input
                          className="input search-input-field"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="搜索密钥名或关联账号..."
                        />
                        {search && (
                          <button
                            type="button"
                            className="search-clear-btn"
                            title="清空搜索"
                            onClick={() => setSearch('')}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>

                      <div className="filter-pills-row">
                        <button
                          type="button"
                          className={`filter-pill ${categoryFilter === 'all' ? 'active' : ''}`}
                          onClick={() => setCategoryFilter('all')}
                        >
                          全部 ({categoryCounts.all})
                        </button>
                        <button
                          type="button"
                          className={`filter-pill ${categoryFilter === 'account' ? 'active' : ''}`}
                          onClick={() => setCategoryFilter('account')}
                        >
                          账号密钥 ({categoryCounts.account})
                        </button>
                        <button
                          type="button"
                          className={`filter-pill ${categoryFilter === 'oauth' ? 'active' : ''}`}
                          onClick={() => setCategoryFilter('oauth')}
                        >
                          OAuth 凭证 ({categoryCounts.oauth})
                        </button>
                        <button
                          type="button"
                          className={`filter-pill ${categoryFilter === 'unused' ? 'active' : ''}`}
                          onClick={() => setCategoryFilter('unused')}
                        >
                          未引用 ({categoryCounts.unused})
                        </button>
                      </div>
                    </div>

                    {filteredKeys.length === 0 ? (
                      <div style={{ padding: '16px 8px', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 12 }}>
                        没有符合条件的密钥
                      </div>
                    ) : (
                      <div className="vault-keys-list">
                        {filteredKeys.map((usage) => (
                          <div key={usage.key} className="vault-key-row">
                            <div className="vault-key-main">
                              <span className="vault-key-ref">
                                <KeyRound size={12} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                                <span>{usage.ref}</span>
                              </span>

                              <button
                                type="button"
                                className="btn-inline-icon"
                                title="复制引用"
                                onClick={() => copyRef(usage.ref)}
                              >
                                <Copy size={12} />
                              </button>

                              <span
                                className={`badge ${
                                  usage.isSystemOAuth
                                    ? 'badge-gmail'
                                    : usage.category === 'oauth'
                                    ? 'badge-gmail'
                                    : usage.category === 'account'
                                    ? 'badge-success'
                                    : ''
                                }`}
                              >
                                {usage.isSystemOAuth
                                  ? '系统 OAuth'
                                  : usage.category === 'oauth'
                                  ? 'OAuth Token'
                                  : usage.category === 'account'
                                  ? '账号授权码'
                                  : '未引用'}
                              </span>
                            </div>

                            <div className="vault-key-links">
                              {usage.isSystemOAuth && (
                                <span className="badge">Google OAuth 客户端凭证</span>
                              )}
                              {usage.accounts.map((acc) => (
                                <button
                                  type="button"
                                  key={acc.id}
                                  className="badge badge-link"
                                  title={`跳转到账号 ${acc.id}`}
                                  onClick={() => onJumpToAccount(acc.id)}
                                >
                                  {acc.label || acc.id}
                                </button>
                              ))}
                              {!usage.isSystemOAuth && usage.accounts.length === 0 && (
                                <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                                  未被账号引用
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={busyVault}
                              title="删除该密钥"
                              onClick={() => deleteVaultSecret(usage)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Card 2: 1Password CLI */}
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
      </div>
    </div>
  );
};
