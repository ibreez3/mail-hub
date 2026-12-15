import crypto from 'node:crypto';
import fs from 'node:fs';
import type { SQLInputValue } from 'node:sqlite';
import type { ParsedMessage } from '../mail/parse.js';
import type {
  AddressInfo,
  AttachmentMeta,
  CacheSettings,
  CacheStats,
  EmailDetail,
  EmailSummary,
  FolderInfo,
  FolderRole,
  MailboxScope,
} from '../types.js';
import {
  compressBinary,
  compressText,
  decompressBinary,
  decompressText,
  getDb,
  getDbPath,
  tx,
} from './db.js';
import { getRoleDisplayName, inferFolderRole, sortFolders } from './roles.js';

export interface StoredFolderRecord {
  path: string;
  name: string;
  delimiter?: string;
  specialUse?: string;
  flags?: string[];
  messages?: number;
  unseen?: number;
  uidValidity?: bigint | number;
  uidNext?: number;
  highestModseq?: bigint | string;
}

export interface UpsertEnvelopeInput {
  uid: number;
  messageId?: string;
  subject: string;
  from: AddressInfo[];
  to: AddressInfo[];
  cc?: AddressInfo[];
  date?: string;
  flags: string[];
  size?: number;
  hasAttachments?: boolean;
  preview?: string;
}

export interface StoredFolderMeta {
  accountId: string;
  path: string;
  name: string;
  delimiter: string | null;
  specialUse: string | null;
  role: FolderRole | null;
  selectable: boolean;
  uidValidity: number | null;
  uidNext: number | null;
  highestModseq: string | null;
  messages: number | null;
  unseen: number | null;
  oldestSyncedUid: number | null;
  lastSyncAt: number | null;
}

export interface CachedBodyResult {
  rowid: number;
  textBody: string;
  htmlBody?: string;
  headers: ParsedMessage['headers'];
  attachments: AttachmentMeta[];
  fetchedAt: number;
}

export interface QueryMessagesParams {
  accounts: string[] | 'all';
  folder?: string;
  role?: FolderRole;
  smart?: 'today' | 'unread' | 'flagged';
  unseenOnly?: boolean;
  flaggedOnly?: boolean;
  hasAttachments?: boolean;
  query?: string;
  from?: string;
  to?: string;
  subject?: string;
  since?: string;
  before?: string;
  limit?: number;
  offset?: number;
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function formatAddressesForFts(list: AddressInfo[]): string {
  return list
    .map((a) => [a.name || '', a.address || ''].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(', ');
}

function rebuildFtsRow(
  db: ReturnType<typeof getDb>,
  rowid: number,
  subject: string,
  from: AddressInfo[],
  to: AddressInfo[],
  cc: AddressInfo[],
  preview: string
): void {
  db.prepare('DELETE FROM messages_fts WHERE rowid = ?').run(rowid);
  const sender = formatAddressesForFts(from);
  const recipients = formatAddressesForFts([...to, ...cc]);
  db.prepare(
    'INSERT INTO messages_fts(rowid, subject, sender, recipients, preview) VALUES (?, ?, ?, ?, ?)'
  ).run(rowid, subject, sender, recipients, preview);
}

export function upsertFolders(
  accountId: string,
  list: StoredFolderRecord[],
  options: { preserveSyncCursors?: boolean } = {}
): FolderInfo[] {
  const db = getDb();
  const res: FolderInfo[] = [];
  const preserve = Boolean(options.preserveSyncCursors);

  tx(() => {
    const existingRows = db
      .prepare('SELECT path FROM folders WHERE account_id = ?')
      .all(accountId) as Array<{ path: string }>;
    const nextPaths = new Set(list.map((f) => f.path));

    for (const oldRow of existingRows) {
      if (!nextPaths.has(oldRow.path)) {
        deleteFolderMessages(accountId, oldRow.path);
        db.prepare('DELETE FROM folders WHERE account_id = ? AND path = ?').run(
          accountId,
          oldRow.path
        );
      }
    }

    const stmt = preserve
      ? db.prepare(`
          INSERT INTO folders (
            account_id, path, name, delimiter, special_use, role, selectable,
            uidvalidity, uidnext, highest_modseq, messages, unseen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(account_id, path) DO UPDATE SET
            name = excluded.name,
            delimiter = COALESCE(excluded.delimiter, folders.delimiter),
            special_use = COALESCE(excluded.special_use, folders.special_use),
            role = excluded.role,
            selectable = excluded.selectable
        `)
      : db.prepare(`
          INSERT INTO folders (
            account_id, path, name, delimiter, special_use, role, selectable,
            uidvalidity, uidnext, highest_modseq, messages, unseen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(account_id, path) DO UPDATE SET
            name = excluded.name,
            delimiter = COALESCE(excluded.delimiter, folders.delimiter),
            special_use = COALESCE(excluded.special_use, folders.special_use),
            role = excluded.role,
            selectable = excluded.selectable,
            uidvalidity = COALESCE(excluded.uidvalidity, folders.uidvalidity),
            uidnext = COALESCE(excluded.uidnext, folders.uidnext),
            highest_modseq = COALESCE(excluded.highest_modseq, folders.highest_modseq),
            messages = COALESCE(excluded.messages, folders.messages),
            unseen = COALESCE(excluded.unseen, folders.unseen)
        `);

    for (const f of list) {
      const { role, selectable } = inferFolderRole(f.path, f.name, f.specialUse, f.flags || []);
      const uv = f.uidValidity !== undefined ? Number(f.uidValidity) : null;
      const un = f.uidNext !== undefined ? Number(f.uidNext) : null;
      const mod = f.highestModseq !== undefined ? String(f.highestModseq) : null;
      stmt.run(
        accountId,
        f.path,
        f.name,
        f.delimiter ?? null,
        f.specialUse ?? null,
        role,
        selectable ? 1 : 0,
        uv,
        un,
        mod,
        f.messages ?? null,
        f.unseen ?? null
      );
      res.push({
        path: f.path,
        name: f.name,
        delimiter: f.delimiter,
        specialUse: f.specialUse,
        role,
        displayName: getRoleDisplayName(role, f.name),
        selectable,
        messages: f.messages,
        unseen: f.unseen,
        uidValidity: uv ?? undefined,
        uidNext: un ?? undefined,
      });
    }
  });

  return sortFolders(res);
}

export function getFolderMeta(accountId: string, folderPath: string): StoredFolderMeta | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM folders WHERE account_id = ? AND path = ?')
    .get(accountId, folderPath) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    accountId: String(row.account_id),
    path: String(row.path),
    name: String(row.name),
    delimiter: row.delimiter ? String(row.delimiter) : null,
    specialUse: row.special_use ? String(row.special_use) : null,
    role: (row.role as FolderRole | null) ?? null,
    selectable: Number(row.selectable ?? 1) !== 0,
    uidValidity: row.uidvalidity !== null && row.uidvalidity !== undefined ? Number(row.uidvalidity) : null,
    uidNext: row.uidnext !== null && row.uidnext !== undefined ? Number(row.uidnext) : null,
    highestModseq: row.highest_modseq ? String(row.highest_modseq) : null,
    messages: row.messages !== null && row.messages !== undefined ? Number(row.messages) : null,
    unseen: row.unseen !== null && row.unseen !== undefined ? Number(row.unseen) : null,
    oldestSyncedUid:
      row.oldest_synced_uid !== null && row.oldest_synced_uid !== undefined
        ? Number(row.oldest_synced_uid)
        : null,
    lastSyncAt:
      row.last_sync_at !== null && row.last_sync_at !== undefined ? Number(row.last_sync_at) : null,
  };
}

