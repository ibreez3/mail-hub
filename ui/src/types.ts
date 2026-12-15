export type ViewTab = 'inbox' | 'accounts' | 'agents';

export type ProviderType = '163' | '126' | 'yeah' | 'gmail' | 'qq' | 'custom';
export type AuthMode = 'password' | 'oauth2';

export interface AccountPolicy {
  allowRead: boolean;
  allowDraft: boolean;
  allowMarkRead: boolean;
  allowMove: boolean;
  allowSend: boolean;
  allowDelete: boolean;
}

export interface RedactedAccount {
  id: string;
  label?: string;
  provider: ProviderType;
  email: string;
  username?: string;
  authMode: AuthMode;
  secretBackend: 'vault' | '1password' | 'env' | 'oauth2' | 'unknown';
  secretRefPreview?: string;
  oauth2?: {
    clientIdRef: string;
    clientSecretRef: string;
    refreshTokenRef: string;
    tokenUrl?: string;
  };
  opAccount?: string;
  imap: { host: string; port: number; secure: boolean; sendId?: boolean };
  smtp: { host: string; port: number; secure: boolean };
  hasProxy: boolean;
  proxy?: string;
  policy: AccountPolicy;
  enabled: boolean;
  createdAt: string;
}

export interface ProviderPreset {
  provider: ProviderType;
  displayName: string;
  imap: { host: string; port: number; secure: boolean; sendId?: boolean };
  smtp: { host: string; port: number; secure: boolean };
  notes: string;
}

export interface VaultStatus {
  exists: boolean;
  vaultPath: string;
  keyfilePath: string;
  keyfileExists: boolean;
  keychainSupported: boolean;
  keychainHasMasterKey: boolean;
  canUnlock: boolean;
  keys: string[];
  unlockError?: string;
}

export interface OnePasswordStatus {
  available: boolean;
  version?: string;
  error?: string;
}

export interface GoogleOAuthAppStatus {
  configured: boolean;
  clientType?: 'installed' | 'web';
  projectId?: string;
  clientIdPreview?: string;
  updatedAt?: string;
}

export interface AgentIntegrationConfigs {
  mcpCommand: string;
  cliCommand: string;
  antigravity: string;
  claudeDesktop: string;
  claudeCode: string;
  codexToml: string;
  cursor: string;
}

export interface CacheSettings {
  enabled: boolean;
  initialSyncCount: number;
  olderPageSize: number;
  prefetchBodyCount: number;
  maxPrefetchBodyBytes: number;
  maxCachedAttachmentBytes: number;
  maxInlineImageBytes: number;
  bodyRetentionDays: number;
  maxCacheMB: number;
  staleAfterSeconds: number;
}

export type UpdateBehavior = 'notify' | 'auto_download';

export interface UpdateSettings {
  autoCheck: boolean;
  behavior: UpdateBehavior;
  checkIntervalHours: number;
  feedUrl?: string;
  mirrorBaseUrl?: string;
  proxy?: string;
  skippedVersion?: string;
}

export interface ReleaseAssetInfo {
  filename: string;
  url: string;
  sha256: string;
  size?: number;
}

export type UpdateStatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready_to_install'
  | 'installing'
  | 'error';

export interface UpdateStatus {
  currentVersion: string;
  platform: string;
  arch: string;
  installMode: 'macos-app' | 'source';
  appBundlePath?: string;
  canAutoInstall: boolean;
  phase: UpdateStatePhase;
  checkedAt: number | null;
  source?: 'custom-feed' | 'github-latest-json' | 'github-api';
  latest?: {
    version: string;
    tag: string;
    publishedAt?: string;
    notes?: string;
    releaseUrl?: string;
    asset?: ReleaseAssetInfo;
  };
  progress?: {
    downloadedBytes: number;
    totalBytes: number;
    percent: number;
    bytesPerSecond: number;
  };
  downloadedFilePath?: string;
  verifiedSha256?: string;
  error?: string;
}

export interface AppSettings {
  version: 1;
  cache: CacheSettings;
  update: UpdateSettings;
}

export interface CacheStats {
  dbPath: string;
  dbBytes: number;
  walBytes: number;
  totalDiskBytes: number;
  messagesCount: number;
  bodiesCount: number;
  blobsCount: number;
  rawTextBytes: number;
  compressedTextBytes: number;
  rawHtmlBytes: number;
  compressedHtmlBytes: number;
  rawBlobBytes: number;
  compressedBlobBytes: number;
  compressionRatio: number;
}

export interface BootstrapPayload {
  initialView?: ViewTab;
  configDir: string;
  accountsFile: string;
  platform: string;
  accounts: RedactedAccount[];
  presets: Record<ProviderType, ProviderPreset>;
  vault: VaultStatus;
  onePassword: OnePasswordStatus;
  googleOAuthApp: GoogleOAuthAppStatus;
  agentConfigs: AgentIntegrationConfigs;
  settings: AppSettings;
  cacheStats: CacheStats;
  updateStatus?: UpdateStatus;
}

export type FolderRole =
  | 'inbox'
  | 'drafts'
  | 'sent'
  | 'junk'
  | 'trash'
  | 'archive'
  | 'all'
  | 'flagged'
  | 'important';

export type MailboxScope =
  | 'inbox'
  | 'sent'
  | 'drafts'
  | 'junk'
  | 'trash'
  | 'archive'
  | 'flagged'
  | 'today'
  | 'unread';

export interface FolderInfo {
  path: string;
  name: string;
  delimiter?: string;
  specialUse?: string;
  role?: FolderRole | null;
  displayName?: string;
  selectable?: boolean;
  messages?: number;
  unseen?: number;
  cachedCount?: number;
  oldestSyncedUid?: number | null;
  lastSyncAt?: number | null;
}

export interface SyncAccountStatus {
  accountId: string;
  state: 'idle' | 'syncing' | 'error';
  progress?: {
    folder: string;
    index: number;
    total: number;
  };
  lastSyncAt: number | null;
  lastError: string | null;
}

export interface AccountMailboxOverview {
  accountId: string;
  label?: string;
  email: string;
  provider: ProviderType;
  enabled: boolean;
  folders: FolderInfo[];
  sync: SyncAccountStatus;
}

export interface MailboxOverview {
  unified: {
    inboxUnread: number;
    flagged: number;
    today: number;
    draftsCount: number;
  };
  accounts: AccountMailboxOverview[];
}

export interface AddressInfo {
  name?: string;
  address?: string;
}

export interface EmailSummary {
  uid: number;
  accountId: string;
  folder: string;
  messageId?: string;
  subject: string;
  from: AddressInfo[];
  to: AddressInfo[];
  cc?: AddressInfo[];
  date?: string;
  flags: string[];
  seen: boolean;
  flagged: boolean;
  answered?: boolean;
  hasAttachments?: boolean;
  preview?: string;
  size?: number;
}

export interface AttachmentMeta {
  index: number;
  filename?: string;
  contentType: string;
  size: number;
  contentDisposition?: string;
  contentId?: string;
  inline?: boolean;
}

export interface EmailDetail extends EmailSummary {
  cc: AddressInfo[];
  replyTo: AddressInfo[];
  inReplyTo?: string;
  references?: string[];
  textBody: string;
  htmlBodyIncluded: boolean;
  truncated: boolean;
  attachments: AttachmentMeta[];
  fromCache?: boolean;
}

export interface MessageViewResult {
  detail: EmailDetail;
  html?: string;
}
