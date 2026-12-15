import React, { useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Circle,
  Edit3,
  Flag,
  FolderInput,
  Forward,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { EmailDetail, FolderInfo, RedactedAccount } from '../../types.js';
import { formatTimeOnly } from './utils.js';

interface Props {
  activeDetail: EmailDetail | null;
  activeAccount?: RedactedAccount;
  accountFolders: FolderInfo[];
  syncing: boolean;
  lastSyncAt: number | null;
  query: string;
  serverSearch: boolean;
  onQueryChange: (val: string) => void;
  onToggleServerSearch: (val: boolean) => void;
  onSearchSubmit: () => void;
  onSyncNow: () => void;
  onCompose: () => void;
  onReply: (all: boolean) => void;
  onForward: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onJunk: () => void;
  onMoveTo: (targetFolder: string) => void;
  onToggleFlag: () => void;
  onToggleSeen: () => void;
}

export const Toolbar: React.FC<Props> = ({
  activeDetail,
  activeAccount,
  accountFolders,
  syncing,
  lastSyncAt,
  query,
  serverSearch,
  onQueryChange,
  onToggleServerSearch,
  onSearchSubmit,
  onSyncNow,
  onCompose,
  onReply,
  onForward,
  onArchive,
  onDelete,
  onJunk,
  onMoveTo,
  onToggleFlag,
  onToggleSeen,
}) => {
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);

  const hasDetail = Boolean(activeDetail);
  const canMove = Boolean(activeAccount?.policy.allowMove);
  const canDelete = Boolean(activeAccount?.policy.allowDelete);
  const canMark = Boolean(activeAccount?.policy.allowMarkRead);

  return (
    <header className="mac-toolbar">
      <div className="toolbar-group">
        <button className="btn btn-sm btn-primary" onClick={onCompose} title="写新邮件">
          <Edit3 size={13} /> 写邮件
        </button>
      </div>

      <div className="toolbar-sep" />

      <div className="toolbar-group">
        <button
          className="btn btn-sm"
          disabled={!hasDetail}
          onClick={() => onReply(false)}
          title="回复发件人"
        >
          <Reply size={13} /> 回复
        </button>
        <button
          className="btn btn-sm"
          disabled={!hasDetail}
          onClick={() => onReply(true)}
          title="回复全部收件人与抄送"
        >
          <ReplyAll size={13} /> 全部回复
        </button>
        <button
          className="btn btn-sm"
          disabled={!hasDetail}
          onClick={onForward}
          title="转发邮件"
        >
          <Forward size={13} /> 转发
        </button>
      </div>

      <div className="toolbar-sep" />

      <div className="toolbar-group">
        <button
          className="btn btn-sm"
          disabled={!hasDetail || !canMove}
          title={canMove ? '归档邮件' : '当前账号未开启移动权限 (allowMove=false)'}
          onClick={onArchive}
        >
          <Archive size={13} /> 归档
        </button>
        <button
          className="btn btn-sm"
          disabled={!hasDetail || !canDelete}
          title={canDelete ? '移入废纸篓' : '当前账号未开启删除权限 (allowDelete=false)'}
          onClick={onDelete}
        >
          <Trash2 size={13} /> 删除
        </button>
        <button
          className="btn btn-sm"
          disabled={!hasDetail || !canMove}
          title={canMove ? '移入垃圾邮件' : '当前账号未开启移动权限 (allowMove=false)'}
          onClick={onJunk}
        >
          <ShieldAlert size={13} /> 垃圾邮件
        </button>

        <div className="toolbar-dropdown-wrap">
          <button
            className="btn btn-sm"
            disabled={!hasDetail || !canMove || accountFolders.length === 0}
            title={canMove ? '移动到其他文件夹' : '当前账号未开启移动权限 (allowMove=false)'}
            onClick={() => setMoveMenuOpen((o) => !o)}
          >
            <FolderInput size={13} /> 移动到 ▾
          </button>
          {moveMenuOpen && (
            <div
              className="toolbar-menu"
              onMouseLeave={() => setMoveMenuOpen(false)}
            >
              {accountFolders
                .filter((f) => f.selectable !== false && f.path !== activeDetail?.folder)
                .map((f) => (
                  <button
                    key={f.path}
                    className="toolbar-menu-item"
                    onClick={() => {
                      setMoveMenuOpen(false);
                      onMoveTo(f.path);
                    }}
                  >
                    {f.displayName || f.name}
                  </button>
                ))}
            </div>
          )}
        </div>

        <button
          className="btn btn-sm"
          disabled={!hasDetail || !canMark}
          title={canMark ? '切换旗标' : '当前账号未开启标记权限 (allowMarkRead=false)'}
          onClick={onToggleFlag}
        >
          <Flag
            size={13}
            fill={activeDetail?.flagged ? '#f59e0b' : 'none'}
            color={activeDetail?.flagged ? '#f59e0b' : 'currentColor'}
          />
          旗标
        </button>
        <button
          className="btn btn-sm"
          disabled={!hasDetail || !canMark}
          title={canMark ? '切换已读/未读状态' : '当前账号未开启标记权限 (allowMarkRead=false)'}
          onClick={onToggleSeen}
        >
          {activeDetail?.seen ? <Circle size={13} /> : <CheckCircle2 size={13} />}
          {activeDetail?.seen ? '未读' : '已读'}
        </button>
      </div>

      <div className="toolbar-spacer" />

      <div className="toolbar-group toolbar-search-group">
        <button
          className="btn btn-sm"
          onClick={onSyncNow}
          disabled={syncing}
          title="立即增量同步邮箱"
        >
          <RefreshCw size={13} className={syncing ? 'spin' : ''} />
          <span className="sync-time-text">
            {syncing ? '同步中...' : lastSyncAt ? `上次同步 ${formatTimeOnly(lastSyncAt)}` : '同步'}
          </span>
        </button>

        <div className="toolbar-search-box">
          <Search size={13} className="toolbar-search-icon" />
          <input
            className="input toolbar-search-input"
            placeholder="搜索（回车）"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onSearchSubmit();
              }
            }}
          />
        </div>
        <label className="toolbar-server-toggle" title="在 IMAP 服务器端搜索全文（较慢）">
          <input
            type="checkbox"
            checked={serverSearch}
            onChange={(e) => onToggleServerSearch(e.target.checked)}
          />
          搜服务器正文
        </label>
      </div>
    </header>
  );
};
