import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Flag,
  Folder,
  Inbox,
  MailWarning,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  AccountMailboxOverview,
  FolderInfo,
  FolderRole,
  MailboxOverview,
  MailboxScope,
} from '../../types.js';

export type SelectionTarget =
  | { kind: 'unified'; scope: MailboxScope; title: string }
  | { kind: 'accountRole'; accountId: string; role: FolderRole; folder?: string; title: string }
  | { kind: 'folder'; accountId: string; folder: string; title: string };

interface Props {
  overview: MailboxOverview;
  selection: SelectionTarget;
  collapsedMap: Record<string, boolean>;
  onToggleCollapse: (key: string) => void;
  onSelect: (target: SelectionTarget) => void;
}

function getFolderIcon(role?: FolderRole | null) {
  switch (role) {
    case 'inbox':
      return <Inbox size={14} />;
    case 'drafts':
      return <FileText size={14} />;
    case 'sent':
      return <Send size={14} />;
    case 'junk':
      return <ShieldAlert size={14} />;
    case 'trash':
      return <Trash2 size={14} />;
    case 'archive':
    case 'all':
      return <Archive size={14} />;
    case 'flagged':
      return <Flag size={14} />;
    default:
      return <Folder size={14} />;
  }
}

interface FolderNode {
  folder: FolderInfo;
  depth: number;
}

function buildFlatTree(folders: FolderInfo[]): FolderNode[] {
  const visible = folders.filter((f) => f.role !== 'flagged');
  const sorted = [...visible];
  return sorted.map((folder) => {
    const delim = folder.delimiter || '/';
    const parts = folder.path.split(delim);
    const depth = folder.role ? 0 : Math.min(Math.max(parts.length - 1, 0), 2);
    return { folder, depth };
  });
}

