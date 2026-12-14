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
