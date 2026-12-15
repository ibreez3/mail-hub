#!/usr/bin/env node
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadUiHtml } from './mcp.js';
import { dispatchToolCall } from './tools/handlers.js';

export interface LocalUiServer {
  url: string;
  port: number;
  host: string;
  token: string;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Error('Expected JSON object body.'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function startLocalUiServer(options: {
  port?: number;
  host?: string;
  htmlPath?: string;
} = {}): Promise<LocalUiServer> {
  const host = options.host || '127.0.0.1';
  const port = options.port ?? 0;
  const token = crypto.randomBytes(32).toString('hex');

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${host}`);

      if (req.method === 'GET' && reqUrl.pathname === '/api/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'GET' && (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html')) {
        const rawHtml = loadUiHtml(options.htmlPath);
        const bootstrapScript = `<script>window.__MAIL_HUB_HTTP__=${JSON.stringify({ token })};</script>`;
        const headCloseIdx = rawHtml.lastIndexOf('</head>');
        const headOpenMatch = /<head[^>]*>/i.exec(rawHtml);
        const html = headOpenMatch
          ? `${rawHtml.slice(0, headOpenMatch.index + headOpenMatch[0].length)}${bootstrapScript}${rawHtml.slice(headOpenMatch.index + headOpenMatch[0].length)}`
          : headCloseIdx >= 0
          ? `${rawHtml.slice(0, headCloseIdx)}${bootstrapScript}${rawHtml.slice(headCloseIdx)}`
          : `${bootstrapScript}${rawHtml}`;

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(html);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname.startsWith('/api/tool/')) {
        const headerToken = req.headers['x-mail-hub-token'];
        if (headerToken !== token) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid session token.' });
          return;
        }
        const toolName = decodeURIComponent(reqUrl.pathname.slice('/api/tool/'.length));
        if (!toolName) {
          sendJson(res, 400, { ok: false, error: 'Missing tool name.' });
          return;
        }
        const args = await readJsonBody(req);
        try {
          const data = await dispatchToolCall(toolName, args);
          sendJson(res, 200, { ok: true, data });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, 400, { ok: false, error: msg });
        }
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { ok: false, error: msg });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const url = `http://${host}:${actualPort}/`;

  return {
    url,
    port: actualPort,
    host,
    token,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isEntrypoint =
  process.argv[1] &&
  (process.argv[1].endsWith('/server.js') || process.argv[1].endsWith('\\server.js'));

if (isEntrypoint) {
  const args = process.argv.slice(2);
  let port = 0;
  let jsonReady = false;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port' && args[i + 1]) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (args[i] === '--json-ready') {
      jsonReady = true;
    }
  }

  startLocalUiServer({ port })
    .then((srv) => {
      if (jsonReady) {
        process.stdout.write(
          JSON.stringify({ url: srv.url, port: srv.port, token: srv.token }) + '\n'
        );
      } else {
        process.stdout.write(`Mail Hub UI server running at ${srv.url}\n`);
      }
      const shutdown = () => {
        srv.close().finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('mail-hub UI server fatal error:', err);
      process.exit(1);
    });
}