export function getFolders(accountId?: string): FolderInfo[] {
  const db = getDb();
  const rows = accountId
    ? (db
        .prepare(
          `SELECT f.*, (SELECT COUNT(*) FROM messages m WHERE m.account_id = f.account_id AND m.folder = f.path) AS cached_count
           FROM folders f WHERE f.account_id = ?`
        )
        .all(accountId) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT f.*, (SELECT COUNT(*) FROM messages m WHERE m.account_id = f.account_id AND m.folder = f.path) AS cached_count
           FROM folders f`
        )
        .all() as Array<Record<string, unknown>>);

  const list: FolderInfo[] = rows.map((r) => {
    const role = (r.role as FolderRole | null) ?? null;
    const name = String(r.name);
    return {
      path: String(r.path),
      name,
      delimiter: r.delimiter ? String(r.delimiter) : undefined,
      specialUse: r.special_use ? String(r.special_use) : undefined,
      role,
      displayName: getRoleDisplayName(role, name),
      selectable: Number(r.selectable ?? 1) !== 0,
      messages: r.messages !== null && r.messages !== undefined ? Number(r.messages) : undefined,
      unseen: r.unseen !== null && r.unseen !== undefined ? Number(r.unseen) : undefined,
      uidValidity: r.uidvalidity !== null && r.uidvalidity !== undefined ? Number(r.uidvalidity) : undefined,
      uidNext: r.uidnext !== null && r.uidnext !== undefined ? Number(r.uidnext) : undefined,
      cachedCount: Number(r.cached_count ?? 0),
      oldestSyncedUid:
        r.oldest_synced_uid !== null && r.oldest_synced_uid !== undefined
          ? Number(r.oldest_synced_uid)
          : null,
      lastSyncAt:
        r.last_sync_at !== null && r.last_sync_at !== undefined ? Number(r.last_sync_at) : null,
    };
  });

  return sortFolders(list);
}

export function updateFolderSyncState(
  accountId: string,
  folderPath: string,
  patch: {
    uidValidity?: number | bigint | null;
    uidNext?: number | null;
    highestModseq?: string | bigint | null;
    messages?: number | null;
    unseen?: number | null;
    oldestSyncedUid?: number | null;
    lastSyncAt?: number | null;
  }
): void {
  const db = getDb();
  const existing = getFolderMeta(accountId, folderPath);
  if (!existing) {
    const { role, selectable } = inferFolderRole(folderPath, folderPath);
    db.prepare(
      `INSERT INTO folders (
        account_id, path, name, role, selectable,
        uidvalidity, uidnext, highest_modseq, messages, unseen, oldest_synced_uid, last_sync_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      accountId,
      folderPath,
      folderPath,
      role,
      selectable ? 1 : 0,
      patch.uidValidity !== undefined && patch.uidValidity !== null ? Number(patch.uidValidity) : null,
      patch.uidNext ?? null,
      patch.highestModseq !== undefined && patch.highestModseq !== null
        ? String(patch.highestModseq)
        : null,
      patch.messages ?? null,
      patch.unseen ?? null,
      patch.oldestSyncedUid ?? null,
      patch.lastSyncAt ?? null
    );
    return;
  }

  db.prepare(
    `UPDATE folders SET
      uidvalidity = COALESCE(?, uidvalidity),
      uidnext = COALESCE(?, uidnext),
      highest_modseq = COALESCE(?, highest_modseq),
      messages = COALESCE(?, messages),
      unseen = COALESCE(?, unseen),
      oldest_synced_uid = COALESCE(?, oldest_synced_uid),
      last_sync_at = COALESCE(?, last_sync_at)
     WHERE account_id = ? AND path = ?`
  ).run(
    patch.uidValidity !== undefined && patch.uidValidity !== null ? Number(patch.uidValidity) : null,
    patch.uidNext ?? null,
    patch.highestModseq !== undefined && patch.highestModseq !== null
      ? String(patch.highestModseq)
      : null,
    patch.messages ?? null,
    patch.unseen ?? null,
    patch.oldestSyncedUid ?? null,
    patch.lastSyncAt ?? null,
    accountId,
    folderPath
  );
}

