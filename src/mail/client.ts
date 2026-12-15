import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImapFlow, type FetchMessageObject, type ListResponse } from 'imapflow';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { SocksClient } from 'socks';
import { getAccount, listAccounts } from '../config.js';
import { resolveSecretRef, type SecretResolveContext } from '../secrets/index.js';
import {
  getAttachmentContent,
  getBody,
  getFolders,
  getMessageRow,
  getUnifiedCounts,
  queryMessages,
  storeBody,
  updateFlags,
  upsertEnvelopes,
  upsertFolders,
  deleteUids,
} from '../store/repo.js';
import { getSettings } from '../store/settings.js';
import { getSyncStatus, syncAccount } from '../store/sync.js';
import type {
  AccountConfig,
  AccountMailboxOverview,
  AddressInfo,
  AttachmentMeta,
  DraftInput,
  EmailDetail,
  EmailSummary,
  FolderInfo,
  FolderRole,
  MailboxOverview,
  MailboxScope,
  MessageViewResult,
  OutgoingAttachmentInput,
  SearchOptions,
} from '../types.js';
import { exchangeGoogleRefreshToken } from './oauth.js';
import { buildPreviewText, parseMessageSource, safeFilename, type ParsedMessage } from './parse.js';
import { assertPolicy } from './policy.js';

export interface EngineContext {
  interactive?: boolean;
  masterKey?: string;
}

export type ResolvedAuth =
  | { user: string; pass: string }
  | { user: string; accessToken: string };

const MAX_OUTGOING_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_VIEW_HTML_BYTES = 8 * 1024 * 1024;
const ROLE_MAILBOXES = new Set<FolderRole>(['inbox', 'sent', 'drafts', 'junk', 'trash', 'archive']);

export async function resolveAccountAuth(
  account: AccountConfig,
  ctx: EngineContext = {}
): Promise<ResolvedAuth> {
  const user = account.username || account.email;
  const secretCtx: SecretResolveContext = {
    opAccount: account.opAccount,
    interactive: ctx.interactive,
    masterKey: ctx.masterKey,
  };

  if (account.authMode === 'oauth2') {
    if (!account.oauth2) {
      throw new Error(`Account '${account.id}' is configured for oauth2 but lacks oauth2 settings.`);
    }
    const [clientId, clientSecret, refreshToken] = await Promise.all([
      resolveSecretRef(account.oauth2.clientIdRef, secretCtx),
      resolveSecretRef(account.oauth2.clientSecretRef, secretCtx),
      resolveSecretRef(account.oauth2.refreshTokenRef, secretCtx),
    ]);
    const accessToken = await exchangeGoogleRefreshToken({
      cacheKey: `${account.id}:${user}`,
      clientId,
      clientSecret,
      refreshToken,
      tokenUrl: account.oauth2.tokenUrl,
      proxy: account.proxy,
    });
    return { user, accessToken };
  }

  if (!account.secretRef) {
    throw new Error(`Account '${account.id}' has no secretRef configured.`);
  }
  const pass = await resolveSecretRef(account.secretRef, secretCtx);
  return { user, pass };
}

export function createImapClient(account: AccountConfig, auth: ResolvedAuth): ImapFlow {
  const sendId =
    account.imap.sendId ??
    (account.provider === '163' || account.provider === '126' || account.provider === 'yeah');

  const client = new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure,
    auth,
    logger: false,
    proxy: account.proxy,
    connectionTimeout: 20_000,
    greetingTimeout: 16_000,
    socketTimeout: 60_000,
    clientInfo: sendId
      ? {
          name: 'MailHub',
          version: '0.3.0',
          vendor: 'LocalMailHub',
          'support-email': account.email,
        }
      : undefined,
  });

  // Prevent unhandled EventEmitter 'error' crashes on async socket timeouts/resets
  client.on('error', () => {});
  return client;
}