export const Sidebar: React.FC<Props> = ({
  overview,
  selection,
  collapsedMap,
  onToggleCollapse,
  onSelect,
}) => {
  const enabledAccounts = useMemo(
    () => overview.accounts.filter((a) => a.enabled),
    [overview.accounts]
  );

  const isCollapsed = (key: string, defaultCollapsed = false): boolean => {
    if (key in collapsedMap) return collapsedMap[key];
    return defaultCollapsed;
  };

  const renderUnifiedAccountChildren = (
    role: 'inbox' | 'drafts' | 'sent',
    parentKey: string
  ) => {
    if (isCollapsed(parentKey, false)) return null;
    return (
      <div className="sidebar-sublist">
        {enabledAccounts.map((acc) => {
          const roleFolder =
            acc.folders.find((f) => f.role === role) ||
            (role === 'inbox' ? acc.folders.find((f) => f.path.toUpperCase() === 'INBOX') : undefined);
          const count =
            role === 'inbox'
              ? roleFolder?.unseen ?? 0
              : role === 'drafts'
              ? roleFolder?.messages ?? 0
              : 0;
          const active =
            selection.kind === 'accountRole' &&
            selection.accountId === acc.accountId &&
            selection.role === role;
          return (
            <button
              key={`${parentKey}:${acc.accountId}`}
              className={`sidebar-row sidebar-child ${active ? 'active' : ''}`}
              onClick={() =>
                onSelect({
                  kind: 'accountRole',
                  accountId: acc.accountId,
                  role,
                  folder: roleFolder?.path || (role === 'inbox' ? 'INBOX' : undefined),
                  title: `${role === 'inbox' ? '收件箱' : role === 'drafts' ? '草稿' : '已发送'} — ${acc.label || acc.email}`,
                })
              }
            >
              <span className="sidebar-icon">{getFolderIcon(role)}</span>
              <span className="sidebar-label">{acc.label || acc.email}</span>
              {acc.sync.lastError && (
                <span title={`同步错误: ${acc.sync.lastError}`} className="sidebar-warn">
                  <AlertTriangle size={12} />
                </span>
              )}
              {count > 0 && <span className="sidebar-count">{count}</span>}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <aside className="mac-sidebar">
      <div className="sidebar-section-header">个人收藏</div>

      <div className="sidebar-group">
        <div
          className={`sidebar-row ${
            selection.kind === 'unified' && selection.scope === 'inbox' ? 'active' : ''
          }`}
        >
          <button
            className="sidebar-chevron-btn"
            aria-label="展开或收起所有收件箱"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse('fav:inbox');
            }}
          >
            {isCollapsed('fav:inbox') ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
          <button
            className="sidebar-row-main"
            onClick={() => {
              if (selection.kind === 'unified' && selection.scope === 'inbox') {
                onToggleCollapse('fav:inbox');
              } else {
                onSelect({ kind: 'unified', scope: 'inbox', title: '所有收件箱' });
              }
            }}
          >
            <span className="sidebar-icon accent">
              <Inbox size={14} />
            </span>
            <span className="sidebar-label">所有收件箱</span>
            {overview.unified.inboxUnread > 0 && (
              <span className="sidebar-count">{overview.unified.inboxUnread}</span>
            )}
          </button>
        </div>
        {renderUnifiedAccountChildren('inbox', 'fav:inbox')}

        <button
          className={`sidebar-row ${
            selection.kind === 'unified' && selection.scope === 'flagged' ? 'active' : ''
          }`}
          onClick={() =>
            onSelect({ kind: 'unified', scope: 'flagged', title: '有旗标' })
          }
        >
          <span className="sidebar-chevron-spacer" />
          <span className="sidebar-icon" style={{ color: '#f59e0b' }}>
            <Flag size={14} />
          </span>
          <span className="sidebar-label">有旗标</span>
          {overview.unified.flagged > 0 && (
            <span className="sidebar-count">{overview.unified.flagged}</span>
          )}
        </button>

        <div
          className={`sidebar-row ${
            selection.kind === 'unified' && selection.scope === 'drafts' ? 'active' : ''
          }`}
        >
          <button
            className="sidebar-chevron-btn"
            aria-label="展开或收起所有草稿"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse('fav:drafts');
            }}
          >
            {isCollapsed('fav:drafts') ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
          <button
            className="sidebar-row-main"
            onClick={() => {
              if (selection.kind === 'unified' && selection.scope === 'drafts') {
                onToggleCollapse('fav:drafts');
              } else {
                onSelect({ kind: 'unified', scope: 'drafts', title: '所有草稿' });
              }
            }}
          >
            <span className="sidebar-icon">
              <FileText size={14} />
            </span>
            <span className="sidebar-label">所有草稿</span>
            {overview.unified.draftsCount > 0 && (
              <span className="sidebar-count">{overview.unified.draftsCount}</span>
            )}
          </button>
        </div>
        {renderUnifiedAccountChildren('drafts', 'fav:drafts')}

        <div
          className={`sidebar-row ${
            selection.kind === 'unified' && selection.scope === 'sent' ? 'active' : ''
          }`}
        >
          <button
            className="sidebar-chevron-btn"
            aria-label="展开或收起所有已发邮件"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse('fav:sent');
            }}
          >
            {isCollapsed('fav:sent') ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
          <button
            className="sidebar-row-main"
            onClick={() => {
              if (selection.kind === 'unified' && selection.scope === 'sent') {
                onToggleCollapse('fav:sent');
              } else {
                onSelect({ kind: 'unified', scope: 'sent', title: '所有已发邮件' });
              }
            }}
          >
            <span className="sidebar-icon">
              <Send size={14} />
            </span>
            <span className="sidebar-label">所有已发邮件</span>
          </button>
        </div>
        {renderUnifiedAccountChildren('sent', 'fav:sent')}
      </div>

      <div className="sidebar-section-header">智能邮箱</div>
      <div className="sidebar-group">
        <button
          className={`sidebar-row ${
            selection.kind === 'unified' && selection.scope === 'today' ? 'active' : ''
          }`}
          onClick={() => onSelect({ kind: 'unified', scope: 'today', title: '今天' })}
        >
          <span className="sidebar-chevron-spacer" />
          <span className="sidebar-icon accent">
            <Clock size={14} />
          </span>
          <span className="sidebar-label">今天</span>
          {overview.unified.today > 0 && (
            <span className="sidebar-count">{overview.unified.today}</span>
          )}
        </button>

        <button
          className={`sidebar-row ${
            selection.kind === 'unified' && selection.scope === 'unread' ? 'active' : ''
          }`}
          onClick={() => onSelect({ kind: 'unified', scope: 'unread', title: '未读邮件' })}
        >
          <span className="sidebar-chevron-spacer" />
          <span className="sidebar-icon accent">
            <MailWarning size={14} />
          </span>
          <span className="sidebar-label">未读邮件</span>
        </button>
      </div>

      <div className="sidebar-section-header">邮箱账号</div>
      {overview.accounts.map((acc: AccountMailboxOverview) => {
        const key = `acct:${acc.accountId}`;
        const collapsed = isCollapsed(key, true);
        const nodes = buildFlatTree(acc.folders);

        return (
          <div key={acc.accountId} className="sidebar-account-block">
            <button
              className="sidebar-account-header"
              onClick={() => onToggleCollapse(key)}
              title={`${acc.label || acc.accountId} (${acc.email}) — 点击展开或收起`}
            >
              {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              <span className="sidebar-account-name">{acc.label || acc.email}</span>
              {acc.sync.lastError && (
                <span title={`同步异常: ${acc.sync.lastError}`} className="sidebar-warn">
                  <AlertTriangle size={12} />
                </span>
              )}
              {acc.folders.find((f) => f.role === 'inbox')?.unseen ? (
                <span className="sidebar-count">
                  {acc.folders.find((f) => f.role === 'inbox')?.unseen}
                </span>
              ) : null}
            </button>

            {!collapsed && (
              <div className="sidebar-sublist">
                {nodes.length === 0 ? (
                  <div className="sidebar-empty-hint">暂无已缓存文件夹</div>
                ) : (
                  nodes.map(({ folder, depth }) => {
                    const active =
                      selection.kind === 'folder' &&
                      selection.accountId === acc.accountId &&
                      selection.folder === folder.path;
                    const disabled = folder.selectable === false;
                    return (
                      <button
                        key={folder.path}
                        className={`sidebar-row sidebar-child ${active ? 'active' : ''} ${
                          disabled ? 'disabled' : ''
                        }`}
                        style={{ paddingLeft: 18 + depth * 12 }}
                        disabled={disabled}
                        onClick={() =>
                          onSelect({
                            kind: 'folder',
                            accountId: acc.accountId,
                            folder: folder.path,
                            title: `${folder.displayName || folder.name} — ${acc.label || acc.email}`,
                          })
                        }
                      >
                        <span className="sidebar-icon">{getFolderIcon(folder.role)}</span>
                        <span className="sidebar-label">{folder.displayName || folder.name}</span>
                        {typeof folder.unseen === 'number' && folder.unseen > 0 && (
                          <span className="sidebar-count">{folder.unseen}</span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        );
      })}
    </aside>
  );
};
