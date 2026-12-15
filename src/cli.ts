#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { Command } from 'commander';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalUiServer } from './server.js';
import {
  getAccount,
  getAccountsFilePath,
  getConfigDir,
  listAccounts,
  redactAccountForDisplay,
  removeAccount,
  updateAccountPolicy,
  upsertAccount,
} from './config.js';
import {
  createAccountDraft,
  deleteAccountEmail,
  getMailboxOverview,
  listAccountFolders,
  listEmails,
  markAccountEmail,
  moveAccountEmail,
  readAccountEmail,
  saveAttachment,
  sendAccountEmail,
  testAccountConnection,
} from './mail/client.js';
import {
  clearCache,
  deleteAccountCache,
  getCacheStats,
  pruneCache,
  vacuumCache,
} from './store/repo.js';
import { getSettings, updateCacheSettings } from './store/settings.js';
import { syncAccount, syncAll } from './store/sync.js';
import { checkForUpdates, startUpdateDownload } from './updater/index.js';
import { DEFAULT_POLICY, getProviderPreset } from './mail/presets.js';
import {
  importGoogleOAuthCredentials,
  startGoogleOAuthSession,
} from './mail/google-oauth-flow.js';
import { startMcpServer } from './mcp.js';
import {
  getMasterKeyFilePath,
  getVaultFilePath,
  initVault,
  promptHidden,
  vaultDelete,
  vaultListKeys,
  vaultSet,
} from './secrets/vault.js';
import type { AccountConfig, AuthMode, CacheSettings, MailboxScope, ProviderType } from './types.js';

function collectOption(value: string, previous: string[]): string[] {
  return previous.concat([value]);
}

