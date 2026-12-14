import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import {
  atomicWriteFile,
  getConfigDir,
  listAccounts,
  redactAccountForDisplay,
  upsertAccount,
} from '../config.js';
import { resolveSecretRef } from '../secrets/index.js';
import { initVault, isKeychainAllowed, vaultExists, vaultSet } from '../secrets/vault.js';
import type { AccountConfig, RedactedAccountInfo } from '../types.js';
import {
  exchangeGoogleAuthCode,
  extractEmailFromIdToken,
  fetchGoogleUserEmail,
} from './oauth.js';
import { DEFAULT_POLICY, getProviderPreset } from './presets.js';

export const GOOGLE_OAUTH_CLIENT_ID_KEY = 'google_oauth_client_id';
export const GOOGLE_OAUTH_CLIENT_SECRET_KEY = 'google_oauth_client_secret';
export const GMAIL_IMAP_SCOPE = 'https://mail.google.com/';

export interface GoogleOAuthAppConfig {
  version: 1;
  clientType: 'installed' | 'web';
  projectId?: string;
  clientIdPreview: string;
  authUri: string;
  tokenUri: string;
  clientIdRef: string;
  clientSecretRef: string;
  updatedAt: string;
}

export interface GoogleOAuthAppStatus {
  configured: boolean;
  clientType?: 'installed' | 'web';
  projectId?: string;
  clientIdPreview?: string;
  updatedAt?: string;
}

export type OAuthSessionState =
  | 'pending'
  | 'exchanging'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface OAuthSessionSnapshot {
  sessionId: string;
  status: OAuthSessionState;
  authUrl: string;
  redirectUri: string;
  email?: string;
  account?: RedactedAccountInfo;
  error?: string;
}

interface InternalOAuthSession extends OAuthSessionSnapshot {
  server: http.Server;
  timeoutHandle: NodeJS.Timeout;
  resolveCompletion: (snap: OAuthSessionSnapshot) => void;
  completionPromise: Promise<OAuthSessionSnapshot>;
}

const sessions = new Map<string, InternalOAuthSession>();

export function getGoogleOAuthAppConfigPath(): string {
  return path.join(getConfigDir(), 'google-oauth-app.json');
}

export function getGoogleOAuthAppConfig(): GoogleOAuthAppConfig | null {
  const filePath = getGoogleOAuthAppConfigPath();
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<GoogleOAuthAppConfig>;
  if (!parsed || !parsed.clientIdRef || !parsed.clientSecretRef) {
    return null;
  }
  return parsed as GoogleOAuthAppConfig;
}

export function getGoogleOAuthAppStatus(): GoogleOAuthAppStatus {
  const cfg = getGoogleOAuthAppConfig();
  if (!cfg) {
    return { configured: false };
  }
  return {
    configured: true,
    clientType: cfg.clientType,
    projectId: cfg.projectId,
    clientIdPreview: cfg.clientIdPreview,
    updatedAt: cfg.updatedAt,
  };
}

function maskClientId(clientId: string): string {
  if (clientId.length <= 24) {
    return `${clientId.slice(0, 6)}...`;
  }
  return `${clientId.slice(0, 12)}...${clientId.slice(-26)}`;
}

function sanitizeAccountIdFromEmail(email: string): string {
  const local = email.split('@')[0] || 'account';
  const cleaned = local.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '');
  return `gmail_${cleaned || 'user'}`;
}

export async function importGoogleOAuthCredentials(
  jsonContent: string,
  options: { interactive?: boolean; masterKey?: string } = {}
): Promise<GoogleOAuthAppStatus> {
  let raw: {
    installed?: Record<string, unknown>;
    web?: Record<string, unknown>;
  };
  try {
    raw = JSON.parse(jsonContent);
  } catch {
    throw new Error('Invalid JSON file: could not parse Google OAuth2 credentials.');
  }

  const clientType: 'installed' | 'web' | null = raw.installed
    ? 'installed'
    : raw.web
    ? 'web'
    : null;
  const block = clientType ? raw[clientType] : undefined;
  if (!clientType || !block) {
    throw new Error(
      'Unsupported Google OAuth2 JSON format: expected top-level "installed" or "web" object.'
    );
  }

  const clientId = typeof block.client_id === 'string' ? block.client_id.trim() : '';
  const clientSecret = typeof block.client_secret === 'string' ? block.client_secret.trim() : '';
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth2 JSON must contain both "client_id" and "client_secret".');
  }

  const authUri =
    typeof block.auth_uri === 'string' && block.auth_uri.trim()
      ? block.auth_uri.trim()
      : 'https://accounts.google.com/o/oauth2/auth';
  const tokenUri =
    typeof block.token_uri === 'string' && block.token_uri.trim()
      ? block.token_uri.trim()
      : 'https://oauth2.googleapis.com/token';
  const projectId =
    typeof block.project_id === 'string' && block.project_id.trim()
      ? block.project_id.trim()
      : undefined;

  if (!vaultExists()) {
    const useKeychain = isKeychainAllowed();
    await initVault({
      storeInKeychain: useKeychain,
      storeInKeyfile: !useKeychain,
      masterKey: options.masterKey,
      interactive: options.interactive,
    });
  }

  await vaultSet(GOOGLE_OAUTH_CLIENT_ID_KEY, clientId, {
    interactive: options.interactive,
    masterKey: options.masterKey,
  });
  await vaultSet(GOOGLE_OAUTH_CLIENT_SECRET_KEY, clientSecret, {
    interactive: options.interactive,
    masterKey: options.masterKey,
  });

  const metadata: GoogleOAuthAppConfig = {
    version: 1,
    clientType,
    projectId,
    clientIdPreview: maskClientId(clientId),
    authUri,
    tokenUri,
    clientIdRef: `vault://${GOOGLE_OAUTH_CLIENT_ID_KEY}`,
    clientSecretRef: `vault://${GOOGLE_OAUTH_CLIENT_SECRET_KEY}`,
    updatedAt: new Date().toISOString(),
  };

  atomicWriteFile(getGoogleOAuthAppConfigPath(), JSON.stringify(metadata, null, 2) + '\n', 0o600);
  return getGoogleOAuthAppStatus();
}

