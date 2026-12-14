import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveSecretRef } from '../src/secrets/index.js';
import { clearOnePasswordCache, readOnePasswordSecret } from '../src/secrets/onepassword.js';
import { initVault, vaultSet } from '../src/secrets/vault.js';

test('resolveSecretRef handles vault://, env://, and rejects plaintext', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-sec-test-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;
  process.env.TEST_MAIL_SECRET = 'env-secret-value';

  try {
    await initVault({ storeInKeyfile: true });
    await vaultSet('acc1', 'vault-secret-value');

    assert.equal(await resolveSecretRef('vault://acc1'), 'vault-secret-value');
    assert.equal(await resolveSecretRef('env://TEST_MAIL_SECRET'), 'env-secret-value');

    await assert.rejects(
      () => resolveSecretRef('raw-plaintext-password'),
      /Only vault:\/\/, op:\/\/, and env:\/\/ references are allowed/
    );
  } finally {
    delete process.env.TEST_MAIL_SECRET;
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('1Password op:// adapter caches calls and handles missing binary cleanly', async () => {
  clearOnePasswordCache();
  let calls = 0;
  const mockExec = async (_bin: string, args: string[]) => {
    calls += 1;
    assert.deepEqual(args, ['read', 'op://Private/163-Main/password', '--account', 'my']);
    return { stdout: 'op-secret-123\n', stderr: '' };
  };

  const first = await readOnePasswordSecret('op://Private/163-Main/password', {
    account: 'my',
    execFn: mockExec,
    cacheTtlMs: 60_000,
  });
  const second = await readOnePasswordSecret('op://Private/163-Main/password', {
    account: 'my',
    execFn: mockExec,
    cacheTtlMs: 60_000,
  });

  assert.equal(first, 'op-secret-123');
  assert.equal(second, 'op-secret-123');
  assert.equal(calls, 1);

  clearOnePasswordCache();
  await assert.rejects(
    () =>
      readOnePasswordSecret('op://Private/163-Main/password', {
        execFn: async () => {
          const err = new Error('spawn op ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        },
      }),
    /1Password CLI \('op'\) not found/
  );
});
