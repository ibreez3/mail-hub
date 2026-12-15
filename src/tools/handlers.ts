import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getAccount,
  getAccountsFilePath,
  getConfigDir,
  listAccounts,
  redactAccountForDisplay,
  removeAccount,
  updateAccountPolicy,
  upsertAccount,
} from '../config.js';
import {
  archiveFolderFor,
  createAccountDraft,
  deleteAccountEmail,
  getAttachmentData,
  getMailboxOverview,
  getMessageView,
  junkFolderFor,
  listAccountFolders,
  listEmails,
  markAccountEmail,
  moveAccountEmail,
  readAccountEmail,
  sendAccountEmail,
  testAccountConnection,
} from '../mail/client.js';
import {
  cancelGoogleOAuthSession,
  getGoogleOAuthAppStatus,
  getGoogleOAuthSessionStatus,
  importGoogleOAuthCredentials,
  startGoogleOAuthSession,
} from '../mail/google-oauth-flow.js';
import { DEFAULT_POLICY, getProviderPreset, PROVIDER_PRESETS } from '../mail/presets.js';
import { checkOnePasswordAvailable } from '../secrets/onepassword.js';
import {
  getVaultStatus,
  initVault,
  isKeychainAllowed,
  vaultDelete,
  vaultExists,
  vaultSet,
} from '../secrets/vault.js';
import {
  clearCache,
  deleteAccountCache,
  getCacheStats,
  pruneCache,
  vacuumCache,
} from '../store/repo.js';
import { getSettings, updateCacheSettings, updateUpdateSettings } from '../store/settings.js';
import { getSyncStatus, syncAccount, syncAll } from '../store/sync.js';
import {
  cancelUpdateDownload,
  checkForUpdates,
  getUpdateStatus,
  installDownloadedUpdate,
  startUpdateDownload,
} from '../updater/index.js';
import type {
  AccountConfig,
  AccountPolicy,
  AuthMode,
  CacheSettings,
  ForwardFromInput,
  MailboxScope,
  OutgoingAttachmentInput,
  ProviderType,
  UpdateSettings,
} from '../types.js';

const ENGINE_CTX = { interactive: false };
const MAX_INLINE_PREVIEW_BYTES = 15 * 1024 * 1024;

export function getAgentIntegrationConfigs() {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(currentDir, '../../..');
  const runMcpScript = path.join(projectRoot, 'scripts', 'run-mcp.sh');
  const mcpCommand = fs.existsSync(runMcpScript) ? runMcpScript : 'mail-hub-mcp';
  const cliCommand = 'mail-hub';

  return {
    mcpCommand,
    cliCommand,
    antigravity: JSON.stringify(
      {
        mcpServers: {
          'mail-hub': {
            command: mcpCommand,
            args: [],
          },
        },
      },
      null,
      2
    ),
    claudeDesktop: JSON.stringify(
      {
        mcpServers: {
          'mail-hub': {
            command: mcpCommand,
            args: [],
          },
        },
      },
      null,
      2
    ),
    claudeCode: `claude mcp add mail-hub -- "${mcpCommand}"`,
    codexToml: `[mcp_servers.mail-hub]\ncommand = "${mcpCommand}"\nargs = []`,
    cursor: JSON.stringify(
      {
        mcpServers: {
          'mail-hub': {
            command: mcpCommand,
            args: [],
          },
        },
      },
      null,
      2
    ),
  };
}

export async function handleListAccounts() {
  const accounts = listAccounts().map(redactAccountForDisplay);
  return { count: accounts.length, accounts };
}

export async function handleTestAccount(args: { account: string }) {
  return testAccountConnection(args.account, ENGINE_CTX);
}

export async function handleListFolders(args: { account: string }) {
  const folders = await listAccountFolders(args.account, ENGINE_CTX);
  return { account: args.account, folders };
}

export async function handleListMailboxes(args: { account?: string } = {}) {
  return getMailboxOverview(args.account);
}

