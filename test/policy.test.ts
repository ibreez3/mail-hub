import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPolicy, PolicyError } from '../src/mail/policy.js';
import { DEFAULT_POLICY, getProviderPreset } from '../src/mail/presets.js';
import type { AccountConfig } from '../src/types.js';

function makeAccount(overrides: Partial<AccountConfig> = {}): AccountConfig {
  const preset = getProviderPreset('163');
  return {
    id: '163_main',
    provider: '163',
    email: 'user@163.com',
    authMode: 'password',
    secretRef: 'vault://163_main_password',
    imap: preset.imap,
    smtp: preset.smtp,
    policy: { ...DEFAULT_POLICY },
    enabled: true,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test('DEFAULT_POLICY allows read/draft/markRead and denies send/move/delete', () => {
  const acc = makeAccount();
  assert.doesNotThrow(() => assertPolicy(acc, 'read'));
  assert.doesNotThrow(() => assertPolicy(acc, 'draft'));
  assert.doesNotThrow(() => assertPolicy(acc, 'markRead'));

  assert.throws(() => assertPolicy(acc, 'send'), PolicyError);
  assert.throws(() => assertPolicy(acc, 'move'), PolicyError);
  assert.throws(() => assertPolicy(acc, 'delete'), PolicyError);

  const enabledSend = makeAccount({ policy: { ...DEFAULT_POLICY, allowSend: true } });
  assert.doesNotThrow(() => assertPolicy(enabledSend, 'send'));
});
