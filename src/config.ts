import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AccountConfig,
  AccountPolicy,
  AccountsFile,
  RedactedAccountInfo,
} from './types.js';

export function getConfigDir(): string {
  const override = process.env.MAIL_HUB_HOME?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), '.config', 'mail-hub');
}

export function getAccountsFilePath(): string {
  return path.join(getConfigDir(), 'accounts.json');
}

export function ensureConfigDir(): string {
  const dir = getConfigDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Ignore on filesystems that don't support chmod
  }
  return dir;
}

export function atomicWriteFile(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = path.join(dir, `.tmp-${path.basename(filePath)}-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
  try {
    fs.chmodSync(tmpPath, mode);
  } catch {
    // Ignore
  }
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, mode);
  } catch {
    // Ignore
  }
}

export function loadAccounts(): AccountsFile {
  const filePath = getAccountsFilePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, accounts: [] };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<AccountsFile>;
  if (!parsed || !Array.isArray(parsed.accounts)) {
    throw new Error(`Invalid accounts configuration in ${filePath}`);
  }
  return {
    version: 1,
    accounts: parsed.accounts,
  };
}

export function saveAccounts(data: AccountsFile): void {
  ensureConfigDir();
  const payload: AccountsFile = {
    version: 1,
    accounts: data.accounts,
  };
  atomicWriteFile(getAccountsFilePath(), JSON.stringify(payload, null, 2) + '\n', 0o600);
}

export function getAccount(id: string): AccountConfig {
  const data = loadAccounts();
  const account = data.accounts.find((a) => a.id === id);
  if (!account) {
    throw new Error(`Account '${id}' not found. Run 'mail-hub account list' to inspect configured accounts.`);
  }
  return account;
}

export function listAccounts(options?: { onlyEnabled?: boolean }): AccountConfig[] {
  const data = loadAccounts();
  if (options?.onlyEnabled) {
    return data.accounts.filter((a) => a.enabled);
  }
  return data.accounts;
}

export function upsertAccount(account: AccountConfig): AccountConfig {
  validateAccountConfig(account);
  const data = loadAccounts();
  const idx = data.accounts.findIndex((a) => a.id === account.id);
  if (idx >= 0) {
    data.accounts[idx] = account;
  } else {
    data.accounts.push(account);
  }
  saveAccounts(data);
  return account;
}

export function removeAccount(id: string): boolean {
  const data = loadAccounts();
  const before = data.accounts.length;
  data.accounts = data.accounts.filter((a) => a.id !== id);
  if (data.accounts.length === before) {
    return false;
  }
  saveAccounts(data);
  return true;
}

export function updateAccountPolicy(id: string, patch: Partial<AccountPolicy>): AccountConfig {
  const data = loadAccounts();
  const idx = data.accounts.findIndex((a) => a.id === id);
  if (idx < 0) {
    throw new Error(`Account '${id}' not found.`);
  }
  const updated: AccountConfig = {
    ...data.accounts[idx],
    policy: {
      ...data.accounts[idx].policy,
      ...patch,
    },
  };
  data.accounts[idx] = updated;
  saveAccounts(data);
  return updated;
}

const VALID_SECRET_PREFIXES = ['vault://', 'op://', 'env://'];

export function isValidSecretRef(ref: string | undefined): boolean {
  if (!ref) return false;
  return VALID_SECRET_PREFIXES.some((prefix) => ref.startsWith(prefix)) && ref.length > 7;
}

export function validateAccountConfig(account: AccountConfig): void {
  if (!/^[a-zA-Z0-9._-]+$/.test(account.id)) {
    throw new Error(`Invalid account id '${account.id}'. Use letters, numbers, '.', '_', or '-'.`);
  }
  if (!account.email || !account.email.includes('@')) {
    throw new Error(`Invalid email address '${account.email}'.`);
  }
  if (!account.imap?.host || !account.smtp?.host) {
    throw new Error(`Account '${account.id}' must specify both IMAP and SMTP hosts.`);
  }
  if (account.authMode === 'password') {
    if (!isValidSecretRef(account.secretRef)) {
      throw new Error(
        `Account '${account.id}' secretRef must start with vault://, op://, or env:// (never store plaintext passwords in accounts.json).`
      );
    }
  } else if (account.authMode === 'oauth2') {
    if (
      !account.oauth2 ||
      !isValidSecretRef(account.oauth2.clientIdRef) ||
      !isValidSecretRef(account.oauth2.clientSecretRef) ||
      !isValidSecretRef(account.oauth2.refreshTokenRef)
    ) {
      throw new Error(
        `Account '${account.id}' oauth2 refs (clientIdRef, clientSecretRef, refreshTokenRef) must use vault://, op://, or env://.`
      );
    }
  }
}

export function inferSecretBackend(ref?: string): RedactedAccountInfo['secretBackend'] {
  if (!ref) return 'unknown';
  if (ref.startsWith('vault://')) return 'vault';
  if (ref.startsWith('op://')) return '1password';
  if (ref.startsWith('env://')) return 'env';
  return 'unknown';
}

export function redactAccountForDisplay(account: AccountConfig): RedactedAccountInfo {
  const ref =
    account.authMode === 'oauth2'
      ? account.oauth2?.refreshTokenRef
      : account.secretRef;
  return {
    id: account.id,
    label: account.label,
    provider: account.provider,
    email: account.email,
    username: account.username,
    authMode: account.authMode,
    secretBackend: account.authMode === 'oauth2' ? 'oauth2' : inferSecretBackend(ref),
    secretRefPreview: ref,
    oauth2: account.oauth2,
    opAccount: account.opAccount,
    imap: account.imap,
    smtp: account.smtp,
    hasProxy: Boolean(account.proxy),
    proxy: account.proxy,
    policy: account.policy,
    enabled: account.enabled,
    createdAt: account.createdAt,
  };
}
