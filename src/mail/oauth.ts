import http from 'node:http';
import tls from 'node:tls';
import { SocksClient } from 'socks';

interface TokenCacheEntry {
  accessToken: string;
  expiresAt: number;
}

export interface ExchangeAuthCodeResult {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  idToken?: string;
  scope?: string;
}

const tokenCache = new Map<string, TokenCacheEntry>();

export function clearOAuthTokenCache(): void {
  tokenCache.clear();
}

export function extractEmailFromIdToken(idToken?: string): string | undefined {
  if (!idToken) return undefined;
  const parts = idToken.split('.');
  if (parts.length < 2) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      email?: string;
    };
    return typeof payload.email === 'string' && payload.email.includes('@')
      ? payload.email
      : undefined;
  } catch {
    return undefined;
  }
}

export async function fetchGoogleUserEmail(
  accessToken: string,
  proxy?: string,
  userinfoUrl = 'https://www.googleapis.com/oauth2/v3/userinfo'
): Promise<string | undefined> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  let body: string;
  if (proxy && proxy.startsWith('socks')) {
    body = await httpsRequestViaSocks('GET', userinfoUrl, headers, undefined, proxy);
  } else if (proxy && (proxy.startsWith('http://') || proxy.startsWith('https://'))) {
    body = await httpsRequestViaHttpProxy('GET', userinfoUrl, headers, undefined, proxy);
  } else {
    const res = await fetch(userinfoUrl, { headers });
    body = await res.text();
    if (!res.ok) {
      throw new Error(`Failed to query Google userinfo (${res.status}): ${body}`);
    }
  }
  const parsed = JSON.parse(body) as { email?: string };
  return typeof parsed.email === 'string' && parsed.email.includes('@')
    ? parsed.email
    : undefined;
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  tokenUrl?: string;
  proxy?: string;
}): Promise<ExchangeAuthCodeResult> {
  const tokenUrl = params.tokenUrl || 'https://oauth2.googleapis.com/token';
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  }).toString();

  const jsonText = await postForm(tokenUrl, body, params.proxy);
  const data = JSON.parse(jsonText) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    id_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(
      `OAuth2 authorization code exchange failed: ${data.error || 'unknown'} ${data.error_description || ''}`.trim()
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in ?? 3600,
    idToken: data.id_token,
    scope: data.scope,
  };
}

export async function exchangeGoogleRefreshToken(params: {
  cacheKey: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tokenUrl?: string;
  proxy?: string;
}): Promise<string> {
  const now = Date.now();
  const cached = tokenCache.get(params.cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.accessToken;
  }

  const tokenUrl = params.tokenUrl || 'https://oauth2.googleapis.com/token';
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: 'refresh_token',
  }).toString();

  const jsonText = await postForm(tokenUrl, body, params.proxy);
  const data = JSON.parse(jsonText) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(
      `OAuth2 token refresh error: ${data.error || 'unknown'} ${data.error_description || ''}`.trim()
    );
  }

  const ttlMs = Math.max(30, (data.expires_in ?? 3600) - 60) * 1000;
  tokenCache.set(params.cacheKey, {
    accessToken: data.access_token,
    expiresAt: now + ttlMs,
  });
  return data.access_token;
}

async function postForm(targetUrl: string, body: string, proxy?: string): Promise<string> {
  const parsed = new URL(targetUrl);
  // Never proxy loopback URLs during unit tests
  const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (!isLoopback && proxy) {
    if (proxy.startsWith('socks')) {
      return httpsRequestViaSocks(
        'POST',
        targetUrl,
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        proxy
      );
    }
    if (proxy.startsWith('http://') || proxy.startsWith('https://')) {
      return httpsRequestViaHttpProxy(
        'POST',
        targetUrl,
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        proxy
      );
    }
  }

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`OAuth2 HTTP ${res.status}: ${text}`);
  }
  return text;
}

async function httpsRequestViaSocks(
  method: 'GET' | 'POST',
  targetUrl: string,
  headers: Record<string, string>,
  body: string | undefined,
  proxyUrl: string
): Promise<string> {
  const parsedTarget = new URL(targetUrl);
  const parsedProxy = new URL(proxyUrl);
  const proxyType = parsedProxy.protocol === 'socks4:' ? 4 : 5;
  const targetPort = Number(parsedTarget.port || 443);

  const { socket } = await SocksClient.createConnection({
    proxy: {
      host: parsedProxy.hostname,
      port: Number(parsedProxy.port || 1080),
      type: proxyType,
      userId: parsedProxy.username ? decodeURIComponent(parsedProxy.username) : undefined,
      password: parsedProxy.password ? decodeURIComponent(parsedProxy.password) : undefined,
    },
    command: 'connect',
    destination: {
      host: parsedTarget.hostname,
      port: targetPort,
    },
  });

  return performTlsHttpRequest(method, parsedTarget, headers, body, socket);
}