export function deleteFolderMessages(accountId: string, folderPath: string): number {
  return tx((db) => {
    const ids = db
      .prepare('SELECT id FROM messages WHERE account_id = ? AND folder = ?')
      .all(accountId, folderPath) as Array<{ id: number }>;
    if (ids.length === 0) return 0;

    const delFts = db.prepare('DELETE FROM messages_fts WHERE rowid = ?');
    for (const row of ids) {
      delFts.run(row.id);
    }
    db.prepare('DELETE FROM messages WHERE account_id = ? AND folder = ?').run(
      accountId,
      folderPath
    );
    db.prepare(
      'UPDATE folders SET oldest_synced_uid = NULL, highest_modseq = NULL WHERE account_id = ? AND path = ?'
    ).run(accountId, folderPath);
    return ids.length;
  });
}

export function deleteAccountCache(accountId: string): number {
  return tx((db) => {
    const ids = db
      .prepare('SELECT id FROM messages WHERE account_id = ?')
      .all(accountId) as Array<{ id: number }>;
    const delFts = db.prepare('DELETE FROM messages_fts WHERE rowid = ?');
    for (const row of ids) {
      delFts.run(row.id);
    }
    db.prepare('DELETE FROM messages WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM folders WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM account_sync WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM blobs WHERE sha256 NOT IN (SELECT sha256 FROM body_blobs)').run();
    return ids.length;
  });
}

export function upsertEnvelopes(
  accountId: string,
  folder: string,
  rows: UpsertEnvelopeInput[]
): Map<number, number> {
  const uidToRowid = new Map<number, number>();
  if (rows.length === 0) return uidToRowid;

  tx((db) => {
    const upsertStmt = db.prepare(`
      INSERT INTO messages (
        account_id, folder, uid, message_id, subject, from_name, from_addr,
        to_json, cc_json, date_ms, size, flags_json, seen, flagged, answered,
        has_attachments, preview
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, folder, uid) DO UPDATE SET
        message_id = COALESCE(excluded.message_id, messages.message_id),
        subject = excluded.subject,
        from_name = excluded.from_name,
        from_addr = excluded.from_addr,
        to_json = excluded.to_json,
        cc_json = excluded.cc_json,
        date_ms = excluded.date_ms,
        size = COALESCE(excluded.size, messages.size),
        flags_json = excluded.flags_json,
        seen = excluded.seen,
        flagged = excluded.flagged,
        answered = excluded.answered,
        has_attachments = CASE WHEN excluded.has_attachments = 1 THEN 1 ELSE messages.has_attachments END,
        preview = CASE WHEN excluded.preview != '' THEN excluded.preview ELSE messages.preview END
    `);
    const selectRowStmt = db.prepare(
      'SELECT id, preview FROM messages WHERE account_id = ? AND folder = ? AND uid = ?'
    );

    for (const item of rows) {
      const fromFirst = item.from[0];
      const fromName = fromFirst?.name || '';
      const fromAddr = fromFirst?.address || '';
      const cc = item.cc || [];
      const dateMs = item.date ? Date.parse(item.date) : null;
      const validDateMs = dateMs !== null && Number.isFinite(dateMs) ? dateMs : null;
      const flags = item.flags || [];
      const seen = flags.includes('\\Seen') ? 1 : 0;
      const flagged = flags.includes('\\Flagged') ? 1 : 0;
      const answered = flags.includes('\\Answered') ? 1 : 0;
      const subject = item.subject || '(无主题)';
      const preview = item.preview || '';

      upsertStmt.run(
        accountId,
        folder,
        item.uid,
        item.messageId ?? null,
        subject,
        fromName,
        fromAddr,
        JSON.stringify(item.to || []),
        JSON.stringify(cc),
        validDateMs,
        item.size ?? null,
        JSON.stringify(flags),
        seen,
        flagged,
        answered,
        item.hasAttachments ? 1 : 0,
        preview
      );

      const stored = selectRowStmt.get(accountId, folder, item.uid) as
        | { id: number; preview: string }
        | undefined;
      if (stored) {
        uidToRowid.set(item.uid, stored.id);
        rebuildFtsRow(db, stored.id, subject, item.from, item.to, cc, stored.preview || preview);
      }
    }
  });

  return uidToRowid;
}

