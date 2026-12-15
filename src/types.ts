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

export interface OAuth2Config {
  clientIdRef: string;
  clientSecretRef: string;
  refreshTokenRef: string;
  tokenUrl?: string;
}

export interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  sendId?: boolean;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
}

export interface AccountConfig {
  id: string;
  label?: string;
  provider: ProviderType;
  email: string;
  username?: string;
  authMode: AuthMode;
  secretRef?: string;
  oauth2?: OAuth2Config;
  opAccount?: string;
  imap: ImapConfig;
  smtp: SmtpConfig;
  proxy?: string;
  policy: AccountPolicy;
  enabled: boolean;
  createdAt: string;
}

export interface AccountsFile {
  version: 1;
  accounts: AccountConfig[];
}

export interface RedactedAccountInfo {
  id: string;
  label?: string;
  provider: ProviderType;
  email: string;
  username?: string;
  authMode: AuthMode;
  secretBackend: 'vault' | '1password' | 'env' | 'oauth2' | 'unknown';
  secretRefPreview?: string;
  oauth2?: OAuth2Config;
  opAccount?: string;
  imap: ImapConfig;
  smtp: SmtpConfig;
  hasProxy: boolean;
  proxy?: string;
  policy: AccountPolicy;
  enabled: boolean;
  createdAt: string;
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
  uidValidity?: number;
  uidNext?: number;
  cachedCount?: number;
  oldestSyncedUid?: number | null;
  lastSyncAt?: number | null;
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
  htmlBody?: string;
  htmlBodyIncluded: boolean;
  truncated: boolean;
  attachments: AttachmentMeta[];
  fromCache?: boolean;
}

export interface MessageViewResult {
  detail: EmailDetail;
  html?: string;
}

export interface SearchOptions {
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
}

export interface OutgoingAttachmentInput {
  path?: string;
  filename?: string;
  contentBase64?: string;
  contentType?: string;
}

export interface ForwardFromInput {
  account: string;
  folder?: string;
  uid: number;
  includeAttachments?: boolean;
}

export interface DraftInput {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  text?: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachmentInput[];
  forwardFrom?: ForwardFromInput;
}

export type PolicyAction = 'read' | 'draft' | 'markRead' | 'move' | 'send' | 'delete';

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

export interface AppSettings {
  version: 1;
  cache: CacheSettings;
  update: UpdateSettings;
}

export interface ReleaseAssetInfo {
  filename: string;
  url: string;
  sha256: string;
  size?: number;
}

export interface LatestReleaseManifest {
  version: string;
  tag: string;
  publishedAt?: string;
  notes?: string;
  releaseUrl?: string;
  assets: {
    arm64?: ReleaseAssetInfo;
    x64?: ReleaseAssetInfo;
  };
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

export interface SyncFolderResult {
  path: string;
  newCount: number;
  updatedCount: number;
  deletedCount: number;
  skipped: boolean;
  error?: string;
}

export interface SyncAccountResult {
  accountId: string;
  folders: SyncFolderResult[];
  lastSyncAt: number;
  error?: string;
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
