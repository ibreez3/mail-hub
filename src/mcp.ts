#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  handleAppCacheMaintenance,
  handleAppGetAttachmentData,
  handleAppGetBootstrap,
  handleAppGetMessageView,
  handleAppGoogleImportOAuth,
  handleAppGoogleOAuthCancel,
  handleAppGoogleOAuthStart,
  handleAppGoogleOAuthStatus,
  handleAppOpenAttachment,
  handleAppOpenExternal,
  handleAppRemoveAccount,
  handleAppSaveAccount,
  handleAppUpdateCancelDownload,
  handleAppUpdateCacheSettings,
  handleAppUpdateCheck,
  handleAppUpdateDownload,
  handleAppUpdateGetStatus,
  handleAppUpdateInstall,
  handleAppUpdatePolicy,
  handleAppUpdateSettings,
  handleAppVaultDelete,
  handleAppVaultInit,
  handleAppVaultSet,
  handleCacheStats,
  handleCreateDraft,
  handleDeleteEmail,
  handleGetAttachment,
  handleGetSyncStatus,
  handleListAccounts,
  handleListFolders,
  handleListMailboxes,
  handleMarkEmail,
  handleMoveEmail,
  handleOpenMailHub,
  handleReadEmail,
  handleSearchEmails,
  handleSendEmail,
  handleSyncMailbox,
  handleTestAccount,
} from './tools/handlers.js';

// Redirect any accidental console.log calls to stderr to preserve MCP stdio framing.
console.log = (...args: unknown[]) => {
  console.error(...args);
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MAIL_HUB_APP_URI = 'ui://mail-hub/app.html';
export const MAIL_HUB_APP_MIME = 'text/html;profile=mcp-app';

export function resolveUiHtmlPath(overridePath?: string): string {
  if (overridePath) {
    return path.resolve(overridePath);
  }
  if (process.env.MAIL_HUB_APP_HTML?.trim()) {
    return path.resolve(process.env.MAIL_HUB_APP_HTML.trim());
  }
  return path.resolve(__dirname, '../ui/app.html');
}

export function loadUiHtml(overridePath?: string): string {
  const htmlPath = resolveUiHtmlPath(overridePath);
  if (!fs.existsSync(htmlPath)) {
    throw new Error(
      `Mail Hub UI bundle not found at ${htmlPath}. Run 'npm run build:ui' in the mail-hub project.`
    );
  }
  return fs.readFileSync(htmlPath, 'utf8');
}

function okResult(data: unknown, summaryText?: string) {
  return {
    content: [
      {
        type: 'text' as const,
        text: summaryText ?? JSON.stringify(data, null, 2),
      },
    ],
    structuredContent: data as Record<string, unknown>,
  };
}

function errResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: `Error: ${message}`,
      },
    ],
  };
}

const attachmentInputSchema = z.object({
  path: z.string().optional().describe('Local file path to attach'),
  filename: z.string().optional(),
  contentBase64: z.string().optional().describe('Base64 file bytes (alternative to path)'),
  contentType: z.string().optional(),
});

const forwardFromSchema = z.object({
  account: z.string().min(1),
  folder: z.string().optional(),
  uid: z.number().int().positive(),
  includeAttachments: z.boolean().optional(),
});

