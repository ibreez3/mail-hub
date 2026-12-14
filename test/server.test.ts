import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startLocalUiServer } from '../src/server.js';

test('local UI HTTP server enforces session token and drives app-only tools', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-srv-test-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;

  const srv = await startLocalUiServer({ port: 0 });
  try {
    const htmlRes = await fetch(srv.url);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('window.__MAIL_HUB_HTTP__'));

    // Unauthenticated call must fail with 401
    const unauth = await fetch(`${srv.url}api/tool/list_accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(unauth.status, 401);

    const callAuthed = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await fetch(`${srv.url}api/tool/${name}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Mail-Hub-Token': srv.token,
        },
        body: JSON.stringify(args),
      });
      const json = (await r.json()) as { ok: boolean; data?: any; error?: string };
      assert.equal(r.status, 200, json.error);
      assert.equal(json.ok, true, json.error);
      return json.data;
    };

    const boot = await callAuthed('app_get_bootstrap');
    assert.equal(boot.accounts.length, 0);
    assert.equal(boot.vault.exists, false);
    assert.ok(boot.agentConfigs.mcpCommand.endsWith(path.join('scripts', 'run-mcp.sh')));
    assert.equal(fs.existsSync(boot.agentConfigs.mcpCommand), true);

    const initRes = await callAuthed('app_vault_init', { unlockMode: 'keyfile' });
    assert.equal(initRes.unlockMode, 'keyfile');
    assert.equal(initRes.vault.canUnlock, true);

    const saveAcc = await callAuthed('app_save_account', {
      id: '163_ui_test',
      provider: '163',
      email: 'ui@163.com',
      authMode: 'password',
      secretValue: 'auth-code-from-ui',
    });
    assert.equal(saveAcc.account.id, '163_ui_test');
    assert.equal(saveAcc.account.secretRefPreview, 'vault://163_ui_test_password');

    const updated = await callAuthed('app_update_policy', {
      id: '163_ui_test',
      policy: { allowSend: true },
    });
    assert.equal(updated.policy.allowSend, true);

    const accountsRaw = fs.readFileSync(path.join(tmp, 'accounts.json'), 'utf8');
    assert.equal(accountsRaw.includes('auth-code-from-ui'), false);

    // Updating label on an OAuth2 account must preserve existing oauth2 refs
    const oauthSaved = await callAuthed('app_save_account', {
      id: 'gmail_oauth_edit',
      provider: 'gmail',
      email: 'edit@gmail.com',
      authMode: 'oauth2',
      oauth2: {
        clientIdRef: 'vault://google_oauth_client_id',
        clientSecretRef: 'vault://google_oauth_client_secret',
        refreshTokenRef: 'vault://gmail_oauth_edit_refresh_token',
      },
    });
    assert.equal(
      oauthSaved.account.oauth2.refreshTokenRef,
      'vault://gmail_oauth_edit_refresh_token'
    );

    const oauthRenamed = await callAuthed('app_save_account', {
      id: 'gmail_oauth_edit',
      label: '个人Gmail',
      provider: 'gmail',
      email: 'edit@gmail.com',
      authMode: 'oauth2',
    });
    assert.equal(oauthRenamed.account.label, '个人Gmail');
    assert.equal(
      oauthRenamed.account.oauth2.refreshTokenRef,
      'vault://gmail_oauth_edit_refresh_token'
    );
  } finally {
    await srv.close();
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