export function updateFlags(
  accountId: string,
  folder: string,
  updates: Array<{ uid: number; flags?: string[]; seen?: boolean; flagged?: boolean }>
): number {
  if (updates.length === 0) return 0;

  return tx((db) => {
    let changed = 0;
    const sel = db.prepare(
      'SELECT id, flags_json, seen, flagged, answered FROM messages WHERE account_id = ? AND folder = ? AND uid = ?'
    );
    const upd = db.prepare(
      'UPDATE messages SET flags_json = ?, seen = ?, flagged = ?, answered = ? WHERE id = ?'
    );

    for (const u of updates) {
      const row = sel.get(accountId, folder, u.uid) as
        | { id: number; flags_json: string; seen: number; flagged: number; answered: number }
        | undefined;
      if (!row) continue;

      let flags: string[];
      if (u.flags) {
        flags = u.flags;
      } else {
        const flagSet = new Set(parseJsonArray<string>(row.flags_json));
        if (u.seen === true) flagSet.add('\\Seen');
        if (u.seen === false) flagSet.delete('\\Seen');
        if (u.flagged === true) flagSet.add('\\Flagged');
        if (u.flagged === false) flagSet.delete('\\Flagged');
        flags = Array.from(flagSet);
      }

      const seen = flags.includes('\\Seen') ? 1 : 0;
      const flagged = flags.includes('\\Flagged') ? 1 : 0;
      const answered = flags.includes('\\Answered') ? 1 : 0;
      upd.run(JSON.stringify(flags), seen, flagged, answered, row.id);
      changed += 1;
    }
    return changed;
  });
}

export function deleteUids(accountId: string, folder: string, uids: number[]): number {
  if (uids.length === 0) return 0;

  return tx((db) => {
    let deleted = 0;
    const sel = db.prepare(
      'SELECT id FROM messages WHERE account_id = ? AND folder = ? AND uid = ?'
    );
    const delFts = db.prepare('DELETE FROM messages_fts WHERE rowid = ?');
    const delMsg = db.prepare('DELETE FROM messages WHERE id = ?');

    for (const uid of uids) {
      const row = sel.get(accountId, folder, uid) as { id: number } | undefined;
      if (!row) continue;
      delFts.run(row.id);
      delMsg.run(row.id);
      deleted += 1;
    }
    return deleted;
  });
}

export function getFolderUidBounds(
  accountId: string,
  folder: string
): { count: number; minUid: number | null; maxUid: number | null } {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT COUNT(*) AS cnt, MIN(uid) AS min_uid, MAX(uid) AS max_uid FROM messages WHERE account_id = ? AND folder = ?'
    )
    .get(accountId, folder) as
    | { cnt: number; min_uid: number | null; max_uid: number | null }
    | undefined;
  return {
    count: Number(row?.cnt ?? 0),
    minUid: row?.min_uid !== null && row?.min_uid !== undefined ? Number(row.min_uid) : null,
    maxUid: row?.max_uid !== null && row?.max_uid !== undefined ? Number(row.max_uid) : null,
  };
}

export function getCachedUidsInWindow(
  accountId: string,
  folder: string,
  minUid: number,
  limit = 2000
): number[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT uid FROM messages WHERE account_id = ? AND folder = ? AND uid >= ? ORDER BY uid DESC LIMIT ?'
    )
    .all(accountId, folder, minUid, limit) as Array<{ uid: number }>;
  return rows.map((r) => Number(r.uid));
}

export function getMessageRow(
  accountId: string,
  folder: string,
  uid: number
): { rowid: number; summary: EmailSummary; messageId?: string } | null {
  const db = getDb();
  const r = db
    .prepare('SELECT * FROM messages WHERE account_id = ? AND folder = ? AND uid = ?')
    .get(accountId, folder, uid) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    rowid: Number(r.id),
    summary: rowToEmailSummary(r),
    messageId: r.message_id ? String(r.message_id) : undefined,
  };
}

