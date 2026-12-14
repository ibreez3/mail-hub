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

export interface FolderInfo {
  path: string;
  name: string;
  specialUse?: string;
  messages?: number;
  unseen?: number;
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
  date?: string;
  flags: string[];
  seen: boolean;
  flagged: boolean;
  size?: number;
}

export interface AttachmentMeta {
  index: number;
  filename?: string;
  contentType: string;
  size: number;
  contentDisposition?: string;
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
}

export interface SearchOptions {
  folder?: string;
  query?: string;
  from?: string;
  to?: string;
  subject?: string;
  unseenOnly?: boolean;
  since?: string;
  before?: string;
  limit?: number;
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
}

export type PolicyAction = 'read' | 'draft' | 'markRead' | 'move' | 'send' | 'delete';
