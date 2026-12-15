import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  Globe,
  KeyRound,
  Mail,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { bridge } from '../../bridge.js';
import type { AccountPolicy, ProviderType, RedactedAccount } from '../../types.js';

interface Props {
  accounts: RedactedAccount[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  testingId: string | null;
  testResults: Record<string, string>;
  onTestAccount: (id: string) => Promise<void>;
  onEditAccount: (acc: RedactedAccount) => void;
  onAddAccount: () => void;
  onGoOAuth: () => void;
  onJumpToVaultKey: (keyName: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

const PROVIDER_ORDER: ProviderType[] = ['gmail', '163', '126', 'yeah', 'qq', 'custom'];

const PROVIDER_LABELS: Record<ProviderType, string> = {
  gmail: 'Gmail',
  '163': '网易 163',
  '126': '网易 126',
  yeah: '网易 Yeah',
  qq: 'QQ 邮箱',
  custom: '自定义 IMAP',
};

const POLICY_ITEMS: Array<{ key: keyof AccountPolicy; label: string }> = [
  { key: 'allowRead', label: '读信/搜索' },
  { key: 'allowDraft', label: '保存草稿' },
  { key: 'allowMarkRead', label: '标记已读/星标' },
  { key: 'allowMove', label: '移动文件夹' },
  { key: 'allowSend', label: '允许发信' },
  { key: 'allowDelete', label: '允许删除' },
];

const POLICY_PRESETS: Array<{ label: string; policy: AccountPolicy }> = [
  {
    label: '仅只读',
    policy: {
      allowRead: true,
      allowDraft: false,
      allowMarkRead: false,
      allowMove: false,
      allowSend: false,
      allowDelete: false,
    },
  },
  {
    label: '标准读写',
    policy: {
      allowRead: true,
      allowDraft: true,
      allowMarkRead: true,
      allowMove: true,
      allowSend: false,
      allowDelete: false,
    },
  },
  {
    label: '全部开启',
    policy: {
      allowRead: true,
      allowDraft: true,
      allowMarkRead: true,
      allowMove: true,
      allowSend: true,
      allowDelete: true,
    },
  },
];

function countEnabledPolicies(policy: AccountPolicy): number {
  return POLICY_ITEMS.reduce((acc, item) => acc + (policy[item.key] ? 1 : 0), 0);
}

function getAuthMethodLabel(acc: RedactedAccount): string {
  if (acc.authMode === 'oauth2') return 'Gmail OAuth2 Refresh Token';
  if (acc.secretBackend === 'vault') return '本地 Vault 授权码';
  if (acc.secretBackend === '1password') return '1Password CLI (op://)';
  if (acc.secretBackend === 'env') return '环境变量 (env://)';
  return '密码 / 授权码';
}

function extractVaultKey(acc: RedactedAccount): string | null {
  if (acc.secretRefPreview?.startsWith('vault://')) {
    return acc.secretRefPreview.slice('vault://'.length);
  }
  if (acc.oauth2?.refreshTokenRef?.startsWith('vault://')) {
    return acc.oauth2.refreshTokenRef.slice('vault://'.length);
  }
  return null;
}

export const AccountsSection: React.FC<Props> = ({
  accounts,
  selectedAccountId,
  onSelectAccount,
  testingId,
  testResults,
  onTestAccount,
  onEditAccount,
  onAddAccount,
  onGoOAuth,
  onJumpToVaultKey,
  onRefresh,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | ProviderType>('all');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [busyPolicyId, setBusyPolicyId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const presentProviders = useMemo(() => {
    const counts = new Map<ProviderType, number>();
    for (const acc of accounts) {
      counts.set(acc.provider, (counts.get(acc.provider) ?? 0) + 1);
    }
    return PROVIDER_ORDER.filter((p) => (counts.get(p) ?? 0) > 0).map((p) => ({
      provider: p,
      count: counts.get(p) ?? 0,
    }));
  }, [accounts]);

  const activeProviderFilter =
    providerFilter === 'all' || presentProviders.some((p) => p.provider === providerFilter)
      ? providerFilter
      : 'all';

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (activeProviderFilter !== 'all' && acc.provider !== activeProviderFilter) {
        return false;
      }
      if (!q) return true;
      return [
        acc.label,
        acc.id,
        acc.email,
        acc.provider,
        acc.proxy,
        acc.secretRefPreview,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q));
    });
  }, [accounts, activeProviderFilter, search]);