function rowToEmailSummary(r: Record<string, unknown>): EmailSummary {
  const fromAddr = r.from_addr ? String(r.from_addr) : '';
  const fromName = r.from_name ? String(r.from_name) : '';
  const from: AddressInfo[] =
    fromName || fromAddr ? [{ name: fromName || undefined, address: fromAddr || undefined }] : [];
  const to = parseJsonArray<AddressInfo>(r.to_json);
  const cc = parseJsonArray<AddressInfo>(r.cc_json);
  const flags = parseJsonArray<string>(r.flags_json);
  const dateMs = r.date_ms !== null && r.date_ms !== undefined ? Number(r.date_ms) : null;

  return {
    uid: Number(r.uid),
    accountId: String(r.account_id),
    folder: String(r.folder),
    messageId: r.message_id ? String(r.message_id) : undefined,
    subject: String(r.subject || '(无主题)'),
    from,
    to,
    cc: cc.length > 0 ? cc : undefined,
    date: dateMs !== null ? new Date(dateMs).toISOString() : undefined,
    flags,
    seen: Number(r.seen ?? 0) !== 0,
    flagged: Number(r.flagged ?? 0) !== 0,
    answered: Number(r.answered ?? 0) !== 0,
    hasAttachments: Number(r.has_attachments ?? 0) !== 0,
    preview: String(r.preview || ''),
    size: r.size !== null && r.size !== undefined ? Number(r.size) : undefined,
  };
}

export function hasCachedBody(rowid: number): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT 1 FROM bodies WHERE message_rowid = ?')
    .get(rowid) as Record<string, unknown> | undefined;
  return Boolean(row);
}

export function storeBody(
  rowid: number,
  parsed: ParsedMessage,
  cacheSettings: CacheSettings
): void {
  const now = Date.now();
  const textCompressed = compressText(parsed.text);
  const htmlCompressed = parsed.html ? compressText(parsed.html) : null;

  const attachmentsMeta: AttachmentMeta[] = parsed.attachments.map((att) => ({
    index: att.index,
    filename: att.filename,
    contentType: att.contentType,
    size: att.size,
    contentDisposition: att.contentDisposition,
    contentId: att.contentId,
    inline: att.inline,
  }));

  tx((db) => {
    db.prepare(
      `INSERT INTO bodies (
        message_rowid, codec, text_z, html_z, raw_text_len, raw_html_len,
        headers_json, attachments_json, fetched_at, last_access_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_rowid) DO UPDATE SET
        codec = excluded.codec,
        text_z = excluded.text_z,
        html_z = excluded.html_z,
        raw_text_len = excluded.raw_text_len,
        raw_html_len = excluded.raw_html_len,
        headers_json = excluded.headers_json,
        attachments_json = excluded.attachments_json,
        fetched_at = excluded.fetched_at,
        last_access_at = excluded.last_access_at`
    ).run(
      rowid,
      'br',
      textCompressed ? textCompressed.data : null,
      htmlCompressed ? htmlCompressed.data : null,
      textCompressed ? textCompressed.rawLen : 0,
      htmlCompressed ? htmlCompressed.rawLen : 0,
      JSON.stringify(parsed.headers),
      JSON.stringify(attachmentsMeta),
      now,
      now
    );

    db.prepare('DELETE FROM body_blobs WHERE message_rowid = ?').run(rowid);
    const insertBlob = db.prepare(
      'INSERT OR IGNORE INTO blobs (sha256, codec, orig_size, data) VALUES (?, ?, ?, ?)'
    );
    const linkBlob = db.prepare(
      'INSERT OR REPLACE INTO body_blobs (message_rowid, idx, sha256) VALUES (?, ?, ?)'
    );

    for (const att of parsed.attachments) {
      const limit = att.inline
        ? cacheSettings.maxInlineImageBytes
        : cacheSettings.maxCachedAttachmentBytes;
      if (!att.content || att.content.length > limit) {
        continue;
      }
      const sha256 = crypto.createHash('sha256').update(att.content).digest('hex');
      const packed = compressBinary(att.content);
      insertBlob.run(sha256, packed.codec, att.content.length, packed.data);
      linkBlob.run(rowid, att.index, sha256);
    }

    const nonInlineCount = attachmentsMeta.filter((a) => !a.inline).length;
    const hasAtt = nonInlineCount > 0 || attachmentsMeta.length > 0 ? 1 : 0;
    db.prepare('UPDATE messages SET preview = ?, has_attachments = ? WHERE id = ?').run(
      parsed.preview,
      hasAtt,
      rowid
    );

    const msgRow = db
      .prepare('SELECT subject, from_name, from_addr, to_json, cc_json FROM messages WHERE id = ?')
      .get(rowid) as
      | { subject: string; from_name: string; from_addr: string; to_json: string; cc_json: string }
      | undefined;
    if (msgRow) {
      const from: AddressInfo[] =
        msgRow.from_name || msgRow.from_addr
          ? [{ name: msgRow.from_name || undefined, address: msgRow.from_addr || undefined }]
          : [];
      rebuildFtsRow(
        db,
        rowid,
        msgRow.subject,
        from,
        parseJsonArray<AddressInfo>(msgRow.to_json),
        parseJsonArray<AddressInfo>(msgRow.cc_json),
        parsed.preview
      );
    }
  });
}