export async function handleSyncMailbox(args: {
  account?: string;
  folder?: string;
  olderPage?: boolean;
  wait?: boolean;
}) {
  const acct = args.account?.trim();
  const wait = args.wait ?? true;

  if (!acct || acct.toLowerCase() === 'all') {
    return syncAll({
      wait,
      folders: args.folder ? [args.folder] : undefined,
      olderPage: Boolean(args.olderPage),
    });
  }

  if (!wait) {
    syncAccount(acct, {
      folders: args.folder ? [args.folder] : undefined,
      olderPage: Boolean(args.olderPage),
    }).catch(() => {});
    return {
      started: true,
      accounts: [acct],
    };
  }

  return syncAccount(acct, {
    folders: args.folder ? [args.folder] : undefined,
    olderPage: Boolean(args.olderPage),
  });
}

export async function handleGetSyncStatus() {
  return { statuses: getSyncStatus() };
}

export async function handleSearchEmails(args: {
  account?: string;
  folder?: string;
  mailbox?: MailboxScope;
  query?: string;
  from?: string;
  to?: string;
  subject?: string;
  unseenOnly?: boolean;
  flaggedOnly?: boolean;
  hasAttachments?: boolean;
  since?: string;
  before?: string;
  limit?: number;
  offset?: number;
  source?: 'auto' | 'cache' | 'server';
}) {
  return listEmails(
    args.account,
    {
      folder: args.folder,
      mailbox: args.mailbox,
      query: args.query,
      from: args.from,
      to: args.to,
      subject: args.subject,
      unseenOnly: args.unseenOnly,
      flaggedOnly: args.flaggedOnly,
      hasAttachments: args.hasAttachments,
      since: args.since,
      before: args.before,
      limit: args.limit ?? 50,
      offset: args.offset ?? 0,
      source: args.source ?? 'auto',
    },
    ENGINE_CTX
  );
}

export async function handleReadEmail(args: {
  account: string;
  uid: number;
  folder?: string;
  maxBodyChars?: number;
  format?: 'text' | 'html' | 'both';
}) {
  return readAccountEmail(
    args.account,
    args.uid,
    {
      folder: args.folder || 'INBOX',
      maxBodyChars: args.maxBodyChars ?? 20_000,
      format: args.format ?? 'text',
    },
    ENGINE_CTX
  );
}

export async function handleGetAttachment(args: {
  account: string;
  uid: number;
  index: number;
  folder?: string;
  saveDir?: string;
}) {
  const { saveAttachment } = await import('../mail/client.js');
  return saveAttachment(
    args.account,
    args.folder || 'INBOX',
    args.uid,
    args.index,
    args.saveDir,
    ENGINE_CTX
  );
}

export async function handleCacheStats() {
  return getCacheStats();
}

export async function handleCreateDraft(args: {
  account: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  cc?: string | string[];
  bcc?: string | string[];
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachmentInput[];
  forwardFrom?: ForwardFromInput;
}) {
  const { account, ...draftInput } = args;
  return createAccountDraft(account, draftInput, ENGINE_CTX);
}

export async function handleSendEmail(args: {
  account: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  cc?: string | string[];
  bcc?: string | string[];
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachmentInput[];
  forwardFrom?: ForwardFromInput;
}) {
  const { account, ...sendInput } = args;
  getAccount(account);
  return sendAccountEmail(account, sendInput, ENGINE_CTX);
}

export async function handleMarkEmail(args: {
  account: string;
  uid: number;
  folder?: string;
  seen?: boolean;
  flagged?: boolean;
}) {
  return markAccountEmail(
    args.account,
    args.uid,
    { folder: args.folder || 'INBOX', seen: args.seen, flagged: args.flagged },
    ENGINE_CTX
  );
}

export async function handleMoveEmail(args: {
  account: string;
  uid: number;
  fromFolder: string;
  toFolder: string;
}) {
  let targetFolder = args.toFolder;
  if (targetFolder === '@archive') {
    targetFolder = await archiveFolderFor(args.account, ENGINE_CTX);
  } else if (targetFolder === '@junk') {
    targetFolder = await junkFolderFor(args.account, ENGINE_CTX);
  }
  return moveAccountEmail(args.account, args.uid, args.fromFolder, targetFolder, ENGINE_CTX);
}

