import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { atomicWriteFile, ensureConfigDir, getConfigDir } from '../config.js';

export interface VaultEnvelope {
  version: 1;
  kdf: 'scrypt';
  kdfParams: { N: number; r: number; p: number; keyLen: number };
  salt: string;
  cipher: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface VaultPayload {
  version: 1;
  secrets: Record<string, string>;
  updatedAt: string;
}

export interface VaultAccessOptions {
  masterKey?: string;
  interactive?: boolean;
}

const KEYCHAIN_SERVICE = 'mail-hub-master-key';
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 };

export function getVaultFilePath(): string {
  return path.join(getConfigDir(), 'vault.enc');
}

export function getMasterKeyFilePath(): string {
  return path.join(getConfigDir(), 'master.key');
}

export function vaultExists(): boolean {
  return fs.existsSync(getVaultFilePath());
}

export function generateRandomMasterKey(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function isKeychainAllowed(): boolean {
  if (process.platform !== 'darwin') {
    return false;
  }
  if (process.env.MAIL_HUB_DISABLE_KEYCHAIN === '1') {
    return false;
  }
  const override = process.env.MAIL_HUB_HOME?.trim();
  if (override) {
    const defaultDir = path.resolve(path.join(os.homedir(), '.config', 'mail-hub'));
    if (path.resolve(override) !== defaultDir) {
      return false;
    }
  }
  return true;
}

export function readMasterKeyFromKeychain(): string | undefined {
  if (!isKeychainAllowed()) {
    return undefined;
  }
  try {
    const account = os.userInfo().username;
    const out = execFileSync(
      'security',
      ['find-generic-password', '-a', account, '-s', KEYCHAIN_SERVICE, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const trimmed = out.trim();
    return trimmed || undefined;
  } catch {
    return undefined;
  }
}

export function saveMasterKeyToKeychain(masterKey: string): void {
  if (!isKeychainAllowed()) {
    throw new Error(
      'Refusing to write to macOS Keychain when MAIL_HUB_HOME is overridden or MAIL_HUB_DISABLE_KEYCHAIN=1.'
    );
  }
  const account = os.userInfo().username;
  execFileSync(
    'security',
    ['add-generic-password', '-a', account, '-s', KEYCHAIN_SERVICE, '-w', masterKey, '-U'],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
}

export async function promptHidden(promptText: string): Promise<string> {
  if (!process.stdin.isTTY && !fs.existsSync('/dev/tty')) {
    throw new Error('Cannot prompt for secret without an interactive TTY.');
  }

  return new Promise((resolve, reject) => {
    const inputStream = process.stdin.isTTY
      ? process.stdin
      : fs.createReadStream('/dev/tty');
    const outputStream = process.stderr;

    outputStream.write(promptText);
    const rl = readline.createInterface({
      input: inputStream,
      output: undefined,
      terminal: false,
    });

    const stdinAny = inputStream as NodeJS.ReadStream;
    const wasRaw = typeof stdinAny.isRaw === 'boolean' ? stdinAny.isRaw : false;
    if (typeof stdinAny.setRawMode === 'function') {
      try {
        stdinAny.setRawMode(true);
      } catch {
        // Ignore if raw mode is unavailable
      }
    }

    let buffer = '';
    const cleanup = () => {
      inputStream.removeListener('data', onData);
      if (typeof stdinAny.setRawMode === 'function') {
        try {
          stdinAny.setRawMode(wasRaw);
        } catch {
          // Ignore
        }
      }
      rl.close();
      if (!process.stdin.isTTY && 'destroy' in inputStream && typeof inputStream.destroy === 'function') {
        inputStream.destroy();
      }
    };

    const onData = (chunk: Buffer | string) => {
      const str = chunk.toString('utf8');
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          outputStream.write('\n');
          cleanup();
          resolve(buffer);
          return;
        }
        if (ch === '\u0003') {
          outputStream.write('\n');
          cleanup();
          reject(new Error('Prompt cancelled by user.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          buffer = buffer.slice(0, -1);
        } else {
          buffer += ch;
        }
      }
    };

    if (typeof stdinAny.setRawMode === 'function') {
      inputStream.on('data', onData);
      inputStream.resume();
    } else {
      rl.once('line', (line) => {
        cleanup();
        resolve(line);
      });
    }
  });
}

export async function resolveMasterKey(options: VaultAccessOptions = {}): Promise<string> {
  if (options.masterKey && options.masterKey.trim()) {
    return options.masterKey.trim();
  }

  const envKey = process.env.MAIL_HUB_MASTER_KEY?.trim();
  if (envKey) {
    return envKey;
  }

  const envKeyFile = process.env.MAIL_HUB_MASTER_KEY_FILE?.trim();
  if (envKeyFile) {
    if (!fs.existsSync(envKeyFile)) {
      throw new Error(`MAIL_HUB_MASTER_KEY_FILE does not exist: ${envKeyFile}`);
    }
    const content = fs.readFileSync(envKeyFile, 'utf8').trim();
    if (!content) {
      throw new Error(`MAIL_HUB_MASTER_KEY_FILE is empty: ${envKeyFile}`);
    }
    return content;
  }

  const keyFile = getMasterKeyFilePath();
  if (fs.existsSync(keyFile)) {
    const content = fs.readFileSync(keyFile, 'utf8').trim();
    if (content) {
      return content;
    }
  }

  const keychainKey = readMasterKeyFromKeychain();
  if (keychainKey) {
    return keychainKey;
  }

  if (options.interactive) {
    const entered = await promptHidden('Enter mail-hub vault master key: ');
    if (!entered.trim()) {
      throw new Error('Vault master key cannot be empty.');
    }
    return entered.trim();
  }

  throw new Error(
    'Unable to unlock mail-hub local vault in non-interactive mode. ' +
      'Initialize with `mail-hub vault init --keychain` (or `--keyfile`), ' +
      'or set MAIL_HUB_MASTER_KEY / MAIL_HUB_MASTER_KEY_FILE.'
  );
}

function deriveKey(masterKey: string, salt: Buffer, params = SCRYPT_PARAMS): Buffer {
  return crypto.scryptSync(masterKey, salt, params.keyLen, {
    N: params.N,
    r: params.r,
    p: params.p,
  });
}

function encryptPayload(payload: VaultPayload, masterKey: string): VaultEnvelope {
  const salt = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(masterKey, salt, SCRYPT_PARAMS);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    version: 1,
    kdf: 'scrypt',
    kdfParams: { ...SCRYPT_PARAMS },
    salt: salt.toString('base64'),
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptEnvelope(envelope: VaultEnvelope, masterKey: string): VaultPayload {
  if (envelope.version !== 1 || envelope.cipher !== 'aes-256-gcm' || envelope.kdf !== 'scrypt') {
    throw new Error('Unsupported vault envelope format.');
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const key = deriveKey(masterKey, salt, envelope.kdfParams);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  let decrypted: Buffer;
  try {
    decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Failed to decrypt vault.enc: invalid master key or tampered vault file.');
  }

  const parsed = JSON.parse(decrypted.toString('utf8')) as VaultPayload;
  if (!parsed || typeof parsed.secrets !== 'object' || parsed.secrets === null) {
    throw new Error('Corrupted vault payload.');
  }
  return parsed;
}

function writeVaultEnvelope(envelope: VaultEnvelope): void {
  ensureConfigDir();
  atomicWriteFile(getVaultFilePath(), JSON.stringify(envelope, null, 2) + '\n', 0o600);
}

function readVaultEnvelope(): VaultEnvelope {
  const vaultPath = getVaultFilePath();
  if (!fs.existsSync(vaultPath)) {
    throw new Error(
      `Local vault not initialized at ${vaultPath}. Run 'mail-hub vault init' first.`
    );
  }
  return JSON.parse(fs.readFileSync(vaultPath, 'utf8')) as VaultEnvelope;
}

export async function initVault(options: {
  masterKey?: string;
  storeInKeychain?: boolean;
  storeInKeyfile?: boolean;
  overwrite?: boolean;
  interactive?: boolean;
} = {}): Promise<{ vaultPath: string; unlockMode: 'keychain' | 'keyfile' | 'env' }> {
  ensureConfigDir();
  const vaultPath = getVaultFilePath();
  if (fs.existsSync(vaultPath) && !options.overwrite) {
    throw new Error(`Vault already exists at ${vaultPath}.`);
  }

  let masterKey = options.masterKey?.trim();
  let unlockMode: 'keychain' | 'keyfile' | 'env' = 'env';

  if (options.storeInKeychain) {
    masterKey = masterKey || generateRandomMasterKey();
    saveMasterKeyToKeychain(masterKey);
    unlockMode = 'keychain';
  } else if (options.storeInKeyfile) {
    masterKey = masterKey || generateRandomMasterKey();
    atomicWriteFile(getMasterKeyFilePath(), masterKey + '\n', 0o600);
    unlockMode = 'keyfile';
  } else {
    if (!masterKey) {
      if (options.interactive) {
        const first = await promptHidden('Create vault master passphrase: ');
        const second = await promptHidden('Confirm vault master passphrase: ');
        if (!first.trim() || first !== second) {
          throw new Error('Master passphrase is empty or does not match.');
        }
        masterKey = first.trim();
      } else {
        throw new Error('Master key required when initializing vault without --keychain or --keyfile.');
      }
    }
    unlockMode = 'env';
  }

  const emptyPayload: VaultPayload = {
    version: 1,
    secrets: {},
    updatedAt: new Date().toISOString(),
  };
  writeVaultEnvelope(encryptPayload(emptyPayload, masterKey));
  return { vaultPath, unlockMode };
}

export async function vaultSet(
  key: string,
  value: string,
  options: VaultAccessOptions = {}
): Promise<void> {
  if (!key || !key.trim()) {
    throw new Error('Secret key name cannot be empty.');
  }
  const masterKey = await resolveMasterKey(options);
  const envelope = readVaultEnvelope();
  const payload = decryptEnvelope(envelope, masterKey);
  payload.secrets[key.trim()] = value;
  payload.updatedAt = new Date().toISOString();
  writeVaultEnvelope(encryptPayload(payload, masterKey));
}

export async function vaultGet(
  key: string,
  options: VaultAccessOptions = {}
): Promise<string> {
  const masterKey = await resolveMasterKey(options);
  const envelope = readVaultEnvelope();
  const payload = decryptEnvelope(envelope, masterKey);
  const val = payload.secrets[key];
  if (val === undefined) {
    throw new Error(`Secret '${key}' not found in local vault.`);
  }
  return val;
}

export async function vaultDelete(
  key: string,
  options: VaultAccessOptions = {}
): Promise<boolean> {
  const masterKey = await resolveMasterKey(options);
  const envelope = readVaultEnvelope();
  const payload = decryptEnvelope(envelope, masterKey);
  if (!(key in payload.secrets)) {
    return false;
  }
  delete payload.secrets[key];
  payload.updatedAt = new Date().toISOString();
  writeVaultEnvelope(encryptPayload(payload, masterKey));
  return true;
}

export async function vaultListKeys(
  options: VaultAccessOptions = {}
): Promise<string[]> {
  const masterKey = await resolveMasterKey(options);
  const envelope = readVaultEnvelope();
  const payload = decryptEnvelope(envelope, masterKey);
  return Object.keys(payload.secrets).sort();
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

export async function getVaultStatus(): Promise<VaultStatus> {
  const vaultPath = getVaultFilePath();
  const keyfilePath = getMasterKeyFilePath();
  const exists = fs.existsSync(vaultPath);
  const keyfileExists = fs.existsSync(keyfilePath);
  const keychainSupported = isKeychainAllowed();
  const keychainHasMasterKey = Boolean(readMasterKeyFromKeychain());

  if (!exists) {
    return {
      exists: false,
      vaultPath,
      keyfilePath,
      keyfileExists,
      keychainSupported,
      keychainHasMasterKey,
      canUnlock: false,
      keys: [],
    };
  }

  try {
    const keys = await vaultListKeys({ interactive: false });
    return {
      exists: true,
      vaultPath,
      keyfilePath,
      keyfileExists,
      keychainSupported,
      keychainHasMasterKey,
      canUnlock: true,
      keys,
    };
  } catch (err) {
    return {
      exists: true,
      vaultPath,
      keyfilePath,
      keyfileExists,
      keychainSupported,
      keychainHasMasterKey,
      canUnlock: false,
      keys: [],
      unlockError: err instanceof Error ? err.message : String(err),
    };
  }
}