export function getBody(rowid: number): CachedBodyResult | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM bodies WHERE message_rowid = ?')
    .get(rowid) as Record<string, unknown> | undefined;
  if (!row) return null;

  const now = Date.now();
  db.prepare('UPDATE bodies SET last_access_at = ? WHERE message_rowid = ?').run(now, rowid);

  const codec = String(row.codec || 'br');
  const textBody = row.text_z ? decompressText(codec, row.text_z) : '';
  const htmlBody = row.html_z ? decompressText(codec, row.html_z) : undefined;
  const headers = JSON.parse(String(row.headers_json || '{}')) as ParsedMessage['headers'];
  const attachments = parseJsonArray<AttachmentMeta>(row.attachments_json);

  return {
    rowid,
    textBody,
    htmlBody,
    headers,
    attachments,
    fetchedAt: Number(row.fetched_at),
  };
}

export function getAttachmentContent(
  rowid: number,
  idx: number
): { content: Buffer; meta: AttachmentMeta } | null {
  const db = getDb();
  const bodyRow = db
    .prepare('SELECT attachments_json FROM bodies WHERE message_rowid = ?')
    .get(rowid) as { attachments_json: string } | undefined;
  if (!bodyRow) return null;

  const metas = parseJsonArray<AttachmentMeta>(bodyRow.attachments_json);
  const meta = metas.find((a) => a.index === idx);
  if (!meta) return null;

  const blobRow = db
    .prepare(
      `SELECT bl.codec, bl.data
       FROM body_blobs bb
       JOIN blobs bl ON bl.sha256 = bb.sha256
       WHERE bb.message_rowid = ? AND bb.idx = ?`
    )
    .get(rowid, idx) as { codec: string; data: unknown } | undefined;
  if (!blobRow) return null;

  return {
    content: decompressBinary(String(blobRow.codec), blobRow.data),
    meta,
  };
}

export function queryMessages(params: QueryMessagesParams): {
  rows: EmailSummary[];
  total: number;
} {
  const db = getDb();
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
  const offset = Math.max(params.offset ?? 0, 0);

  const where: string[] = [];
  const bind: SQLInputValue[] = [];
  let joinFts = false;

  if (params.accounts !== 'all') {
    if (params.accounts.length === 0) {
      return { rows: [], total: 0 };
    }
    const placeholders = params.accounts.map(() => '?').join(',');
    where.push(`m.account_id IN (${placeholders})`);
    bind.push(...params.accounts);
  }

  if (params.folder) {
    where.push('m.folder = ?');
    bind.push(params.folder);
  } else if (params.role) {
    where.push('f.role = ?');
    bind.push(params.role);
  } else if (params.smart === 'today') {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    where.push("f.role = 'inbox'");
    where.push('m.date_ms >= ?');
    bind.push(startOfDay.getTime());
  } else if (params.smart === 'unread') {
    where.push('m.seen = 0');
    where.push("(f.role IS NULL OR f.role NOT IN ('junk', 'trash', 'all'))");
  } else if (params.smart === 'flagged') {
    where.push('m.flagged = 1');
    where.push("(f.role IS NULL OR f.role NOT IN ('junk', 'trash', 'all'))");
  } else {
    where.push("(f.role IS NULL OR f.role NOT IN ('junk', 'trash', 'all'))");
  }

  if (params.unseenOnly) {
    where.push('m.seen = 0');
  }
  if (params.flaggedOnly) {
    where.push('m.flagged = 1');
  }
  if (params.hasAttachments) {
    where.push('m.has_attachments = 1');
  }
  if (params.from) {
    const pattern = `%${params.from}%`;
    where.push('(m.from_name LIKE ? OR m.from_addr LIKE ?)');
    bind.push(pattern, pattern);
  }
  if (params.to) {
    where.push('m.to_json LIKE ?');
    bind.push(`%${params.to}%`);
  }
  if (params.subject) {
    where.push('m.subject LIKE ?');
    bind.push(`%${params.subject}%`);
  }
  if (params.since) {
    const ms = Date.parse(params.since);
    if (Number.isFinite(ms)) {
      where.push('m.date_ms >= ?');
      bind.push(ms);
    }
  }
  if (params.before) {
    const ms = Date.parse(params.before);
    if (Number.isFinite(ms)) {
      where.push('m.date_ms <= ?');
      bind.push(ms);
    }
  }

  if (params.query && params.query.trim()) {
    const tokens = params.query.trim().split(/\s+/).filter(Boolean);
    const allTrigramSafe = tokens.every((t) => Array.from(t).length >= 3);
    if (allTrigramSafe && tokens.length > 0) {
      joinFts = true;
      const ftsExpr = tokens.map((t) => `"${t.replace(/"/g, '""')}"`).join(' ');
      where.push('messages_fts MATCH ?');
      bind.push(ftsExpr);
    } else {
      for (const tok of tokens) {
        const p = `%${tok}%`;
        where.push('(m.subject LIKE ? OR m.from_name LIKE ? OR m.from_addr LIKE ? OR m.preview LIKE ?)');
        bind.push(p, p, p, p);
      }
    }
  }

  const fromClause = joinFts
    ? `FROM messages m
       JOIN messages_fts ON messages_fts.rowid = m.id
       LEFT JOIN folders f ON f.account_id = m.account_id AND f.path = m.folder`
    : `FROM messages m
       LEFT JOIN folders f ON f.account_id = m.account_id AND f.path = m.folder`;

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countSql = `SELECT COUNT(*) AS cnt ${fromClause} ${whereSql}`;
  const countRow = db.prepare(countSql).get(...bind) as { cnt: number } | undefined;
  const total = Number(countRow?.cnt ?? 0);

  const rowsSql = `
    SELECT m.*
    ${fromClause}
    ${whereSql}
    ORDER BY COALESCE(m.date_ms, 0) DESC, m.uid DESC
    LIMIT ? OFFSET ?
  `;
  const rows = db
    .prepare(rowsSql)
    .all(...bind, limit, offset) as Array<Record<string, unknown>>;

  return {
    rows: rows.map(rowToEmailSummary),
    total,
  };
}