export function createMailHubMcpServer(): McpServer {
  const server = new McpServer({
    name: 'mail-hub',
    version: '0.3.0',
  });

  // --- MCP App UI Resource ---
  server.registerResource(
    'mail-hub-app',
    MAIL_HUB_APP_URI,
    {
      title: 'Mail Hub',
      description: 'Unified multi-account email client & local secret manager UI',
      mimeType: MAIL_HUB_APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: MAIL_HUB_APP_URI,
          mimeType: MAIL_HUB_APP_MIME,
          text: loadUiHtml(),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    })
  );

  // --- Visual App Entrypoint Tool ---
  server.registerTool(
    'open_mail_hub',
    {
      title: 'Mail Hub',
      description:
        'Open the interactive Mail Hub visual email client (multi-account 163/Gmail inbox, reader, compose/draft, local SQLite cache & 1Password config).',
      inputSchema: {
        view: z
          .enum(['inbox', 'accounts', 'agents'])
          .optional()
          .describe('Optional initial view tab: inbox, accounts, or agents'),
      },
      _meta: {
        ui: {
          resourceUri: MAIL_HUB_APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Mail Hub', hideFloatingComposer: true },
            { type: 'global', title: 'Mail Hub' },
          ],
        },
      },
    },
    async (args) => {
      try {
        const res = await handleOpenMailHub({ view: args.view });
        const summary = `Mail Hub opened (view=${res.initialView}, accounts=${res.accounts.length}, cached=${res.cacheStats.messagesCount}, vault=${res.vault.exists ? (res.vault.canUnlock ? 'unlocked' : 'locked') : 'uninitialized'}).`;
        return okResult(res, summary);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // --- Standard Model + App Visible Mail Tools ---
  server.registerTool(
    'list_accounts',
    {
      title: 'List Email Accounts',
      description:
        'List all configured 163/Gmail/IMAP accounts (redacted: never exposes passwords or tokens), showing provider, email, proxy status, and permission policies.',
      inputSchema: {},
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async () => {
      try {
        return okResult(await handleListAccounts());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'test_account',
    {
      title: 'Test Account Connection',
      description:
        'Test IMAP login (including RFC 2971 IMAP ID for 163) and SMTP verification for a specific account.',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID (from list_accounts)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleTestAccount(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'list_folders',
    {
      title: 'List Mailbox Folders',
      description: 'List mailbox folders directly from the IMAP server with total and unseen message counts.',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleListFolders(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'list_mailboxes',
    {
      title: 'List Cached Mailboxes Overview',
      description:
        'List accounts, cached folder hierarchy with localized role names, unread/flagged/today counts, and sync timestamps from local SQLite without hitting the network.',
      inputSchema: {
        account: z.string().optional().describe('Optional single account alias ID'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleListMailboxes(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'sync_mailbox',
    {
      title: 'Incremental Mailbox Sync',
      description:
        'Perform incremental UID/MODSEQ sync of mailbox folders into the compressed local SQLite cache.',
      inputSchema: {
        account: z
          .string()
          .optional()
          .describe('Account alias ID, or "all"/omitted to sync all enabled accounts'),
        folder: z.string().optional().describe('Optional specific folder path to sync'),
        olderPage: z
          .boolean()
          .optional()
          .describe('Also load one older page of envelopes prior to the oldest cached UID'),
        wait: z
          .boolean()
          .optional()
          .describe('Wait for sync completion (true, default) or start in background (false)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleSyncMailbox(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'get_sync_status',
    {
      title: 'Get Mailbox Sync Status',
      description: 'Return per-account background/active sync state, progress, and last error.',
      inputSchema: {},
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async () => {
      try {
        return okResult(await handleGetSyncStatus());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'search_emails',
    {
      title: 'Search Emails',
      description:
        'Search emails across one or all accounts. Served from local SQLite cache with automatic incremental sync (source="auto" default, or "cache"/"server").',
      inputSchema: {
        account: z
          .string()
          .optional()
          .describe('Account alias ID, or "all"/omitted to search across all enabled accounts'),
        folder: z.string().optional().describe('Exact folder path (e.g., INBOX)'),
        mailbox: z
          .enum(['inbox', 'sent', 'drafts', 'junk', 'trash', 'archive', 'flagged', 'today', 'unread'])
          .optional()
          .describe('Unified role or smart mailbox filter'),
        query: z.string().optional().describe('Keyword matching subject, sender, recipients, or preview'),
        from: z.string().optional().describe('Filter by sender address or name'),
        to: z.string().optional().describe('Filter by recipient'),
        subject: z.string().optional().describe('Filter by subject substring'),
        unseenOnly: z.boolean().optional().describe('Only return unread emails'),
        flaggedOnly: z.boolean().optional().describe('Only return flagged/starred emails'),
        hasAttachments: z.boolean().optional().describe('Only return emails with attachments'),
        since: z.string().optional().describe('ISO date (YYYY-MM-DD) lower bound'),
        before: z.string().optional().describe('ISO date (YYYY-MM-DD) upper bound'),
        limit: z.number().int().min(1).max(200).default(50).describe('Max emails to return'),
        offset: z.number().int().min(0).default(0).describe('Pagination offset in cache'),
        source: z
          .enum(['auto', 'cache', 'server'])
          .optional()
          .describe('auto (sync if stale + query cache), cache (instant offline), or server (live IMAP search)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleSearchEmails(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'read_email',
    {
      title: 'Read Email',
      description: 'Read parsed email content, headers, and attachment metadata by UID (uses local compressed cache when available).',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        uid: z.number().int().positive().describe('IMAP message UID'),
        folder: z.string().default('INBOX').describe('Mailbox folder path (default: INBOX)'),
        maxBodyChars: z
          .number()
          .int()
          .min(500)
          .max(100000)
          .default(20000)
          .describe('Maximum characters of body text to return'),
        format: z
          .enum(['text', 'html', 'both'])
          .optional()
          .describe('Body format to return: text (default), html, or both'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleReadEmail(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'get_attachment',
    {
      title: 'Save Email Attachment',
      description: 'Extract an email attachment (from local cache or IMAP) and save it to a local folder inside your home directory.',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        uid: z.number().int().positive().describe('IMAP message UID'),
        index: z.number().int().min(0).describe('0-based attachment index from read_email'),
        folder: z.string().default('INBOX').describe('Mailbox folder path (default: INBOX)'),
        saveDir: z.string().optional().describe('Target directory under home directory (defaults to ~/Downloads/Mail Hub)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleGetAttachment(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'cache_stats',
    {
      title: 'Get Local Cache Statistics',
      description: 'Return SQLite database size, message/body/blob counts, and Brotli compression ratio.',
      inputSchema: {},
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async () => {
      try {
        return okResult(await handleCacheStats());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'create_draft',
    {
      title: 'Create Draft',
      description:
        'Save a draft email into the account Drafts folder (works even when allowSend is false).',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        to: z.union([z.string(), z.array(z.string())]).describe('Recipient email(s)'),
        subject: z.string().describe('Email subject'),
        text: z.string().optional().describe('Plain text body'),
        html: z.string().optional().describe('Optional HTML body'),
        cc: z.union([z.string(), z.array(z.string())]).optional(),
        bcc: z.union([z.string(), z.array(z.string())]).optional(),
        inReplyTo: z.string().optional().describe('Optional Message-ID being replied to'),
        references: z.array(z.string()).optional(),
        attachments: z.array(attachmentInputSchema).optional(),
        forwardFrom: forwardFromSchema.optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleCreateDraft(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'send_email',
    {
      title: 'Send Email',
      description: 'Send an email via SMTP (requires policy.allowSend=true on the target account).',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        to: z.union([z.string(), z.array(z.string())]).describe('Recipient email(s)'),
        subject: z.string().describe('Email subject'),
        text: z.string().optional().describe('Plain text body'),
        html: z.string().optional().describe('Optional HTML body'),
        cc: z.union([z.string(), z.array(z.string())]).optional(),
        bcc: z.union([z.string(), z.array(z.string())]).optional(),
        inReplyTo: z.string().optional(),
        references: z.array(z.string()).optional(),
        attachments: z.array(attachmentInputSchema).optional(),
        forwardFrom: forwardFromSchema.optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleSendEmail(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'mark_email',
    {
      title: 'Mark Email Flags',
      description: 'Update seen or flagged status on an email.',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        uid: z.number().int().positive().describe('IMAP message UID'),
        folder: z.string().default('INBOX'),
        seen: z.boolean().optional().describe('true to mark read, false to mark unread'),
        flagged: z.boolean().optional().describe('true to star/flag, false to unflag'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleMarkEmail(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'move_email',
    {
      title: 'Move Email',
      description: 'Move an email from one folder to another (requires policy.allowMove=true). Supports @archive and @junk shortcuts.',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        uid: z.number().int().positive().describe('IMAP message UID'),
        fromFolder: z.string().min(1).describe('Source folder path'),
        toFolder: z.string().min(1).describe('Destination folder path (or @archive / @junk)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleMoveEmail(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'delete_email',
    {
      title: 'Delete Email',
      description:
        'Move an email to Trash or permanently expunge it (requires policy.allowDelete=true).',
      inputSchema: {
        account: z.string().min(1).describe('Account alias ID'),
        uid: z.number().int().positive().describe('IMAP message UID'),
        folder: z.string().default('INBOX'),
        permanent: z
          .boolean()
          .default(false)
          .describe('false = move to Trash; true = permanent expunge'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleDeleteEmail(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // --- App-Only Tools (Hidden from Models in MCP) ---
  server.registerTool(
    'app_get_bootstrap',
    {
      title: 'App Bootstrap State',
      description: 'Internal app-only tool to load accounts, presets, vault status, cache stats, settings, and agent configs.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      try {
        return okResult(await handleAppGetBootstrap());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_get_message_view',
    {
      title: 'Get Full Rich Message View',
      description: 'App-only tool to load full email text, HTML with resolved cid: inline images, and attachment metadata.',
      inputSchema: {
        account: z.string().min(1),
        uid: z.number().int().positive(),
        folder: z.string().default('INBOX'),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppGetMessageView(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_get_attachment_data',
    {
      title: 'Get Attachment Bytes for Preview',
      description: 'App-only tool to read attachment bytes (base64, up to 15 MB) for in-app preview.',
      inputSchema: {
        account: z.string().min(1),
        uid: z.number().int().positive(),
        index: z.number().int().min(0),
        folder: z.string().default('INBOX'),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppGetAttachmentData(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_open_attachment',
    {
      title: 'Open Attachment With System App',
      description: 'App-only tool to materialize an attachment in tmpdir and open it with macOS default viewer.',
      inputSchema: {
        account: z.string().min(1),
        uid: z.number().int().positive(),
        index: z.number().int().min(0),
        folder: z.string().default('INBOX'),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppOpenAttachment(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_open_external',
    {
      title: 'Open External URL',
      description: 'App-only tool to open a validated http/https/mailto URL in the system browser.',
      inputSchema: {
        url: z.string().min(1),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppOpenExternal(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_cache_maintenance',
    {
      title: 'Run Cache Maintenance',
      description: 'App-only tool to prune expired bodies, vacuum SQLite, or clear cache.',
      inputSchema: {
        action: z.enum(['prune', 'vacuum', 'clear']),
        account: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppCacheMaintenance(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_cache_settings',
    {
      title: 'Update Cache Settings',
      description: 'App-only tool to update local SQLite cache retention and size limits.',
      inputSchema: {
        patch: z.object({
          enabled: z.boolean().optional(),
          initialSyncCount: z.number().int().optional(),
          olderPageSize: z.number().int().optional(),
          prefetchBodyCount: z.number().int().optional(),
          bodyRetentionDays: z.number().int().optional(),
          maxCacheMB: z.number().int().optional(),
          staleAfterSeconds: z.number().int().optional(),
        }),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppUpdateCacheSettings(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_vault_init',
    {
      title: 'Initialize Local Vault',
      description: 'App-only tool to initialize AES-256-GCM local vault.',
      inputSchema: {
        unlockMode: z.enum(['keychain', 'keyfile', 'passphrase']),
        masterKey: z.string().optional(),
        overwrite: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppVaultInit(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_vault_set',
    {
      title: 'Set Local Vault Secret',
      description: 'App-only tool to store an encrypted secret in vault.enc.',
      inputSchema: {
        key: z.string().min(1),
        value: z.string().min(1),
        masterKey: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppVaultSet(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_vault_delete',
    {
      title: 'Delete Local Vault Secret',
      description: 'App-only tool to delete a secret key from vault.enc.',
      inputSchema: {
        key: z.string().min(1),
        masterKey: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppVaultDelete(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_save_account',
    {
      title: 'Save Account Configuration',
      description: 'App-only tool to add or update an email account and optionally save its secret to local vault.',
      inputSchema: {
        id: z.string().min(1),
        label: z.string().optional(),
        provider: z.enum(['163', '126', 'yeah', 'gmail', 'qq', 'custom']),
        email: z.string().min(3),
        username: z.string().optional(),
        authMode: z.enum(['password', 'oauth2']),
        secretRef: z.string().optional(),
        secretValue: z.string().optional(),
        masterKey: z.string().optional(),
        oauth2: z
          .object({
            clientIdRef: z.string(),
            clientSecretRef: z.string(),
            refreshTokenRef: z.string(),
            tokenUrl: z.string().optional(),
          })
          .optional(),
        opAccount: z.string().optional(),
        imapHost: z.string().optional(),
        imapPort: z.number().int().optional(),
        imapSecure: z.boolean().optional(),
        sendId: z.boolean().optional(),
        smtpHost: z.string().optional(),
        smtpPort: z.number().int().optional(),
        smtpSecure: z.boolean().optional(),
        proxy: z.string().optional(),
        policy: z
          .object({
            allowRead: z.boolean().optional(),
            allowDraft: z.boolean().optional(),
            allowMarkRead: z.boolean().optional(),
            allowMove: z.boolean().optional(),
            allowSend: z.boolean().optional(),
            allowDelete: z.boolean().optional(),
          })
          .optional(),
        enabled: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppSaveAccount(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_remove_account',
    {
      title: 'Remove Account Configuration',
      description: 'App-only tool to remove an email account.',
      inputSchema: {
        id: z.string().min(1),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppRemoveAccount(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_policy',
    {
      title: 'Update Account Policy',
      description: 'App-only tool to toggle permission policy flags for an account.',
      inputSchema: {
        id: z.string().min(1),
        policy: z.object({
          allowRead: z.boolean().optional(),
          allowDraft: z.boolean().optional(),
          allowMarkRead: z.boolean().optional(),
          allowMove: z.boolean().optional(),
          allowSend: z.boolean().optional(),
          allowDelete: z.boolean().optional(),
        }),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppUpdatePolicy(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_google_import_oauth',
    {
      title: 'Import Google OAuth2 Desktop Credentials',
      description: 'App-only tool to import Google OAuth2 client JSON into local encrypted vault.',
      inputSchema: {
        jsonContent: z.string().optional(),
        filePath: z.string().optional(),
        masterKey: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppGoogleImportOAuth(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_google_oauth_start',
    {
      title: 'Start Google Loopback PKCE OAuth2 Login',
      description: 'App-only tool to start a local loopback PKCE browser login session for Gmail.',
      inputSchema: {
        accountId: z.string().optional(),
        label: z.string().optional(),
        proxy: z.string().optional(),
        openBrowser: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppGoogleOAuthStart(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_google_oauth_status',
    {
      title: 'Poll Google OAuth2 Login Session Status',
      description: 'App-only tool to check status of an active Google OAuth2 loopback login.',
      inputSchema: {
        sessionId: z.string().min(1),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppGoogleOAuthStatus(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_google_oauth_cancel',
    {
      title: 'Cancel Google OAuth2 Login Session',
      description: 'App-only tool to cancel an active Google OAuth2 loopback login.',
      inputSchema: {
        sessionId: z.string().min(1),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppGoogleOAuthCancel(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_get_status',
    {
      title: 'Get App Update Status',
      description: 'App-only tool to inspect current update state and preferences.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      try {
        return okResult(await handleAppUpdateGetStatus());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_check',
    {
      title: 'Check for App Updates',
      description: 'App-only tool to check GitHub Releases or custom feed for updates.',
      inputSchema: {
        force: z.boolean().optional(),
        trigger: z.enum(['manual', 'auto']).optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppUpdateCheck(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_download',
    {
      title: 'Download Verified Update DMG',
      description: 'App-only tool to start downloading and SHA-256 verifying the latest DMG.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      try {
        return okResult(await handleAppUpdateDownload());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_cancel_download',
    {
      title: 'Cancel Active Update Download',
      description: 'App-only tool to abort an in-progress update download.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      try {
        return okResult(await handleAppUpdateCancelDownload());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_install',
    {
      title: 'Install Update and Relaunch',
      description: 'App-only tool to verify and atomically replace Mail Hub.app on macOS.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      try {
        return okResult(await handleAppUpdateInstall());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'app_update_settings',
    {
      title: 'Update Auto-Update Preferences',
      description: 'App-only tool to save update behavior, interval, proxy, or feed settings.',
      inputSchema: {
        patch: z.object({
          autoCheck: z.boolean().optional(),
          behavior: z.enum(['notify', 'auto_download']).optional(),
          checkIntervalHours: z.number().int().min(1).max(168).optional(),
          feedUrl: z.string().optional(),
          mirrorBaseUrl: z.string().optional(),
          proxy: z.string().optional(),
          skippedVersion: z.string().optional(),
        }),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      try {
        return okResult(await handleAppUpdateSettings(args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

export async function startMcpServer(): Promise<void> {
  const server = createMailHubMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  process.argv[1] &&
  (process.argv[1].endsWith('/mcp.js') || process.argv[1].endsWith('\\mcp.js'));

if (isEntrypoint) {
  startMcpServer().catch((err) => {
    console.error('mail-hub MCP server fatal error:', err);
    process.exit(1);
  });
}
