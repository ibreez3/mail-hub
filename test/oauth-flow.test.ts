import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getAccount } from '../src/config.js';
import {
  getGoogleOAuthAppConfigPath,
  getGoogleOAuthAppStatus,
  importGoogleOAuthCredentials,
  startGoogleOAuthSession,
} from '../src/mail/google-oauth-flow.js';
import { initVault, vaultGet } from '../src/secrets/vault.js';

function makeFakeIdToken(email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ email, email_verified: true })).toString('base64url');
  return `${header}.${payload}.sig`;
}

test('Google OAuth2 credential import and Loopback PKCE flow', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-oauth-test-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;

  // Mock Google OAuth2 token endpoint
  let capturedParams: URLSearchParams | null = null;
  let mockScope = 'https://mail.google.com/ openid email profile';
  const mockTokenServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      capturedParams = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: 'ya29.mock-access-token',
          refresh_token: '1//mock-refresh-token-xyz',
          expires_in: 3600,
          scope: mockScope,
          id_token: makeFakeIdToken('tester.oauth@gmail.com'),
          token_type: 'Bearer',
        })
      );
    });
  });

  await new Promise<void>((resolve) => mockTokenServer.listen(0, '127.0.0.1', resolve));
  const mockPort = (mockTokenServer.address() as AddressInfo).port;
  const mockTokenUrl = `http://127.0.0.1:${mockPort}/token`;

  try {
    await initVault({ storeInKeyfile: true });
    const sampleCreds = JSON.stringify({
      installed: {
        client_id: '1234567890-abcdef.apps.googleusercontent.com',
        project_id: 'demo-proj',
        auth_uri: 'https://accounts.google.com/o/oauth2/auth',
        token_uri: 'https://oauth2.googleapis.com/token',
        client_secret: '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intext',
        redirect_uris: ['http://localhost'],
      },
    });

    const status = await importGoogleOAuthCredentials(sampleCreds);
    assert.equal(status.configured, true);
    assert.equal(status.clientType, 'installed');
    assert.equal(status.projectId, 'demo-proj');

    // Verify client_secret never appears in google-oauth-app.json
    const cfgRaw = fs.readFileSync(getGoogleOAuthAppConfigPath(), 'utf8');
    assert.equal(cfgRaw.includes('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intext'), false);
    const cfgStat = fs.statSync(getGoogleOAuthAppConfigPath());
    assert.equal(cfgStat.mode & 0o777, 0o600);
    assert.equal(getGoogleOAuthAppStatus().configured, true);

    // Start Loopback + PKCE session
    const session = await startGoogleOAuthSession({
      openBrowser: false,
      proxy: 'socks5://127.0.0.1:7890',
      tokenUrlOverride: mockTokenUrl,
    });

    const parsedAuth = new URL(session.authUrl);
    assert.equal(parsedAuth.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(parsedAuth.searchParams.get('access_type'), 'offline');
    assert.equal(parsedAuth.searchParams.get('prompt'), 'consent select_account');
    assert.ok(parsedAuth.searchParams.get('scope')?.includes('https://mail.google.com/'));

    const state = parsedAuth.searchParams.get('state')!;
    const challenge = parsedAuth.searchParams.get('code_challenge')!;

    // 1) Mismatched state must be rejected with HTTP 400
    const badRes = await fetch(`${session.redirectUri}?state=wrong&code=abc`);
    assert.equal(badRes.status, 400);

    // 2) Valid callback exchanges code, verifies PKCE, stores refresh_token & account
    const okRes = await fetch(
      `${session.redirectUri}?state=${encodeURIComponent(state)}&code=auth-code-999`
    );
    assert.equal(okRes.status, 200);

    const done = await session.waitForCompletion();
    assert.equal(done.status, 'succeeded');
    assert.equal(done.email, 'tester.oauth@gmail.com');
    assert.equal(done.account?.id, 'gmail_tester.oauth');

    // Verify PKCE code_verifier matches code_challenge
    if (!capturedParams) {
      throw new Error('Expected token endpoint to capture POST body.');
    }
    const verifier = (capturedParams as URLSearchParams).get('code_verifier')!;
    const expectedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    assert.equal(expectedChallenge, challenge);

    // Verify account & encrypted refresh token in vault
    const acc = getAccount('gmail_tester.oauth');
    assert.equal(acc.authMode, 'oauth2');
    assert.equal(acc.proxy, 'socks5://127.0.0.1:7890');
    assert.equal(acc.oauth2?.refreshTokenRef, 'vault://gmail_tester.oauth_refresh_token');
    assert.equal(
      await vaultGet('gmail_tester.oauth_refresh_token'),
      '1//mock-refresh-token-xyz'
    );

    // 3) Missing mail.google.com scope must fail cleanly instead of saving broken token
    mockScope = 'openid email profile';
    const sessionMissingScope = await startGoogleOAuthSession({
      accountId: 'gmail_missing_scope',
      openBrowser: false,
      tokenUrlOverride: mockTokenUrl,
    });
    const state2 = new URL(sessionMissingScope.authUrl).searchParams.get('state')!;
    const missingRes = await fetch(
      `${sessionMissingScope.redirectUri}?state=${encodeURIComponent(state2)}&code=auth-code-bad`
    );
    assert.equal(missingRes.status, 500);
    const done2 = await sessionMissingScope.waitForCompletion();
    assert.equal(done2.status, 'failed');
    assert.match(done2.error || '', /https:\/\/mail\.google\.com\//);
  } finally {
    await new Promise<void>((resolve) => mockTokenServer.close(() => resolve()));
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