export function getUnifiedCounts(enabledAccountIds: string[]): {
  inboxUnread: number;
  flagged: number;
  today: number;
  draftsCount: number;
} {
  if (enabledAccountIds.length === 0) {
    return { inboxUnread: 0, flagged: 0, today: 0, draftsCount: 0 };
  }
  const db = getDb();
  const placeholders = enabledAccountIds.map(() => '?').join(',');

  const inboxRow = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(unseen, 0)), 0) AS cnt
       FROM folders WHERE account_id IN (${placeholders}) AND role = 'inbox'`
    )
    .get(...enabledAccountIds) as { cnt: number } | undefined;

  const flaggedRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM messages m
       LEFT JOIN folders f ON f.account_id = m.account_id AND f.path = m.folder
       WHERE m.account_id IN (${placeholders}) AND m.flagged = 1
         AND (f.role IS NULL OR f.role NOT IN ('junk', 'trash', 'all'))`
    )
    .get(...enabledAccountIds) as { cnt: number } | undefined;

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM messages m
       JOIN folders f ON f.account_id = m.account_id AND f.path = m.folder
       WHERE m.account_id IN (${placeholders}) AND f.role = 'inbox' AND m.date_ms >= ?`
    )
    .get(...enabledAccountIds, startOfDay.getTime()) as { cnt: number } | undefined;

  const draftsRow = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(messages, 0)), 0) AS cnt
       FROM folders WHERE account_id IN (${placeholders}) AND role = 'drafts'`
    )
    .get(...enabledAccountIds) as { cnt: number } | undefined;

  return {
    inboxUnread: Number(inboxRow?.cnt ?? 0),
    flagged: Number(flaggedRow?.cnt ?? 0),
    today: Number(todayRow?.cnt ?? 0),
    draftsCount: Number(draftsRow?.cnt ?? 0),
  };
}

