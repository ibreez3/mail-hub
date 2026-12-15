import React, { useRef, useState } from 'react';
import { Edit3, Paperclip, Send, X } from 'lucide-react';
import { bridge } from '../../bridge.js';
import type { EmailDetail, RedactedAccount } from '../../types.js';
import { formatAddressList, formatBytes, formatDateFull } from './utils.js';

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

export interface ComposeDraftState {
  mode: ComposeMode;
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  forwardSource?: {
    account: string;
    folder: string;
    uid: number;
    nonInlineAttachmentCount: number;
  };
}

interface AttachedFileItem {
  filename: string;
  contentType: string;
  size: number;
  contentBase64: string;
}

interface Props {
  initial: ComposeDraftState;
  enabledAccounts: RedactedAccount[];
  onClose: () => void;
  onSentOrSaved: (message: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

export function buildComposeState(
  mode: ComposeMode,
  defaultAccountId: string,
  accounts: RedactedAccount[],
  origin?: EmailDetail | null
): ComposeDraftState {
  if (!origin || mode === 'new') {
    return {
      mode: 'new',
      accountId: defaultAccountId,
      to: '',
      cc: '',
      bcc: '',
      subject: '',
      text: '',
    };
  }

  const originAcc = accounts.find((a) => a.id === origin.accountId);
  const selfAddr = (originAcc?.email || '').trim().toLowerCase();
  const replyPrimary = origin.replyTo?.[0]?.address || origin.from?.[0]?.address || '';

  if (mode === 'reply') {
    const subj = /^re:/i.test(origin.subject) ? origin.subject : `Re: ${origin.subject}`;
    const refs = [
      ...(origin.references || []),
      ...(origin.messageId ? [origin.messageId] : []),
    ];
    return {
      mode,
      accountId: origin.accountId,
      to: replyPrimary,
      cc: '',
      bcc: '',
      subject: subj,
      text: `\n\n在 ${formatDateFull(origin.date)}，${formatAddressList(origin.from)} 写道：\n${origin.textBody}`,
      inReplyTo: origin.messageId,
      references: refs.length > 0 ? refs : undefined,
    };
  }

  if (mode === 'replyAll') {
    const subj = /^re:/i.test(origin.subject) ? origin.subject : `Re: ${origin.subject}`;
    const ccSet = new Set<string>();
    const addIfNotSelf = (addr?: string) => {
      const clean = (addr || '').trim();
      if (!clean) return;
      if (selfAddr && clean.toLowerCase() === selfAddr) return;
      if (replyPrimary && clean.toLowerCase() === replyPrimary.toLowerCase()) return;
      ccSet.add(clean);
    };
    for (const a of origin.to || []) addIfNotSelf(a.address);
    for (const a of origin.cc || []) addIfNotSelf(a.address);
    const refs = [
      ...(origin.references || []),
      ...(origin.messageId ? [origin.messageId] : []),
    ];
    return {
      mode,
      accountId: origin.accountId,
      to: replyPrimary,
      cc: Array.from(ccSet).join(', '),
      bcc: '',
      subject: subj,
      text: `\n\n在 ${formatDateFull(origin.date)}，${formatAddressList(origin.from)} 写道：\n${origin.textBody}`,
      inReplyTo: origin.messageId,
      references: refs.length > 0 ? refs : undefined,
    };
  }

  // Forward
  const subj = /^(fwd|fw):/i.test(origin.subject) ? origin.subject : `Fwd: ${origin.subject}`;
  const nonInlineCount = origin.attachments.filter((a) => !a.inline).length;
  return {
    mode: 'forward',
    accountId: origin.accountId,
    to: '',
    cc: '',
    bcc: '',
    subject: subj,
    text: `\n\n---------- 转发邮件 ----------\n发件人: ${formatAddressList(origin.from)}\n日期: ${formatDateFull(origin.date)}\n主题: ${origin.subject}\n收件人: ${formatAddressList(origin.to)}\n\n${origin.textBody}`,
    forwardSource: {
      account: origin.accountId,
      folder: origin.folder,
      uid: origin.uid,
      nonInlineAttachmentCount: nonInlineCount,
    },
  };
}

export const Composer: React.FC<Props> = ({
  initial,
  enabledAccounts,
  onClose,
  onSentOrSaved,
  onNotify,
}) => {
  const [accountId, setAccountId] = useState(initial.accountId);
  const [to, setTo] = useState(initial.to);
  const [cc, setCc] = useState(initial.cc);
  const [bcc, setBcc] = useState(initial.bcc);
  const [subject, setSubject] = useState(initial.subject);
  const [text, setText] = useState(initial.text);
  const [includeOrigAtts, setIncludeOrigAtts] = useState(
    Boolean(initial.forwardSource && initial.forwardSource.nonInlineAttachmentCount > 0)
  );
  const [files, setFiles] = useState<AttachedFileItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeAccount = enabledAccounts.find((a) => a.id === accountId);

  const handlePickFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    let runningBytes = files.reduce((sum, f) => sum + f.size, 0);
    const added: AttachedFileItem[] = [];

    for (const file of picked) {
      runningBytes += file.size;
      if (runningBytes > MAX_TOTAL_BYTES) {
        onNotify('附件总大小不能超过 25 MB', true);
        return;
      }
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const commaIdx = res.indexOf(',');
          resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      added.push({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        size: file.size,
        contentBase64: b64,
      });
    }

    setFiles((prev) => [...prev, ...added]);
  };

  const submit = async (action: 'draft' | 'send') => {
    if (!accountId || !to.trim() || !subject.trim()) {
      onNotify('请填写发件账号、收件人和主题', true);
      return;
    }
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        account: accountId,
        to: to.split(',').map((s) => s.trim()).filter(Boolean),
        cc: cc.trim() ? cc.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        bcc: bcc.trim() ? bcc.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        subject,
        text,
        inReplyTo: initial.inReplyTo,
        references: initial.references,
        attachments:
          files.length > 0
            ? files.map((f) => ({
                filename: f.filename,
                contentBase64: f.contentBase64,
                contentType: f.contentType,
              }))
            : undefined,
        forwardFrom:
          initial.forwardSource && includeOrigAtts
            ? {
                account: initial.forwardSource.account,
                folder: initial.forwardSource.folder,
                uid: initial.forwardSource.uid,
                includeAttachments: true,
              }
            : undefined,
      };

      if (action === 'draft') {
        const res = await bridge.callTool<{ folder: string }>('create_draft', payload);
        onSentOrSaved(`已保存草稿到 ${res.folder}`);
      } else {
        await bridge.callTool('send_email', payload);
        onSentOrSaved('邮件发送成功');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSubmitting(false);
    }
  };

