import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import { getConfigDir } from '../config.js';

let cachedDb: DatabaseSync | null = null;
let cachedDbPath: string | null = null;
let inTransaction = false;
let savepointSeq = 0;

export function getCacheDir(): string {
  return path.join(getConfigDir(), 'cache');
}

export function getDbPath(): string {
  return path.join(getCacheDir(), 'mail-cache.db');
}

function ensurePermissions(filePath: string, mode: number): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.chmodSync(filePath, mode);
    }
  } catch {
    // Ignore on filesystems that don't support chmod
  }
}

function runMigrations(db: DatabaseSync): void {
  const verRow = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
  const currentVersion = Number(verRow?.user_version ?? 0);

  if (currentVersion === 0) {
    const tblCountRow = db
      .prepare("SELECT count(*) AS cnt FROM sqlite_master WHERE type='table' AND name='folders'")
      .get() as { cnt?: number } | undefined;
    const isFresh = (tblCountRow?.cnt ?? 0) === 0;
    if (isFresh) {
      db.exec('PRAGMA page_size = 8192;');
      db.exec('PRAGMA auto_vacuum = INCREMENTAL;');
    }
  }

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  if (currentVersion < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        account_id TEXT NOT NULL,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        delimiter TEXT,
        special_use TEXT,
        role TEXT,
        selectable INTEGER DEFAULT 1,
        uidvalidity INTEGER,
        uidnext INTEGER,
        highest_modseq TEXT,
        messages INTEGER,
        unseen INTEGER,
        oldest_synced_uid INTEGER,
        last_sync_at INTEGER,
        PRIMARY KEY (account_id, path)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL,
        folder TEXT NOT NULL,
        uid INTEGER NOT NULL,
        message_id TEXT,
        subject TEXT NOT NULL DEFAULT '',
        from_name TEXT NOT NULL DEFAULT '',
        from_addr TEXT NOT NULL DEFAULT '',
        to_json TEXT NOT NULL DEFAULT '[]',
        cc_json TEXT NOT NULL DEFAULT '[]',
        date_ms INTEGER,
        size INTEGER,
        flags_json TEXT NOT NULL DEFAULT '[]',
        seen INTEGER NOT NULL DEFAULT 0,
        flagged INTEGER NOT NULL DEFAULT 0,
        answered INTEGER NOT NULL DEFAULT 0,
        has_attachments INTEGER NOT NULL DEFAULT 0,
        preview TEXT NOT NULL DEFAULT '',
        UNIQUE (account_id, folder, uid)
      );

      CREATE INDEX IF NOT EXISTS idx_msg_folder_date ON messages (account_id, folder, date_ms DESC, uid DESC);
      CREATE INDEX IF NOT EXISTS idx_msg_date ON messages (date_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_msg_account_flagged ON messages (account_id, flagged, date_ms DESC);

      CREATE TABLE IF NOT EXISTS bodies (
        message_rowid INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        codec TEXT NOT NULL,
        text_z BLOB,
        html_z BLOB,
        raw_text_len INTEGER NOT NULL DEFAULT 0,
        raw_html_len INTEGER NOT NULL DEFAULT 0,
        headers_json TEXT NOT NULL DEFAULT '{}',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        fetched_at INTEGER NOT NULL,
        last_access_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS body_blobs (
        message_rowid INTEGER NOT NULL REFERENCES bodies(message_rowid) ON DELETE CASCADE,
        idx INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        PRIMARY KEY (message_rowid, idx)
      );

      CREATE INDEX IF NOT EXISTS idx_body_blobs_sha ON body_blobs (sha256);

      CREATE TABLE IF NOT EXISTS blobs (
        sha256 TEXT PRIMARY KEY,
        codec TEXT NOT NULL,
        orig_size INTEGER NOT NULL,
        data BLOB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS account_sync (
        account_id TEXT PRIMARY KEY,
        last_sync_at INTEGER,
        last_error TEXT
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        subject,
        sender,
        recipients,
        preview,
        tokenize = 'trigram'
      );

      PRAGMA user_version = 1;
    `);
  }
}

export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (cachedDb && cachedDbPath === dbPath) {
    return cachedDb;
  }

  if (cachedDb) {
    closeDb();
  }

  const cacheDir = path.dirname(dbPath);
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  ensurePermissions(cacheDir, 0o700);

  const db = new DatabaseSync(dbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
    readBigInts: false,
  });
  runMigrations(db);
  ensurePermissions(dbPath, 0o600);

  cachedDb = db;
  cachedDbPath = dbPath;
  return db;
}

export function closeDb(): void {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // Ignore close error
    }
    cachedDb = null;
    cachedDbPath = null;
    inTransaction = false;
  }
}

export function tx<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  if (inTransaction) {
    const sp = `sp_${++savepointSeq}`;
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const res = fn(db);
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return res;
    } catch (err) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  inTransaction = true;
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = fn(db);
    db.exec('COMMIT');
    return res;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    throw err;
  } finally {
    inTransaction = false;
  }
}

export function toBuffer(blob: unknown): Buffer | null {
  if (blob == null) return null;
  if (Buffer.isBuffer(blob)) return blob;
  if (blob instanceof Uint8Array) {
    return Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  }
  return null;
}

export function compressText(text: string): { data: Buffer; rawLen: number } | null {
  if (!text) return null;
  const raw = Buffer.from(text, 'utf8');
  const compressed = zlib.brotliCompressSync(raw, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      [zlib.constants.BROTLI_PARAM_QUALITY]: 7,
    },
  });
  return { data: compressed, rawLen: raw.length };
}

export function decompressText(codec: string, blob: unknown): string {
  const buf = toBuffer(blob);
  if (!buf) return '';
  if (codec === 'br') {
    return zlib.brotliDecompressSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

export function compressBinary(buf: Buffer): { codec: 'br' | 'raw'; data: Buffer } {
  if (buf.length < 64) {
    return { codec: 'raw', data: buf };
  }
  const compressed = zlib.brotliCompressSync(buf, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_GENERIC,
      [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
    },
  });
  if (compressed.length <= Math.floor(buf.length * 0.9)) {
    return { codec: 'br', data: compressed };
  }
  return { codec: 'raw', data: buf };
}

export function decompressBinary(codec: string, blob: unknown): Buffer {
  const buf = toBuffer(blob);
  if (!buf) return Buffer.alloc(0);
  if (codec === 'br') {
    return zlib.brotliDecompressSync(buf);
  }
  return buf;
}
