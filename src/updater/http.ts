import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import { pipeline } from 'node:stream/promises';
import { SocksClient } from 'socks';

const MAX_REDIRECTS = 8;
const DEFAULT_USER_AGENT = 'mail-hub-updater';

export interface DownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond: number;
}

export interface HttpRequestOptions {
  proxy?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function applyMirrorUrl(targetUrl: string, mirrorBaseUrl?: string): string {
  const mirror = mirrorBaseUrl?.trim();
  if (!mirror) return targetUrl;

  if (mirror.includes('{url}')) {
    return mirror.replaceAll('{url}', targetUrl);
  }

  if (
    targetUrl.startsWith('https://github.com/') ||
    targetUrl.startsWith('https://objects.githubusercontent.com/') ||
    targetUrl.startsWith('https://raw.githubusercontent.com/') ||
    targetUrl.startsWith('https://release-assets.githubusercontent.com/')
  ) {
    return `${mirror.replace(/\/+$/, '')}/${targetUrl}`;
  }

  return targetUrl;
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

function assertHttpUrl(urlStr: string): URL {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed;
}

async function openSocksSocket(
  parsedTarget: URL,
  parsedProxy: URL,
  timeoutMs: number
): Promise<net.Socket> {
  const proxyType = parsedProxy.protocol === 'socks4:' ? 4 : 5;
  const targetPort = Number(parsedTarget.port || (parsedTarget.protocol === 'https:' ? 443 : 80));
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
    timeout: timeoutMs,
  });
  return socket;
}

function openHttpConnectTunnel(
  parsedTarget: URL,
  parsedProxy: URL,
  timeoutMs: number
): Promise<net.Socket> {
  const targetPort = Number(parsedTarget.port || (parsedTarget.protocol === 'https:' ? 443 : 80));
  const headers: Record<string, string> = {
    Host: `${parsedTarget.hostname}:${targetPort}`,
  };
  if (parsedProxy.username || parsedProxy.password) {
    const creds = `${decodeURIComponent(parsedProxy.username)}:${decodeURIComponent(parsedProxy.password)}`;
    headers['Proxy-Authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
  }

  const transport = parsedProxy.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request({
      host: parsedProxy.hostname,
      port: Number(parsedProxy.port || (parsedProxy.protocol === 'https:' ? 443 : 8080)),
      method: 'CONNECT',
      path: `${parsedTarget.hostname}:${targetPort}`,
      headers,
      timeout: timeoutMs,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        resolve(socket);
      } else {
        socket.destroy();
        reject(new Error(`HTTP proxy CONNECT failed (${res.statusCode})`));
      }
    });
    req.on('timeout', () => {
      req.destroy(new Error('HTTP proxy CONNECT timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function openRawResponse(
  urlStr: string,
  options: HttpRequestOptions
): Promise<{ status: number; headers: http.IncomingHttpHeaders; res: http.IncomingMessage; cleanup: () => void }> {
  const parsedTarget = assertHttpUrl(urlStr);
  const timeoutMs = options.timeoutMs ?? 20_000;
  const proxy = options.proxy?.trim();
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    ...options.headers,
  };

  if (options.signal?.aborted) {
    throw new DOMException('The operation was aborted', 'AbortError');
  }

  let tunneledSocket: net.Socket | undefined;
  let proxyViaHttpPlain = false;
  let parsedProxy: URL | undefined;

  if (proxy) {
    parsedProxy = new URL(proxy);
    if (
      parsedProxy.protocol === 'socks:' ||
      parsedProxy.protocol === 'socks5:' ||
      parsedProxy.protocol === 'socks4:' ||
      parsedProxy.protocol === 'socks5h:' ||
      parsedProxy.protocol === 'socks4a:'
    ) {
      tunneledSocket = await openSocksSocket(parsedTarget, parsedProxy, timeoutMs);
    } else if (parsedProxy.protocol === 'http:' || parsedProxy.protocol === 'https:') {
      if (parsedTarget.protocol === 'https:') {
        tunneledSocket = await openHttpConnectTunnel(parsedTarget, parsedProxy, timeoutMs);
      } else {
        proxyViaHttpPlain = true;
      }
    } else {
      throw new Error(`Unsupported proxy protocol: ${parsedProxy.protocol}`);
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeReq: http.ClientRequest;

    const onAbort = () => {
      const abortErr = new DOMException('The operation was aborted', 'AbortError');
      if (activeReq) activeReq.destroy(abortErr);
      if (tunneledSocket && !tunneledSocket.destroyed) tunneledSocket.destroy(abortErr);
      if (!settled) {
        settled = true;
        reject(abortErr);
      }
    };

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    const onResponse = (res: http.IncomingMessage) => {
      if (settled) return;
      settled = true;
      resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        res,
        cleanup,
      });
    };

    if (proxyViaHttpPlain && parsedProxy) {
      const proxyHeaders: Record<string, string> = {
        ...headers,
        Host: parsedTarget.host,
      };
      if (parsedProxy.username || parsedProxy.password) {
        const creds = `${decodeURIComponent(parsedProxy.username)}:${decodeURIComponent(parsedProxy.password)}`;
        proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
      }
      const proxyTransport = parsedProxy.protocol === 'https:' ? https : http;
      activeReq = proxyTransport.request(
        {
          hostname: parsedProxy.hostname,
          port: Number(parsedProxy.port || (parsedProxy.protocol === 'https:' ? 443 : 8080)),
          method: 'GET',
          path: parsedTarget.toString(),
          headers: proxyHeaders,
          timeout: timeoutMs,
        },
        onResponse
      );
    } else if (tunneledSocket) {
      const transport = parsedTarget.protocol === 'https:' ? https : http;
      activeReq = transport.request(
        {
          hostname: parsedTarget.hostname,
          port: Number(parsedTarget.port || (parsedTarget.protocol === 'https:' ? 443 : 80)),
          path: `${parsedTarget.pathname}${parsedTarget.search}`,
          method: 'GET',
          headers,
          agent: false,
          timeout: timeoutMs,
          createConnection: () => tunneledSocket!,
        },
        onResponse
      );
    } else {
      const transport = parsedTarget.protocol === 'https:' ? https : http;
      activeReq = transport.request(
        {
          hostname: parsedTarget.hostname,
          port: Number(parsedTarget.port || (parsedTarget.protocol === 'https:' ? 443 : 80)),
          path: `${parsedTarget.pathname}${parsedTarget.search}`,
          method: 'GET',
          headers,
          timeout: timeoutMs,
        },
        onResponse
      );
    }

    activeReq.on('timeout', () => {
      activeReq.destroy(new Error(`Request timed out (${timeoutMs} ms)`));
    });
    activeReq.on('error', (err) => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    activeReq.end();
  });
}

async function openWithRedirects(
  urlStr: string,
  options: HttpRequestOptions
): Promise<{ status: number; headers: http.IncomingHttpHeaders; res: http.IncomingMessage; cleanup: () => void; finalUrl: string }> {
  let currentUrl = urlStr;
  for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
    const opened = await openRawResponse(currentUrl, options);
    const isRedirect =
      opened.status === 301 ||
      opened.status === 302 ||
      opened.status === 303 ||
      opened.status === 307 ||
      opened.status === 308;

    const location = opened.headers.location;
    if (isRedirect && location) {
      opened.res.resume();
      opened.cleanup();
      currentUrl = assertHttpUrl(new URL(location, currentUrl).toString()).toString();
      continue;
    }

    return { ...opened, finalUrl: currentUrl };
  }

  throw new Error(`Too many redirects (>${MAX_REDIRECTS}) while fetching ${urlStr}`);
}

export async function fetchTextWithProxy(
  urlStr: string,
  options: HttpRequestOptions = {}
): Promise<{ status: number; text: string }> {
  const { status, res, cleanup } = await openWithRedirects(urlStr, options);
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of res) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return { status, text: Buffer.concat(chunks).toString('utf8') };
  } finally {
    cleanup();
  }
}