export async function closeImapClient(client: ImapFlow): Promise<void> {
  try {
    if (client.usable) {
      await Promise.race([
        client.logout(),
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
  } catch {
    // Ignore logout errors
  } finally {
    try {
      client.close();
    } catch {
      // Ignore
    }
  }
}

function createSmtpTransport(account: AccountConfig, auth: ResolvedAuth) {
  const transportAuth =
    'accessToken' in auth
      ? { type: 'OAuth2' as const, user: auth.user, accessToken: auth.accessToken }
      : { user: auth.user, pass: auth.pass };

  const transport = nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    auth: transportAuth,
    proxy: account.proxy,
  } as nodemailer.TransportOptions);

  if (account.proxy && account.proxy.startsWith('socks')) {
    transport.set('proxy_socks_module', { SocksClient });
  }

  return transport;
}

export function formatImapError(err: unknown, account: AccountConfig): Error {
  if (!err || typeof err !== 'object') {
    return new Error(String(err));
  }
  const e = err as {
    message?: string;
    responseText?: string;
    serverResponseCode?: string;
    authenticationFailed?: boolean;
  };
  const detail = e.responseText || e.serverResponseCode || '';
  if (e.authenticationFailed && account.provider === 'gmail' && account.authMode === 'oauth2') {
    return new Error(
      `Gmail OAuth2 认证失败 (${detail || e.message || 'AUTHENTICATIONFAILED'})：请确认授权时已勾选 Gmail 权限（https://mail.google.com/），并在「账号密钥」中重新点击一键登录授权。`
    );
  }
  if (detail && e.message && !e.message.includes(detail)) {
    return new Error(`${e.message}: ${detail}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export async function withImap<T>(
  account: AccountConfig,
  ctx: EngineContext,
  fn: (client: ImapFlow) => Promise<T>
): Promise<T> {
  const auth = await resolveAccountAuth(account, ctx);
  const client = createImapClient(account, auth);
  try {
    await client.connect();
    return await fn(client);
  } catch (err) {
    throw formatImapError(err, account);
  } finally {
    await closeImapClient(client);
  }
}

export function normalizeAddresses(list?: Array<{ name?: string; address?: string }>): AddressInfo[] {
  if (!list) return [];
  return list.map((item) => ({
    name: item.name || undefined,
    address: item.address || undefined,
  }));
}

async function findSpecialUseFolder(
  client: ImapFlow,
  specialUse: string,
  fallbacks: string[]
): Promise<string> {
  const folders = await client.list();
  const bySpecialUse = folders.find((f) => f.specialUse === specialUse);
  if (bySpecialUse) {
    return bySpecialUse.path;
  }
  const lowerFallbacks = fallbacks.map((s) => s.toLowerCase());
  const byName = folders.find(
    (f) =>
      lowerFallbacks.includes(f.path.toLowerCase()) ||
      lowerFallbacks.includes(f.name.toLowerCase())
  );
  if (byName) {
    return byName.path;
  }
  throw new Error(
    `Could not locate folder for '${specialUse}'. Available folders: ${folders.map((f) => f.path).join(', ')}`
  );
}

function resolveCachedRoleFolder(accountId: string, roles: FolderRole[]): string | undefined {
  const folders = getFolders(accountId);
  for (const role of roles) {
    const match = folders.find((f) => f.selectable !== false && f.role === role);
    if (match) return match.path;
  }
  return undefined;
}

export async function archiveFolderFor(accountId: string, ctx: EngineContext = {}): Promise<string> {
  const account = getAccount(accountId);
  const cached = resolveCachedRoleFolder(
    accountId,
    account.provider === 'gmail' ? ['all', 'archive'] : ['archive', 'all']
  );
  if (cached) return cached;

  return withImap(account, ctx, async (client) => {
    const list = await client.list();
    upsertFolders(
      accountId,
      list.map((f) => ({
        path: f.path,
        name: f.name,
        delimiter: f.delimiter,
        specialUse: f.specialUse,
        flags: f.flags ? Array.from(f.flags) : [],
      }))
    );
    const refreshed = resolveCachedRoleFolder(
      accountId,
      account.provider === 'gmail' ? ['all', 'archive'] : ['archive', 'all']
    );
    if (refreshed) return refreshed;
    return findSpecialUseFolder(client, account.provider === 'gmail' ? '\\All' : '\\Archive', [
      'Archive',
      '归档',
      '[Gmail]/All Mail',
    ]);
  });
}

export async function junkFolderFor(accountId: string, ctx: EngineContext = {}): Promise<string> {
  const cached = resolveCachedRoleFolder(accountId, ['junk']);
  if (cached) return cached;

  const account = getAccount(accountId);
  return withImap(account, ctx, async (client) => {
    return findSpecialUseFolder(client, '\\Junk', ['Junk', 'Spam', '垃圾邮件', '[Gmail]/Spam']);
  });
}

function buildSearchCriteria(opts: SearchOptions): Record<string, unknown> {
  const criteria: Record<string, unknown> = {};
  if (opts.from) criteria.from = opts.from;
  if (opts.to) criteria.to = opts.to;
  if (opts.subject) criteria.subject = opts.subject;
  if (opts.unseenOnly || opts.mailbox === 'unread') criteria.seen = false;
  if (opts.flaggedOnly || opts.mailbox === 'flagged') criteria.flagged = true;
  if (opts.since) criteria.since = new Date(opts.since);
  if (opts.before) criteria.before = new Date(opts.before);
  if (opts.query) {
    criteria.or = [
      { subject: opts.query },
      { from: opts.query },
      { body: opts.query },
    ];
  }
  if (Object.keys(criteria).length === 0) {
    criteria.all = true;
  }
  return criteria;
}

export async function testAccountConnection(
  accountId: string,
  ctx: EngineContext = {}
): Promise<{
  accountId: string;
  email: string;
  imapOk: boolean;
  smtpOk: boolean;
  folderCount: number;
  inboxMessages?: number;
}> {
  const account = getAccount(accountId);
  const auth = await resolveAccountAuth(account, ctx);

  let folderCount = 0;
  let inboxMessages: number | undefined;
  const imap = createImapClient(account, auth);
  try {
    await imap.connect();
    const folders = await imap.list({ statusQuery: { messages: true, unseen: true } });
    folderCount = folders.length;
    const inbox = folders.find((f) => f.path.toUpperCase() === 'INBOX');
    inboxMessages = inbox?.status?.messages;
  } catch (err) {
    throw formatImapError(err, account);
  } finally {
    await closeImapClient(imap);
  }

  const smtp = createSmtpTransport(account, auth);
  const smtpOk = await smtp.verify();

  return {
    accountId: account.id,
    email: account.email,
    imapOk: true,
    smtpOk: Boolean(smtpOk),
    folderCount,
    inboxMessages,
  };
}

export async function listAccountFolders(
  accountId: string,
  ctx: EngineContext = {}
): Promise<FolderInfo[]> {
  const account = getAccount(accountId);
  assertPolicy(account, 'read');

  const rawFolders = await withImap(account, ctx, async (client) => {
    const folders: ListResponse[] = await client.list({
      statusQuery: {
        messages: true,
        unseen: true,
        uidNext: true,
        uidValidity: true,
        highestModseq: true,
      },
    });
    return folders.map((f) => ({
      path: f.path,
      name: f.name,
      delimiter: f.delimiter || undefined,
      specialUse: f.specialUse || undefined,
      flags: f.flags ? Array.from(f.flags) : [],
      messages: f.status?.messages,
      unseen: f.status?.unseen,
      uidNext: f.status?.uidNext,
      uidValidity: f.status?.uidValidity,
      highestModseq: f.status?.highestModseq,
    }));
  });

  if (getSettings().cache.enabled) {
    return upsertFolders(accountId, rawFolders);
  }
  return rawFolders.map((f) => ({
    path: f.path,
    name: f.name,
    delimiter: f.delimiter,
    specialUse: f.specialUse,
    messages: f.messages,
    unseen: f.unseen,
  }));
}

export function getMailboxOverview(accountId?: string): MailboxOverview {
  const allAccounts = listAccounts();
  const targetAccounts = accountId
    ? allAccounts.filter((a) => a.id === accountId)
    : allAccounts;
  if (accountId && targetAccounts.length === 0) {
    throw new Error(`Account '${accountId}' not found.`);
  }

  const syncMap = new Map(getSyncStatus().map((s) => [s.accountId, s]));
  const accountsOverview: AccountMailboxOverview[] = targetAccounts.map((acc) => ({
    accountId: acc.id,
    label: acc.label,
    email: acc.email,
    provider: acc.provider,
    enabled: acc.enabled,
    folders: getFolders(acc.id),
    sync: syncMap.get(acc.id) || {
      accountId: acc.id,
      state: 'idle',
      lastSyncAt: null,
      lastError: null,
    },
  }));

  const enabledIds = allAccounts.filter((a) => a.enabled).map((a) => a.id);
  const unified = getUnifiedCounts(enabledIds);

  return {
    unified,
    accounts: accountsOverview,
  };
}

function toEmailSummary(
  accountId: string,
  folder: string,
  msg: FetchMessageObject
): EmailSummary {
  const flags = msg.flags ? Array.from(msg.flags) : [];
  const env = msg.envelope;
  return {
    uid: msg.uid,
    accountId,
    folder,
    messageId: env?.messageId || undefined,
    subject: env?.subject || '(无主题)',
    from: normalizeAddresses(env?.from),
    to: normalizeAddresses(env?.to),
    cc: normalizeAddresses(env?.cc),
    date: env?.date ? new Date(env.date).toISOString() : undefined,
    flags,
    seen: flags.includes('\\Seen'),
    flagged: flags.includes('\\Flagged'),
    answered: flags.includes('\\Answered'),
    size: msg.size,
  };
}

export async function searchServerEmails(
  accountId: string,
  options: SearchOptions = {},
  ctx: EngineContext = {}
): Promise<EmailSummary[]> {
  const account = getAccount(accountId);
  assertPolicy(account, 'read');

  const folder = options.folder || 'INBOX';
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);

  const messages = await withImap(account, ctx, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const criteria = buildSearchCriteria(options);
      const uidsResult = await client.search(criteria, { uid: true });
      const uids = Array.isArray(uidsResult) ? uidsResult : [];
      if (uids.length === 0) {
        return [];
      }
      const sortedDesc = [...uids].sort((a, b) => b - a).slice(0, limit);
      const collected: EmailSummary[] = [];

      for await (const msg of client.fetch(
        sortedDesc,
        {
          uid: true,
          envelope: true,
          flags: true,
          size: true,
        },
        { uid: true }
      )) {
        collected.push(toEmailSummary(account.id, folder, msg));
      }

      collected.sort((a, b) => b.uid - a.uid);
      return collected;
    } finally {
      lock.release();
    }
  });

  if (getSettings().cache.enabled && messages.length > 0) {
    upsertEnvelopes(
      accountId,
      folder,
      messages.map((m) => ({
        uid: m.uid,
        messageId: m.messageId,
        subject: m.subject,
        from: m.from,
        to: m.to,
        cc: m.cc,
        date: m.date,
        flags: m.flags,
        size: m.size,
      }))
    );
  }

  return messages;
}

export async function searchAccountEmails(
  accountId: string,
  options: SearchOptions = {},
  ctx: EngineContext = {}
): Promise<EmailSummary[]> {
  return searchServerEmails(accountId, options, ctx);
}

export async function searchAllAccounts(
  options: SearchOptions = {},
  ctx: EngineContext = {}
): Promise<{
  emails: EmailSummary[];
  errors: Array<{ accountId: string; error: string }>;
}> {
  const accounts = listAccounts({ onlyEnabled: true }).filter((a) => a.policy.allowRead);
  const results = await Promise.allSettled(
    accounts.map((acc) => searchServerEmails(acc.id, options, ctx))
  );

  const emails: EmailSummary[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  results.forEach((res, idx) => {
    const accountId = accounts[idx].id;
    if (res.status === 'fulfilled') {
      emails.push(...res.value);
    } else {
      errors.push({
        accountId,
        error: res.reason instanceof Error ? res.reason.message : String(res.reason),
      });
    }
  });

  emails.sort((a, b) => {
    const ta = a.date ? Date.parse(a.date) : 0;
    const tb = b.date ? Date.parse(b.date) : 0;
    return tb - ta;
  });

  const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);
  return {
    emails: emails.slice(0, limit),
    errors,
  };
}

export async function listEmails(
  accountArg: string | undefined,
  options: SearchOptions = {},
  ctx: EngineContext = {}
): Promise<{
  account?: string;
  count: number;
  total: number;
  emails: EmailSummary[];
  errors: Array<{ accountId: string; error: string }>;
  cache: { lastSyncAt: number | null; stale: boolean };
}> {
  const isAll = !accountArg || accountArg.toLowerCase() === 'all';
  const cacheSettings = getSettings().cache;
  const sourceMode = options.source ?? 'auto';
  const errors: Array<{ accountId: string; error: string }> = [];

  const targetAccounts = isAll
    ? listAccounts({ onlyEnabled: true }).filter((a) => a.policy.allowRead)
    : (() => {
        const acc = getAccount(accountArg!);
        assertPolicy(acc, 'read');
        return [acc];
      })();

  if (sourceMode === 'server' || !cacheSettings.enabled) {
    if (isAll) {
      const res = await searchAllAccounts(options, ctx);
      return {
        count: res.emails.length,
        total: res.emails.length,
        emails: res.emails,
        errors: res.errors,
        cache: { lastSyncAt: null, stale: false },
      };
    }
    const single = await searchServerEmails(accountArg!, options, ctx);
    return {
      account: accountArg,
      count: single.length,
      total: single.length,
      emails: single,
      errors: [],
      cache: { lastSyncAt: null, stale: false },
    };
  }

  let mailbox: MailboxScope | undefined = options.mailbox;
  let folderPath = options.folder;
  if (!mailbox && !folderPath) {
    if (isAll) {
      mailbox = 'inbox';
    } else {
      folderPath = 'INBOX';
    }
  }

  const now = Date.now();
  const staleMs = cacheSettings.staleAfterSeconds * 1000;
  const syncMap = new Map(getSyncStatus().map((s) => [s.accountId, s]));

  if (sourceMode === 'auto') {
    await Promise.all(
      targetAccounts.map(async (acc) => {
        const folders = getFolders(acc.id);
        let targetLastSync: number | null = syncMap.get(acc.id)?.lastSyncAt ?? null;
        let syncFolders: string[] | undefined;

        if (folderPath) {
          const fMeta = folders.find((f) => f.path === folderPath);
          targetLastSync = fMeta?.lastSyncAt ?? null;
          syncFolders = [folderPath];
        } else if (mailbox && ROLE_MAILBOXES.has(mailbox as FolderRole)) {
          const roleMatch = folders.find(
            (f) => f.selectable !== false && f.role === (mailbox as FolderRole)
          );
          if (roleMatch) {
            targetLastSync = roleMatch.lastSyncAt ?? null;
            syncFolders = [roleMatch.path];
          }
        }

        const isStale = !targetLastSync || now - targetLastSync > staleMs;
        if (isStale) {
          try {
            await syncAccount(acc.id, { folders: syncFolders });
          } catch (err) {
            errors.push({
              accountId: acc.id,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      })
    );
  }

  const role = mailbox && ROLE_MAILBOXES.has(mailbox as FolderRole) ? (mailbox as FolderRole) : undefined;
  const smart =
    mailbox === 'today' || mailbox === 'unread' || mailbox === 'flagged' ? mailbox : undefined;

  const queryRes = queryMessages({
    accounts: isAll ? targetAccounts.map((a) => a.id) : [targetAccounts[0].id],
    folder: mailbox ? undefined : folderPath,
    role,
    smart,
    unseenOnly: options.unseenOnly,
    flaggedOnly: options.flaggedOnly,
    hasAttachments: options.hasAttachments,
    query: options.query,
    from: options.from,
    to: options.to,
    subject: options.subject,
    since: options.since,
    before: options.before,
    limit: options.limit ?? 50,
    offset: options.offset ?? 0,
  });

  const latestSyncs = getSyncStatus()
    .filter((s) => targetAccounts.some((a) => a.id === s.accountId))
    .map((s) => s.lastSyncAt)
    .filter((t): t is number => typeof t === 'number');
  const lastSyncAt = latestSyncs.length > 0 ? Math.max(...latestSyncs) : null;
  const stale = !lastSyncAt || Date.now() - lastSyncAt > staleMs;

  return {
    ...(isAll ? {} : { account: targetAccounts[0].id }),
    count: queryRes.rows.length,
    total: queryRes.total,
    emails: queryRes.rows,
    errors,
    cache: { lastSyncAt, stale },
  };
}

async function fetchAndParseFromImap(
  account: AccountConfig,
  folder: string,
  uid: number,
  ctx: EngineContext
): Promise<{
  uid: number;
  flags: string[];
  size?: number;
  parsed: ParsedMessage;
}> {
  return withImap(account, ctx, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const msg = await client.fetchOne(
        String(uid),
        { uid: true, flags: true, size: true, source: true, envelope: true },
        { uid: true }
      );
      if (!msg || !msg.source) {
        throw new Error(`Email UID ${uid} not found in '${folder}' for account '${account.id}'.`);
      }
      const parsed = await parseMessageSource(msg.source);
      const flags = msg.flags ? Array.from(msg.flags) : [];
      return {
        uid: msg.uid,
        flags,
        size: msg.size,
        parsed,
      };
    } finally {
      lock.release();
    }
  });
}

async function ensureMessageAndBody(
  accountId: string,
  folder: string,
  uid: number,
  ctx: EngineContext = {},
  forceRefetch = false
): Promise<{
  rowid?: number;
  summary: EmailSummary;
  textBody: string;
  htmlBody?: string;
  headers: ParsedMessage['headers'];
  attachments: AttachmentMeta[];
  fromCache: boolean;
  liveParsed?: ParsedMessage;
}> {
  const account = getAccount(accountId);
  assertPolicy(account, 'read');
  const cacheSettings = getSettings().cache;

  const existingRow = cacheSettings.enabled ? getMessageRow(accountId, folder, uid) : null;
  if (!forceRefetch && existingRow) {
    const cachedBody = getBody(existingRow.rowid);
    if (cachedBody) {
      return {
        rowid: existingRow.rowid,
        summary: existingRow.summary,
        textBody: cachedBody.textBody,
        htmlBody: cachedBody.htmlBody,
        headers: cachedBody.headers,
        attachments: cachedBody.attachments,
        fromCache: true,
      };
    }
  }

  const fetched = await fetchAndParseFromImap(account, folder, uid, ctx);
  const { parsed, flags, size } = fetched;
  const nonInlineCount = parsed.attachments.filter((a) => !a.inline).length;
  const summary: EmailSummary = {
    uid: fetched.uid,
    accountId: account.id,
    folder,
    messageId: parsed.headers.messageId,
    subject: parsed.headers.subject,
    from: parsed.headers.from,
    to: parsed.headers.to,
    cc: parsed.headers.cc,
    date: parsed.headers.date,
    flags,
    seen: flags.includes('\\Seen'),
    flagged: flags.includes('\\Flagged'),
    answered: flags.includes('\\Answered'),
    hasAttachments: nonInlineCount > 0 || parsed.attachments.length > 0,
    preview: parsed.preview,
    size,
  };

  let rowid = existingRow?.rowid;
  if (cacheSettings.enabled) {
    const map = upsertEnvelopes(accountId, folder, [
      {
        uid: summary.uid,
        messageId: summary.messageId,
        subject: summary.subject,
        from: summary.from,
        to: summary.to,
        cc: summary.cc,
        date: summary.date,
        flags: summary.flags,
        size: summary.size,
        hasAttachments: summary.hasAttachments,
        preview: parsed.preview,
      },
    ]);
    rowid = map.get(summary.uid) ?? getMessageRow(accountId, folder, uid)?.rowid;
    if (rowid) {
      storeBody(rowid, parsed, cacheSettings);
    }
  }

  return {
    rowid,
    summary,
    textBody: parsed.text,
    htmlBody: parsed.html,
    headers: parsed.headers,
    attachments: parsed.attachments.map(({ content: _c, ...meta }) => meta),
    fromCache: false,
    liveParsed: parsed,
  };
}

export async function readAccountEmail(
  accountId: string,
  uid: number,
  options: { folder?: string; maxBodyChars?: number; format?: 'text' | 'html' | 'both' } = {},
  ctx: EngineContext = {}
): Promise<EmailDetail> {
  const folder = options.folder || 'INBOX';
  const maxBodyChars = options.maxBodyChars ?? 20_000;
  const format = options.format ?? 'text';

  const loaded = await ensureMessageAndBody(accountId, folder, uid, ctx);
  let textBody = loaded.textBody || '';
  let truncated = false;
  if (format !== 'html' && textBody.length > maxBodyChars) {
    textBody = textBody.slice(0, maxBodyChars) + '\n\n...[truncated]';
    truncated = true;
  }

  const includeHtml = format === 'html' || format === 'both';

  return {
    ...loaded.summary,
    cc: loaded.headers.cc || loaded.summary.cc || [],
    replyTo: loaded.headers.replyTo || [],
    inReplyTo: loaded.headers.inReplyTo,
    references: loaded.headers.references,
    textBody: format === 'html' && loaded.htmlBody ? '' : textBody,
    ...(includeHtml && loaded.htmlBody ? { htmlBody: loaded.htmlBody } : {}),
    htmlBodyIncluded: Boolean(loaded.htmlBody),
    truncated,
    attachments: loaded.attachments,
    fromCache: loaded.fromCache,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function getMessageView(
  accountId: string,
  folder: string,
  uid: number,
  ctx: EngineContext = {}
): Promise<MessageViewResult> {
  const cacheSettings = getSettings().cache;
  let loaded = await ensureMessageAndBody(accountId, folder, uid, ctx, false);

  let html = loaded.htmlBody;
  if (html && loaded.attachments.length > 0) {
    const cidAttachments = loaded.attachments.filter((a) => a.contentId);
    const missingInline = cidAttachments.some((att) => {
      if (!loaded.liveParsed && loaded.rowid) {
        const hasBlob = getAttachmentContent(loaded.rowid, att.index);
        if (!hasBlob && att.size <= cacheSettings.maxInlineImageBytes) {
          return new RegExp(`cid:${escapeRegExp(att.contentId!)}`, 'i').test(html!);
        }
      }
      return false;
    });

    if (missingInline) {
      loaded = await ensureMessageAndBody(accountId, folder, uid, ctx, true);
      html = loaded.htmlBody;
    }

    if (html) {
      let totalBytes = Buffer.byteLength(html, 'utf8');
      for (const att of cidAttachments) {
        if (!att.contentId) continue;
        const cidPattern = new RegExp(`cid:${escapeRegExp(att.contentId)}`, 'gi');
        if (!cidPattern.test(html)) continue;

        let buf: Buffer | null = null;
        if (loaded.liveParsed) {
          buf = loaded.liveParsed.attachments.find((a) => a.index === att.index)?.content ?? null;
        } else if (loaded.rowid) {
          buf = getAttachmentContent(loaded.rowid, att.index)?.content ?? null;
        }
        if (!buf || buf.length > cacheSettings.maxInlineImageBytes) continue;

        const dataUri = `data:${att.contentType};base64,${buf.toString('base64')}`;
        if (totalBytes + dataUri.length > MAX_VIEW_HTML_BYTES) continue;

        html = html.replace(new RegExp(`cid:${escapeRegExp(att.contentId)}`, 'gi'), () => dataUri);
        totalBytes += dataUri.length;
      }
    }
  }

  let textBody = loaded.textBody || '';
  let truncated = false;
  if (textBody.length > 2_000_000) {
    textBody = textBody.slice(0, 2_000_000) + '\n\n...[truncated]';
    truncated = true;
  }

  const detail: EmailDetail = {
    ...loaded.summary,
    cc: loaded.headers.cc || loaded.summary.cc || [],
    replyTo: loaded.headers.replyTo || [],
    inReplyTo: loaded.headers.inReplyTo,
    references: loaded.headers.references,
    textBody,
    htmlBodyIncluded: Boolean(html),
    truncated,
    attachments: loaded.attachments,
    fromCache: loaded.fromCache,
  };

  return {
    detail,
    ...(html ? { html } : {}),
  };
}

export async function getAttachmentData(
  accountId: string,
  folder: string,
  uid: number,
  index: number,
  ctx: EngineContext = {}
): Promise<{
  filename: string;
  contentType: string;
  size: number;
  content: Buffer;
}> {
  const account = getAccount(accountId);
  assertPolicy(account, 'read');
  const cacheSettings = getSettings().cache;

  if (cacheSettings.enabled) {
    const row = getMessageRow(accountId, folder, uid);
    if (row) {
      const cached = getAttachmentContent(row.rowid, index);
      if (cached) {
        return {
          filename: safeFilename(cached.meta.filename, index),
          contentType: cached.meta.contentType,
          size: cached.content.length,
          content: cached.content,
        };
      }
    }
  }

  const loaded = await ensureMessageAndBody(accountId, folder, uid, ctx, true);
  const att = loaded.liveParsed?.attachments.find((a) => a.index === index);
  if (!att) {
    throw new Error(`Attachment index ${index} not found on UID ${uid} (${accountId}/${folder}).`);
  }

  return {
    filename: safeFilename(att.filename, index),
    contentType: att.contentType,
    size: att.content.length,
    content: att.content,
  };
}

function dedupeFilePath(dir: string, filename: string): string {
  const ext = path.extname(filename);
  const base = ext ? filename.slice(0, -ext.length) : filename;
  let candidate = path.join(dir, filename);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

export async function saveAttachment(
  accountId: string,
  folder: string,
  uid: number,
  index: number,
  saveDir?: string,
  ctx: EngineContext = {}
): Promise<{
  path: string;
  filename: string;
  contentType: string;
  size: number;
}> {
  const homeDir = path.resolve(os.homedir());
  const defaultDir = path.join(homeDir, 'Downloads', 'Mail Hub');
  const resolvedDir = saveDir?.trim() ? path.resolve(saveDir.trim()) : defaultDir;

  const rel = path.relative(homeDir, resolvedDir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Attachment saveDir must be inside your home directory (${homeDir}).`);
  }

  const data = await getAttachmentData(accountId, folder, uid, index, ctx);
  fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o755 });
  const targetPath = dedupeFilePath(resolvedDir, data.filename);
  fs.writeFileSync(targetPath, data.content, { mode: 0o644 });

  return {
    path: targetPath,
    filename: path.basename(targetPath),
    contentType: data.contentType,
    size: data.size,
  };
}