export async function handleDeleteEmail(args: {
  account: string;
  uid: number;
  folder?: string;
  permanent?: boolean;
}) {
  return deleteAccountEmail(
    args.account,
    args.uid,
    { folder: args.folder || 'INBOX', permanent: args.permanent },
    ENGINE_CTX
  );
}

export async function handleOpenMailHub(args: { view?: 'inbox' | 'accounts' | 'agents' }) {
  const bootstrap = await handleAppGetBootstrap();
  return {
    initialView: args.view || 'inbox',
    ...bootstrap,
  };
}

// --- App-only handlers (hidden from LLM models in MCP) ---

export async function handleAppGetBootstrap() {
  const [accountsRes, vaultStatus, onePassword] = await Promise.all([
    handleListAccounts(),
    getVaultStatus(),
    checkOnePasswordAvailable(),
  ]);

  return {
    configDir: getConfigDir(),
    accountsFile: getAccountsFilePath(),
    platform: os.platform(),
    accounts: accountsRes.accounts,
    presets: PROVIDER_PRESETS,
    vault: vaultStatus,
    onePassword,
    googleOAuthApp: getGoogleOAuthAppStatus(),
    agentConfigs: getAgentIntegrationConfigs(),
    settings: getSettings(),
    cacheStats: getCacheStats(),
    updateStatus: getUpdateStatus(),
  };
}

export async function handleAppGetMessageView(args: {
  account: string;
  uid: number;
  folder?: string;
}) {
  return getMessageView(args.account, args.folder || 'INBOX', args.uid, ENGINE_CTX);
}

export async function handleAppGetAttachmentData(args: {
  account: string;
  uid: number;
  index: number;
  folder?: string;
}) {
  const data = await getAttachmentData(
    args.account,
    args.folder || 'INBOX',
    args.uid,
    args.index,
    ENGINE_CTX
  );
  if (data.size > MAX_INLINE_PREVIEW_BYTES) {
    throw new Error('附件超过 15 MB，请使用「存储」保存到本地后打开。');
  }
  return {
    filename: data.filename,
    contentType: data.contentType,
    size: data.size,
    contentBase64: data.content.toString('base64'),
  };
}

export async function handleAppOpenAttachment(args: {
  account: string;
  uid: number;
  index: number;
  folder?: string;
}) {
  const data = await getAttachmentData(
    args.account,
    args.folder || 'INBOX',
    args.uid,
    args.index,
    ENGINE_CTX
  );
  const subDir = path.join(os.tmpdir(), 'mail-hub-attachments', crypto.randomBytes(6).toString('hex'));
  fs.mkdirSync(subDir, { recursive: true, mode: 0o700 });
  const filePath = path.join(subDir, data.filename);
  fs.writeFileSync(filePath, data.content, { mode: 0o600 });

  if (process.platform === 'darwin') {
    execFile('open', [filePath], () => {});
    return { opened: true, path: filePath, filename: data.filename };
  }
  return { opened: false, path: filePath, filename: data.filename };
}

export async function handleAppOpenExternal(args: { url: string }) {
  let parsed: URL;
  try {
    parsed = new URL(args.url);
  } catch {
    throw new Error('Invalid URL.');
  }
  const allowed = parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  if (!allowed) {
    throw new Error(`Unsupported URL protocol '${parsed.protocol}'. Only http, https, and mailto are allowed.`);
  }
  if (process.platform === 'darwin') {
    execFile('open', [parsed.toString()], () => {});
    return { opened: true, url: parsed.toString() };
  }
  if (process.platform === 'linux') {
    execFile('xdg-open', [parsed.toString()], () => {});
    return { opened: true, url: parsed.toString() };
  }
  return { opened: false, url: parsed.toString() };
}

export async function handleAppCacheMaintenance(args: {
  action: 'prune' | 'vacuum' | 'clear';
  account?: string;
}) {
  let result: unknown;
  if (args.action === 'prune') {
    result = pruneCache(getSettings().cache);
  } else if (args.action === 'vacuum') {
    result = vacuumCache();
  } else if (args.action === 'clear') {
    result = clearCache(args.account);
  } else {
    throw new Error(`Unsupported cache maintenance action: ${String(args.action)}`);
  }
  return {
    action: args.action,
    result,
    cacheStats: getCacheStats(),
  };
}

