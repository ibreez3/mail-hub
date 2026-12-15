import type { FolderInfo, FolderRole } from '../types.js';

const SPECIAL_USE_MAP: Record<string, FolderRole> = {
  '\\inbox': 'inbox',
  '\\sent': 'sent',
  '\\drafts': 'drafts',
  '\\junk': 'junk',
  '\\trash': 'trash',
  '\\archive': 'archive',
  '\\all': 'all',
  '\\flagged': 'flagged',
  '\\important': 'important',
};

const ROLE_DISPLAY_NAMES: Record<FolderRole, string> = {
  inbox: '收件箱',
  drafts: '草稿',
  sent: '已发送',
  junk: '垃圾邮件',
  trash: '废纸篓',
  archive: '归档',
  all: '所有邮件',
  flagged: '已加星标',
  important: '重要',
};

const ROLE_ORDER: Record<FolderRole, number> = {
  inbox: 1,
  drafts: 2,
  sent: 3,
  junk: 4,
  trash: 5,
  archive: 6,
  important: 7,
  flagged: 8,
  all: 9,
};

const AUTO_SYNC_ROLES = new Set<FolderRole>([
  'inbox',
  'drafts',
  'sent',
  'junk',
  'trash',
  'archive',
]);

export function inferFolderRole(
  folderPath: string,
  name: string,
  specialUse?: string,
  flags: string[] = []
): { role: FolderRole | null; selectable: boolean } {
  const lowerFlags = flags.map((f) => f.toLowerCase());
  const selectable = !lowerFlags.includes('\\noselect');

  if (specialUse) {
    const mapped = SPECIAL_USE_MAP[specialUse.trim().toLowerCase()];
    if (mapped) {
      return { role: mapped, selectable };
    }
  }

  for (const f of lowerFlags) {
    if (SPECIAL_USE_MAP[f]) {
      return { role: SPECIAL_USE_MAP[f], selectable };
    }
  }

  const normPath = folderPath.trim().toLowerCase();
  const normName = name.trim().toLowerCase();
  const match = (candidates: string[]) =>
    candidates.includes(normPath) || candidates.includes(normName);

  if (normPath === 'inbox' || normName === 'inbox') {
    return { role: 'inbox', selectable };
  }
  if (match(['sent', 'sent messages', 'sent items', '已发送', '已发送邮件', '[gmail]/sent mail'])) {
    return { role: 'sent', selectable };
  }
  if (match(['drafts', '草稿箱', '草稿', '[gmail]/drafts'])) {
    return { role: 'drafts', selectable };
  }
  if (match(['junk', 'spam', '垃圾邮件', '[gmail]/spam'])) {
    return { role: 'junk', selectable };
  }
  if (match(['trash', 'deleted messages', 'deleted items', '已删除', '废纸篓', '[gmail]/trash'])) {
    return { role: 'trash', selectable };
  }
  if (match(['archive', '归档'])) {
    return { role: 'archive', selectable };
  }
  if (match(['[gmail]/all mail', 'all mail', '所有邮件'])) {
    return { role: 'all', selectable };
  }
  if (match(['[gmail]/starred', 'starred', '已加星标'])) {
    return { role: 'flagged', selectable };
  }
  if (match(['[gmail]/important', 'important', '重要'])) {
    return { role: 'important', selectable };
  }

  return { role: null, selectable };
}

export function getRoleDisplayName(role: FolderRole | null | undefined, fallbackName: string): string {
  if (!role) return fallbackName;
  return ROLE_DISPLAY_NAMES[role] || fallbackName;
}

export function isAutoSyncRole(role: FolderRole | null | undefined): boolean {
  return Boolean(role && AUTO_SYNC_ROLES.has(role));
}

export function sortFolders(folders: FolderInfo[]): FolderInfo[] {
  return [...folders].sort((a, b) => {
    const oa = a.role ? ROLE_ORDER[a.role] ?? 50 : 99;
    const ob = b.role ? ROLE_ORDER[b.role] ?? 50 : 99;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}