async function resolveOutgoingAttachments(
  input: DraftInput,
  ctx: EngineContext
): Promise<Array<{ filename: string; content: Buffer; contentType?: string }>> {
  const out: Array<{ filename: string; content: Buffer; contentType?: string }> = [];
  let totalBytes = 0;

  const addItem = (filename: string, content: Buffer, contentType?: string) => {
    totalBytes += content.length;
    if (totalBytes > MAX_OUTGOING_ATTACHMENT_BYTES) {
      throw new Error('Total attachment size exceeds the 25 MB limit.');
    }
    out.push({ filename, content, contentType });
  };

  if (input.forwardFrom) {
    const srcAcc = getAccount(input.forwardFrom.account);
    assertPolicy(srcAcc, 'read');
    if (input.forwardFrom.includeAttachments !== false) {
      const folder = input.forwardFrom.folder || 'INBOX';
      const loaded = await ensureMessageAndBody(
        input.forwardFrom.account,
        folder,
        input.forwardFrom.uid,
        ctx,
        false
      );
      const nonInline = loaded.attachments.filter((a) => !a.inline);
      if (nonInline.length > 0) {
        const hasAllCached = nonInline.every(
          (a) => loaded.rowid && getAttachmentContent(loaded.rowid, a.index)
        );
        const live = hasAllCached
          ? loaded.liveParsed
          : (await ensureMessageAndBody(input.forwardFrom.account, folder, input.forwardFrom.uid, ctx, true))
              .liveParsed;

        for (const meta of nonInline) {
          const buf =
            live?.attachments.find((a) => a.index === meta.index)?.content ??
            (loaded.rowid ? getAttachmentContent(loaded.rowid, meta.index)?.content : undefined);
          if (buf) {
            addItem(safeFilename(meta.filename, meta.index), buf, meta.contentType);
          }
        }
      }
    }
  }

  for (let i = 0; i < (input.attachments || []).length; i += 1) {
    const item: OutgoingAttachmentInput = input.attachments![i];
    if (item.path) {
      const resolved = path.resolve(item.path);
      const st = fs.statSync(resolved);
      if (!st.isFile()) {
        throw new Error(`Attachment path is not a regular file: ${resolved}`);
      }
      const content = fs.readFileSync(resolved);
      addItem(
        safeFilename(item.filename || path.basename(resolved), i),
        content,
        item.contentType
      );
    } else if (item.contentBase64) {
      const content = Buffer.from(item.contentBase64, 'base64');
      addItem(safeFilename(item.filename, i), content, item.contentType);
    }
  }

  return out;
}