function renderHtmlPage(title: string, heading: string, detail: string, isError = false): string {
  const accent = isError ? '#dc2626' : '#059669';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .card { max-width: 480px; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px 30px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08); }
    .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: ${accent}; margin-right: 8px; }
    h1 { font-size: 18px; margin: 0 0 10px; display: flex; align-items: center; }
    p { font-size: 14px; line-height: 1.6; color: #475569; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>${heading}</h1>
    <p>${detail}</p>
  </div>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function startGoogleOAuthSession(options: {
  accountId?: string;
  label?: string;
  proxy?: string;
  openBrowser?: boolean;
  timeoutMs?: number;
  interactive?: boolean;
  masterKey?: string;
  tokenUrlOverride?: string;
  userinfoUrlOverride?: string;
} = {}): Promise<
  OAuthSessionSnapshot & { waitForCompletion: () => Promise<OAuthSessionSnapshot> }
> {
  const appCfg = getGoogleOAuthAppConfig();
  if (!appCfg) {
    throw new Error(
      'Google OAuth2 client credentials are not imported yet. Import your client_secret_*.json file first.'
    );
  }

  const secretCtx = {
    interactive: options.interactive ?? false,
    masterKey: options.masterKey,
  };
  const [clientId, clientSecret] = await Promise.all([
    resolveSecretRef(appCfg.clientIdRef, secretCtx),
    resolveSecretRef(appCfg.clientSecretRef, secretCtx),
  ]);

  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const state = crypto.randomBytes(24).toString('hex');
  const sessionId = crypto.randomUUID();
  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;

  let resolveCompletion!: (snap: OAuthSessionSnapshot) => void;
  const completionPromise = new Promise<OAuthSessionSnapshot>((resolve) => {
    resolveCompletion = resolve;
  });

  let session!: InternalOAuthSession;

  const finalize = (next: Partial<OAuthSessionSnapshot>) => {
    Object.assign(session, next);
    clearTimeout(session.timeoutHandle);
    try {
      session.server.close();
    } catch {
      // Ignore
    }
    resolveCompletion(toSnapshot(session));
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/oauth2/callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const returnedState = reqUrl.searchParams.get('state') || '';
      if (returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderHtmlPage(
            'Mail Hub 授权校验失败',
            '安全校验失败（State Mismatch）',
            '请求状态不匹配，请回到 Mail Hub 重新发起 Google 登录。',
            true
          )
        );
        return;
      }

      const oauthError = reqUrl.searchParams.get('error');
      if (oauthError) {
        const errMsg = `Google 返回授权失败：${oauthError}`;
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderHtmlPage('Mail Hub 授权取消', 'Google 授权未完成', escapeHtml(errMsg), true)
        );
        finalize({ status: 'failed', error: errMsg });
        return;
      }

      const code = reqUrl.searchParams.get('code');
      if (!code) {
        const errMsg = 'Google 回调缺少 authorization code。';
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderHtmlPage('Mail Hub 授权失败', '授权参数缺失', errMsg, true));
        finalize({ status: 'failed', error: errMsg });
        return;
      }

      session.status = 'exchanging';

      const tokens = await exchangeGoogleAuthCode({
        code,
        codeVerifier,
        redirectUri: session.redirectUri,
        clientId,
        clientSecret,
        tokenUrl: options.tokenUrlOverride || appCfg.tokenUri,
        proxy: options.proxy,
      });

      if (!tokens.refreshToken) {
        throw new Error(
          'Google did not return a refresh_token. Try revoking prior access or retrying with prompt=consent.'
        );
      }

      if (
        tokens.scope !== undefined &&
        !tokens.scope.split(/\s+/).includes(GMAIL_IMAP_SCOPE)
      ) {
        throw new Error(
          'Google 授权未包含 Gmail 邮件权限（缺少 https://mail.google.com/）。请重新登录，并在 Google 授权弹窗中务必勾选「查看、撰写、发送和永久删除 Gmail 中的所有电子邮件」复选框（同时确保 GCP 项目已启用 Gmail API）。'
        );
      }

      const email =
        extractEmailFromIdToken(tokens.idToken) ||
        (await fetchGoogleUserEmail(
          tokens.accessToken,
          options.proxy,
          options.userinfoUrlOverride
        ));

      if (!email) {
        throw new Error('Could not determine authenticated Gmail address from OAuth response.');
      }

      const accountId = options.accountId?.trim() || sanitizeAccountIdFromEmail(email);
      const refreshKey = `${accountId}_refresh_token`;
      await vaultSet(refreshKey, tokens.refreshToken, secretCtx);

      const existing = listAccounts().find((a) => a.id === accountId);
      const preset = getProviderPreset('gmail');
      const accountConfig: AccountConfig = {
        id: accountId,
        label: options.label?.trim() || existing?.label,
        provider: 'gmail',
        email,
        username: existing?.username,
        authMode: 'oauth2',
        oauth2: {
          clientIdRef: appCfg.clientIdRef,
          clientSecretRef: appCfg.clientSecretRef,
          refreshTokenRef: `vault://${refreshKey}`,
          tokenUrl: appCfg.tokenUri,
        },
        imap: preset.imap,
        smtp: preset.smtp,
        proxy: options.proxy?.trim() || existing?.proxy || undefined,
        policy: existing?.policy || { ...DEFAULT_POLICY },
        enabled: true,
        createdAt: existing?.createdAt || new Date().toISOString(),
      };

      upsertAccount(accountConfig);
      const redacted = redactAccountForDisplay(accountConfig);

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderHtmlPage(
          'Mail Hub 授权成功',
          'Gmail 授权成功',
          `已安全接入账号 <strong>${escapeHtml(email)}</strong>（别名：${escapeHtml(accountId)}），Refresh Token 已加密存入本地 vault.enc。<br/><br/>现在可以关闭此浏览器标签页返回 Mail Hub。`
        )
      );

      finalize({
        status: 'succeeded',
        email,
        account: redacted,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderHtmlPage('Mail Hub 授权失败', '换取令牌失败', escapeHtml(msg), true)
      );
      finalize({ status: 'failed', error: msg });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${addr.port}/oauth2/callback`;

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: `${GMAIL_IMAP_SCOPE} openid email profile`,
    access_type: 'offline',
    prompt: 'consent select_account',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });
  const authUrl = `${appCfg.authUri}?${authParams.toString()}`;

  const timeoutHandle = setTimeout(() => {
    if (session.status === 'pending' || session.status === 'exchanging') {
      finalize({ status: 'failed', error: 'Google OAuth2 authorization timed out.' });
    }
  }, timeoutMs);
  timeoutHandle.unref();

  session = {
    sessionId,
    status: 'pending',
    authUrl,
    redirectUri,
    server,
    timeoutHandle,
    resolveCompletion,
    completionPromise,
  };
  sessions.set(sessionId, session);

  if (options.openBrowser !== false && process.platform === 'darwin') {
    execFile('open', [authUrl], () => {});
  }

  return {
    ...toSnapshot(session),
    waitForCompletion: () => completionPromise,
  };
}

function toSnapshot(s: InternalOAuthSession): OAuthSessionSnapshot {
  return {
    sessionId: s.sessionId,
    status: s.status,
    authUrl: s.authUrl,
    redirectUri: s.redirectUri,
    email: s.email,
    account: s.account,
    error: s.error,
  };
}

export function getGoogleOAuthSessionStatus(sessionId: string): OAuthSessionSnapshot {
  const s = sessions.get(sessionId);
  if (!s) {
    throw new Error(`OAuth session '${sessionId}' not found.`);
  }
  return toSnapshot(s);
}

export function cancelGoogleOAuthSession(sessionId: string): OAuthSessionSnapshot {
  const s = sessions.get(sessionId);
  if (!s) {
    throw new Error(`OAuth session '${sessionId}' not found.`);
  }
  if (s.status === 'pending' || s.status === 'exchanging') {
    s.status = 'cancelled';
    s.error = 'Cancelled by user.';
    clearTimeout(s.timeoutHandle);
    try {
      s.server.close();
    } catch {
      // Ignore
    }
    s.resolveCompletion(toSnapshot(s));
  }
  return toSnapshot(s);
}
