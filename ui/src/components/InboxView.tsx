import React, { useEffect, useState } from 'react';
import {
  Edit3,
  Folder,
  Inbox,
  Mail,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  CheckCircle2,
  Circle,
  Plus,
} from 'lucide-react';
import { bridge } from '../bridge.js';
import type {
  EmailDetail,
  EmailSummary,
  FolderInfo,
  RedactedAccount,
} from '../types.js';

interface Props {
  accounts: RedactedAccount[];
  onNotify: (msg: string, isError?: boolean) => void;
  onGoAccounts: () => void;
}

function formatAddressList(list: Array<{ name?: string; address?: string }>): string {
  if (!list || list.length === 0) return '(未知)';
  return list
    .map((a) => (a.name ? `${a.name} <${a.address || ''}>` : a.address || ''))
    .join(', ');
}

function formatDateShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

export const InboxView: React.FC<Props> = ({ accounts, onNotify, onGoAccounts }) => {
  const enabledAccounts = accounts.filter((a) => a.enabled);
  const [selectedAccount, setSelectedAccount] = useState<string>('all');
  const [selectedFolder, setSelectedFolder] = useState<string>('INBOX');
  const [foldersByAccount, setFoldersByAccount] = useState<Record<string, FolderInfo[]>>({});
  const [emails, setEmails] = useState<EmailSummary[]>([]);
  const [partialErrors, setPartialErrors] = useState<Array<{ accountId: string; error: string }>>([]);
  const [loadingList, setLoadingList] = useState(false);

  const [query, setQuery] = useState('');
  const [unseenOnly, setUnseenOnly] = useState(false);

  const [activeEmailKey, setActiveEmailKey] = useState<string | null>(null);
  const [detail, setDetail] = useState<EmailDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [composing, setComposing] = useState(false);
  const [composeAccount, setComposeAccount] = useState<string>('');
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeText, setComposeText] = useState('');
  const [composeReplyTo, setComposeReplyTo] = useState<string | undefined>(undefined);
  const [submittingCompose, setSubmittingCompose] = useState(false);

  useEffect(() => {
    if (!composeAccount && enabledAccounts.length > 0) {
      setComposeAccount(enabledAccounts[0].id);
    }
  }, [enabledAccounts, composeAccount]);

  const fetchEmails = async (
    acct = selectedAccount,
    folder = selectedFolder,
    kw = query,
    unread = unseenOnly
  ) => {
    if (enabledAccounts.length === 0) {
      setEmails([]);
      return;
    }
    setLoadingList(true);
    try {
      const res = await bridge.callTool<{
        emails: EmailSummary[];
        errors?: Array<{ accountId: string; error: string }>;
      }>('search_emails', {
        account: acct,
        folder: acct === 'all' ? 'INBOX' : folder,
        query: kw.trim() || undefined,
        unseenOnly: unread || undefined,
        limit: 30,
      });
      setEmails(res.emails || []);
      setPartialErrors(res.errors || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (enabledAccounts.length > 0) {
      fetchEmails(selectedAccount, selectedFolder, query, unseenOnly);
    }
  }, [accounts.length]);

  const loadFolders = async (accountId: string) => {
    if (accountId === 'all' || foldersByAccount[accountId]) return;
    try {
      const res = await bridge.callTool<{ folders: FolderInfo[] }>('list_folders', {
        account: accountId,
      });
      setFoldersByAccount((prev) => ({ ...prev, [accountId]: res.folders || [] }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const selectAccountScope = (accountId: string, folder = 'INBOX') => {
    setSelectedAccount(accountId);
    setSelectedFolder(folder);
    setComposing(false);
    if (accountId !== 'all') {
      loadFolders(accountId);
    }
    fetchEmails(accountId, folder, query, unseenOnly);
  };

  const openMessage = async (summary: EmailSummary) => {
    const key = `${summary.accountId}:${summary.folder}:${summary.uid}`;
    setActiveEmailKey(key);
    setComposing(false);
    setLoadingDetail(true);
    try {
      const res = await bridge.callTool<EmailDetail>('read_email', {
        account: summary.accountId,
        uid: summary.uid,
        folder: summary.folder,
      });
      setDetail(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleMark = async (patch: { seen?: boolean; flagged?: boolean }) => {
    if (!detail) return;
    try {
      await bridge.callTool('mark_email', {
        account: detail.accountId,
        uid: detail.uid,
        folder: detail.folder,
        ...patch,
      });
      const nextSeen = patch.seen ?? detail.seen;
      const nextFlagged = patch.flagged ?? detail.flagged;
      setDetail({ ...detail, seen: nextSeen, flagged: nextFlagged });
      setEmails((prev) =>
        prev.map((e) =>
          e.accountId === detail.accountId && e.uid === detail.uid && e.folder === detail.folder
            ? { ...e, seen: nextSeen, flagged: nextFlagged }
            : e
        )
      );
      onNotify('邮件状态已更新');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleDelete = async () => {
    if (!detail) return;
    try {
      await bridge.callTool('delete_email', {
        account: detail.accountId,
        uid: detail.uid,
        folder: detail.folder,
        permanent: false,
      });
      setEmails((prev) =>
        prev.filter(
          (e) =>
            !(e.accountId === detail.accountId && e.uid === detail.uid && e.folder === detail.folder)
        )
      );
      setDetail(null);
      setActiveEmailKey(null);
      onNotify('已移动到废纸篓');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const startCompose = (replyToDetail?: EmailDetail) => {
    setComposing(true);
    if (replyToDetail) {
      setComposeAccount(replyToDetail.accountId);
      const replyAddr =
        replyToDetail.replyTo?.[0]?.address || replyToDetail.from?.[0]?.address || '';
      setComposeTo(replyAddr);
      setComposeCc('');
      setComposeSubject(
        replyToDetail.subject.startsWith('Re:')
          ? replyToDetail.subject
          : `Re: ${replyToDetail.subject}`
      );
      setComposeText(`\n\n--- 原邮件 (${replyToDetail.date || ''}) ---\n${replyToDetail.textBody}`);
      setComposeReplyTo(replyToDetail.messageId);
    } else {
      const preferred =
        selectedAccount !== 'all' ? selectedAccount : enabledAccounts[0]?.id || '';
      setComposeAccount(preferred);
      setComposeTo('');
      setComposeCc('');
      setComposeSubject('');
      setComposeText('');
      setComposeReplyTo(undefined);
    }
  };

  const submitCompose = async (mode: 'draft' | 'send') => {
    if (!composeAccount || !composeTo.trim() || !composeSubject.trim()) {
      onNotify('请填写发件账号、收件人和主题', true);
      return;
    }
    setSubmittingCompose(true);
    try {
      const payload = {
        account: composeAccount,
        to: composeTo.split(',').map((s) => s.trim()).filter(Boolean),
        cc: composeCc
          ? composeCc.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined,
        subject: composeSubject,
        text: composeText,
        inReplyTo: composeReplyTo,
      };
      if (mode === 'draft') {
        const res = await bridge.callTool<{ folder: string }>('create_draft', payload);
        onNotify(`已保存草稿到 ${res.folder}`);
      } else {
        await bridge.callTool('send_email', payload);
        onNotify('邮件发送成功');
      }
      setComposing(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSubmittingCompose(false);
    }
  };

  const askAiSummarize = async () => {
    if (!detail) return;
    try {
      await bridge.sendMessageToConversation(
        `请帮我总结这封邮件的核心内容与待办事项（账号 ${detail.accountId}，UID ${detail.uid}，主题：${detail.subject}），并在需要时帮我起草一封回复草稿。`
      );
      onNotify('已将总结请求发送到当前对话');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  if (accounts.length === 0) {
    return (
      <div className="empty-state">
        <Mail size={42} strokeWidth={1.5} />
        <div style={{ fontSize: 16, fontWeight: 650, color: 'var(--text-primary)' }}>
          还没有接入任何邮箱账号
        </div>
        <div style={{ maxWidth: 440 }}>
          在「账号与密钥」页面即可可视化添加多个 163 邮箱与 Gmail 账号，授权码全程加密保存在本机或由 1Password 托管，不会进入 AI 对话。
        </div>
        <button className="btn btn-primary" onClick={onGoAccounts}>
          <Plus size={15} /> 前往添加邮箱账号
        </button>
      </div>
    );
  }

  const activeComposeAccount = accounts.find((a) => a.id === composeAccount);
  const activeDetailAccount = detail
    ? accounts.find((a) => a.id === detail.accountId)
    : undefined;

  return (
    <div className="inbox-grid">
      {/* Left: Accounts & folders */}
      <aside className="pane-accounts">
        <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
          <button
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={() => startCompose()}
          >
            <Edit3 size={14} /> 写邮件
          </button>
        </div>

        <div className="section-label">汇总视图</div>
        <button
          className={`tree-item ${selectedAccount === 'all' ? 'active' : ''}`}
          onClick={() => selectAccountScope('all', 'INBOX')}
        >
          <Inbox size={15} />
          <span style={{ flex: 1 }}>全部收件箱</span>
          <span className="badge">{enabledAccounts.length}</span>
        </button>

        <div className="section-label" style={{ marginTop: 8 }}>
          邮箱账号
        </div>
        {accounts.map((acc) => {
          const isAccSelected = selectedAccount === acc.id;
          const folders = foldersByAccount[acc.id] || [];
          return (
            <div key={acc.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <button
                className={`tree-item ${isAccSelected && selectedFolder === 'INBOX' ? 'active' : ''}`}
                onClick={() => selectAccountScope(acc.id, 'INBOX')}
              >
                <span
                  className={`badge ${acc.provider === 'gmail' ? 'badge-gmail' : 'badge-163'}`}
                  style={{ fontSize: 10, padding: '1px 5px' }}
                >
                  {acc.provider}
                </span>
                <span
                  style={{
                    flex: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {acc.label || acc.id}
                </span>
              </button>

              {isAccSelected && folders.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {folders.slice(0, 12).map((f) => (
                    <button
                      key={f.path}
                      className={`tree-item tree-sub ${selectedFolder === f.path ? 'active' : ''}`}
                      onClick={() => selectAccountScope(acc.id, f.path)}
                    >
                      <Folder size={13} />
                      <span
                        style={{
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {f.name}
                      </span>
                      {typeof f.unseen === 'number' && f.unseen > 0 && (
                        <span className="badge">{f.unseen}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </aside>

      {/* Middle: Search & Message List */}
      <section className="pane-list">
        <div className="pane-header" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 9,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-tertiary)',
                }}
              />
              <input
                className="input"
                style={{ paddingLeft: 28 }}
                placeholder="搜索主题 / 发件人 / 正文..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    fetchEmails(selectedAccount, selectedFolder, query, unseenOnly);
                  }
                }}
              />
            </div>
            <button
              className="btn btn-icon"
              title="刷新邮件列表"
              disabled={loadingList}
              onClick={() => fetchEmails(selectedAccount, selectedFolder, query, unseenOnly)}
            >
              <RefreshCw size={14} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={unseenOnly}
                onChange={(e) => {
                  const next = e.target.checked;
                  setUnseenOnly(next);
                  fetchEmails(selectedAccount, selectedFolder, query, next);
                }}
              />
              只看未读
            </label>
            <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
              {loadingList ? '同步中...' : `${emails.length} 封邮件`}
            </span>
          </div>
        </div>

        {partialErrors.length > 0 && (
          <div
            style={{
              padding: '7px 12px',
              background: 'var(--warning-bg)',
              color: 'var(--warning)',
              fontSize: 11.5,
              borderBottom: '1px solid var(--border-secondary)',
            }}
          >
            部分账号拉取失败：
            {partialErrors.map((e) => `${e.accountId}: ${e.error}`).join('；')}
          </div>
        )}

        <div className="email-scroll">
          {emails.length === 0 && !loadingList ? (
            <div className="empty-state" style={{ padding: 24 }}>
              <div>当前条件下暂无邮件</div>
              <button
                className="btn btn-sm"
                onClick={() => fetchEmails(selectedAccount, selectedFolder, query, unseenOnly)}
              >
                重新拉取
              </button>
            </div>
          ) : (
            emails.map((item) => {
              const key = `${item.accountId}:${item.folder}:${item.uid}`;
              const isSelected = key === activeEmailKey && !composing;
              return (
                <button
                  key={key}
                  className={`email-row ${isSelected ? 'active' : ''} ${!item.seen ? 'unread' : ''}`}
                  onClick={() => openMessage(item)}
                >
                  <div className="email-row-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      {!item.seen && <span className="unread-dot" />}
                      <span className="email-sender">
                        {item.from?.[0]?.name || item.from?.[0]?.address || '(未知发件人)'}
                      </span>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--text-tertiary)', flexShrink: 0 }}>
                      {formatDateShort(item.date)}
                    </span>
                  </div>
                  <div className="email-subject">{item.subject}</div>
                  <div className="email-meta">
                    <span className="badge" style={{ fontSize: 10 }}>
                      {item.accountId}
                    </span>
                    {item.flagged && <Star size={12} fill="#f59e0b" color="#f59e0b" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right: Reader or Composer */}
      <section className="pane-reader">
        {composing ? (
          <>
            <div className="pane-header" style={{ justifyContent: 'space-between' }}>
              <strong>{composeReplyTo ? '回复邮件' : '新建邮件 / 草稿'}</strong>
              <button className="btn btn-sm" onClick={() => setComposing(false)}>
                取消
              </button>
            </div>
            <div className="reader-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-field">
                <label className="form-label">发件账号</label>
                <select
                  className="select"
                  value={composeAccount}
                  onChange={(e) => setComposeAccount(e.target.value)}
                >
                  {enabledAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label || a.id} ({a.email})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label className="form-label">收件人（多个用英文逗号分隔）</label>
                <input
                  className="input"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="name@example.com"
                />
              </div>
              <div className="form-field">
                <label className="form-label">抄送（可选）</label>
                <input
                  className="input"
                  value={composeCc}
                  onChange={(e) => setComposeCc(e.target.value)}
                  placeholder="cc@example.com"
                />
              </div>
              <div className="form-field">
                <label className="form-label">主题</label>
                <input
                  className="input"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="邮件主题"
                />
              </div>
              <div className="form-field" style={{ flex: 1 }}>
                <label className="form-label">正文</label>
                <textarea
                  className="textarea"
                  rows={12}
                  value={composeText}
                  onChange={(e) => setComposeText(e.target.value)}
                  placeholder="输入正文内容..."
                />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  className="btn"
                  disabled={submittingCompose}
                  onClick={() => submitCompose('draft')}
                >
                  <Edit3 size={14} /> 保存到草稿箱
                </button>
                <button
                  className="btn btn-primary"
                  disabled={submittingCompose || !activeComposeAccount?.policy.allowSend}
                  title={
                    activeComposeAccount?.policy.allowSend
                      ? '立即通过 SMTP 发送'
                      : '当前账号未开启发信权限（allowSend=false），请先在账号中心开启'
                  }
                  onClick={() => submitCompose('send')}
                >
                  <Send size={14} /> 立即发送
                </button>
                {activeComposeAccount && !activeComposeAccount.policy.allowSend && (
                  <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                    当前账号默认关闭直接发信，可先存草稿或在「账号与密钥」中开启发信开关
                  </span>
                )}
              </div>
            </div>
          </>
        ) : loadingDetail ? (
          <div className="empty-state">正在解析邮件正文...</div>
        ) : !detail ? (
          <div className="empty-state">
            <Mail size={36} strokeWidth={1.5} />
            <div>选择左侧列表中的一封邮件即可阅读</div>
          </div>
        ) : (
          <>
            <div className="pane-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-sm btn-primary" onClick={() => startCompose(detail)}>
                  <Edit3 size={13} /> 回复
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => handleMark({ seen: !detail.seen })}
                >
                  {detail.seen ? <Circle size={13} /> : <CheckCircle2 size={13} />}
                  {detail.seen ? '标为未读' : '标为已读'}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => handleMark({ flagged: !detail.flagged })}
                >
                  <Star
                    size={13}
                    fill={detail.flagged ? '#f59e0b' : 'none'}
                    color={detail.flagged ? '#f59e0b' : 'currentColor'}
                  />
                  {detail.flagged ? '取消星标' : '加星标'}
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  disabled={!activeDetailAccount?.policy.allowDelete}
                  title={
                    activeDetailAccount?.policy.allowDelete
                      ? '移入废纸篓'
                      : '当前账号未开启删除权限（allowDelete=false）'
                  }
                  onClick={handleDelete}
                >
                  <Trash2 size={13} /> 删除
                </button>
              </div>
              {bridge.canSendMessageToAi() && (
                <button className="btn btn-sm" onClick={askAiSummarize}>
                  <Sparkles size={13} /> 让 AI 总结并拟回复
                </button>
              )}
            </div>

            <div className="reader-body">
              <h2 className="reader-subject">{detail.subject}</h2>
              <div className="reader-headers">
                <div>
                  <strong>账号：</strong>
                  {detail.accountId} / {detail.folder} (UID: {detail.uid})
                </div>
                <div>
                  <strong>发件人：</strong>
                  {formatAddressList(detail.from)}
                </div>
                <div>
                  <strong>收件人：</strong>
                  {formatAddressList(detail.to)}
                </div>
                {detail.cc && detail.cc.length > 0 && (
                  <div>
                    <strong>抄送：</strong>
                    {formatAddressList(detail.cc)}
                  </div>
                )}
                <div>
                  <strong>时间：</strong>
                  {detail.date ? new Date(detail.date).toLocaleString('zh-CN') : ''}
                </div>
              </div>

              {detail.attachments.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 16,
                  }}
                >
                  {detail.attachments.map((att) => (
                    <span key={att.index} className="badge" style={{ padding: '4px 10px' }}>
                      <Paperclip size={12} />
                      {att.filename || `附件 ${att.index + 1}`} ({Math.round(att.size / 1024)} KB)
                    </span>
                  ))}
                </div>
              )}

              <div className="reader-text">{detail.textBody || '(此邮件没有文本正文)'}</div>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
