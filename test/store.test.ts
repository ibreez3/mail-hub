import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, getDb } from '../src/store/db.js';
import {
  deleteAccountCache,
  getAttachmentContent,
  getBody,
  getCacheStats,
  getFolders,
  pruneCache,
  queryMessages,
  storeBody,
  upsertEnvelopes,
  upsertFolders,
} from '../src/store/repo.js';
import { DEFAULT_CACHE_SETTINGS } from '../src/store/settings.js';

function withTempHome(fn: (tmpDir: string) => Promise<void> | void) {
  return async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-store-test-'));
    const prevHome = process.env.MAIL_HUB_HOME;
    process.env.MAIL_HUB_HOME = tmp;
    closeDb();
    try {
      await fn(tmp);
    } finally {
      closeDb();
      if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
      else process.env.MAIL_HUB_HOME = prevHome;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  };
}

test(
  'SQLite schema uses incremental auto_vacuum, WAL mode, and handles folders + envelopes + FTS5/LIKE queries',
  withTempHome(() => {
    const db = getDb();
    const av = db.prepare('PRAGMA auto_vacuum').get() as { auto_vacuum: number };
    assert.equal(av.auto_vacuum, 2); // 2 = INCREMENTAL
    const jm = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(jm.journal_mode.toLowerCase(), 'wal');

    upsertFolders('acc1', [
      { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', messages: 3, unseen: 1 },
      { path: '[Gmail]', name: 'Gmail', flags: ['\\Noselect'] },
      { path: 'Junk', name: 'Junk', specialUse: '\\Junk', messages: 1, unseen: 1 },
      { path: 'Trash', name: 'Trash', specialUse: '\\Trash', messages: 1, unseen: 0 },
    ]);

    const folders = getFolders('acc1');
    assert.equal(folders.find((f) => f.path === 'INBOX')?.role, 'inbox');
    assert.equal(folders.find((f) => f.path === '[Gmail]')?.selectable, false);

    const now = Date.now();
    const yesterday = now - 36 * 60 * 60 * 1000;

    upsertEnvelopes('acc1', 'INBOX', [
      {
        uid: 101,
        subject: '【阿里云】云备份 ECS 告警通知',
        from: [{ name: '阿里云计算', address: 'notice@aliyun.com' }],
        to: [{ address: 'me@example.com' }],
        date: new Date(now - 5000).toISOString(),
        flags: [],
        size: 1024,
        preview: '您的 ECS 文件备份失败，请及时检查',
      },
      {
        uid: 102,
        subject: 'AI Agent 设计周报',
        from: [{ name: 'Alice', address: 'alice@example.com' }],
        to: [{ address: 'me@example.com' }],
        date: new Date(yesterday).toISOString(),
        flags: ['\\Seen', '\\Flagged'],
        size: 2048,
        preview: '本周进展汇总',
      },
    ]);
    upsertEnvelopes('acc1', 'Junk', [
      {
        uid: 201,
        subject: '垃圾邮件里的云备份广告',
        from: [{ address: 'spam@example.com' }],
        to: [{ address: 'me@example.com' }],
        date: new Date(now).toISOString(),
        flags: ['\\Flagged'],
        size: 512,
        preview: '促销云备份广告',
      },
    ]);

    // Chinese trigram FTS query (>= 3 chars) excludes Junk automatically
    const ftsRes = queryMessages({ accounts: ['acc1'], query: '云备份' });
    assert.equal(ftsRes.total, 1);
    assert.equal(ftsRes.rows[0].uid, 101);

    // Short token (< 3 chars) falls back to LIKE safely
    const shortRes = queryMessages({ accounts: ['acc1'], query: 'AI' });
    assert.equal(shortRes.total, 1);
    assert.equal(shortRes.rows[0].uid, 102);

    // Smart views: flagged & today exclude Junk
    const flaggedRes = queryMessages({ accounts: ['acc1'], smart: 'flagged' });
    assert.equal(flaggedRes.total, 1);
    assert.equal(flaggedRes.rows[0].uid, 102);

    const todayRes = queryMessages({ accounts: ['acc1'], smart: 'today' });
    assert.equal(todayRes.total, 1);
    assert.equal(todayRes.rows[0].uid, 101);

    // Explicit folder selection still shows Junk
    const junkRes = queryMessages({ accounts: ['acc1'], folder: 'Junk' });
    assert.equal(junkRes.total, 1);
    assert.equal(junkRes.rows[0].uid, 201);
  })
);

test(
  'Body Brotli compression, SHA-256 blob deduplication, retention/size pruning, and account cache deletion',
  withTempHome(() => {
    upsertFolders('acc1', [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }]);

    const now = Date.now();
    const oldMs = now - 200 * 24 * 60 * 60 * 1000;
    const rowids = upsertEnvelopes('acc1', 'INBOX', [
      {
        uid: 1,
        subject: 'New large HTML mail',
        from: [{ address: 'a@example.com' }],
        to: [{ address: 'me@example.com' }],
        date: new Date(now).toISOString(),
        flags: ['\\Seen'],
      },
      {
        uid: 2,
        subject: 'Second mail with identical attachment',
        from: [{ address: 'b@example.com' }],
        to: [{ address: 'me@example.com' }],
        date: new Date(now - 1000).toISOString(),
        flags: ['\\Seen'],
      },
      {
        uid: 3,
        subject: 'Very old mail to expire',
        from: [{ address: 'c@example.com' }],
        to: [{ address: 'me@example.com' }],
        date: new Date(oldMs).toISOString(),
        flags: ['\\Seen'],
      },
    ]);

    const hugeRepetitiveHtml = `<html><body>${'<div>Hello Mail Hub Compression Test Row 1234567890</div>'.repeat(3800)}</body></html>`;
    assert.ok(Buffer.byteLength(hugeRepetitiveHtml, 'utf8') > 180_000);

    const sharedPdf = Buffer.from('%PDF-1.4\n' + '0123456789ABCDEF'.repeat(500), 'utf8');

    for (const uid of [1, 2, 3]) {
      const rowid = rowids.get(uid)!;
      storeBody(
        rowid,
        {
          text: `Plain body for ${uid}`,
          html: hugeRepetitiveHtml,
          preview: `Preview ${uid}`,
          headers: {
            subject: `Subj ${uid}`,
            from: [{ address: 'sender@example.com' }],
            to: [{ address: 'me@example.com' }],
            cc: [],
            replyTo: [],
            date: new Date(uid === 3 ? oldMs : now).toISOString(),
          },
          attachments: [
            {
              index: 0,
              filename: 'shared.pdf',
              contentType: 'application/pdf',
              size: sharedPdf.length,
              inline: false,
              content: sharedPdf,
            },
          ],
        },
        DEFAULT_CACHE_SETTINGS
      );
    }

    const statsBefore = getCacheStats();
    assert.equal(statsBefore.bodiesCount, 3);
    // SHA-256 deduplication -> only 1 blob row across 3 messages
    assert.equal(statsBefore.blobsCount, 1);
    // Compressed HTML must be well below 25% of raw HTML
    assert.ok(statsBefore.compressedHtmlBytes < statsBefore.rawHtmlBytes * 0.25);

    const loaded1 = getBody(rowids.get(1)!);
    assert.equal(loaded1?.htmlBody, hugeRepetitiveHtml);
    const att1 = getAttachmentContent(rowids.get(1)!, 0);
    assert.ok(att1?.content.equals(sharedPdf));

    // Prune expired body (uid 3 is 200 days old vs 180 day retention)
    const pruneRes = pruneCache(DEFAULT_CACHE_SETTINGS);
    assert.equal(pruneRes.prunedBodies, 1);
    assert.equal(getBody(rowids.get(3)!), null);
    assert.equal(getCacheStats().bodiesCount, 2);

    // Budget prune (force maxCacheMB = 0 -> deletes all bodies and orphan blob)
    const zeroBudgetPrune = pruneCache({ ...DEFAULT_CACHE_SETTINGS, maxCacheMB: 0 });
    assert.equal(zeroBudgetPrune.prunedBodies, 2);
    assert.equal(zeroBudgetPrune.prunedBlobs, 1);
    assert.equal(getCacheStats().blobsCount, 0);

    // Account cache cleanup removes remaining envelopes + folders
    const deletedMsgs = deleteAccountCache('acc1');
    assert.equal(deletedMsgs, 3);
    assert.equal(getFolders('acc1').length, 0);
  })
);