export async function createAccountDraft(
  accountId: string,
  input: DraftInput,
  ctx: EngineContext = {}
): Promise<{ accountId: string; folder: string; uid?: number }> {
  const account = getAccount(accountId);
  assertPolicy(account, 'draft');
  const attachments = await resolveOutgoingAttachments(input, ctx);

  const composer = new MailComposer({
    from: account.label ? `"${account.label}" <${account.email}>` : account.email,
    to: input.to,
    cc: input.cc,
    bcc: input.bcc,
    subject: input.subject,
    text: input.text,
    html: input.html,
    inReplyTo: input.inReplyTo,
    references: input.references,
    attachments,
  });

  const rawMessage = await composer.compile().build();

  return withImap(account, ctx, async (client) => {
    const draftsFolder = await findSpecialUseFolder(client, '\\Drafts', [
      'Drafts',
      '[Gmail]/Drafts',
      '草稿箱',
    ]);
    const appendRes = await client.append(draftsFolder, rawMessage, ['\\Draft']);
    return {
      accountId: account.id,
      folder: draftsFolder,
      uid: appendRes && typeof appendRes === 'object' && 'uid' in appendRes ? Number(appendRes.uid) : undefined,
    };
  });
}

export async function sendAccountEmail(
  accountId: string,
  input: DraftInput,
  ctx: EngineContext = {}
): Promise<{
  accountId: string;
  messageId: string;
  accepted: string[];
  rejected: string[];
}> {
  const account = getAccount(accountId);
  assertPolicy(account, 'send');
  const attachments = await resolveOutgoingAttachments(input, ctx);

  const auth = await resolveAccountAuth(account, ctx);
  const transport = createSmtpTransport(account, auth);

  const info = await transport.sendMail({
    from: account.label ? `"${account.label}" <${account.email}>` : account.email,
    to: input.to,
    cc: input.cc,
    bcc: input.bcc,
    subject: input.subject,
    text: input.text,
    html: input.html,
    inReplyTo: input.inReplyTo,
    references: input.references,
    attachments,
  });

  return {
    accountId: account.id,
    messageId: info.messageId,
    accepted: (info.accepted || []).map(String),
    rejected: (info.rejected || []).map(String),
  };
}

