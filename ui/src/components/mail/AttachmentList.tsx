import React from 'react';
import { Download, Eye, ExternalLink, File, FileText, Image as ImageIcon, Paperclip } from 'lucide-react';
import { bridge } from '../../bridge.js';
import type { AttachmentMeta } from '../../types.js';
import { formatBytes } from './utils.js';

interface Props {
  attachments: AttachmentMeta[];
  onPreview: (att: AttachmentMeta) => void;
  onOpenSystem: (att: AttachmentMeta) => void;
  onSave: (att: AttachmentMeta) => void;
}

function getAttIcon(contentType: string) {
  const ct = contentType.toLowerCase();
  if (ct.startsWith('image/')) return <ImageIcon size={15} />;
  if (ct.includes('pdf') || ct.startsWith('text/')) return <FileText size={15} />;
  return <File size={15} />;
}

export function isPreviewable(contentType: string, filename?: string): boolean {
  const ct = contentType.toLowerCase();
  const ext = (filename || '').toLowerCase();
  return (
    ct.startsWith('image/') ||
    ct === 'application/pdf' ||
    ct.startsWith('text/') ||
    ct === 'message/rfc822' ||
    ext.endsWith('.eml') ||
    ext.endsWith('.txt') ||
    ext.endsWith('.md') ||
    ext.endsWith('.csv') ||
    ext.endsWith('.json')
  );
}

export const AttachmentList: React.FC<Props> = ({
  attachments,
  onPreview,
  onOpenSystem,
  onSave,
}) => {
  const visible = attachments.filter((a) => !a.inline);
  if (visible.length === 0) return null;

  return (
    <div className="attachment-strip">
      <div className="attachment-strip-title">
        <Paperclip size={13} />
        <span>{visible.length} 个附件</span>
      </div>
      <div className="attachment-grid">
        {visible.map((att) => {
          const canPreview = isPreviewable(att.contentType, att.filename);
          return (
            <div key={att.index} className="attachment-card">
              <div className="attachment-card-icon">{getAttIcon(att.contentType)}</div>
              <div className="attachment-card-info">
                <div className="attachment-card-name" title={att.filename || `附件 ${att.index + 1}`}>
                  {att.filename || `附件 ${att.index + 1}`}
                </div>
                <div className="attachment-card-meta">
                  {formatBytes(att.size)} · {att.contentType}
                </div>
              </div>
              <div className="attachment-card-actions">
                {canPreview && (
                  <button
                    className="btn btn-sm"
                    title="应用内预览"
                    onClick={() => onPreview(att)}
                  >
                    <Eye size={12} /> 预览
                  </button>
                )}
                {bridge.getMode() === 'desktop' && (
                  <button
                    className="btn btn-sm"
                    title="用系统默认应用打开"
                    onClick={() => onOpenSystem(att)}
                  >
                    <ExternalLink size={12} /> 打开
                  </button>
                )}
                <button
                  className="btn btn-sm"
                  title="保存到 ~/Downloads/Mail Hub"
                  onClick={() => onSave(att)}
                >
                  <Download size={12} /> 存储
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