export async function handleAppUpdateCacheSettings(args: {
  patch: Partial<CacheSettings>;
}) {
  const settings = updateCacheSettings(args.patch || {});
  return {
    settings,
    cacheStats: getCacheStats(),
  };
}

export async function handleAppUpdateGetStatus() {
  return {
    status: getUpdateStatus(),
    settings: getSettings().update,
  };
}

export async function handleAppUpdateCheck(args: {
  force?: boolean;
  trigger?: 'manual' | 'auto';
}) {
  const status = await checkForUpdates({
    force: Boolean(args?.force),
    trigger: args?.trigger === 'auto' ? 'auto' : 'manual',
  });
  return {
    status,
    settings: getSettings().update,
  };
}

export async function handleAppUpdateDownload() {
  const status = await startUpdateDownload();
  return { status };
}

export async function handleAppUpdateCancelDownload() {
  return { status: cancelUpdateDownload() };
}

export async function handleAppUpdateInstall() {
  const status = await installDownloadedUpdate();
  return { status };
}

export async function handleAppUpdateSettings(args: {
  patch: Partial<UpdateSettings>;
}) {
  const settings = updateUpdateSettings(args.patch || {});
  return {
    settings: settings.update,
    status: getUpdateStatus(),
  };
}

export async function handleAppVaultInit(args: {
  unlockMode: 'keychain' | 'keyfile' | 'passphrase';
  masterKey?: string;
  overwrite?: boolean;
}) {
  const res = await initVault({
    storeInKeychain: args.unlockMode === 'keychain',
    storeInKeyfile: args.unlockMode === 'keyfile',
    masterKey: args.unlockMode === 'passphrase' ? args.masterKey : undefined,
    overwrite: Boolean(args.overwrite),
    interactive: false,
  });
  return {
    ...res,
    vault: await getVaultStatus(),
  };
}

export async function handleAppVaultSet(args: {
  key: string;
  value: string;
  masterKey?: string;
}) {
  await vaultSet(args.key, args.value, {
    interactive: false,
    masterKey: args.masterKey,
  });
  return {
    ok: true,
    key: args.key,
    ref: `vault://${args.key}`,
    vault: await getVaultStatus(),
  };
}

export async function handleAppVaultDelete(args: { key: string; masterKey?: string }) {
  const deleted = await vaultDelete(args.key, {
    interactive: false,
    masterKey: args.masterKey,
  });
  return {
    deleted,
    key: args.key,
    vault: await getVaultStatus(),
  };
}