  const groupedAccounts = useMemo(() => {
    const map = new Map<ProviderType, RedactedAccount[]>();
    for (const acc of filteredAccounts) {
      const bucket = map.get(acc.provider);
      if (bucket) {
        bucket.push(acc);
      } else {
        map.set(acc.provider, [acc]);
      }
    }
    return PROVIDER_ORDER.filter((p) => map.has(p)).map((p) => ({
      provider: p,
      label: PROVIDER_LABELS[p],
      items: map.get(p) ?? [],
    }));
  }, [filteredAccounts]);

  const effectiveSelected = useMemo(() => {
    if (filteredAccounts.length === 0) return null;
    return filteredAccounts.find((a) => a.id === selectedAccountId) ?? filteredAccounts[0];
  }, [filteredAccounts, selectedAccountId]);

  const toggleGroup = (provider: ProviderType) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [provider]: !prev[provider],
    }));
  };

  const togglePolicy = async (acc: RedactedAccount, key: keyof AccountPolicy) => {
    setBusyPolicyId(acc.id);
    try {
      await bridge.callTool('app_update_policy', {
        id: acc.id,
        policy: { [key]: !acc.policy[key] },
      });
      await onRefresh();
      onNotify(`已更新 ${acc.id} 权限策略`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyPolicyId(null);
    }
  };

  const applyPolicyPreset = async (
    acc: RedactedAccount,
    presetLabel: string,
    policy: AccountPolicy
  ) => {
    setBusyPolicyId(acc.id);
    try {
      await bridge.callTool('app_update_policy', {
        id: acc.id,
        policy,
      });
      await onRefresh();
      onNotify(`已将 ${acc.id} 权限设为「${presetLabel}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyPolicyId(null);
    }
  };

  const removeAccount = async (acc: RedactedAccount) => {
    const displayName = acc.label ? `${acc.label} (${acc.id})` : acc.id;
    const confirmed = window.confirm(
      `确认移除邮箱账号「${displayName}」？此操作不会删除本地 Vault 中的密钥或服务器上的邮件。`
    );
    if (!confirmed) return;
    setRemovingId(acc.id);
    try {
      await bridge.callTool('app_remove_account', { id: acc.id });
      await onRefresh();
      onNotify(`已移除账号 ${acc.id}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setRemovingId(null);
    }
  };

  const renderRefPill = (refValue: string | undefined, emptyFallback: string) => {
    if (!refValue) {
      return <span style={{ color: 'var(--text-secondary)' }}>{emptyFallback}</span>;
    }
    if (refValue.startsWith('vault://')) {
      const keyName = refValue.slice('vault://'.length);
      return (
        <button
          type="button"
          className="badge badge-link"
          title="在密钥库中查看"
          onClick={() => onJumpToVaultKey(keyName)}
        >
          <KeyRound size={11} />
          <span style={{ fontFamily: 'var(--font-mono)' }}>{refValue}</span>
        </button>
      );
    }
    return (
      <span className="badge" style={{ fontFamily: 'var(--font-mono)' }}>
        {refValue}
      </span>
    );
  };

  return (
    <div className="settings-section-fill">
      <div className="settings-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>邮箱账号</h2>
          <span className="badge">{accounts.length} 个账号</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={onGoOAuth}>
            <Globe size={14} /> Google 一键登录
          </button>
          <button className="btn btn-primary btn-sm" onClick={onAddAccount}>
            <Plus size={14} /> 添加邮箱
          </button>
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="settings-scroll-body">
          <div className="settings-max">
            <div className="card" style={{ alignItems: 'center', textAlign: 'center', padding: '36px 24px' }}>
              <Mail size={32} style={{ color: 'var(--text-tertiary)' }} />
              <div style={{ fontSize: 15, fontWeight: 600 }}>尚未接入任何邮箱账号</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 420 }}>
                支持网易 163 / 126 / Yeah、Gmail OAuth2 一键授权、QQ 邮箱及任意标准 IMAP/SMTP 账号。所有授权码仅在本地加密托管。
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
                <button className="btn btn-primary" onClick={onAddAccount}>
                  <Plus size={15} /> 添加邮箱账号
                </button>
                <button className="btn" onClick={onGoOAuth}>
                  <Globe size={15} /> Google 一键登录
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="accounts-master-detail">
          {/* L2: Searchable & Grouped Account List */}
          <div className="accounts-list-pane">
            <div className="accounts-list-toolbar">
              <div className="search-input-wrap">
                <Search size={13} className="search-input-icon" />
                <input
                  className="input search-input-field"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索别名、邮箱、代理..."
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

              {presentProviders.length > 1 && (
                <div className="filter-pills-row">
                  <button
                    type="button"
                    className={`filter-pill ${activeProviderFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setProviderFilter('all')}
                  >
                    全部 ({accounts.length})
                  </button>
                  {presentProviders.map(({ provider, count }) => (
                    <button
                      type="button"
                      key={provider}
                      className={`filter-pill ${activeProviderFilter === provider ? 'active' : ''}`}
                      onClick={() => setProviderFilter(provider)}
                    >
                      {PROVIDER_LABELS[provider]} ({count})
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="accounts-list-scroll">
              {groupedAccounts.length === 0 ? (
                <div style={{ padding: '24px 14px', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 12 }}>
                  没有匹配的账号
                </div>
              ) : (
                groupedAccounts.map((group) => {
                  const collapsed = Boolean(collapsedGroups[group.provider]);
                  return (
                    <div key={group.provider} className="account-group-block">
                      <button
                        type="button"
                        className="account-group-header"
                        onClick={() => toggleGroup(group.provider)}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                          <span>{group.label}</span>
                        </span>
                        <span className="badge">{group.items.length}</span>
                      </button>

                      {!collapsed && (
                        <div className="account-group-items">
                          {group.items.map((acc) => {
                            const active = effectiveSelected?.id === acc.id;
                            const enabledCount = countEnabledPolicies(acc.policy);
                            return (
                              <button
                                type="button"
                                key={acc.id}
                                className={`account-list-item ${active ? 'active' : ''}`}
                                onClick={() => onSelectAccount(acc.id)}
                              >
                                <div className="account-list-row1">
                                  <span className="account-list-title">
                                    {acc.label || acc.id}
                                  </span>
                                  <span className="account-list-badges">
                                    {acc.proxy && <span className="mini-pill">代理</span>}
                                    <span className="mini-pill">{enabledCount}/6</span>
                                  </span>
                                </div>
                                <div className="account-list-row2">
                                  <span className="account-list-email">{acc.email}</span>
                                  {acc.label && (
                                    <span className="account-list-id">{acc.id}</span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* L3: Selected Account Inspector */}
          <div className="accounts-detail-pane">
            {!effectiveSelected ? (
              <div className="empty-state">
                <div>无匹配的邮箱账号</div>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setSearch('');
                    setProviderFilter('all');
                  }}
                >
                  清空筛选
                </button>
              </div>
            ) : (
              <>
                <div className="card">
                  <div className="card-header">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span
                          className={`badge ${
                            effectiveSelected.provider === 'gmail' ? 'badge-gmail' : 'badge-163'
                          }`}
                        >
                          {effectiveSelected.provider.toUpperCase()}
                        </span>
                        <strong style={{ fontSize: 16 }}>
                          {effectiveSelected.label || effectiveSelected.id}
                        </strong>
                        <span className="badge" style={{ fontFamily: 'var(--font-mono)' }}>
                          {effectiveSelected.id}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                        {effectiveSelected.email}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        className="btn btn-sm"
                        disabled={testingId === effectiveSelected.id}
                        onClick={() => onTestAccount(effectiveSelected.id)}
                      >
                        <Wifi size={13} />
                        {testingId === effectiveSelected.id ? '测试中...' : '测试连接'}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => onEditAccount(effectiveSelected)}
                      >
                        <Edit3 size={13} /> 编辑
                      </button>
                      <button
                        className="btn btn-sm btn-danger"
                        disabled={removingId === effectiveSelected.id}
                        onClick={() => removeAccount(effectiveSelected)}
                      >
                        <Trash2 size={13} /> 移除
                      </button>
                    </div>
                  </div>
                </div>

                <div className="card">
                  <h3 className="card-title">
                    <KeyRound size={15} /> 连接与认证信息
                  </h3>

                  <div className="detail-kv-grid">
                    <div className="detail-kv-item">
                      <span className="detail-kv-label">认证方式</span>
                      <span className="detail-kv-value">
                        {getAuthMethodLabel(effectiveSelected)}
                      </span>
                    </div>

                    <div className="detail-kv-item">
                      <span className="detail-kv-label">密钥引用</span>
                      <span className="detail-kv-value">
                        {renderRefPill(
                          extractVaultKey(effectiveSelected)
                            ? `vault://${extractVaultKey(effectiveSelected)}`
                            : effectiveSelected.secretRefPreview,
                          effectiveSelected.secretBackend
                        )}
                      </span>
                    </div>

                    <div className="detail-kv-item">
                      <span className="detail-kv-label">IMAP 服务器</span>
                      <span className="detail-kv-value" style={{ fontFamily: 'var(--font-mono)' }}>
                        {effectiveSelected.imap.host}:{effectiveSelected.imap.port}
                        {effectiveSelected.imap.sendId && (
                          <span className="badge" style={{ marginLeft: 6, fontFamily: 'var(--font-sans)' }}>
                            RFC 2971 ID
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="detail-kv-item">
                      <span className="detail-kv-label">SMTP 服务器</span>
                      <span className="detail-kv-value" style={{ fontFamily: 'var(--font-mono)' }}>
                        {effectiveSelected.smtp.host}:{effectiveSelected.smtp.port}
                      </span>
                    </div>

                    <div className="detail-kv-item" style={{ gridColumn: '1 / -1' }}>
                      <span className="detail-kv-label">网络代理</span>
                      <span
                        className="detail-kv-value"
                        style={{
                          fontFamily: effectiveSelected.proxy ? 'var(--font-mono)' : undefined,
                          color: effectiveSelected.proxy ? 'var(--text-primary)' : 'var(--text-tertiary)',
                        }}
                      >
                        {effectiveSelected.proxy || '直连（未配置代理）'}
                      </span>
                    </div>
                  </div>

                  {testResults[effectiveSelected.id] && (
                    <div
                      className={`detail-test-banner ${
                        testResults[effectiveSelected.id].startsWith('失败:') ? 'error' : 'ok'
                      }`}
                    >
                      最近测试：{testResults[effectiveSelected.id]}
                    </div>
                  )}
                </div>

                <div className="card">
                  <div className="card-header">
                    <h3 className="card-title">
                      <ShieldCheck size={15} /> AI Agent 操作权限
                    </h3>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {POLICY_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="btn btn-sm"
                          disabled={busyPolicyId === effectiveSelected.id}
                          onClick={() =>
                            applyPolicyPreset(effectiveSelected, preset.label, preset.policy)
                          }
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    控制 MCP 工具及 Agent CLI 可对该账号执行的操作范围；默认高危操作（发信/删信）可按账号单独收口。
                  </div>

                  <div className="policy-row">
                    {POLICY_ITEMS.map((p) => {
                      const enabled = effectiveSelected.policy[p.key];
                      return (
                        <button
                          key={p.key}
                          type="button"
                          disabled={busyPolicyId === effectiveSelected.id}
                          className={`policy-chip ${enabled ? 'on' : ''}`}
                          onClick={() => togglePolicy(effectiveSelected, p.key)}
                        >
                          {enabled && <Check size={12} />}
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
