import React, { useEffect, useRef, useState } from 'react';
import { CornerUpLeft, Filter, Flag, Paperclip } from 'lucide-react';
import type { EmailSummary } from '../../types.js';
import { formatDateShort, formatSenderShort } from './utils.js';

export interface ListFilters {
  unseenOnly: boolean;
  flaggedOnly: boolean;
  hasAttachments: boolean;
}

interface Props {
  title: string;
  total: number;
  unreadCount: number;
  emails: EmailSummary[];
  showAccountChip: boolean;
  activeEmailKey: string | null;
  loadingList: boolean;
  hasMoreCached: boolean;
  hasMoreOnServer: boolean;
  loadingOlder: boolean;
  partialErrors: Array<{ accountId: string; error: string }>;
  filters: ListFilters;
  onChangeFilters: (next: ListFilters) => void;
  onSelectEmail: (item: EmailSummary) => void;
  onLoadMoreCached: () => void;
  onLoadOlderServer: () => void;
  onRefresh: () => void;
}

export const MessageList: React.FC<Props> = ({
  title,
  total,
  unreadCount,
  emails,
  showAccountChip,
  activeEmailKey,
  loadingList,
  hasMoreCached,
  hasMoreOnServer,
  loadingOlder,
  partialErrors,
  filters,
  onChangeFilters,
  onSelectEmail,
  onLoadMoreCached,
  onLoadOlderServer,
  onRefresh,
}) => {
  const [filterOpen, setFilterOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const activeFilterCount =
    Number(filters.unseenOnly) + Number(filters.flaggedOnly) + Number(filters.hasAttachments);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (emails.length === 0) return;
      e.preventDefault();
      const idx = emails.findIndex(
        (m) => `${m.accountId}:${m.folder}:${m.uid}` === activeEmailKey
      );
      let nextIdx = 0;
      if (e.key === 'ArrowDown') {
        nextIdx = idx < 0 ? 0 : Math.min(idx + 1, emails.length - 1);
      } else {
        nextIdx = idx <= 0 ? 0 : idx - 1;
      }
      onSelectEmail(emails[nextIdx]);
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [emails, activeEmailKey, onSelectEmail]);

  return (
    <section className="mac-list">
      <div className="list-header">
        <div className="list-title-block">
          <div className="list-title">{title}</div>
          <div className="list-subtitle">
            {loadingList
              ? '正在读取缓存与同步...'
              : `${total} 封邮件${unreadCount > 0 ? `，${unreadCount} 封未读` : ''}`}
          </div>
        </div>

        <div className="toolbar-dropdown-wrap">
          <button
            className={`btn btn-sm ${activeFilterCount > 0 ? 'btn-primary' : ''}`}
            onClick={() => setFilterOpen((v) => !v)}
            title="过滤邮件"
          >
            <Filter size={12} />
            {activeFilterCount > 0 ? `过滤 (${activeFilterCount})` : '过滤'}
          </button>
          {filterOpen && (
            <div className="toolbar-menu filter-menu" onMouseLeave={() => setFilterOpen(false)}>
              <label className="filter-check-row">
                <input
                  type="checkbox"
                  checked={filters.unseenOnly}
                  onChange={(e) => onChangeFilters({ ...filters, unseenOnly: e.target.checked })}
                />
                仅显示未读
              </label>
              <label className="filter-check-row">
                <input
                  type="checkbox"
                  checked={filters.flaggedOnly}
                  onChange={(e) => onChangeFilters({ ...filters, flaggedOnly: e.target.checked })}
                />
                仅显示有旗标
              </label>
              <label className="filter-check-row">
                <input
                  type="checkbox"
                  checked={filters.hasAttachments}
                  onChange={(e) => onChangeFilters({ ...filters, hasAttachments: e.target.checked })}
                />
                仅显示含附件
              </label>
              {activeFilterCount > 0 && (
                <button
                  className="toolbar-menu-item"
                  style={{ color: 'var(--accent)' }}
                  onClick={() => {
                    onChangeFilters({ unseenOnly: false, flaggedOnly: false, hasAttachments: false });
                    setFilterOpen(false);
                  }}
                >
                  清除全部过滤
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {partialErrors.length > 0 && (
        <div className="list-error-banner">
          同步警告：{partialErrors.map((e) => `${e.accountId}: ${e.error}`).join('；')}
        </div>
      )}

      <div className="email-scroll" ref={listRef} tabIndex={0}>
        {emails.length === 0 && !loadingList ? (
          <div className="empty-state" style={{ padding: 24 }}>
            <div>当前邮箱下暂无匹配邮件</div>
            <button className="btn btn-sm" onClick={onRefresh}>
              立即同步刷新
            </button>
          </div>
        ) : (
          <>
            {emails.map((item) => {
              const key = `${item.accountId}:${item.folder}:${item.uid}`;
              const isSelected = key === activeEmailKey;
              return (
                <button
                  key={key}
                  className={`mac-email-row ${isSelected ? 'active' : ''} ${!item.seen ? 'unread' : ''}`}
                  onClick={() => onSelectEmail(item)}
                >
                  <div className="mac-row-dot-col">
                    {!item.seen && <span className="unread-dot" />}
                  </div>
                  <div className="mac-row-body-col">
                    <div className="mac-row-top">
                      <span className="mac-row-sender">{formatSenderShort(item.from)}</span>
                      <span className="mac-row-date">{formatDateShort(item.date)}</span>
                    </div>
                    <div className="mac-row-subject">{item.subject}</div>
                    <div className="mac-row-preview-wrap">
                      <span className="mac-row-preview">
                        {item.preview || '(无正文摘要)'}
                      </span>
                      <span className="mac-row-icons">
                        {item.answered && <CornerUpLeft size={11} />}
                        {item.hasAttachments && <Paperclip size={11} />}
                        {item.flagged && <Flag size={11} fill="#f59e0b" color="#f59e0b" />}
                      </span>
                    </div>
                    {showAccountChip && (
                      <div className="mac-row-account-chip">{item.accountId}</div>
                    )}
                  </div>
                </button>
              );
            })}

            {hasMoreCached && (
              <div className="list-footer-actions">
                <button className="btn btn-sm" onClick={onLoadMoreCached}>
                  加载更多缓存邮件
                </button>
              </div>
            )}

            {!hasMoreCached && hasMoreOnServer && (
              <div className="list-footer-actions">
                <button className="btn btn-sm" disabled={loadingOlder} onClick={onLoadOlderServer}>
                  {loadingOlder ? '正在拉取历史邮件...' : '从服务器加载更早的邮件'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