  const modeLabel =
    initial.mode === 'reply'
      ? '回复邮件'
      : initial.mode === 'replyAll'
      ? '回复全部'
      : initial.mode === 'forward'
      ? '转发邮件'
      : '新建邮件 / 草稿';

  return (
    <div className="mac-composer">
      <div className="pane-header" style={{ justifyContent: 'space-between' }}>
        <strong>{modeLabel}</strong>
        <button className="btn btn-sm" onClick={onClose}>
          取消
        </button>
      </div>

      <div className="reader-body" style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
        <div className="form-field">
          <label className="form-label">发件账号</label>
          <select
            className="select"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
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
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="name@example.com"
          />
        </div>

        <div className="grid-2">
          <div className="form-field">
            <label className="form-label">抄送（可选）</label>
            <input
              className="input"
              value={cc}
              onChange={(e) => setCc(e.target.value)}
              placeholder="cc@example.com"
            />
          </div>
          <div className="form-field">
            <label className="form-label">密送（可选）</label>
            <input
              className="input"
              value={bcc}
              onChange={(e) => setBcc(e.target.value)}
              placeholder="bcc@example.com"
            />
          </div>
        </div>

        <div className="form-field">
          <label className="form-label">主题</label>
          <input
            className="input"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="邮件主题"
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={handlePickFiles}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip size={13} /> 添加附件
          </button>

          {initial.forwardSource && initial.forwardSource.nonInlineAttachmentCount > 0 && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeOrigAtts}
                onChange={(e) => setIncludeOrigAtts(e.target.checked)}
              />
              包含原邮件附件（{initial.forwardSource.nonInlineAttachmentCount} 个）
            </label>
          )}
        </div>

        {files.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {files.map((f, idx) => (
              <span key={`${f.filename}-${idx}`} className="badge" style={{ padding: '4px 8px' }}>
                <Paperclip size={11} />
                {f.filename} ({formatBytes(f.size)})
                <button
                  type="button"
                  style={{ border: 'none', background: 'transparent', padding: 0, display: 'inline-flex' }}
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="form-field" style={{ flex: 1 }}>
          <label className="form-label">正文</label>
          <textarea
            className="textarea"
            rows={12}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="输入正文内容..."
          />
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className="btn"
            disabled={submitting}
            onClick={() => submit('draft')}
          >
            <Edit3 size={14} /> 保存到草稿箱
          </button>
          <button
            className="btn btn-primary"
            disabled={submitting || !activeAccount?.policy.allowSend}
            title={
              activeAccount?.policy.allowSend
                ? '立即通过 SMTP 发送'
                : '当前账号未开启发信权限（allowSend=false），请先在账号密钥中开启'
            }
            onClick={() => submit('send')}
          >
            <Send size={14} /> 立即发送
          </button>
          {activeAccount && !activeAccount.policy.allowSend && (
            <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
              当前账号默认关闭直接发信，可先存草稿或在「账号密钥」中开启发信开关
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
