import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mail, Plus } from 'lucide-react';
import { bridge } from '../../bridge.js';
import type {
  AttachmentMeta,
  EmailDetail,
  EmailSummary,
  MailboxOverview,
  MessageViewResult,
  RedactedAccount,
  SyncAccountStatus,
} from '../../types.js';
import { AttachmentPreview, type PreviewPayload } from './AttachmentPreview.js';
import { buildComposeState, Composer, type ComposeDraftState, type ComposeMode } from './Composer.js';
import { MessageList, type ListFilters } from './MessageList.js';
import { MessageReader } from './MessageReader.js';
import { Sidebar, type SelectionTarget } from './Sidebar.js';
import { Toolbar } from './Toolbar.js';

interface Props {
  accounts: RedactedAccount[];
  onNotify: (msg: string, isError?: boolean) => void;
  onGoAccounts: () => void;
}

const COLLAPSE_STORAGE_KEY = 'mailhub.sidebar.collapsed';
const PAGE_SIZE = 100;

function loadCollapsedMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>;
    }
  } catch {
    // Ignore
  }
  return {};
}

export const MailView: React.FC<Props> = ({ accounts, onNotify, onGoAccounts }) => {
  const enabledAccounts = useMemo(() => accounts.filter((a) => a.enabled), [accounts]);

  const [overview, setOverview] = useState<MailboxOverview>({
    unified: { inboxUnread: 0, flagged: 0, today: 0, draftsCount: 0 },
    accounts: [],
  });
  const [selection, setSelection] = useState<SelectionTarget>({
    kind: 'unified',
    scope: 'inbox',
    title: '所有收件箱',
  });
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(loadCollapsedMap);

  const [emails, setEmails] = useState<EmailSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [partialErrors, setPartialErrors] = useState<Array<{ accountId: string; error: string }>>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const [query, setQuery] = useState('');
  const [serverSearch, setServerSearch] = useState(false);
  const [filters, setFilters] = useState<ListFilters>({
    unseenOnly: false,
    flaggedOnly: false,
    hasAttachments: false,
  });

  const [activeEmailKey, setActiveEmailKey] = useState<string | null>(null);
  const [messageView, setMessageView] = useState<MessageViewResult | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [composeState, setComposeState] = useState<ComposeDraftState | null>(null);
  const [previewPayload, setPreviewPayload] = useState<PreviewPayload | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [syncStatuses, setSyncStatuses] = useState<SyncAccountStatus[]>([]);
  const pollTimerRef = useRef<number | null>(null);

  const toggleCollapse = useCallback((key: string) => {
    setCollapsedMap((prev) => {
      const defaultCollapsed = key.startsWith('acct:');
      const curr = key in prev ? prev[key] : defaultCollapsed;
      const next = { ...prev, [key]: !curr };
      try {
        localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const refreshOverview = useCallback(async () => {
    if (accounts.length === 0) return;
    try {
      const data = await bridge.callTool<MailboxOverview>('list_mailboxes', {});
      setOverview(data);
    } catch {
      // Non-fatal
    }
  }, [accounts.length]);

  const buildSearchParams = useCallback(
    (
      sel: SelectionTarget,
      kw: string,
      flt: ListFilters,
      source: 'auto' | 'cache' | 'server',
      limit: number,
      offset: number
    ) => {
      const base: Record<string, unknown> = {
        query: kw.trim() || undefined,
        unseenOnly: flt.unseenOnly || undefined,
        flaggedOnly: flt.flaggedOnly || undefined,
        hasAttachments: flt.hasAttachments || undefined,
        limit,
        offset,
        source,
      };
      if (sel.kind === 'unified') {
        base.account = 'all';
        base.mailbox = sel.scope;
      } else if (sel.kind === 'accountRole') {
        base.account = sel.accountId;
        if (sel.folder) {
          base.folder = sel.folder;
        } else {
          base.mailbox = sel.role;
        }
      } else {
        base.account = sel.accountId;
        base.folder = sel.folder;
      }
      return base;
    },
    []
  );

  const loadList = useCallback(
    async (
      sel = selection,
      kw = query,
      flt = filters,
      opts: { source?: 'auto' | 'cache' | 'server'; offset?: number; append?: boolean } = {}
    ) => {
      if (enabledAccounts.length === 0) {
        setEmails([]);
        setTotal(0);
        return;
      }
      const source = opts.source ?? 'cache';
      const offset = opts.offset ?? 0;
      const limit = source === 'server' ? 50 : PAGE_SIZE;

      setLoadingList(true);
      try {
        const res = await bridge.callTool<{
          emails: EmailSummary[];
          total?: number;
          errors?: Array<{ accountId: string; error: string }>;
        }>('search_emails', buildSearchParams(sel, kw, flt, source, limit, offset));

        const nextRows = res.emails || [];
        if (opts.append) {
          setEmails((prev) => {
            const seenKeys = new Set(prev.map((m) => `${m.accountId}:${m.folder}:${m.uid}`));
            const unique = nextRows.filter((m) => !seenKeys.has(`${m.accountId}:${m.folder}:${m.uid}`));
            return [...prev, ...unique];
          });
        } else {
          setEmails(nextRows);
        }
        setTotal(res.total ?? nextRows.length);
        setPartialErrors(res.errors || []);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), true);
      } finally {
        setLoadingList(false);
      }
    },
    [enabledAccounts.length, selection, query, filters, buildSearchParams, onNotify]
  );

  const startSyncAndPoll = useCallback(
    async (account = 'all', folder?: string) => {
      if (enabledAccounts.length === 0) return;
      try {
        await bridge.callTool('sync_mailbox', {
          account,
          folder,
          wait: false,
        });
      } catch {
        return;
      }

      const pollOnce = async () => {
        try {
          const res = await bridge.callTool<{ statuses: SyncAccountStatus[] }>('get_sync_status', {});
          const statuses = res.statuses || [];
          setSyncStatuses(statuses);
          const stillSyncing = statuses.some((s) => s.state === 'syncing');
          if (!stillSyncing) {
            if (pollTimerRef.current !== null) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
            await refreshOverview();
            await loadList(selection, query, filters, { source: 'cache' });
          }
        } catch {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
        }
      };

      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
      await pollOnce();
      pollTimerRef.current = window.setInterval(pollOnce, 1500);
    },
    [enabledAccounts.length, refreshOverview, loadList, selection, query, filters]
  );

  // Initial mount: instant overview + cache list + background sync
  useEffect(() => {
    if (accounts.length === 0) return;
    refreshOverview();
    loadList(selection, query, filters, { source: 'cache' });
    startSyncAndPoll('all');

    const bgInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        startSyncAndPoll('all');
      }
    }, 60_000);

    return () => {
      window.clearInterval(bgInterval);
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [accounts.length]);

  const handleSelectMailbox = (target: SelectionTarget) => {
    setSelection(target);
    setComposeState(null);
    loadList(target, query, filters, { source: 'cache', offset: 0 });
    if (target.kind === 'folder') {
      startSyncAndPoll(target.accountId, target.folder);
    } else if (target.kind === 'accountRole') {
      startSyncAndPoll(target.accountId, target.folder);
    } else {
      startSyncAndPoll('all');
    }
  };

  const handleSelectEmail = useCallback(
    async (summary: EmailSummary) => {
      const key = `${summary.accountId}:${summary.folder}:${summary.uid}`;
      setActiveEmailKey(key);
      setComposeState(null);
      setLoadingDetail(true);

      try {
        const res = await bridge.callTool<MessageViewResult>('app_get_message_view', {
          account: summary.accountId,
          uid: summary.uid,
          folder: summary.folder,
        });
        setMessageView(res);

        const acct = accounts.find((a) => a.id === summary.accountId);
        if (!summary.seen && acct?.policy.allowMarkRead) {
          setEmails((prev) =>
            prev.map((m) =>
              m.accountId === summary.accountId && m.folder === summary.folder && m.uid === summary.uid
                ? { ...m, seen: true }
                : m
            )
          );
          setMessageView((curr) =>
            curr ? { ...curr, detail: { ...curr.detail, seen: true } } : curr
          );
          bridge
            .callTool('mark_email', {
              account: summary.accountId,
              uid: summary.uid,
              folder: summary.folder,
              seen: true,
            })
            .then(() => refreshOverview())
            .catch(() => {});
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), true);
      } finally {
        setLoadingDetail(false);
      }
    },
    [accounts, onNotify, refreshOverview]
  );

  const activeDetail: EmailDetail | null = messageView?.detail ?? null;
  const activeDetailAccount = activeDetail
    ? accounts.find((a) => a.id === activeDetail.accountId)
    : undefined;
  const activeDetailFolders = useMemo(() => {
    if (!activeDetail) return [];
    return overview.accounts.find((a) => a.accountId === activeDetail.accountId)?.folders || [];
  }, [activeDetail, overview.accounts]);

  const handleMark = async (patch: { seen?: boolean; flagged?: boolean }) => {
    if (!activeDetail) return;
    try {
      await bridge.callTool('mark_email', {
        account: activeDetail.accountId,
        uid: activeDetail.uid,
        folder: activeDetail.folder,
        ...patch,
      });
      const nextSeen = patch.seen ?? activeDetail.seen;
      const nextFlagged = patch.flagged ?? activeDetail.flagged;
      setMessageView((prev) =>
        prev
          ? { ...prev, detail: { ...prev.detail, seen: nextSeen, flagged: nextFlagged } }
          : prev
      );
      setEmails((prev) =>
        prev.map((e) =>
          e.accountId === activeDetail.accountId &&
          e.uid === activeDetail.uid &&
          e.folder === activeDetail.folder
            ? { ...e, seen: nextSeen, flagged: nextFlagged }
            : e
        )
      );
      refreshOverview();
      onNotify('邮件状态已更新');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const removeActiveFromList = (detail: EmailDetail) => {
    setEmails((prev) =>
      prev.filter(
        (e) =>
          !(
            e.accountId === detail.accountId &&
            e.uid === detail.uid &&
            e.folder === detail.folder
          )
      )
    );
    setTotal((t) => Math.max(0, t - 1));
    setMessageView(null);
    setActiveEmailKey(null);
  };

  const handleDelete = async () => {
    if (!activeDetail) return;
    try {
      await bridge.callTool('delete_email', {
        account: activeDetail.accountId,
        uid: activeDetail.uid,
        folder: activeDetail.folder,
        permanent: false,
      });
      removeActiveFromList(activeDetail);
      refreshOverview();
      onNotify('已移动到废纸篓');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleMoveTo = async (toFolder: string, successLabel?: string) => {
    if (!activeDetail) return;
    try {
      await bridge.callTool('move_email', {
        account: activeDetail.accountId,
        uid: activeDetail.uid,
        fromFolder: activeDetail.folder,
        toFolder,
      });
      removeActiveFromList(activeDetail);
      refreshOverview();
      onNotify(successLabel || `已移动到 ${toFolder}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handlePreviewAttachment = async (att: AttachmentMeta) => {
    if (!activeDetail) return;
    setLoadingPreview(true);
    setPreviewPayload(null);
    try {
      const res = await bridge.callTool<{
        filename: string;
        contentType: string;
        size: number;
        contentBase64: string;
      }>('app_get_attachment_data', {
        account: activeDetail.accountId,
        uid: activeDetail.uid,
        folder: activeDetail.folder,
        index: att.index,
      });
      setPreviewPayload({ ...res, meta: att });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleOpenAttachment = async (att: AttachmentMeta) => {
    if (!activeDetail) return;
    try {
      await bridge.callTool('app_open_attachment', {
        account: activeDetail.accountId,
        uid: activeDetail.uid,
        folder: activeDetail.folder,
        index: att.index,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleSaveAttachment = async (att: AttachmentMeta) => {
    if (!activeDetail) return;
    try {
      const res = await bridge.callTool<{ path: string }>('get_attachment', {
        account: activeDetail.accountId,
        uid: activeDetail.uid,
        folder: activeDetail.folder,
        index: att.index,
      });
      onNotify(`已保存附件：${res.path}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleAskAiSummarize = async () => {
    if (!activeDetail) return;
    try {
      await bridge.sendMessageToConversation(
        `请帮我总结这封邮件的核心内容与待办事项（账号 ${activeDetail.accountId}，文件夹 ${activeDetail.folder}，UID ${activeDetail.uid}，主题：${activeDetail.subject}），并在需要时帮我起草一封回复草稿。`
      );
      onNotify('已将总结请求发送到当前对话');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const openCompose = (mode: ComposeMode) => {
    const defaultAcc =
      selection.kind !== 'unified'
        ? selection.accountId
        : enabledAccounts[0]?.id || '';
    setComposeState(buildComposeState(mode, defaultAcc, accounts, activeDetail));
  };

  const isAnySyncing = syncStatuses.some((s) => s.state === 'syncing');
  const latestSyncAt = useMemo(() => {
    const ts = overview.accounts
      .map((a) => a.sync.lastSyncAt)
      .filter((n): n is number => typeof n === 'number');
    return ts.length > 0 ? Math.max(...ts) : null;
  }, [overview.accounts]);

  const activeFolderMeta = useMemo(() => {
    if (selection.kind === 'folder') {
      return overview.accounts
        .find((a) => a.accountId === selection.accountId)
        ?.folders.find((f) => f.path === selection.folder);
    }
    if (selection.kind === 'accountRole' && selection.folder) {
      return overview.accounts
        .find((a) => a.accountId === selection.accountId)
        ?.folders.find((f) => f.path === selection.folder);
    }
    return undefined;
  }, [selection, overview.accounts]);

  const unreadInList = useMemo(() => emails.filter((m) => !m.seen).length, [emails]);

  if (accounts.length === 0) {
    return (
      <div className="empty-state">
        <Mail size={42} strokeWidth={1.5} />
        <div style={{ fontSize: 16, fontWeight: 650, color: 'var(--text-primary)' }}>
          还没有接入任何邮箱账号
        </div>
        <div style={{ maxWidth: 440 }}>
          在「账号密钥」页面即可可视化添加多个 163 邮箱与 Gmail 账号，授权码全程加密保存在本机或由 1Password 托管，不会进入 AI 对话。
        </div>
        <button className="btn btn-primary" onClick={onGoAccounts}>
          <Plus size={15} /> 前往添加邮箱账号
        </button>
      </div>
    );
  }

  const hasMoreCached = emails.length < total;
  const hasMoreOnServer = Boolean(
    activeFolderMeta &&
      typeof activeFolderMeta.messages === 'number' &&
      typeof activeFolderMeta.cachedCount === 'number' &&
      activeFolderMeta.cachedCount < activeFolderMeta.messages
  );

  return (
    <div className="mac-shell-col">
      <Toolbar
        activeDetail={activeDetail}
        activeAccount={activeDetailAccount}
        accountFolders={activeDetailFolders}
        syncing={isAnySyncing}
        lastSyncAt={latestSyncAt}
        query={query}
        serverSearch={serverSearch}
        onQueryChange={setQuery}
        onToggleServerSearch={(val) => {
          setServerSearch(val);
          if (query.trim()) {
            loadList(selection, query, filters, { source: val ? 'server' : 'cache' });
          }
        }}
        onSearchSubmit={() =>
          loadList(selection, query, filters, {
            source: serverSearch ? 'server' : 'cache',
            offset: 0,
          })
        }
        onSyncNow={() => {
          if (selection.kind === 'folder' || selection.kind === 'accountRole') {
            startSyncAndPoll(selection.accountId, selection.folder);
          } else {
            startSyncAndPoll('all');
          }
        }}
        onCompose={() => openCompose('new')}
        onReply={(all) => openCompose(all ? 'replyAll' : 'reply')}
        onForward={() => openCompose('forward')}
        onArchive={() => handleMoveTo('@archive', '已归档邮件')}
        onDelete={handleDelete}
        onJunk={() => handleMoveTo('@junk', '已移动到垃圾邮件')}
        onMoveTo={(target) => handleMoveTo(target)}
        onToggleFlag={() => handleMark({ flagged: !activeDetail?.flagged })}
        onToggleSeen={() => handleMark({ seen: !activeDetail?.seen })}
      />

      <div className="mac-inbox-grid">
        <Sidebar
          overview={overview}
          selection={selection}
          collapsedMap={collapsedMap}
          onToggleCollapse={toggleCollapse}
          onSelect={handleSelectMailbox}
        />

        <MessageList
          title={selection.title}
          total={total}
          unreadCount={unreadInList}
          emails={emails}
          showAccountChip={selection.kind === 'unified'}
          activeEmailKey={composeState ? null : activeEmailKey}
          loadingList={loadingList}
          hasMoreCached={hasMoreCached}
          hasMoreOnServer={hasMoreOnServer}
          loadingOlder={loadingOlder}
          partialErrors={partialErrors}
          filters={filters}
          onChangeFilters={(next) => {
            setFilters(next);
            loadList(selection, query, next, { source: 'cache', offset: 0 });
          }}
          onSelectEmail={handleSelectEmail}
          onLoadMoreCached={() =>
            loadList(selection, query, filters, {
              source: 'cache',
              offset: emails.length,
              append: true,
            })
          }
          onLoadOlderServer={async () => {
            if (selection.kind === 'unified') return;
            setLoadingOlder(true);
            try {
              await bridge.callTool('sync_mailbox', {
                account: selection.accountId,
                folder: selection.folder,
                olderPage: true,
                wait: true,
              });
              await refreshOverview();
              await loadList(selection, query, filters, { source: 'cache', offset: 0 });
            } catch (err) {
              onNotify(err instanceof Error ? err.message : String(err), true);
            } finally {
              setLoadingOlder(false);
            }
          }}
          onRefresh={() => {
            if (selection.kind === 'unified') startSyncAndPoll('all');
            else startSyncAndPoll(selection.accountId, selection.folder);
          }}
        />

        <section className="mac-reader">
          {composeState ? (
            <Composer
              key={`${composeState.mode}:${composeState.inReplyTo || composeState.subject}`}
              initial={composeState}
              enabledAccounts={enabledAccounts}
              onClose={() => setComposeState(null)}
              onSentOrSaved={(msg) => {
                setComposeState(null);
                onNotify(msg);
                startSyncAndPoll(composeState.accountId);
              }}
              onNotify={onNotify}
            />
          ) : (
            <MessageReader
              view={messageView}
              loading={loadingDetail}
              onPreviewAttachment={handlePreviewAttachment}
              onOpenAttachment={handleOpenAttachment}
              onSaveAttachment={handleSaveAttachment}
              onAskAiSummarize={handleAskAiSummarize}
            />
          )}
        </section>
      </div>

      <AttachmentPreview
        preview={previewPayload}
        loading={loadingPreview}
        onClose={() => {
          setPreviewPayload(null);
          setLoadingPreview(false);
        }}
        onSave={handleSaveAttachment}
      />
    </div>
  );
};
