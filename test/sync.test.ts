import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { saveAccounts } from '../src/config.js';
import { DEFAULT_POLICY } from '../src/mail/presets.js';
import { closeDb } from '../src/store/db.js';
import { getBody, getFolderUidBounds, getMessageRow, queryMessages } from '../src/store/repo.js';
import { DEFAULT_CACHE_SETTINGS } from '../src/store/settings.js';
import {
  syncAccount,
  type EnvelopeRecord,
  type MailboxSource,
  type OpenedFolderInfo,
  type RemoteFolderItem,
} from '../src/store/sync.js';

interface FakeMsg {
  uid: number;
  subject: string;
  date: Date;
  flags: Set<string>;
  modseq: bigint;
  source: Buffer;
}

class FakeMailboxSource implements MailboxSource {
  public folders = new Map<
    string,
    {
      name: string;
      specialUse?: string;
      flags: string[];
      uidValidity: bigint;
      uidNext: number;
      highestModseq: bigint;
      messages: FakeMsg[];
    }
  >();

  private activeFolderPath: string | null = null;
  public calls: Array<{ op: string; arg?: unknown }> = [];

  resetCalls(): void {
    this.calls = [];
  }

  async addFolder(folderPath: string, name: string, specialUse?: string, flags: string[] = []): Promise<void> {
    this.folders.set(folderPath, {
      name,
      specialUse,
      flags,
      uidValidity: 100n,
      uidNext: 1,
      highestModseq: 1n,
      messages: [],
    });
  }

  async appendMessage(
    folderPath: string,
    opts: { subject: string; text: string; date?: Date; flags?: string[] }
  ): Promise<number> {
    const f = this.folders.get(folderPath)!;
    const uid = f.uidNext++;
    f.highestModseq += 1n;
    const date = opts.date || new Date(Date.now() + uid * 1000);
    const raw = await new MailComposer({
      from: 'sender@example.com',
      to: 'me@example.com',
      subject: opts.subject,
      text: opts.text,
      date,
    })
      .compile()
      .build();

    f.messages.push({
      uid,
      subject: opts.subject,
      date,
      flags: new Set(opts.flags || []),
      modseq: f.highestModseq,
      source: raw,
    });
    return uid;
  }

  setFlag(folderPath: string, uid: number, flag: string, enabled: boolean): void {
    const f = this.folders.get(folderPath)!;
    const msg = f.messages.find((m) => m.uid === uid)!;
    f.highestModseq += 1n;
    msg.modseq = f.highestModseq;
    if (enabled) msg.flags.add(flag);
    else msg.flags.delete(flag);
  }

  expungeUid(folderPath: string, uid: number): void {
    const f = this.folders.get(folderPath)!;
    f.highestModseq += 1n;
    f.messages = f.messages.filter((m) => m.uid !== uid);
  }

  async listFolders(): Promise<RemoteFolderItem[]> {
    this.calls.push({ op: 'listFolders' });
    const out: RemoteFolderItem[] = [];
    for (const [p, f] of this.folders.entries()) {
      out.push({
        path: p,
        name: f.name,
        specialUse: f.specialUse,
        flags: f.flags,
        status: {
          messages: f.messages.length,
          unseen: f.messages.filter((m) => !m.flags.has('\\Seen')).length,
          uidNext: f.uidNext,
          uidValidity: f.uidValidity,
          highestModseq: f.highestModseq,
        },
      });
    }
    return out;
  }

  async openFolder(folderPath: string): Promise<OpenedFolderInfo> {
    this.calls.push({ op: 'openFolder', arg: folderPath });
    this.activeFolderPath = folderPath;
    const f = this.folders.get(folderPath)!;
    return {
      uidValidity: f.uidValidity,
      uidNext: f.uidNext,
      highestModseq: f.highestModseq,
      exists: f.messages.length,
    };
  }

  async searchUids(range?: string): Promise<number[]> {
    this.calls.push({ op: 'searchUids', arg: range });
    const f = this.folders.get(this.activeFolderPath!)!;
    const all = f.messages.map((m) => m.uid).sort((a, b) => a - b);
    if (!range) return all;
    const minPart = Number(range.split(':')[0]);
    const filtered = all.filter((u) => u >= minPart);
    // Simulate real IMAP quirk: `N:*` returns highest message even if N > maxUid
    if (filtered.length === 0 && all.length > 0) {
      return [all[all.length - 1]];
    }
    return filtered;
  }

  async fetchEnvelopes(uids: number[]): Promise<EnvelopeRecord[]> {
    this.calls.push({ op: 'fetchEnvelopes', arg: [...uids] });
    const f = this.folders.get(this.activeFolderPath!)!;
    const set = new Set(uids);
    return f.messages
      .filter((m) => set.has(m.uid))
      .map((m) => ({
        uid: m.uid,
        subject: m.subject,
        from: [{ address: 'sender@example.com' }],
        to: [{ address: 'me@example.com' }],
        date: m.date.toISOString(),
        flags: Array.from(m.flags),
        size: m.source.length,
        hasAttachments: false,
      }));
  }

  async fetchFlags(
    range: string,
    changedSince?: bigint
  ): Promise<Array<{ uid: number; flags: string[] }>> {
    this.calls.push({ op: 'fetchFlags', arg: { range, changedSince: changedSince?.toString() } });
    const f = this.folders.get(this.activeFolderPath!)!;
    const minPart = Number(range.split(':')[0]);
    return f.messages
      .filter((m) => m.uid >= minPart && (changedSince === undefined || m.modseq > changedSince))
      .map((m) => ({ uid: m.uid, flags: Array.from(m.flags) }));
  }