export function upsertAccountSync(accountId: string, lastSyncAt: number, lastError: string | null): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO account_sync (account_id, last_sync_at, last_error)
     VALUES (?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       last_sync_at = excluded.last_sync_at,
       last_error = excluded.last_error`
  ).run(accountId, lastSyncAt, lastError);
}

export function getAllAccountSyncRows(): Map<
  string,
  { lastSyncAt: number | null; lastError: string | null }
> {
  const db = getDb();
  const rows = db.prepare('SELECT account_id, last_sync_at, last_error FROM account_sync').all() as Array<{
    account_id: string;
    last_sync_at: number | null;
    last_error: string | null;
  }>;
  const map = new Map<string, { lastSyncAt: number | null; lastError: string | null }>();
  for (const r of rows) {
    map.set(r.account_id, {
      lastSyncAt: r.last_sync_at !== null && r.last_sync_at !== undefined ? Number(r.last_sync_at) : null,
      lastError: r.last_error ?? null,
    });
  }
  return map;
}

export function getCacheStats(): CacheStats {
  const db = getDb();
  const dbPath = getDbPath();
  const walPath = `${dbPath}-wal`;
  const dbBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const walBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;

  const msgCount = Number(
    ((db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c?: number })?.c ?? 0)
  );
  const bodyAgg = db
    .prepare(
      `SELECT COUNT(*) AS c,
              COALESCE(SUM(raw_text_len), 0) AS raw_text,
              COALESCE(SUM(LENGTH(text_z)), 0) AS comp_text,
              COALESCE(SUM(raw_html_len), 0) AS raw_html,
              COALESCE(SUM(LENGTH(html_z)), 0) AS comp_html
       FROM bodies`
    )
    .get() as Record<string, number> | undefined;

  const blobAgg = db
    .prepare(
      `SELECT COUNT(*) AS c,
              COALESCE(SUM(orig_size), 0) AS raw_blob,
              COALESCE(SUM(LENGTH(data)), 0) AS comp_blob
       FROM blobs`
    )
    .get() as Record<string, number> | undefined;

  const rawTextBytes = Number(bodyAgg?.raw_text ?? 0);
  const compressedTextBytes = Number(bodyAgg?.comp_text ?? 0);
  const rawHtmlBytes = Number(bodyAgg?.raw_html ?? 0);
  const compressedHtmlBytes = Number(bodyAgg?.comp_html ?? 0);
  const rawBlobBytes = Number(blobAgg?.raw_blob ?? 0);
  const compressedBlobBytes = Number(blobAgg?.comp_blob ?? 0);

  const totalRaw = rawTextBytes + rawHtmlBytes + rawBlobBytes;
  const totalComp = compressedTextBytes + compressedHtmlBytes + compressedBlobBytes;
  const compressionRatio = totalRaw > 0 ? Number((totalComp / totalRaw).toFixed(3)) : 1;

  return {
    dbPath,
    dbBytes,
    walBytes,
    totalDiskBytes: dbBytes + walBytes,
    messagesCount: msgCount,
    bodiesCount: Number(bodyAgg?.c ?? 0),
    blobsCount: Number(blobAgg?.c ?? 0),
    rawTextBytes,
    compressedTextBytes,
    rawHtmlBytes,
    compressedHtmlBytes,
    rawBlobBytes,
    compressedBlobBytes,
    compressionRatio,
  };
}

export function pruneCache(cacheSettings: CacheSettings): {
  prunedBodies: number;
  prunedBlobs: number;
  afterBytes: number;
} {
  const db = getDb();
  let prunedBodies = 0;
  let prunedBlobs = 0;

  const cutoffMs = Date.now() - cacheSettings.bodyRetentionDays * 24 * 60 * 60 * 1000;
  tx(() => {
    const expiredRes = db
      .prepare(
        `DELETE FROM bodies
         WHERE message_rowid IN (
           SELECT id FROM messages WHERE date_ms IS NOT NULL AND date_ms < ?
         )`
      )
      .run(cutoffMs);
    prunedBodies += Number(expiredRes.changes ?? 0);

    const maxBytes = cacheSettings.maxCacheMB * 1024 * 1024;
    const targetBytes = Math.floor(maxBytes * 0.9);
    const sizeRow = db
      .prepare(
        `SELECT
           (SELECT COALESCE(SUM(COALESCE(LENGTH(text_z), 0) + COALESCE(LENGTH(html_z), 0)), 0) FROM bodies) +
           (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM blobs) AS payload_bytes`
      )
      .get() as { payload_bytes: number } | undefined;

    let currentPayload = Number(sizeRow?.payload_bytes ?? 0);
    if (currentPayload > maxBytes) {
      const candidates = db
        .prepare(
          `SELECT b.message_rowid,
                  COALESCE(LENGTH(b.text_z), 0) + COALESCE(LENGTH(b.html_z), 0) AS body_bytes
           FROM bodies b
           ORDER BY b.last_access_at ASC`
        )
        .all() as Array<{ message_rowid: number; body_bytes: number }>;

      const delBody = db.prepare('DELETE FROM bodies WHERE message_rowid = ?');
      const blobSum = db.prepare(
        `SELECT COALESCE(SUM(LENGTH(bl.data)), 0) AS bbytes
         FROM body_blobs bb
         JOIN blobs bl ON bl.sha256 = bb.sha256
         WHERE bb.message_rowid = ?`
      );
      for (const c of candidates) {
        if (currentPayload <= targetBytes) break;
        const bRow = blobSum.get(c.message_rowid) as { bbytes: number } | undefined;
        delBody.run(c.message_rowid);
        prunedBodies += 1;
        currentPayload -= Number(c.body_bytes ?? 0) + Number(bRow?.bbytes ?? 0);
      }
    }

    db.prepare('DELETE FROM body_blobs WHERE message_rowid NOT IN (SELECT message_rowid FROM bodies)').run();
    const orphanRes = db
      .prepare('DELETE FROM blobs WHERE sha256 NOT IN (SELECT sha256 FROM body_blobs)')
      .run();
    prunedBlobs = Number(orphanRes.changes ?? 0);
  });

  if (prunedBodies > 0 || prunedBlobs > 0) {
    db.exec('PRAGMA incremental_vacuum;');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  }

  return {
    prunedBodies,
    prunedBlobs,
    afterBytes: getCacheStats().totalDiskBytes,
  };
}

export function vacuumCache(): { beforeBytes: number; afterBytes: number } {
  const db = getDb();
  const beforeBytes = getCacheStats().totalDiskBytes;
  db.exec('DELETE FROM blobs WHERE sha256 NOT IN (SELECT sha256 FROM body_blobs);');
  db.exec('VACUUM;');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  const afterBytes = getCacheStats().totalDiskBytes;
  return { beforeBytes, afterBytes };
}

export function clearCache(accountId?: string): { clearedMessages: number } {
  if (accountId) {
    const clearedMessages = deleteAccountCache(accountId);
    const db = getDb();
    db.exec('PRAGMA incremental_vacuum;');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    return { clearedMessages };
  }

  let clearedMessages = 0;
  tx((db) => {
    const cnt = db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c?: number } | undefined;
    clearedMessages = Number(cnt?.c ?? 0);
    db.exec('DELETE FROM messages_fts;');
    db.exec('DELETE FROM body_blobs;');
    db.exec('DELETE FROM bodies;');
    db.exec('DELETE FROM blobs;');
    db.exec('DELETE FROM messages;');
    db.exec('DELETE FROM folders;');
    db.exec('DELETE FROM account_sync;');
  });
  const db = getDb();
  db.exec('VACUUM;');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  return { clearedMessages };
}
