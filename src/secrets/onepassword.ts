import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type OpExecFn = (
  bin: string,
  args: string[],
  opts: { timeout: number }
) => Promise<{ stdout: string; stderr: string }>;

export interface OnePasswordOptions {
  account?: string;
  opBin?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  execFn?: OpExecFn;
}

interface CacheEntry {
  value: string;
  expiresAt: number;
}

const secretCache = new Map<string, CacheEntry>();
const DEFAULT_CACHE_TTL_MS = 60_000;

export function clearOnePasswordCache(): void {
  secretCache.clear();
}

export async function checkOnePasswordAvailable(
  opBin?: string
): Promise<{ available: boolean; version?: string; error?: string }> {
  const bin = opBin || process.env.MAIL_HUB_OP_BIN || 'op';
  try {
    const { stdout } = await execFileAsync(bin, ['--version'], {
      encoding: 'utf8',
      timeout: 2000,
    });
    return { available: true, version: stdout.trim() };
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    return {
      available: false,
      error: nodeErr.code === 'ENOENT' ? 'op CLI not installed' : nodeErr.message,
    };
  }
}

export async function readOnePasswordSecret(
  ref: string,
  options: OnePasswordOptions = {}
): Promise<string> {
  if (!ref.startsWith('op://')) {
    throw new Error(`Invalid 1Password secret reference '${ref}'. Expected 'op://<vault>/<item>/<field>'.`);
  }

  const cacheKey = `${options.account ?? ''}:${ref}`;
  const now = Date.now();
  const cached = secretCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const bin = options.opBin || process.env.MAIL_HUB_OP_BIN || 'op';
  const args = ['read', ref];
  if (options.account) {
    args.push('--account', options.account);
  }

  const execFn: OpExecFn =
    options.execFn ??
    (async (cmd, cmdArgs, opts) => {
      const res = await execFileAsync(cmd, cmdArgs, {
        encoding: 'utf8',
        timeout: opts.timeout,
        maxBuffer: 1024 * 1024,
      });
      return { stdout: res.stdout, stderr: res.stderr };
    });

  try {
    const { stdout } = await execFn(bin, args, {
      timeout: options.timeoutMs ?? 15_000,
    });
    const secret = stdout.replace(/\r?\n$/, '');
    if (!secret) {
      throw new Error(`1Password returned an empty secret for '${ref}'.`);
    }
    const ttl = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    if (ttl > 0) {
      secretCache.set(cacheKey, { value: secret, expiresAt: now + ttl });
    }
    return secret;
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException & { stderr?: string };
    if (nodeErr.code === 'ENOENT') {
      throw new Error(
        "1Password CLI ('op') not found. Install via `brew install --cask 1password-cli` " +
          'and enable CLI integration in 1Password desktop settings.'
      );
    }
    const detail = nodeErr.stderr?.trim() || nodeErr.message || String(err);
    throw new Error(`Failed to read 1Password secret '${ref}': ${detail}`);
  }
}
