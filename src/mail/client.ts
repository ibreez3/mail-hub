import { ImapFlow, type FetchMessageObject, type ListResponse } from 'imapflow';
import { simpleParser, type AddressObject, type EmailAddress } from 'mailparser';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { SocksClient } from 'socks';
import { getAccount, listAccounts } from '../config.js';
import { resolveSecretRef, type SecretResolveContext } from '../secrets/index.js';
import type {
  AccountConfig,
  AddressInfo,
  AttachmentMeta,
  DraftInput,
  EmailDetail,
  EmailSummary,
  FolderInfo,
  SearchOptions,
} from '../types.js';
import { exchangeGoogleRefreshToken } from './oauth.js';
import { assertPolicy } from './policy.js';

export interface EngineContext {
  interactive?: boolean;
  masterKey?: string;
}

type ResolvedAuth =
  | { user: string; pass: string }
  | { user: string; accessToken: string };

async function resolveAccountAuth(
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

function createImapClient(account: AccountConfig, auth: ResolvedAuth): ImapFlow {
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
          version: '0.1.0',
          vendor: 'LocalMailHub',
          'support-email': account.email,
        }
      : undefined,
  });

  // Prevent unhandled EventEmitter 'error' crashes on async socket timeouts/resets
  client.on('error', () => {});
  return client;
}

async function closeImapClient(client: ImapFlow): Promise<void> {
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

function formatImapError(err: unknown, account: AccountConfig): Error {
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

async function withImap<T>(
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

function normalizeAddresses(list?: Array<{ name?: string; address?: string }>): AddressInfo[] {
  if (!list) return [];
  return list.map((item) => ({
    name: item.name || undefined,
    address: item.address || undefined,
  }));
}

function flattenMailparserAddress(
  obj?: AddressObject | AddressObject[]
): AddressInfo[] {
  if (!obj) return [];
  const arr = Array.isArray(obj) ? obj : [obj];
  const out: AddressInfo[] = [];
  for (const item of arr) {
    if (Array.isArray(item.value)) {
      for (const addr of item.value as EmailAddress[]) {
        out.push({
          name: addr.name || undefined,
          address: addr.address || undefined,
        });
      }
    }
  }
  return out;
}

function stripHtmlBasic(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

function buildSearchCriteria(opts: SearchOptions): Record<string, unknown> {
  const criteria: Record<string, unknown> = {};
  if (opts.from) criteria.from = opts.from;
  if (opts.to) criteria.to = opts.to;
  if (opts.subject) criteria.subject = opts.subject;
  if (opts.unseenOnly) criteria.seen = false;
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

  return withImap(account, ctx, async (client) => {
    const folders: ListResponse[] = await client.list({
      statusQuery: { messages: true, unseen: true },
    });
    return folders.map((f) => ({
      path: f.path,
      name: f.name,
      specialUse: f.specialUse || undefined,
      messages: f.status?.messages,
      unseen: f.status?.unseen,
    }));
  });
}

export async function searchAccountEmails(
  accountId: string,
  options: SearchOptions = {},
  ctx: EngineContext = {}
): Promise<EmailSummary[]> {
  const account = getAccount(accountId);
  assertPolicy(account, 'read');

  const folder = options.folder || 'INBOX';
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);

  return withImap(account, ctx, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const criteria = buildSearchCriteria(options);
      const uidsResult = await client.search(criteria, { uid: true });
      const uids = Array.isArray(uidsResult) ? uidsResult : [];
      if (uids.length === 0) {
        return [];
      }
      const sortedDesc = [...uids].sort((a, b) => b - a).slice(0, limit);
      const messages: EmailSummary[] = [];

      for await (const msg of client.fetch(sortedDesc, {
        uid: true,
        envelope: true,
        flags: true,
        size: true,
      }, { uid: true })) {
        messages.push(toEmailSummary(account.id, folder, msg));
      }

      messages.sort((a, b) => b.uid - a.uid);
      return messages;
    } finally {
      lock.release();
    }
  });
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
    date: env?.date ? new Date(env.date).toISOString() : undefined,
    flags,
    seen: flags.includes('\\Seen'),
    flagged: flags.includes('\\Flagged'),
    size: msg.size,
  };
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
    accounts.map((acc) => searchAccountEmails(acc.id, options, ctx))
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

  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  return {
    emails: emails.slice(0, limit),
    errors,
  };
}

export async function readAccountEmail(
  accountId: string,
  uid: number,
  options: { folder?: string; maxBodyChars?: number } = {},
  ctx: EngineContext = {}
): Promise<EmailDetail> {
  const account = getAccount(accountId);
  assertPolicy(account, 'read');

  const folder = options.folder || 'INBOX';
  const maxBodyChars = options.maxBodyChars ?? 20_000;

  return withImap(account, ctx, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const msg = await client.fetchOne(
        String(uid),
        { uid: true, flags: true, size: true, source: true, envelope: true },
        { uid: true }
      );
      if (!msg || !msg.source) {
        throw new Error(`Email UID ${uid} not found in '${folder}' for account '${accountId}'.`);
      }

      const parsed = await simpleParser(msg.source);
      const flags = msg.flags ? Array.from(msg.flags) : [];

      let body = parsed.text?.trim() || '';
      let htmlBodyIncluded = false;
      if (!body && typeof parsed.html === 'string' && parsed.html.trim()) {
        body = stripHtmlBasic(parsed.html);
        htmlBodyIncluded = true;
      }

      let truncated = false;
      if (body.length > maxBodyChars) {
        body = body.slice(0, maxBodyChars) + '\n\n...[truncated]';
        truncated = true;
      }

      const attachments: AttachmentMeta[] = (parsed.attachments || []).map((att, idx) => ({
        index: idx,
        filename: att.filename || undefined,
        contentType: att.contentType,
        size: att.size,
        contentDisposition: att.contentDisposition || undefined,
      }));

      const refs = Array.isArray(parsed.references)
        ? parsed.references
        : parsed.references
        ? [parsed.references]
        : undefined;

      return {
        uid: msg.uid,
        accountId: account.id,
        folder,
        messageId: parsed.messageId || msg.envelope?.messageId || undefined,
        subject: parsed.subject || msg.envelope?.subject || '(无主题)',
        from: flattenMailparserAddress(parsed.from),
        to: flattenMailparserAddress(parsed.to),
        cc: flattenMailparserAddress(parsed.cc),
        replyTo: flattenMailparserAddress(parsed.replyTo),
        date: parsed.date ? parsed.date.toISOString() : undefined,
        flags,
        seen: flags.includes('\\Seen'),
        flagged: flags.includes('\\Flagged'),
        size: msg.size,
        inReplyTo: parsed.inReplyTo || undefined,
        references: refs,
        textBody: body,
        htmlBodyIncluded,
        truncated,
        attachments,
      };
    } finally {
      lock.release();
    }
  });
}

export async function createAccountDraft(
  accountId: string,
  input: DraftInput,
  ctx: EngineContext = {}
): Promise<{ accountId: string; folder: string; uid?: number }> {
  const account = getAccount(accountId);
  assertPolicy(account, 'draft');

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
  return withImap(account, ctx, async (client) => {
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

  return withImap(account, ctx, async (client) => {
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

  return withImap(account, ctx, async (client) => {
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
}
