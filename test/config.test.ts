import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getAccountsFilePath,
  listAccounts,
  redactAccountForDisplay,
  removeAccount,
  updateAccountPolicy,
  upsertAccount,
} from '../src/config.js';
import { DEFAULT_POLICY, getProviderPreset } from '../src/mail/presets.js';

test('presets and account CRUD in isolated MAIL_HUB_HOME', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-cfg-test-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;

  try {
    const p163 = getProviderPreset('163');
    assert.equal(p163.imap.host, 'imap.163.com');
    assert.equal(p163.imap.sendId, true);

    const pGmail = getProviderPreset('gmail');
    assert.equal(pGmail.imap.host, 'imap.gmail.com');
    assert.equal(pGmail.imap.sendId, false);

    upsertAccount({
      id: '163_main',
      provider: '163',
      email: 'a@163.com',
      authMode: 'password',
      secretRef: 'vault://163_main',
      imap: p163.imap,
      smtp: p163.smtp,
      policy: { ...DEFAULT_POLICY },
      enabled: true,
      createdAt: new Date().toISOString(),
    });

    upsertAccount({
      id: 'gmail_work',
      provider: 'gmail',
      email: 'b@gmail.com',
      authMode: 'password',
      secretRef: 'op://Private/Gmail/app-password',
      imap: pGmail.imap,
      smtp: pGmail.smtp,
      proxy: 'socks5://127.0.0.1:7890',
      policy: { ...DEFAULT_POLICY },
      enabled: true,
      createdAt: new Date().toISOString(),
    });

    const stat = fs.statSync(getAccountsFilePath());
    assert.equal(stat.mode & 0o777, 0o600);

    const all = listAccounts();
    assert.equal(all.length, 2);
    const redacted = all.map(redactAccountForDisplay);
    assert.equal(redacted[0].secretBackend, 'vault');
    assert.equal(redacted[1].secretBackend, '1password');
    assert.equal(redacted[1].hasProxy, true);

    const updated = updateAccountPolicy('gmail_work', { allowSend: true });
    assert.equal(updated.policy.allowSend, true);

    assert.throws(
      () =>
        upsertAccount({
          id: 'bad',
          provider: '163',
          email: 'bad@163.com',
          authMode: 'password',
          secretRef: 'plaintext-secret',
          imap: p163.imap,
          smtp: p163.smtp,
          policy: { ...DEFAULT_POLICY },
          enabled: true,
          createdAt: new Date().toISOString(),
        }),
      /must start with vault:\/\/, op:\/\/, or env:\/\//
    );

    assert.equal(removeAccount('163_main'), true);
    assert.equal(listAccounts().length, 1);
  } finally {
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