export async function downloadFileWithProxy(
  urlStr: string,
  destPath: string,
  options: HttpRequestOptions & { onProgress?: (p: DownloadProgress) => void } = {}
): Promise<{ totalBytes: number; sha256: string }> {
  const { status, headers, res, cleanup } = await openWithRedirects(urlStr, {
    ...options,
    timeoutMs: options.timeoutMs ?? 60_000,
  });

  if (status < 200 || status >= 300) {
    res.resume();
    cleanup();
    throw new Error(`Download failed with HTTP ${status}`);
  }

  const totalHeader = Number(headers['content-length'] || 0);
  const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;

  let downloadedBytes = 0;
  const startedAt = Date.now();
  let lastEmitAt = 0;
  const hash = crypto.createHash('sha256');
  const fileStream = fs.createWriteStream(destPath, { mode: 0o600 });

  const emitProgress = (force = false) => {
    if (!options.onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmitAt < 180) return;
    lastEmitAt = now;
    const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
    const bytesPerSecond = Math.round(downloadedBytes / elapsedSec);
    const percent =
      totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
    options.onProgress({
      downloadedBytes,
      totalBytes,
      percent,
      bytesPerSecond,
    });
  };

  res.on('data', (chunk: Buffer | string) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    downloadedBytes += buf.length;
    hash.update(buf);
    emitProgress(false);
  });

  const onAbort = () => {
    res.destroy(new DOMException('The operation was aborted', 'AbortError'));
    fileStream.destroy();
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    await pipeline(res, fileStream);
    emitProgress(true);
    return {
      totalBytes: downloadedBytes,
      sha256: hash.digest('hex').toLowerCase(),
    };
  } catch (err) {
    try {
      if (fs.existsSync(destPath)) {
        fs.unlinkSync(destPath);
      }
    } catch {
      // ignore cleanup errors
    }
    throw err;
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    cleanup();
  }
}
