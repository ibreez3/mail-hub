import { readOnePasswordSecret, type OnePasswordOptions } from './onepassword.js';
import { vaultGet } from './vault.js';

export interface SecretResolveContext {
  opAccount?: string;
  interactive?: boolean;
  masterKey?: string;
  opOptions?: OnePasswordOptions;
}

export async function resolveSecretRef(
  ref: string,
  ctx: SecretResolveContext = {}
): Promise<string> {
  if (!ref) {
    throw new Error('Secret reference is empty.');
  }

  if (ref.startsWith('vault://')) {
    const key = ref.slice('vault://'.length);
    if (!key) {
      throw new Error(`Invalid vault reference '${ref}'.`);
    }
    return vaultGet(key, {
      interactive: ctx.interactive,
      masterKey: ctx.masterKey,
    });
  }

  if (ref.startsWith('op://')) {
    return readOnePasswordSecret(ref, {
      ...ctx.opOptions,
      account: ctx.opAccount ?? ctx.opOptions?.account,
    });
  }

  if (ref.startsWith('env://')) {
    const varName = ref.slice('env://'.length);
    if (!varName) {
      throw new Error(`Invalid env reference '${ref}'.`);
    }
    const value = process.env[varName];
    if (!value) {
      throw new Error(`Environment variable '${varName}' (referenced by '${ref}') is not set.`);
    }
    return value;
  }

  throw new Error(
    `Unsupported secret reference '${ref}'. Only vault://, op://, and env:// references are allowed.`
  );
}