export async function markAccountEmail(
  accountId: string,
  uid: number,
  options: { folder?: string; seen?: boolean; flagged?: boolean },
  ctx: EngineContext = {}
): Promise<{ accountId: string; folder: string; uid: number; updated: boolean }> {
  const account = getAccount(accountId);
  assertPolicy(account, 'markRead');

  const folder = options.folder || 'INBOX';
  const res = await withImap(account, ctx, async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const addFlags: string[] = [];
      const removeFlags: string[] = [];

      if (options.seen === true) addFlags.push('\\Seen');
      if (options.seen === false) removeFlags.push('\\Seen');
      if (options.flagged === true) addFlags.push('\\Flagged');
      if (options.flagged === false) removeFlags.push('\\Flagged');

      if (addFlags.length > 0) {
        await client.messageFlagsAdd(String(uid), addFlags, { uid: true });
      }
      if (removeFlags.length > 0) {
        await client.messageFlagsRemove(String(uid), removeFlags, { uid: true });
      }
      return {
        accountId: account.id,
        folder,
        uid,
        updated: addFlags.length > 0 || removeFlags.length > 0,
      };
    } finally {
      lock.release();
    }
  });

  if (getSettings().cache.enabled && res.updated) {
    updateFlags(accountId, folder, [
      { uid, seen: options.seen, flagged: options.flagged },
    ]);
  }

  return res;
}

