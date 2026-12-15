import type { AddressInfo } from '../../types.js';

export function formatAddressList(list: AddressInfo[] | undefined): string {
  if (!list || list.length === 0) return '(未知)';
  return list
    .map((a) => (a.name ? `${a.name} <${a.address || ''}>` : a.address || ''))
    .join(', ');
}

export function formatSenderShort(list: AddressInfo[] | undefined): string {
  if (!list || list.length === 0) return '(未知发件人)';
  return list[0]?.name || list[0]?.address || '(未知发件人)';
}

export function formatDateShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const ts = d.getTime();

  if (ts >= todayStart) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  if (ts >= yesterdayStart) {
    return '昨天';
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatDateFull(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeOnly(ms?: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const AVATAR_COLORS = [
  '#2563eb',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#059669',
  '#0891b2',
  '#4f46e5',
  '#b45309',
];

export function getAvatarProps(from: AddressInfo[] | undefined): {
  initials: string;
  color: string;
} {
  const first = from?.[0];
  const raw = (first?.name || first?.address || '?').trim();
  let initials = '?';
  if (raw) {
    const parts = raw.replace(/['"]/g, '').split(/\s+/).filter(Boolean);
    if (parts.length >= 2 && /^[A-Za-z]/.test(parts[0]) && /^[A-Za-z]/.test(parts[1])) {
      initials = (parts[0][0] + parts[1][0]).toUpperCase();
    } else {
      initials = Array.from(raw)[0]?.toUpperCase() || '?';
    }
  }
  const key = (first?.address || raw).toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return {
    initials,
    color: AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length],
  };
}

export function splitPlainTextSegments(
  line: string
): Array<{ type: 'text' | 'url'; value: string }> {
  const regex = /(https?:\/\/[^\s<>"']+)/g;
  const out: Array<{ type: 'text' | 'url'; value: string }> = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      out.push({ type: 'text', value: line.slice(lastIdx, m.index) });
    }
    let url = m[1];
    const trailing = /[),.;:!?]+$/.exec(url);
    let suffix = '';
    if (trailing) {
      suffix = trailing[0];
      url = url.slice(0, -suffix.length);
    }
    out.push({ type: 'url', value: url });
    if (suffix) {
      out.push({ type: 'text', value: suffix });
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < line.length) {
    out.push({ type: 'text', value: line.slice(lastIdx) });
  }
  return out;
}