export async function handleAppSaveAccount(args: {
  id: string;
  label?: string;
  provider: ProviderType;
  email: string;
  username?: string;
  authMode: AuthMode;
  secretRef?: string;
  secretValue?: string;
  masterKey?: string;
  oauth2?: {
    clientIdRef: string;
    clientSecretRef: string;
    refreshTokenRef: string;
    tokenUrl?: string;
  };
  opAccount?: string;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  sendId?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  proxy?: string;
  policy?: Partial<AccountPolicy>;
  enabled?: boolean;
}) {
  const existing = listAccounts().find((a) => a.id === args.id);
  const preset = getProviderPreset(args.provider);

  let resolvedSecretRef = args.secretRef ?? existing?.secretRef;
  if (args.authMode === 'password' && args.secretValue && args.secretValue.trim()) {
    if (!vaultExists()) {
      const useKeychain = isKeychainAllowed();
      await initVault({
        storeInKeychain: useKeychain,
        storeInKeyfile: !useKeychain,
        interactive: false,
      });
    }
    const secretKey = `${args.id}_password`;
    await vaultSet(secretKey, args.secretValue.trim(), {
      interactive: false,
      masterKey: args.masterKey,
    });
    resolvedSecretRef = `vault://${secretKey}`;
  }

  const account: AccountConfig = {
    id: args.id.trim(),
    label: args.label?.trim() || undefined,
    provider: args.provider,
    email: args.email.trim(),
    username: args.username?.trim() || undefined,
    authMode: args.authMode,
    secretRef: args.authMode === 'password' ? resolvedSecretRef : undefined,
    oauth2:
      args.authMode === 'oauth2'
        ? {
            clientIdRef: args.oauth2?.clientIdRef?.trim() || existing?.oauth2?.clientIdRef || '',
            clientSecretRef:
              args.oauth2?.clientSecretRef?.trim() || existing?.oauth2?.clientSecretRef || '',
            refreshTokenRef:
              args.oauth2?.refreshTokenRef?.trim() || existing?.oauth2?.refreshTokenRef || '',
            tokenUrl: args.oauth2?.tokenUrl?.trim() || existing?.oauth2?.tokenUrl,
          }
        : undefined,
    opAccount: args.opAccount?.trim() || undefined,
    imap: {
      host: args.imapHost?.trim() || preset.imap.host,
      port: args.imapPort ?? preset.imap.port,
      secure: args.imapSecure ?? preset.imap.secure,
      sendId: args.sendId ?? preset.imap.sendId,
    },
    smtp: {
      host: args.smtpHost?.trim() || preset.smtp.host,
      port: args.smtpPort ?? preset.smtp.port,
      secure: args.smtpSecure ?? preset.smtp.secure,
    },
    proxy: args.proxy?.trim() || undefined,
    policy: {
      ...(existing?.policy || DEFAULT_POLICY),
      ...(args.policy || {}),
    },
    enabled: args.enabled ?? existing?.enabled ?? true,
    createdAt: existing?.createdAt || new Date().toISOString(),
  };

  upsertAccount(account);
  return {
    account: redactAccountForDisplay(account),
    vault: await getVaultStatus(),
  };
}

export async function handleAppRemoveAccount(args: { id: string }) {
  const removed = removeAccount(args.id);
  if (removed) {
    deleteAccountCache(args.id);
  }
  return { removed, id: args.id };
}

export async function handleAppUpdatePolicy(args: {
  id: string;
  policy: Partial<AccountPolicy>;
}) {
  const updated = updateAccountPolicy(args.id, args.policy);
  return redactAccountForDisplay(updated);
}

export async function handleAppGoogleImportOAuth(args: {
  jsonContent?: string;
  filePath?: string;
  masterKey?: string;
}) {
  let content = args.jsonContent;
  if (!content && args.filePath) {
    content = fs.readFileSync(path.resolve(args.filePath), 'utf8');
  }
  if (!content) {
    throw new Error('Provide either jsonContent or filePath.');
  }
  const googleOAuthApp = await importGoogleOAuthCredentials(content, {
    interactive: false,
    masterKey: args.masterKey,
  });
  return {
    googleOAuthApp,
    vault: await getVaultStatus(),
  };
}

export async function handleAppGoogleOAuthStart(args: {
  accountId?: string;
  label?: string;
  proxy?: string;
  openBrowser?: boolean;
}) {
  const session = await startGoogleOAuthSession({
    accountId: args.accountId,
    label: args.label,
    proxy: args.proxy,
    openBrowser: args.openBrowser ?? true,
    interactive: false,
  });
  return {
    sessionId: session.sessionId,
    status: session.status,
    authUrl: session.authUrl,
    redirectUri: session.redirectUri,
  };
}

export async function handleAppGoogleOAuthStatus(args: { sessionId: string }) {
  return getGoogleOAuthSessionStatus(args.sessionId);
}

export async function handleAppGoogleOAuthCancel(args: { sessionId: string }) {
  return cancelGoogleOAuthSession(args.sessionId);
}

