import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getMasterKeyFilePath,
  getVaultFilePath,
  initVault,
  isKeychainAllowed,
  readMasterKeyFromKeychain,
  saveMasterKeyToKeychain,
  vaultDelete,
  vaultGet,
  vaultListKeys,
  vaultSet,
} from '../src/secrets/vault.js';

function withTempHome(fn: (home: string) => Promise<void>) {
  return async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-vault-test-'));
    const prevHome = process.env.MAIL_HUB_HOME;
    const prevKey = process.env.MAIL_HUB_MASTER_KEY;
    const prevKeyFile = process.env.MAIL_HUB_MASTER_KEY_FILE;
    process.env.MAIL_HUB_HOME = tmp;
    delete process.env.MAIL_HUB_MASTER_KEY;
    delete process.env.MAIL_HUB_MASTER_KEY_FILE;
    try {
      await fn(tmp);
    } finally {
      if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
      else process.env.MAIL_HUB_HOME = prevHome;
      if (prevKey === undefined) delete process.env.MAIL_HUB_MASTER_KEY;
      else process.env.MAIL_HUB_MASTER_KEY = prevKey;
      if (prevKeyFile === undefined) delete process.env.MAIL_HUB_MASTER_KEY_FILE;
      else process.env.MAIL_HUB_MASTER_KEY_FILE = prevKeyFile;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  };
}

test(
  'vault init with keyfile, set/get/list/delete, and file permissions',
  withTempHome(async () => {
    const res = await initVault({ storeInKeyfile: true });
    assert.equal(res.unlockMode, 'keyfile');

    const vaultStat = fs.statSync(getVaultFilePath());
    const keyStat = fs.statSync(getMasterKeyFilePath());
    assert.equal(vaultStat.mode & 0o777, 0o600);
    assert.equal(keyStat.mode & 0o777, 0o600);

    await vaultSet('163_main', 'secret-auth-code-123');
    await vaultSet('gmail_work', 'app-pass-xyz');

    const rawEnc = fs.readFileSync(getVaultFilePath(), 'utf8');
    assert.equal(rawEnc.includes('secret-auth-code-123'), false);
    assert.equal(rawEnc.includes('app-pass-xyz'), false);

    assert.equal(await vaultGet('163_main'), 'secret-auth-code-123');
    assert.deepEqual(await vaultListKeys(), ['163_main', 'gmail_work']);

    assert.equal(await vaultDelete('163_main'), true);
    assert.equal(await vaultDelete('non_existent'), false);
    assert.deepEqual(await vaultListKeys(), ['gmail_work']);
  })
);

test(
  'vault rejects wrong master key and tampered ciphertext',
  withTempHome(async () => {
    await initVault({ masterKey: 'correct-passphrase-123' });
    await vaultSet('k1', 'top-secret', { masterKey: 'correct-passphrase-123' });

    await assert.rejects(
      () => vaultGet('k1', { masterKey: 'wrong-passphrase' }),
      /Failed to decrypt vault\.enc/
    );

    // Tamper authTag
    const vaultPath = getVaultFilePath();
    const parsed = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
    const buf = Buffer.from(parsed.authTag, 'base64');
    buf[0] = buf[0] ^ 0xff;
    parsed.authTag = buf.toString('base64');
    fs.writeFileSync(vaultPath, JSON.stringify(parsed));

    await assert.rejects(
      () => vaultGet('k1', { masterKey: 'correct-passphrase-123' }),
      /Failed to decrypt vault\.enc/
    );
  })
);

test(
  'keychain access is strictly disabled when MAIL_HUB_HOME is overridden',
  withTempHome(async () => {
    assert.equal(isKeychainAllowed(), false);
    assert.equal(readMasterKeyFromKeychain(), undefined);
    assert.throws(
      () => saveMasterKeyToKeychain('should-never-touch-real-keychain'),
      /Refusing to write to macOS Keychain/
    );
  })
);
