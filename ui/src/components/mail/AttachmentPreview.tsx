import React from 'react';
import { Download, X } from 'lucide-react';
import type { AttachmentMeta } from '../../types.js';
import { formatBytes } from './utils.js';

export interface PreviewPayload {
  meta: AttachmentMeta;
  filename: string;
  contentType: string;
  size: number;
  contentBase64: string;
}

interface Props {
  preview: PreviewPayload | null;
  loading: boolean;
  onClose: () => void;
  onSave: (meta: AttachmentMeta) => void;
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export const AttachmentPreview: React.FC<Props> = ({
  preview,
  loading,
  onClose,
  onSave,
}) => {
  if (!preview && !loading) return null;

  const ct = (preview?.contentType || '').toLowerCase();
  const isImage = ct.startsWith('image/');
  const isPdf = ct === 'application/pdf';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel preview-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 14 }}>
              {loading ? '正在加载附件预览...' : preview?.filename}
            </strong>
            {preview && (
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {formatBytes(preview.size)} · {preview.contentType}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {preview && (
              <button className="btn btn-sm" onClick={() => onSave(preview.meta)}>
                <Download size={13} /> 存储到本地
              </button>
            )}
            <button className="btn btn-sm btn-icon" onClick={onClose} title="关闭">
              <X size={14} />
            </button>
          </div>
        </div>

        {loading || !preview ? (
          <div className="empty-state" style={{ minHeight: 240 }}>
            正在提取附件内容...
          </div>
        ) : isImage ? (
          <div className="preview-image-box">
            <img
              src={`data:${preview.contentType};base64,${preview.contentBase64}`}
              alt={preview.filename}
              style={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain' }}
            />
          </div>
        ) : isPdf ? (
          <iframe
            title={preview.filename}
            src={`data:application/pdf;base64,${preview.contentBase64}`}
            style={{ width: '100%', height: '72vh', border: '1px solid var(--border-primary)', borderRadius: 8, background: '#fff' }}
          />
        ) : (
          <pre className="preview-text-box">{decodeBase64Utf8(preview.contentBase64)}</pre>
        )}
      </div>
    </div>
  );
};
