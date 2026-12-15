import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { saveAccounts } from '../src/config.js';
import { getMessageView } from '../src/mail/client.js';
import { parseMessageSource } from '../src/mail/parse.js';
import { DEFAULT_POLICY } from '../src/mail/presets.js';
import { closeDb } from '../src/store/db.js';
import { storeBody, upsertEnvelopes, upsertFolders } from '../src/store/repo.js';
import { DEFAULT_CACHE_SETTINGS } from '../src/store/settings.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
  'base64'
);

test('parseMessageSource preserves cid: links & attachment metadata, and getMessageView resolves inline images to data URIs', async () => {
  const raw = await new MailComposer({
    from: 'Alice <alice@example.com>',
    to: 'bob@example.com',
    subject: 'HTML + Inline + PDF Test',
    text: 'Fallback plain text body',
    html: '<html><body><h1>Hello</h1><img src="cid:logo123" alt="logo"><p><a href="https://example.com">Link</a></p></body></html>',
    attachments: [
      {
        filename: 'logo.png',
        content: TINY_PNG,
        contentType: 'image/png',
        cid: 'logo123',
        contentDisposition: 'inline',
      },
      {
        filename: 'invoice.pdf',
        content: Buffer.from('%PDF-1.4\nhello', 'utf8'),
        contentType: 'application/pdf',
        contentDisposition: 'attachment',
      },
    ],
  })
    .compile()
    .build();

  const parsed = await parseMessageSource(raw);
  assert.ok(parsed.html?.includes('cid:logo123'));
  assert.equal(parsed.attachments.length, 2);

  const inlineAtt = parsed.attachments.find((a) => a.contentId === 'logo123');
  const pdfAtt = parsed.attachments.find((a) => a.filename === 'invoice.pdf');
  assert.equal(inlineAtt?.inline, true);
  assert.equal(inlineAtt?.contentType, 'image/png');
  assert.equal(pdfAtt?.inline, false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-parse-test-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;
  closeDb();

  try {
    saveAccounts({
      version: 1,
      accounts: [
        {
          id: 'parse_acc',
          provider: '163',
          email: 'bob@example.com',
          authMode: 'password',
          secretRef: 'vault://test',
          imap: { host: 'imap.example.com', port: 993, secure: true },
          smtp: { host: 'smtp.example.com', port: 465, secure: true },
          policy: { ...DEFAULT_POLICY },
          enabled: true,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    upsertFolders('parse_acc', [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }]);
    const map = upsertEnvelopes('parse_acc', 'INBOX', [
      {
        uid: 42,
        subject: parsed.headers.subject,
        from: parsed.headers.from,
        to: parsed.headers.to,
        date: new Date().toISOString(),
        flags: ['\\Seen'],
        hasAttachments: true,
      },
    ]);
    storeBody(map.get(42)!, parsed, DEFAULT_CACHE_SETTINGS);

    const view = await getMessageView('parse_acc', 'INBOX', 42);
    assert.equal(view.detail.fromCache, true);
    assert.ok(view.html);
    assert.equal(view.html!.includes('cid:logo123'), false);
    assert.ok(view.html!.includes(`data:image/png;base64,${TINY_PNG.toString('base64')}`));
    assert.equal(view.detail.attachments.filter((a) => !a.inline).length, 1);
  } finally {
    closeDb();
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