  async fetchSources(uids: number[]): Promise<Array<{ uid: number; source: Buffer }>> {
    this.calls.push({ op: 'fetchSources', arg: [...uids] });
    const f = this.folders.get(this.activeFolderPath!)!;
    const set = new Set(uids);
    return f.messages
      .filter((m) => set.has(m.uid))
      .map((m) => ({ uid: m.uid, source: m.source }));
  }

  async close(): Promise<void> {}
}

test('Incremental sync: initial window, unchanged skip, UID delta, modseq flags, expunge, uidValidity reset, older page', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-sync-test-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;
  closeDb();

  try {
    saveAccounts({
      version: 1,
      accounts: [
        {
          id: 'fake_acc',
          provider: '163',
          email: 'me@example.com',
          authMode: 'password',
          secretRef: 'vault://fake',
          imap: { host: 'imap.example.com', port: 993, secure: true },
          smtp: { host: 'smtp.example.com', port: 465, secure: true },
          policy: { ...DEFAULT_POLICY },
          enabled: true,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    const baseTime = Date.now() - 120_000;
    const source = new FakeMailboxSource();
    await source.addFolder('INBOX', 'INBOX', '\\Inbox');
    for (let i = 1; i <= 6; i += 1) {
      await source.appendMessage('INBOX', {
        subject: `Message ${i}`,
        text: `Body for message ${i}`,
        date: new Date(baseTime + i * 10_000),
      });
    }

    const cacheSettings = {
      ...DEFAULT_CACHE_SETTINGS,
      initialSyncCount: 3,
      olderPageSize: 2,
      prefetchBodyCount: 2,
    };

    // 1. Initial sync stores 3 newest (UIDs 4, 5, 6) and prefetches 2 newest bodies (5, 6)
    const r1 = await syncAccount('fake_acc', { source, cacheSettings });
    assert.equal(r1.folders[0].newCount, 3);
    assert.equal(r1.folders[0].skipped, false);
    assert.deepEqual(getFolderUidBounds('fake_acc', 'INBOX'), { count: 3, minUid: 4, maxUid: 6 });
    assert.ok(getBody(getMessageRow('fake_acc', 'INBOX', 6)!.rowid));
    assert.equal(getBody(getMessageRow('fake_acc', 'INBOX', 4)!.rowid), null);

    // 2. No-op sync skips folder completely (0 openFolder / fetch calls)
    source.resetCalls();
    const r2 = await syncAccount('fake_acc', { source, cacheSettings });
    assert.equal(r2.folders[0].skipped, true);
    assert.equal(source.calls.filter((c) => c.op === 'openFolder').length, 0);
    assert.equal(source.calls.filter((c) => c.op === 'fetchEnvelopes').length, 0);

    // 3. New message arrives (UID 7) -> only UID 7 fetched
    const uid7 = await source.appendMessage('INBOX', {
      subject: 'Message 7',
      text: 'Brand new body 7',
      date: new Date(baseTime + 70_000),
    });
    assert.equal(uid7, 7);
    source.resetCalls();
    const r3 = await syncAccount('fake_acc', { source, cacheSettings });
    assert.equal(r3.folders[0].newCount, 1);
    const envFetches = source.calls.filter((c) => c.op === 'fetchEnvelopes');
    assert.deepEqual(envFetches[0].arg, [7]);
    assert.ok(getBody(getMessageRow('fake_acc', 'INBOX', 7)!.rowid));

    // 4. Flag update on UID 4 propagates via highestModseq
    source.setFlag('INBOX', 4, '\\Flagged', true);
    source.resetCalls();
    const r4 = await syncAccount('fake_acc', { source, cacheSettings });
    assert.equal(r4.folders[0].updatedCount, 1);
    assert.equal(source.calls.filter((c) => c.op === 'fetchFlags').length, 1);
    assert.equal(getMessageRow('fake_acc', 'INBOX', 4)?.summary.flagged, true);

    // 5. Expunge UID 5 -> deleted from SQLite on next sync
    source.expungeUid('INBOX', 5);
    const r5 = await syncAccount('fake_acc', { source, cacheSettings });
    assert.equal(r5.folders[0].deletedCount, 1);
    assert.equal(getMessageRow('fake_acc', 'INBOX', 5), null);

    // 6. Older page loads UIDs 2 and 3 (< minUid 4)
    const r6 = await syncAccount('fake_acc', { source, cacheSettings, olderPage: true });
    assert.equal(r6.folders[0].newCount, 2);
    assert.equal(getFolderUidBounds('fake_acc', 'INBOX').minUid, 2);

    // 7. UIDVALIDITY change resets cached folder rows cleanly
    const inboxData = source.folders.get('INBOX')!;
    inboxData.uidValidity = 999n;
    const r7 = await syncAccount('fake_acc', { source, cacheSettings });
    assert.equal(r7.folders[0].newCount, 3);
    const allCached = queryMessages({ accounts: ['fake_acc'], folder: 'INBOX' });
    assert.equal(allCached.total, 3); // rebuilt cleanly with 3 newest surviving messages
  } finally {
    closeDb();
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