export async function dispatchToolCall(
  name: string,
  args: Record<string, unknown> = {}
): Promise<unknown> {
  switch (name) {
    case 'list_accounts':
      return handleListAccounts();
    case 'test_account':
      return handleTestAccount(args as Parameters<typeof handleTestAccount>[0]);
    case 'list_folders':
      return handleListFolders(args as Parameters<typeof handleListFolders>[0]);
    case 'list_mailboxes':
      return handleListMailboxes(args as Parameters<typeof handleListMailboxes>[0]);
    case 'sync_mailbox':
      return handleSyncMailbox(args as Parameters<typeof handleSyncMailbox>[0]);
    case 'get_sync_status':
      return handleGetSyncStatus();
    case 'search_emails':
      return handleSearchEmails(args as Parameters<typeof handleSearchEmails>[0]);
    case 'read_email':
      return handleReadEmail(args as Parameters<typeof handleReadEmail>[0]);
    case 'get_attachment':
      return handleGetAttachment(args as Parameters<typeof handleGetAttachment>[0]);
    case 'cache_stats':
      return handleCacheStats();
    case 'create_draft':
      return handleCreateDraft(args as Parameters<typeof handleCreateDraft>[0]);
    case 'send_email':
      return handleSendEmail(args as Parameters<typeof handleSendEmail>[0]);
    case 'mark_email':
      return handleMarkEmail(args as Parameters<typeof handleMarkEmail>[0]);
    case 'move_email':
      return handleMoveEmail(args as Parameters<typeof handleMoveEmail>[0]);
    case 'delete_email':
      return handleDeleteEmail(args as Parameters<typeof handleDeleteEmail>[0]);
    case 'open_mail_hub':
      return handleOpenMailHub(args as Parameters<typeof handleOpenMailHub>[0]);
    case 'app_get_bootstrap':
      return handleAppGetBootstrap();
    case 'app_get_message_view':
      return handleAppGetMessageView(args as Parameters<typeof handleAppGetMessageView>[0]);
    case 'app_get_attachment_data':
      return handleAppGetAttachmentData(args as Parameters<typeof handleAppGetAttachmentData>[0]);
    case 'app_open_attachment':
      return handleAppOpenAttachment(args as Parameters<typeof handleAppOpenAttachment>[0]);
    case 'app_open_external':
      return handleAppOpenExternal(args as Parameters<typeof handleAppOpenExternal>[0]);
    case 'app_cache_maintenance':
      return handleAppCacheMaintenance(args as Parameters<typeof handleAppCacheMaintenance>[0]);
    case 'app_update_cache_settings':
      return handleAppUpdateCacheSettings(args as Parameters<typeof handleAppUpdateCacheSettings>[0]);
    case 'app_vault_init':
      return handleAppVaultInit(args as Parameters<typeof handleAppVaultInit>[0]);
    case 'app_vault_set':
      return handleAppVaultSet(args as Parameters<typeof handleAppVaultSet>[0]);
    case 'app_vault_delete':
      return handleAppVaultDelete(args as Parameters<typeof handleAppVaultDelete>[0]);
    case 'app_save_account':
      return handleAppSaveAccount(args as Parameters<typeof handleAppSaveAccount>[0]);
    case 'app_remove_account':
      return handleAppRemoveAccount(args as Parameters<typeof handleAppRemoveAccount>[0]);
    case 'app_update_policy':
      return handleAppUpdatePolicy(args as Parameters<typeof handleAppUpdatePolicy>[0]);
    case 'app_google_import_oauth':
      return handleAppGoogleImportOAuth(
        args as Parameters<typeof handleAppGoogleImportOAuth>[0]
      );
    case 'app_google_oauth_start':
      return handleAppGoogleOAuthStart(
        args as Parameters<typeof handleAppGoogleOAuthStart>[0]
      );
    case 'app_google_oauth_status':
      return handleAppGoogleOAuthStatus(
        args as Parameters<typeof handleAppGoogleOAuthStatus>[0]
      );
    case 'app_google_oauth_cancel':
      return handleAppGoogleOAuthCancel(
        args as Parameters<typeof handleAppGoogleOAuthCancel>[0]
      );
    case 'app_update_get_status':
      return handleAppUpdateGetStatus();
    case 'app_update_check':
      return handleAppUpdateCheck(args as Parameters<typeof handleAppUpdateCheck>[0]);
    case 'app_update_download':
      return handleAppUpdateDownload();
    case 'app_update_cancel_download':
      return handleAppUpdateCancelDownload();
    case 'app_update_install':
      return handleAppUpdateInstall();
    case 'app_update_settings':
      return handleAppUpdateSettings(args as Parameters<typeof handleAppUpdateSettings>[0]);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