async function httpsRequestViaHttpProxy(
  method: 'GET' | 'POST',
  targetUrl: string,
  headers: Record<string, string>,
  body: string | undefined,
  proxyUrl: string
): Promise<string> {
  const parsedTarget = new URL(targetUrl);
  const parsedProxy = new URL(proxyUrl);
  const targetPort = Number(parsedTarget.port || 443);
  const proxyHeaders: Record<string, string> = {
    Host: `${parsedTarget.hostname}:${targetPort}`,
  };
  if (parsedProxy.username || parsedProxy.password) {
    const creds = `${decodeURIComponent(parsedProxy.username)}:${decodeURIComponent(parsedProxy.password)}`;
    proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
  }

  const tunnelSocket = await new Promise<import('node:net').Socket>((resolve, reject) => {
    const req = http.request({
      host: parsedProxy.hostname,
      port: Number(parsedProxy.port || 8080),
      method: 'CONNECT',
      path: `${parsedTarget.hostname}:${targetPort}`,
      headers: proxyHeaders,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        resolve(socket);
      } else {
        socket.destroy();
        reject(new Error(`HTTP proxy CONNECT failed (${res.statusCode})`));
      }
    });
    req.on('error', reject);
    req.end();
  });

  return performTlsHttpRequest(method, parsedTarget, headers, body, tunnelSocket);
}

function performTlsHttpRequest(
  method: 'GET' | 'POST',
  parsedTarget: URL,
  headers: Record<string, string>,
  body: string | undefined,
  underlyingSocket: import('node:net').Socket
): Promise<string> {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect(
      {
        socket: underlyingSocket,
        servername: parsedTarget.hostname,
      },
      () => {
        const reqPath = `${parsedTarget.pathname}${parsedTarget.search}`;
        const lines = [
          `${method} ${reqPath} HTTP/1.1`,
          `Host: ${parsedTarget.host}`,
          ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
        ];
        if (body !== undefined) {
          lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
        }
        lines.push('Connection: close', '', body ?? '');
        tlsSocket.write(lines.join('\r\n'));
      }
    );

    const chunks: Buffer[] = [];
    tlsSocket.on('data', (chunk) => chunks.push(chunk));
    tlsSocket.on('error', reject);
    tlsSocket.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      const sepBuf = Buffer.from('\r\n\r\n');
      const sepIdx = rawBuf.indexOf(sepBuf);
      if (sepIdx < 0) {
        reject(new Error('Invalid HTTP response from Google OAuth2 endpoint.'));
        return;
      }
      const headerBlock = rawBuf.subarray(0, sepIdx).toString('utf8');
      let bodyBuf: Buffer = rawBuf.subarray(sepIdx + 4);
      const statusLine = headerBlock.split('\r\n')[0] || '';
      const statusCode = Number(statusLine.split(' ')[1] || 0);

      if (/transfer-encoding:\s*chunked/i.test(headerBlock)) {
        bodyBuf = decodeChunkedBuffer(bodyBuf);
      }

      const resBody = bodyBuf.toString('utf8');
      if (statusCode < 200 || statusCode >= 300) {
        reject(new Error(`OAuth2 HTTP ${statusCode}: ${resBody}`));
        return;
      }
      resolve(resBody);
    });
  });
}

function decodeChunkedBuffer(raw: Buffer): Buffer {
  const crlf = Buffer.from('\r\n');
  let pos = 0;
  const parts: Buffer[] = [];
  while (pos < raw.length) {
    const lineEnd = raw.indexOf(crlf, pos);
    if (lineEnd < 0) break;
    const sizeHex = raw.subarray(pos, lineEnd).toString('ascii').split(';')[0].trim();
    const size = parseInt(sizeHex, 16);
    if (!Number.isFinite(size) || size === 0) break;
    const dataStart = lineEnd + 2;
    const dataEnd = Math.min(dataStart + size, raw.length);
    parts.push(raw.subarray(dataStart, dataEnd));
    pos = dataEnd + 2;
  }
  return parts.length > 0 ? Buffer.concat(parts) : raw;
}