export async function moveAccountEmail(
  accountId: string,
  uid: number,
  fromFolder: string,
  toFolder: string,
  ctx: EngineContext = {}
): Promise<{ accountId: string; fromFolder: string; toFolder: string; uid: number }> {
  const account = getAccount(accountId);
  assertPolicy(account, 'move');

  const res = await withImap(account, ctx, async (client) => {
    const lock = await client.getMailboxLock(fromFolder);
    try {
      await client.messageMove(String(uid), toFolder, { uid: true });
      return {
        accountId: account.id,
        fromFolder,
        toFolder,
        uid,
      };
    } finally {
      lock.release();
    }
  });

  if (getSettings().cache.enabled) {
    deleteUids(accountId, fromFolder, [uid]);
  }

  return res;
}

export async function deleteAccountEmail(
  accountId: string,
  uid: number,
  options: { folder?: string; permanent?: boolean } = {},
  ctx: EngineContext = {}
): Promise<{ accountId: string; folder: string; uid: number; permanent: boolean; trashFolder?: string }> {
  const account = getAccount(accountId);
  assertPolicy(account, 'delete');

  const folder = options.folder || 'INBOX';
  const permanent = Boolean(options.permanent);

  const res = await withImap(account, ctx, async (client) => {
    if (!permanent) {
      const trashFolder = await findSpecialUseFolder(client, '\\Trash', [
        'Trash',
        'Deleted Messages',
        '[Gmail]/Trash',
        '已删除',
      ]);
      const lock = await client.getMailboxLock(folder);
      try {
        await client.messageMove(String(uid), trashFolder, { uid: true });
        return { accountId: account.id, folder, uid, permanent: false, trashFolder };
      } finally {
        lock.release();
      }
    }

    const lock = await client.getMailboxLock(folder);
    try {
      await client.messageDelete(String(uid), { uid: true });
      return { accountId: account.id, folder, uid, permanent: true };
    } finally {
      lock.release();
    }
  });

  if (getSettings().cache.enabled) {
    deleteUids(accountId, folder, [uid]);
  }

  return res;
}

export { buildPreviewText };
