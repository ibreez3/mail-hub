import React, { useState } from 'react';
import { Code2, FileText, Mail, Paperclip, Sparkles } from 'lucide-react';
import { bridge } from '../../bridge.js';
import type { AttachmentMeta, MessageViewResult } from '../../types.js';
import { AttachmentList } from './AttachmentList.js';
import { HtmlMessageFrame } from './HtmlMessageFrame.js';
import {
  formatAddressList,
  formatDateFull,
  formatSenderShort,
  getAvatarProps,
  splitPlainTextSegments,
} from './utils.js';

interface Props {
  view: MessageViewResult | null;
  loading: boolean;
  onPreviewAttachment: (att: AttachmentMeta) => void;
  onOpenAttachment: (att: AttachmentMeta) => void;
  onSaveAttachment: (att: AttachmentMeta) => void;
  onAskAiSummarize: () => void;
}

const PlainTextBody: React.FC<{ text: string }> = ({ text }) => {
  const lines = (text || '(此邮件没有正文)').split(/\r?\n/);
  return (
    <div className="reader-plain">
      {lines.map((line, idx) => {
        const isQuote = line.trimStart().startsWith('>');
        const segments = splitPlainTextSegments(line);
        return (
          <div key={idx} className={isQuote ? 'reader-quote-line' : 'reader-plain-line'}>
            {line === '' ? (
              '\u00A0'
            ) : (
              segments.map((seg, i) =>
                seg.type === 'url' ? (
                  <a
                    key={i}
                    href={seg.value}
                    onClick={(e) => {
                      e.preventDefault();
                      bridge.openLink(seg.value).catch(() => {});
                    }}
                  >
                    {seg.value}
                  </a>
                ) : (
                  <React.Fragment key={i}>{seg.value}</React.Fragment>
                )
              )
            )}
          </div>
        );
      })}
    </div>
  );
};

export const MessageReader: React.FC<Props> = ({
  view,
  loading,
  onPreviewAttachment,
  onOpenAttachment,
  onSaveAttachment,
  onAskAiSummarize,
}) => {
  const [forcePlain, setForcePlain] = useState(false);

  if (loading) {
    return <div className="empty-state">正在读取邮件内容...</div>;
  }

  if (!view) {
    return (
      <div className="empty-state">
        <Mail size={40} strokeWidth={1.4} />
        <div style={{ fontSize: 15, fontWeight: 500 }}>未选择邮件</div>
        <div style={{ fontSize: 12 }}>点击左侧列表中的一封邮件即可阅读</div>
      </div>
    );
  }

  const { detail, html } = view;
  const avatar = getAvatarProps(detail.from);
  const nonInlineCount = detail.attachments.filter((a) => !a.inline).length;
  const messageKey = `${detail.accountId}:${detail.folder}:${detail.uid}`;

  return (
    <div className="mac-reader-scroll">
      <div className="mac-reader-header">
        <div className="reader-avatar" style={{ background: avatar.color }}>
          {avatar.initials}
        </div>
        <div className="reader-header-main">
          <div className="reader-header-top">
            <span className="reader-sender-name">{formatSenderShort(detail.from)}</span>
            <div className="reader-header-right">
              <span className="reader-folder-tag">
                {detail.folder} · {detail.accountId}
              </span>
              <span className="reader-date">{formatDateFull(detail.date)}</span>
              {nonInlineCount > 0 && (
                <span className="reader-att-count" title={`${nonInlineCount} 个附件`}>
                  <Paperclip size={12} /> {nonInlineCount}
                </span>
              )}
            </div>
          </div>

          <h2 className="mac-reader-subject">{detail.subject}</h2>

          <div className="reader-addr-lines">
            <div>
              <span className="reader-addr-label">发件人：</span>
              {formatAddressList(detail.from)}
            </div>
            <div>
              <span className="reader-addr-label">收件人：</span>
              {formatAddressList(detail.to)}
            </div>
            {detail.cc && detail.cc.length > 0 && (
              <div>
                <span className="reader-addr-label">抄送：</span>
                {formatAddressList(detail.cc)}
              </div>
            )}
            {detail.replyTo && detail.replyTo.length > 0 && (
              <div>
                <span className="reader-addr-label">回复给：</span>
                {formatAddressList(detail.replyTo)}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="reader-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {html && (
            <button
              className="btn btn-sm"
              onClick={() => setForcePlain((p) => !p)}
              title="在 HTML 富文本与纯文本视图之间切换"
            >
              {forcePlain ? <Code2 size={12} /> : <FileText size={12} />}
              {forcePlain ? '查看 HTML 视图' : '切换纯文本'}
            </button>
          )}
          {detail.fromCache && (
            <span className="badge" title="由本地 SQLite 压缩缓存提供">
              已缓存
            </span>
          )}
        </div>

        {bridge.canSendMessageToAi() && (
          <button className="btn btn-sm" onClick={onAskAiSummarize}>
            <Sparkles size={13} /> 让 AI 总结并拟回复
          </button>
        )}
      </div>

      <AttachmentList
        attachments={detail.attachments}
        onPreview={onPreviewAttachment}
        onOpenSystem={onOpenAttachment}
        onSave={onSaveAttachment}
      />

      <div className="reader-content-area">
        {html && !forcePlain ? (
          <HtmlMessageFrame html={html} messageKey={messageKey} />
        ) : (
          <PlainTextBody text={detail.textBody} />
        )}
      </div>
    </div>
  );
};
