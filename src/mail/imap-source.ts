import type { ImapFlow, MailboxLockObject, MessageStructureObject } from 'imapflow';
import { getAccount } from '../config.js';
import type { EnvelopeRecord, MailboxSource, OpenedFolderInfo, RemoteFolderItem } from '../store/sync.js';
import {
  closeImapClient,
  createImapClient,
  formatImapError,
  normalizeAddresses,
  resolveAccountAuth,
  type EngineContext,
} from './client.js';

function structureHasAttachments(node?: MessageStructureObject): boolean {
  if (!node) return false;
  const disp = node.disposition?.toLowerCase();
  const hasFilename = Boolean(
    node.dispositionParameters?.filename || node.parameters?.name
  );
  const typeLower = (node.type || '').toLowerCase();
  if (disp === 'attachment') return true;
  if (hasFilename && !typeLower.startsWith('text/') && disp !== 'inline') {
    return true;
  }
  if (Array.isArray(node.childNodes)) {
    return node.childNodes.some((child) => structureHasAttachments(child));
  }
  return false;
}

class ImapMailboxSource implements MailboxSource {
  private client: ImapFlow;
  private accountId: string;
  private currentLock: MailboxLockObject | null = null;
  private closed = false;

  constructor(
    accountId: string,
    client: ImapFlow,
    private readonly handleError: (err: unknown) => Error
  ) {
    this.accountId = accountId;
    this.client = client;
  }

  private releaseLock(): void {
    if (this.currentLock) {
      try {
        this.currentLock.release();
      } catch {
        // Ignore
      }
      this.currentLock = null;
    }
  }

  async listFolders(): Promise<RemoteFolderItem[]> {
    try {
      const folders = await this.client.list({
        statusQuery: {
          messages: true,
          unseen: true,
          uidNext: true,
          uidValidity: true,
          highestModseq: true,
        },
      });
      return folders.map((f) => ({
        path: f.path,
        name: f.name,
        delimiter: f.delimiter || undefined,
        specialUse: f.specialUse || undefined,
        flags: f.flags ? Array.from(f.flags) : [],
        status: f.status
          ? {
              messages: f.status.messages,
              unseen: f.status.unseen,
              uidNext: f.status.uidNext,
              uidValidity: f.status.uidValidity,
              highestModseq: f.status.highestModseq,
            }
          : undefined,
      }));
    } catch (err) {
      throw this.handleError(err);
    }
  }

  async openFolder(folderPath: string): Promise<OpenedFolderInfo> {
    this.releaseLock();
    try {
      this.currentLock = await this.client.getMailboxLock(folderPath, { readOnly: true });
      const mb = this.client.mailbox;
      if (!mb || typeof mb === 'boolean') {
        throw new Error(`Unable to inspect opened mailbox '${folderPath}' for '${this.accountId}'.`);
      }
      return {
        uidValidity: mb.uidValidity,
        uidNext: mb.uidNext,
        highestModseq: mb.highestModseq,
        exists: mb.exists,
      };
    } catch (err) {
      throw this.handleError(err);
    }
  }

  async searchUids(range?: string): Promise<number[]> {
    try {
      const criteria: Record<string, unknown> = range ? { uid: range } : { all: true };
      const res = await this.client.search(criteria, { uid: true });
      return Array.isArray(res) ? res : [];
    } catch (err) {
      throw this.handleError(err);
    }
  }

  async fetchEnvelopes(uids: number[]): Promise<EnvelopeRecord[]> {
    if (uids.length === 0) return [];
    const results: EnvelopeRecord[] = [];
    try {
      for await (const msg of this.client.fetch(
        uids,
        {
          uid: true,
          envelope: true,
          flags: true,
          size: true,
          internalDate: true,
          bodyStructure: true,
        },
        { uid: true }
      )) {
        const env = msg.envelope;
        const dateVal = env?.date || msg.internalDate;
        results.push({
          uid: msg.uid,
          messageId: env?.messageId || undefined,
          subject: env?.subject || '(无主题)',
          from: normalizeAddresses(env?.from),
          to: normalizeAddresses(env?.to),
          cc: normalizeAddresses(env?.cc),
          date: dateVal ? new Date(dateVal).toISOString() : undefined,
          flags: msg.flags ? Array.from(msg.flags) : [],
          size: msg.size,
          hasAttachments: structureHasAttachments(msg.bodyStructure),
        });
      }
      return results;
    } catch (err) {
      throw this.handleError(err);
    }
  }

  async fetchFlags(
    range: string,
    changedSince?: bigint
  ): Promise<Array<{ uid: number; flags: string[] }>> {
    const results: Array<{ uid: number; flags: string[] }> = [];
    try {
      for await (const msg of this.client.fetch(
        range,
        {
          uid: true,
          flags: true,
        },
        {
          uid: true,
          ...(changedSince !== undefined ? { changedSince } : {}),
        }
      )) {
        results.push({
          uid: msg.uid,
          flags: msg.flags ? Array.from(msg.flags) : [],
        });
      }
      return results;
    } catch (err) {
      throw this.handleError(err);
    }
  }

  async fetchSources(uids: number[]): Promise<Array<{ uid: number; source: Buffer }>> {
    if (uids.length === 0) return [];
    const results: Array<{ uid: number; source: Buffer }> = [];
    try {
      for await (const msg of this.client.fetch(
        uids,
        {
          uid: true,
          source: true,
        },
        { uid: true }
      )) {
        if (msg.source) {
          results.push({
            uid: msg.uid,
            source: msg.source,
          });
        }
      }
      return results;
    } catch (err) {
      throw this.handleError(err);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.releaseLock();
    await closeImapClient(this.client);
  }
}

export async function createImapMailboxSource(
  accountId: string,
  ctx: EngineContext = {}
): Promise<MailboxSource> {
  const account = getAccount(accountId);
  const auth = await resolveAccountAuth(account, ctx);
  const client = createImapClient(account, auth);
  try {
    await client.connect();
  } catch (err) {
    await closeImapClient(client);
    throw formatImapError(err, account);
  }
  return new ImapMailboxSource(accountId, client, (err) => formatImapError(err, account));
}