function parseBool(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  throw new Error(`Invalid boolean value '${value}'. Expected true or false.`);
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

function outputData(data: unknown, asJson: boolean, humanFormatter?: () => void): void {
  if (asJson) {
    process.stdout.write(JSON.stringify(data, null, 2) + '\n');
    return;
  }
  if (humanFormatter) {
    humanFormatter();
    return;
  }
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

const program = new Command();

program
  .name('mail-hub')
  .description('Local multi-account email client (163, Gmail, IMAP/SMTP) with CLI, MCP server, and local encrypted / 1Password secrets.')
  .version('0.3.0')
  .option('--json', 'Output JSON', false);

const isJson = () => Boolean(program.opts().json);

// --- Vault commands ---
const vaultCmd = program.command('vault').description('Manage local AES-256-GCM encrypted secret vault');

vaultCmd
  .command('init')
  .description('Initialize local encrypted vault (vault.enc)')
  .option('--keychain', 'Generate random master key and store in macOS Keychain (recommended)')
  .option('--keyfile', 'Generate random master key and store in ~/.config/mail-hub/master.key (0600)')
  .option('--env-only', 'Prompt for passphrase; unlock via MAIL_HUB_MASTER_KEY or interactive prompt')
  .option('--overwrite', 'Overwrite existing vault.enc', false)
  .action(async (opts) => {
    const storeInKeychain = Boolean(opts.keychain);
    const storeInKeyfile = Boolean(opts.keyfile);
    const res = await initVault({
      storeInKeychain,
      storeInKeyfile,
      overwrite: Boolean(opts.overwrite),
      interactive: !storeInKeychain && !storeInKeyfile,
    });
    outputData(res, isJson(), () => {
      process.stdout.write(`Vault initialized: ${res.vaultPath}\n`);
      process.stdout.write(`Unlock mode: ${res.unlockMode}\n`);
      if (res.unlockMode === 'keyfile') {
        process.stdout.write(`Master key file (0600): ${getMasterKeyFilePath()}\n`);
      }
    });
  });

vaultCmd
  .command('set <key>')
  .description('Store or update a secret in local encrypted vault (prompts hidden input by default)')
  .option('--stdin', 'Read secret value from stdin instead of TTY prompt')
  .action(async (key: string, opts) => {
    const value = opts.stdin
      ? await readStdinText()
      : await promptHidden(`Enter secret value for '${key}': `);
    if (!value) {
      throw new Error('Secret value cannot be empty.');
    }
    await vaultSet(key, value, { interactive: true });
    outputData({ ok: true, key, ref: `vault://${key}` }, isJson(), () => {
      process.stdout.write(`Saved secret '${key}' -> vault://${key}\n`);
    });
  });

vaultCmd
  .command('list')
  .description('List secret key names stored in local vault (never prints values)')
  .action(async () => {
    const keys = await vaultListKeys({ interactive: true });
    outputData({ vaultPath: getVaultFilePath(), keys }, isJson(), () => {
      if (keys.length === 0) {
        process.stdout.write('No secrets stored in local vault.\n');
      } else {
        for (const k of keys) {
          process.stdout.write(`vault://${k}\n`);
        }
      }
    });
  });

vaultCmd
  .command('delete <key>')
  .description('Delete a secret key from local vault')
  .action(async (key: string) => {
    const deleted = await vaultDelete(key, { interactive: true });
    outputData({ deleted, key }, isJson(), () => {
      process.stdout.write(deleted ? `Deleted '${key}'.\n` : `Key '${key}' not found.\n`);
    });
  });

// --- Account commands ---
const accountCmd = program.command('account').description('Manage email accounts and policies');

accountCmd
  .command('add <id>')
  .description('Add or update an email account')
  .requiredOption('--provider <provider>', '163 | 126 | yeah | gmail | qq | custom')
  .requiredOption('--email <address>', 'Email address')
  .option('--label <name>', 'Display name / sender label')
  .option('--username <user>', 'Login username if different from email')
  .option('--auth-mode <mode>', 'password | oauth2', 'password')
  .option('--secret-ref <ref>', 'vault://<key>, op://<vault>/<item>/<field>, or env://<VAR>')
  .option('--save-secret-to-vault', 'Prompt hidden password/auth-code and save to vault://<id>')
  .option('--oauth-client-id-ref <ref>', 'Secret ref for OAuth2 client_id')
  .option('--oauth-client-secret-ref <ref>', 'Secret ref for OAuth2 client_secret')
  .option('--oauth-refresh-token-ref <ref>', 'Secret ref for OAuth2 refresh_token')
  .option('--op-account <shorthand>', 'Optional 1Password --account shorthand')
  .option('--proxy <url>', 'Per-account proxy URL, e.g. socks5://127.0.0.1:7890 or http://127.0.0.1:7890')
  .option('--imap-host <host>', 'Override IMAP host')
  .option('--imap-port <port>', 'Override IMAP port')
  .option('--smtp-host <host>', 'Override SMTP host')
  .option('--smtp-port <port>', 'Override SMTP port')
  .option('--send-id <bool>', 'Override IMAP ID (RFC 2971) handshake')
  .action(async (id: string, opts) => {
    const provider = opts.provider as ProviderType;
    const preset = getProviderPreset(provider);
    const authMode = opts.authMode as AuthMode;

    if (opts.imapHost) preset.imap.host = opts.imapHost;
    if (opts.imapPort) preset.imap.port = Number(opts.imapPort);
    if (opts.smtpHost) preset.smtp.host = opts.smtpHost;
    if (opts.smtpPort) preset.smtp.port = Number(opts.smtpPort);
    if (opts.sendId !== undefined) preset.imap.sendId = parseBool(opts.sendId);

    let secretRef: string | undefined = opts.secretRef;
    if (opts.saveSecretToVault) {
      if (authMode !== 'password') {
        throw new Error('--save-secret-to-vault applies to password/auth-code mode.');
      }
      const key = `${id}_password`;
      const secretVal = await promptHidden(
        `Enter authorization code / app password for ${opts.email}: `
      );
      if (!secretVal) {
        throw new Error('Secret cannot be empty.');
      }
      await vaultSet(key, secretVal, { interactive: true });
      secretRef = `vault://${key}`;
    }

    const account: AccountConfig = {
      id,
      label: opts.label,
      provider,
      email: opts.email,
      username: opts.username,
      authMode,
      secretRef: authMode === 'password' ? secretRef : undefined,
      oauth2:
        authMode === 'oauth2'
          ? {
              clientIdRef: opts.oauthClientIdRef,
              clientSecretRef: opts.oauthClientSecretRef,
              refreshTokenRef: opts.oauthRefreshTokenRef,
            }
          : undefined,
      opAccount: opts.opAccount,
      imap: preset.imap,
      smtp: preset.smtp,
      proxy: opts.proxy,
      policy: { ...DEFAULT_POLICY },
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    upsertAccount(account);
    const redacted = redactAccountForDisplay(account);
    outputData(redacted, isJson(), () => {
      process.stdout.write(`Account '${id}' saved to ${getAccountsFilePath()}\n`);
      process.stdout.write(`  Provider: ${preset.displayName} (${account.email})\n`);
      process.stdout.write(`  Secret backend: ${redacted.secretBackend} (${redacted.secretRefPreview})\n`);
      if (account.proxy) {
        process.stdout.write(`  Proxy: ${account.proxy}\n`);
      }
      process.stdout.write(`  Policy: read=${account.policy.allowRead}, draft=${account.policy.allowDraft}, send=${account.policy.allowSend}, delete=${account.policy.allowDelete}\n`);
    });
  });

accountCmd
  .command('list')
  .description('List configured accounts (secrets redacted)')
  .action(() => {
    const accounts = listAccounts().map(redactAccountForDisplay);
    outputData({ configDir: getConfigDir(), accounts }, isJson(), () => {
      if (accounts.length === 0) {
        process.stdout.write('No accounts configured yet. Use `mail-hub account add`.\n');
        return;
      }
      for (const acc of accounts) {
        const flags = [
          acc.policy.allowRead ? 'read' : null,
          acc.policy.allowDraft ? 'draft' : null,
          acc.policy.allowMarkRead ? 'mark' : null,
          acc.policy.allowMove ? 'move' : null,
          acc.policy.allowSend ? 'send' : null,
          acc.policy.allowDelete ? 'delete' : null,
        ]
          .filter(Boolean)
          .join(',');
        process.stdout.write(
          `${acc.id}\t${acc.provider}\t${acc.email}\t${acc.secretBackend}\tproxy=${acc.proxy || 'direct'}\t[${flags}]\n`
        );
      }
    });
  });

accountCmd
  .command('remove <id>')
  .description('Remove an account from accounts.json')
  .action((id: string) => {
    const removed = removeAccount(id);
    if (removed) {
      deleteAccountCache(id);
    }
    outputData({ removed, id }, isJson(), () => {
      process.stdout.write(removed ? `Removed account '${id}'.\n` : `Account '${id}' not found.\n`);
    });
  });

accountCmd
  .command('policy <id>')
  .description('Update per-account permission policy')
  .option('--allow-read <bool>')
  .option('--allow-draft <bool>')
  .option('--allow-mark-read <bool>')
  .option('--allow-move <bool>')
  .option('--allow-send <bool>')
  .option('--allow-delete <bool>')
  .action((id: string, opts) => {
    const patch: Partial<AccountConfig['policy']> = {};
    if (opts.allowRead !== undefined) patch.allowRead = parseBool(opts.allowRead);
    if (opts.allowDraft !== undefined) patch.allowDraft = parseBool(opts.allowDraft);
    if (opts.allowMarkRead !== undefined) patch.allowMarkRead = parseBool(opts.allowMarkRead);
    if (opts.allowMove !== undefined) patch.allowMove = parseBool(opts.allowMove);
    if (opts.allowSend !== undefined) patch.allowSend = parseBool(opts.allowSend);
    if (opts.allowDelete !== undefined) patch.allowDelete = parseBool(opts.allowDelete);

    const updated = updateAccountPolicy(id, patch);
    outputData(redactAccountForDisplay(updated), isJson(), () => {
      process.stdout.write(`Updated policy for '${id}': ${JSON.stringify(updated.policy)}\n`);
    });
  });

accountCmd
  .command('test <id>')
  .description('Verify IMAP login and SMTP connection for an account')
  .action(async (id: string) => {
    const res = await testAccountConnection(id, { interactive: true });
    outputData(res, isJson(), () => {
      process.stdout.write(
        `Account '${res.accountId}' (${res.email}): IMAP OK (${res.folderCount} folders, INBOX=${res.inboxMessages ?? '?'}), SMTP=${res.smtpOk ? 'OK' : 'FAILED'}\n`
      );
    });
  });

// --- Gmail OAuth commands ---
const gmailCmd = program
  .command('gmail')
  .description('Manage Google OAuth2 credentials and one-click Gmail login');

gmailCmd
  .command('import-oauth <file>')
  .description('Import Google OAuth2 Desktop credentials JSON into local encrypted vault')
  .action(async (file: string) => {
    const resolved = path.resolve(file);
    const content = fs.readFileSync(resolved, 'utf8');
    const status = await importGoogleOAuthCredentials(content, { interactive: true });
    outputData(status, isJson(), () => {
      process.stdout.write(`Google OAuth2 credentials imported (${status.clientType})\n`);
      if (status.projectId) {
        process.stdout.write(`  Project: ${status.projectId}\n`);
      }
      process.stdout.write(`  Client ID: ${status.clientIdPreview}\n`);
      process.stdout.write(`  Next: run \`mail-hub gmail login --proxy socks5://127.0.0.1:7890\`\n`);
    });
  });

gmailCmd
  .command('login [accountId]')
  .description('Sign in with Google in your browser (Loopback + PKCE) and store refresh_token in vault')
  .option('--label <name>', 'Optional display label')
  .option('--proxy <url>', 'Optional proxy for token exchange and IMAP/SMTP, e.g. socks5://127.0.0.1:7890')
  .option('--no-open', 'Print authorization URL without opening browser automatically')
  .action(async (accountId: string | undefined, opts) => {
    const session = await startGoogleOAuthSession({
      accountId,
      label: opts.label,
      proxy: opts.proxy,
      openBrowser: opts.open !== false,
      interactive: true,
    });
    if (!isJson()) {
      process.stdout.write(`Listening for Google OAuth2 callback on ${session.redirectUri}\n`);
      process.stdout.write(`If browser did not open, visit:\n${session.authUrl}\n\nWaiting for authorization...\n`);
    }
    const result = await session.waitForCompletion();
    if (result.status !== 'succeeded') {
      throw new Error(result.error || `OAuth2 login ${result.status}`);
    }
    outputData(result, isJson(), () => {
      process.stdout.write(`Gmail connected: ${result.email} (alias=${result.account?.id})\n`);
    });
  });

// --- Mail operations ---
program
  .command('folders <account>')
  .description('List mailbox folders from server for an account')
  .action(async (account: string) => {
    const folders = await listAccountFolders(account, { interactive: true });
    outputData({ account, folders }, isJson(), () => {
      for (const f of folders) {
        process.stdout.write(
          `${f.path}\trole=${f.role || '-'}\tmsgs=${f.messages ?? '-'}\tunseen=${f.unseen ?? '-'}\t${f.specialUse || ''}\n`
        );
      }
    });
  });

program
  .command('mailboxes [account]')
  .description('Show cached mailboxes overview (no network calls)')
  .action((account?: string) => {
    const overview = getMailboxOverview(account);
    outputData(overview, isJson(), () => {
      process.stdout.write(
        `Unified: unread=${overview.unified.inboxUnread}, flagged=${overview.unified.flagged}, today=${overview.unified.today}, drafts=${overview.unified.draftsCount}\n`
      );
      for (const acc of overview.accounts) {
        process.stdout.write(
          `\n[${acc.accountId}] ${acc.label || acc.email} (${acc.sync.state}, lastSync=${acc.sync.lastSyncAt ? new Date(acc.sync.lastSyncAt).toISOString() : 'never'})\n`
        );
        for (const f of acc.folders) {
          process.stdout.write(
            `  ${f.path} (${f.displayName || f.name})\tcached=${f.cachedCount ?? 0}\tmsgs=${f.messages ?? '-'}\tunseen=${f.unseen ?? '-'}\n`
          );
        }
      }
    });
  });

program
  .command('sync [account]')
  .description('Incremental sync of mailbox folders into local SQLite cache')
  .option('--folder <path>', 'Sync only the specified folder path')
  .option('--older', 'Also load one older page prior to oldest cached UID', false)
  .action(async (account: string | undefined, opts) => {
    const isAll = !account || account.toLowerCase() === 'all';
    if (isAll) {
      const res = await syncAll({
        wait: true,
        folders: opts.folder ? [opts.folder] : undefined,
        olderPage: Boolean(opts.older),
      });
      outputData(res, isJson(), () => {
        if ('results' in res) {
          for (const r of res.results) {
            const summary = r.folders
              .map((f) => `${f.path}(+${f.newCount}/~${f.updatedCount}/-${f.deletedCount}${f.skipped ? '/skip' : ''})`)
              .join(', ');
            process.stdout.write(`[${r.accountId}] ${summary}\n`);
          }
          for (const e of res.errors) {
            process.stderr.write(`[${e.accountId}] error: ${e.error}\n`);
          }
        }
      });
      return;
    }

    const res = await syncAccount(account, {
      folders: opts.folder ? [opts.folder] : undefined,
      olderPage: Boolean(opts.older),
    });
    outputData(res, isJson(), () => {
      for (const f of res.folders) {
        process.stdout.write(
          `[${res.accountId}] ${f.path}\tnew=${f.newCount}\tupdated=${f.updatedCount}\tdeleted=${f.deletedCount}\tskipped=${f.skipped}\n`
        );
      }
    });
  });

program
  .command('search [account]')
  .description('Search emails in one account or across all accounts (uses SQLite cache with auto incremental sync)')
  .option('--all', 'Search across all enabled accounts', false)
  .option('--folder <path>', 'Exact folder path')
  .option('--mailbox <role>', 'Unified role or smart mailbox (inbox|sent|drafts|junk|trash|archive|flagged|today|unread)')
  .option('--query <text>', 'Keyword matching subject, sender, recipients, or preview')
  .option('--from <addr>', 'Filter by sender')
  .option('--to <addr>', 'Filter by recipient')
  .option('--subject <text>', 'Filter by subject')
  .option('--unseen', 'Only unread emails', false)
  .option('--flagged', 'Only flagged/starred emails', false)
  .option('--has-attachments', 'Only emails with attachments', false)
  .option('--since <date>', 'Date lower bound (YYYY-MM-DD)')
  .option('--before <date>', 'Date upper bound (YYYY-MM-DD)')
  .option('--limit <n>', 'Max results', '50')
  .option('--offset <n>', 'Pagination offset in cache', '0')
  .option('--offline', 'Query local SQLite cache only without syncing', false)
  .option('--server', 'Search directly on live IMAP server', false)
  .action(async (account: string | undefined, opts) => {
    const acct = opts.all || !account ? 'all' : account;
    const source: 'auto' | 'cache' | 'server' = opts.server
      ? 'server'
      : opts.offline
      ? 'cache'
      : 'auto';

    const res = await listEmails(
      acct,
      {
        folder: opts.folder,
        mailbox: opts.mailbox as MailboxScope | undefined,
        query: opts.query,
        from: opts.from,
        to: opts.to,
        subject: opts.subject,
        unseenOnly: Boolean(opts.unseen),
        flaggedOnly: Boolean(opts.flagged),
        hasAttachments: Boolean(opts.hasAttachments),
        since: opts.since,
        before: opts.before,
        limit: Number(opts.limit),
        offset: Number(opts.offset),
        source,
      },
      { interactive: true }
    );

    outputData(res, isJson(), () => {
      for (const e of res.emails) {
        const fromStr = e.from.map((a) => a.address || a.name).join(', ');
        process.stdout.write(
          `[${e.accountId}/${e.folder}] UID=${e.uid} ${e.seen ? ' ' : '*'} ${e.date || ''} | ${fromStr} | ${e.subject}\n`
        );
      }
      if (res.errors.length > 0) {
        process.stderr.write(`Partial errors: ${JSON.stringify(res.errors)}\n`);
      }
    });
  });

program
  .command('read <account> <uid>')
  .description('Read an email by UID (from SQLite cache or IMAP)')
  .option('--folder <path>', 'Folder path', 'INBOX')
  .option('--max-chars <n>', 'Max body characters', '20000')
  .option('--format <fmt>', 'Output format: text | html | both', 'text')
  .action(async (account: string, uidStr: string, opts) => {
    const fmt = (opts.format === 'html' || opts.format === 'both' ? opts.format : 'text') as
      | 'text'
      | 'html'
      | 'both';
    const detail = await readAccountEmail(
      account,
      Number(uidStr),
      { folder: opts.folder, maxBodyChars: Number(opts.maxChars), format: fmt },
      { interactive: true }
    );
    outputData(detail, isJson(), () => {
      process.stdout.write(`Subject: ${detail.subject}\n`);
      process.stdout.write(`From: ${detail.from.map((a) => `${a.name || ''} <${a.address || ''}>`).join(', ')}\n`);
      process.stdout.write(`To: ${detail.to.map((a) => a.address).join(', ')}\n`);
      process.stdout.write(`Date: ${detail.date || ''}\n`);
      if (detail.attachments.length > 0) {
        process.stdout.write(
          `Attachments: ${detail.attachments.map((a) => `[#${a.index}] ${a.filename || 'unnamed'} (${a.size}B)`).join(', ')}\n`
        );
      }
      if (fmt === 'html' && detail.htmlBody) {
        process.stdout.write('\n' + detail.htmlBody + '\n');
      } else {
        process.stdout.write('\n' + detail.textBody + '\n');
        if (fmt === 'both' && detail.htmlBody) {
          process.stdout.write('\n--- HTML ---\n' + detail.htmlBody + '\n');
        }
      }
    });
  });

const attachmentCmd = program
  .command('attachment')
  .description('Inspect or save email attachments');

attachmentCmd
  .command('list <account> <uid>')
  .description('List attachments on an email')
  .option('--folder <path>', 'Folder path', 'INBOX')
  .action(async (account: string, uidStr: string, opts) => {
    const detail = await readAccountEmail(
      account,
      Number(uidStr),
      { folder: opts.folder },
      { interactive: true }
    );
    outputData({ account, folder: opts.folder, uid: Number(uidStr), attachments: detail.attachments }, isJson(), () => {
      if (detail.attachments.length === 0) {
        process.stdout.write('No attachments.\n');
        return;
      }
      for (const a of detail.attachments) {
        process.stdout.write(
          `#${a.index}\t${a.filename || 'unnamed'}\t${a.contentType}\t${a.size}B\tinline=${Boolean(a.inline)}\n`
        );
      }
    });
  });

attachmentCmd
  .command('save <account> <uid>')
  .description('Save an attachment to disk')
  .requiredOption('--index <n>', '0-based attachment index')
  .option('--folder <path>', 'Folder path', 'INBOX')
  .option('--out <dir>', 'Output directory (inside home directory)')
  .action(async (account: string, uidStr: string, opts) => {
    const res = await saveAttachment(
      account,
      opts.folder,
      Number(uidStr),
      Number(opts.index),
      opts.out,
      { interactive: true }
    );
    outputData(res, isJson(), () => {
      process.stdout.write(`Saved attachment to: ${res.path} (${res.size} bytes)\n`);
    });
  });

const cacheCmd = program
  .command('cache')
  .description('Manage compressed local SQLite email cache');

cacheCmd
  .command('stats')
  .description('Show local cache size, counts, and compression ratio')
  .action(() => {
    const stats = getCacheStats();
    outputData(stats, isJson(), () => {
      process.stdout.write(`DB path: ${stats.dbPath}\n`);
      process.stdout.write(`Disk usage: ${stats.totalDiskBytes} bytes (db=${stats.dbBytes}, wal=${stats.walBytes})\n`);
      process.stdout.write(`Messages: ${stats.messagesCount}, Bodies: ${stats.bodiesCount}, Blobs: ${stats.blobsCount}\n`);
      process.stdout.write(`Compression ratio: ${stats.compressionRatio}\n`);
    });
  });

cacheCmd
  .command('prune')
  .description('Prune expired bodies and enforce max cache size')
  .action(() => {
    const res = pruneCache(getSettings().cache);
    outputData(res, isJson(), () => {
      process.stdout.write(
        `Pruned bodies=${res.prunedBodies}, blobs=${res.prunedBlobs}, remaining=${res.afterBytes} bytes\n`
      );
    });
  });

cacheCmd
  .command('vacuum')
  .description('Run full SQLite VACUUM to reclaim free disk space')
  .action(() => {
    const res = vacuumCache();
    outputData(res, isJson(), () => {
      process.stdout.write(`Vacuum complete: ${res.beforeBytes} -> ${res.afterBytes} bytes\n`);
    });
  });

cacheCmd
  .command('clear')
  .description('Clear cached emails for one account or all accounts')
  .option('--account <id>', 'Account alias ID (omit to clear all)')
  .action((opts) => {
    const res = clearCache(opts.account);
    outputData(res, isJson(), () => {
      process.stdout.write(`Cleared ${res.clearedMessages} cached messages.\n`);
    });
  });

cacheCmd
  .command('config')
  .description('View or update cache retention and size settings')
  .option('--max-mb <n>', 'Max cache size in MB')
  .option('--retention-days <n>', 'Body cache retention in days')
  .option('--initial-sync <n>', 'Initial envelopes synced per folder')
  .action((opts) => {
    const patch: Partial<CacheSettings> = {};
    if (opts.maxMb !== undefined) patch.maxCacheMB = Number(opts.maxMb);
    if (opts.retentionDays !== undefined) patch.bodyRetentionDays = Number(opts.retentionDays);
    if (opts.initialSync !== undefined) patch.initialSyncCount = Number(opts.initialSync);
    const updated =
      Object.keys(patch).length > 0 ? updateCacheSettings(patch) : getSettings();
    outputData(updated, isJson(), () => {
      process.stdout.write(JSON.stringify(updated.cache, null, 2) + '\n');
    });
  });

program
  .command('draft <account>')
  .description('Save a draft email to the account Drafts folder')
  .requiredOption('--to <addrs>', 'Comma-separated recipients')
  .requiredOption('--subject <subject>', 'Subject')
  .option('--text <body>', 'Plain text body')
  .option('--text-file <path>', 'Read plain text body from file')
  .option('--cc <addrs>', 'Comma-separated CC')
  .option('--in-reply-to <messageId>', 'In-Reply-To Message-ID')
  .option('--attach <path>', 'File path to attach (repeatable)', collectOption, [])
  .action(async (account: string, opts) => {
    const text = opts.textFile ? fs.readFileSync(opts.textFile, 'utf8') : opts.text;
    const attachments = (opts.attach as string[]).map((p) => ({ path: p }));
    const res = await createAccountDraft(
      account,
      {
        to: opts.to.split(',').map((s: string) => s.trim()),
        cc: opts.cc ? opts.cc.split(',').map((s: string) => s.trim()) : undefined,
        subject: opts.subject,
        text,
        inReplyTo: opts.inReplyTo,
        attachments: attachments.length > 0 ? attachments : undefined,
      },
      { interactive: true }
    );
    outputData(res, isJson(), () => {
      process.stdout.write(`Draft saved to '${res.folder}' (account=${res.accountId}, uid=${res.uid ?? 'unknown'})\n`);
    });
  });

program
  .command('send <account>')
  .description('Send an email via SMTP (requires policy.allowSend=true)')
  .requiredOption('--to <addrs>', 'Comma-separated recipients')
  .requiredOption('--subject <subject>', 'Subject')
  .option('--text <body>', 'Plain text body')
  .option('--text-file <path>', 'Read plain text body from file')
  .option('--cc <addrs>', 'Comma-separated CC')
  .option('--in-reply-to <messageId>', 'In-Reply-To Message-ID')
  .option('--attach <path>', 'File path to attach (repeatable)', collectOption, [])
  .action(async (account: string, opts) => {
    getAccount(account);
    const text = opts.textFile ? fs.readFileSync(opts.textFile, 'utf8') : opts.text;
    const attachments = (opts.attach as string[]).map((p) => ({ path: p }));
    const res = await sendAccountEmail(
      account,
      {
        to: opts.to.split(',').map((s: string) => s.trim()),
        cc: opts.cc ? opts.cc.split(',').map((s: string) => s.trim()) : undefined,
        subject: opts.subject,
        text,
        inReplyTo: opts.inReplyTo,
        attachments: attachments.length > 0 ? attachments : undefined,
      },
      { interactive: true }
    );
    outputData(res, isJson(), () => {
      process.stdout.write(`Sent via '${res.accountId}': messageId=${res.messageId}\n`);
    });
  });

program
  .command('mark <account> <uid>')
  .description('Mark an email seen/unseen or flagged/unflagged')
  .option('--folder <path>', 'Folder path', 'INBOX')
  .option('--seen', 'Mark as read')
  .option('--unseen', 'Mark as unread')
  .option('--flag', 'Add star/flag')
  .option('--unflag', 'Remove star/flag')
  .action(async (account: string, uidStr: string, opts) => {
    const seen = opts.seen ? true : opts.unseen ? false : undefined;
    const flagged = opts.flag ? true : opts.unflag ? false : undefined;
    const res = await markAccountEmail(
      account,
      Number(uidStr),
      { folder: opts.folder, seen, flagged },
      { interactive: true }
    );
    outputData(res, isJson(), () => {
      process.stdout.write(`Updated flags on UID ${res.uid} (${res.accountId}/${res.folder})\n`);
    });
  });

program
  .command('move <account> <uid>')
  .description('Move an email between folders (requires policy.allowMove=true)')
  .requiredOption('--from <folder>', 'Source folder')
  .requiredOption('--to <folder>', 'Target folder')
  .action(async (account: string, uidStr: string, opts) => {
    const res = await moveAccountEmail(account, Number(uidStr), opts.from, opts.to, {
      interactive: true,
    });
    outputData(res, isJson(), () => {
      process.stdout.write(`Moved UID ${res.uid} from '${res.fromFolder}' to '${res.toFolder}'\n`);
    });
  });

program
  .command('delete <account> <uid>')
  .description('Move email to Trash or permanently expunge (requires policy.allowDelete=true)')
  .option('--folder <path>', 'Folder path', 'INBOX')
  .option('--permanent', 'Permanently delete instead of moving to Trash', false)
  .action(async (account: string, uidStr: string, opts) => {
    const res = await deleteAccountEmail(
      account,
      Number(uidStr),
      { folder: opts.folder, permanent: Boolean(opts.permanent) },
      { interactive: true }
    );
    outputData(res, isJson(), () => {
      process.stdout.write(
        res.permanent
          ? `Permanently deleted UID ${res.uid}\n`
          : `Moved UID ${res.uid} to '${res.trashFolder}'\n`
      );
    });
  });

program
  .command('mcp')
  .description('Start the mail-hub MCP stdio server')
  .action(async () => {
    await startMcpServer();
  });

program
  .command('ui')
  .description('Start local web UI server and open Mail Hub in your default browser')
  .option('--port <n>', 'Port to listen on (0 for random)', '41820')
  .option('--no-open', 'Do not automatically open the browser')
  .action(async (opts) => {
    const requestedPort = Number(opts.port);
    let srv;
    try {
      srv = await startLocalUiServer({ port: Number.isFinite(requestedPort) ? requestedPort : 41820 });
    } catch {
      srv = await startLocalUiServer({ port: 0 });
    }
    process.stdout.write(`Mail Hub UI running at ${srv.url}\nPress Ctrl+C to stop.\n`);
    if (opts.open !== false && process.platform === 'darwin') {
      execFile('open', [srv.url], () => {});
    }
    await new Promise<void>((resolve) => {
      const stop = () => {
        srv.close().finally(resolve);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    });
  });

program
  .command('desktop')
  .description('Launch the standalone macOS Mail Hub desktop application')
  .action(() => {
    const cliDir = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      '/Applications/Mail Hub.app',
      path.join(os.homedir(), 'Applications', 'Mail Hub.app'),
      path.resolve(cliDir, '../../desktop/Mail Hub.app'),
    ];
    const appBundle = candidates.find((candidate) => fs.existsSync(candidate));
    if (!appBundle) {
      throw new Error(
        `Desktop app bundle not found (checked: ${candidates.join(', ')}). Install the DMG or build it with: npm run build:desktop`
      );
    }
    execFile('open', [appBundle], (err) => {
      if (err) {
        process.stderr.write(`Failed to launch Mail Hub.app: ${err.message}\n`);
        process.exit(1);
      }
      process.stdout.write(`Launched ${appBundle}\n`);
    });
  });

program
  .command('update')
  .description('Check for Mail Hub updates (and optionally download the verified DMG)')
  .option('--check', 'Check for updates (default action)')
  .option('--download', 'Download and SHA-256 verify the update package if available')
  .option('--feed <url>', 'Override custom latest.json URL')
  .option('--proxy <url>', 'Override proxy URL (e.g. socks5://127.0.0.1:7890)')
  .option('--mirror <url>', 'Override GitHub download mirror prefix')
  .action(async (opts) => {
    let status = await checkForUpdates({
      trigger: 'manual',
      force: true,
      overrides: {
        feedUrl: opts.feed,
        proxy: opts.proxy,
        mirrorBaseUrl: opts.mirror,
      },
    });

    if (
      opts.download &&
      (status.phase === 'available' || status.phase === 'ready_to_install') &&
      status.latest?.asset
    ) {
      status = await startUpdateDownload();
    }

    outputData(status, isJson(), () => {
      process.stdout.write(`Current version: v${status.currentVersion} (${status.platform}/${status.arch})\n`);
      process.stdout.write(`Status: ${status.phase}${status.source ? ` [${status.source}]` : ''}\n`);
      if (status.latest) {
        process.stdout.write(`Latest version: v${status.latest.version} (${status.latest.tag})\n`);
        if (status.latest.asset) {
          process.stdout.write(`DMG asset: ${status.latest.asset.filename}\n`);
        }
        if (status.latest.releaseUrl) {
          process.stdout.write(`Release URL: ${status.latest.releaseUrl}\n`);
        }
      }
      if (status.downloadedFilePath) {
        process.stdout.write(`Downloaded & verified: ${status.downloadedFilePath}\n`);
        if (status.verifiedSha256) {
          process.stdout.write(`SHA-256: ${status.verifiedSha256}\n`);
        }
      }
      if (status.error) {
        process.stderr.write(`Error: ${status.error}\n`);
      }
    });
  });

program.parseAsync(process.argv).catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  if (isJson()) {
    process.stderr.write(JSON.stringify({ error: msg }) + '\n');
  } else {
    process.stderr.write(`Error: ${msg}\n`);
  }
  process.exit(1);
});
