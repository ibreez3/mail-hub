import { getAccount, listAccounts } from '../config.js';
import { parseMessageSource } from '../mail/parse.js';
import { assertPolicy } from '../mail/policy.js';
import type {
  AddressInfo,
  CacheSettings,
  SyncAccountResult,
  SyncAccountStatus,
  SyncFolderResult,
} from '../types.js';
import { getAllAccountSyncRows, getCachedUidsInWindow, getFolderMeta, getFolderUidBounds, getFolders, getMessageRow, deleteFolderMessages, deleteUids, hasCachedBody, pruneCache, storeBody, updateFlags, updateFolderSyncState, upsertAccountSync, upsertEnvelopes, upsertFolders } from './repo.js';
import { isAutoSyncRole } from './roles.js';
import { getSettings } from './settings.js';

export interface RemoteFolderItem {
  path: string;
  name: string;
  delimiter?: string;
  specialUse?: string;
  flags: string[];
  status?: {
    messages?: number;
    unseen?: number;
    uidNext?: number;
    uidValidity?: bigint | number;
    highestModseq?: bigint | string;
  };
}

export interface OpenedFolderInfo {
  uidValidity: bigint | number;
  uidNext: number;
  highestModseq?: bigint | string;
  exists: number;
}

export interface EnvelopeRecord {
  uid: number;
  messageId?: string;
  subject: string;
  from: AddressInfo[];
  to: AddressInfo[];
  cc?: AddressInfo[];
  date?: string;
  flags: string[];
  size?: number;
  hasAttachments?: boolean;
}

export interface MailboxSource {
  listFolders(): Promise<RemoteFolderItem[]>;
  openFolder(folderPath: string): Promise<OpenedFolderInfo>;
  searchUids(range?: string): Promise<number[]>;
  fetchEnvelopes(uids: number[]): Promise<EnvelopeRecord[]>;
  fetchFlags(range: string, changedSince?: bigint): Promise<Array<{ uid: number; flags: string[] }>>;
  fetchSources(uids: number[]): Promise<Array<{ uid: number; source: Buffer }>>;
  close(): Promise<void>;
}

export interface SyncAccountOptions {
  folders?: string[];
  olderPage?: boolean;
  source?: MailboxSource;
  cacheSettings?: CacheSettings;
}

const accountMutexes = new Map<string, Promise<unknown>>();
const runtimeStatuses = new Map<string, SyncAccountStatus>();

function setRuntimeStatus(accountId: string, patch: Partial<SyncAccountStatus>): void {
  const prev = runtimeStatuses.get(accountId) || {
    accountId,
    state: 'idle',
    lastSyncAt: null,
    lastError: null,
  };
  runtimeStatuses.set(accountId, {
    ...prev,
    ...patch,
    accountId,
  });
}

export function getSyncStatus(): SyncAccountStatus[] {
  const accounts = listAccounts();
  const dbSyncRows = getAllAccountSyncRows();

  return accounts.map((acc) => {
    const mem = runtimeStatuses.get(acc.id);
    const dbRow = dbSyncRows.get(acc.id);
    if (mem && mem.state === 'syncing') {
      return mem;
    }
    return {
      accountId: acc.id,
      state: mem?.state ?? (dbRow?.lastError ? 'error' : 'idle'),
      progress: mem?.progress,
      lastSyncAt: mem?.lastSyncAt ?? dbRow?.lastSyncAt ?? null,
      lastError: mem?.lastError !== undefined ? mem.lastError : (dbRow?.lastError ?? null),
    };
  });
}

function enqueueAccountLock<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
  const prev = accountMutexes.get(accountId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.catch(() => {});
  accountMutexes.set(accountId, tail);
  tail.finally(() => {
    if (accountMutexes.get(accountId) === tail) {
      accountMutexes.delete(accountId);
    }
  });
  return next;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function toBigIntOrUndefined(val: bigint | string | number | null | undefined): bigint | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  try {
    return typeof val === 'bigint' ? val : BigInt(val);
  } catch {
    return undefined;
  }
}

export async function syncAccount(
  accountId: string,
  options: SyncAccountOptions = {}
): Promise<SyncAccountResult> {
  return enqueueAccountLock(accountId, async () => {
    const account = getAccount(accountId);
    assertPolicy(account, 'read');

    const cacheSettings = options.cacheSettings ?? getSettings().cache;
    setRuntimeStatus(accountId, {
      state: 'syncing',
      lastError: null,
      progress: { folder: '连接中...', index: 0, total: 1 },
    });

    const source =
      options.source ??
      (await (await import('../mail/imap-source.js')).createImapMailboxSource(accountId));

    const folderResults: SyncFolderResult[] = [];
    try {
      const remoteFolders = await source.listFolders();
      const storedFolders = upsertFolders(
        accountId,
        remoteFolders.map((f) => ({
          path: f.path,
          name: f.name,
          delimiter: f.delimiter,
          specialUse: f.specialUse,
          flags: f.flags,
          messages: f.status?.messages,
          unseen: f.status?.unseen,
          uidNext: f.status?.uidNext,
          uidValidity: f.status?.uidValidity,
          highestModseq: f.status?.highestModseq,
        })),
        { preserveSyncCursors: true }
      );

      const remoteByPath = new Map(remoteFolders.map((f) => [f.path, f]));

      let targetPaths: string[];
      if (options.folders && options.folders.length > 0) {
        const storedMap = new Map(storedFolders.map((f) => [f.path, f]));
        targetPaths = options.folders.filter((p) => {
          const meta = storedMap.get(p);
          return meta ? meta.selectable !== false : true;
        });
      } else {
        targetPaths = storedFolders
          .filter((f) => f.selectable !== false && isAutoSyncRole(f.role))
          .map((f) => f.path);
        if (targetPaths.length === 0 && storedFolders.some((f) => f.path.toUpperCase() === 'INBOX')) {
          targetPaths = ['INBOX'];
        }
      }

      const totalTargets = Math.max(targetPaths.length, 1);

      for (let i = 0; i < targetPaths.length; i += 1) {
        const folderPath = targetPaths[i];
        setRuntimeStatus(accountId, {
          state: 'syncing',
          progress: { folder: folderPath, index: i + 1, total: totalTargets },
        });

        try {
          const folderRes = await syncSingleFolder(
            accountId,
            folderPath,
            remoteByPath.get(folderPath),
            source,
            cacheSettings,
            Boolean(options.olderPage)
          );
          folderResults.push(folderRes);
        } catch (err) {
          folderResults.push({
            path: folderPath,
            newCount: 0,
            updatedCount: 0,
            deletedCount: 0,
            skipped: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Refresh server status counts for folders not synced in this pass
      const targetSet = new Set(targetPaths);
      for (const rf of remoteFolders) {
        if (!targetSet.has(rf.path) && rf.status) {
          updateFolderSyncState(accountId, rf.path, {
            messages: rf.status.messages ?? null,
            unseen: rf.status.unseen ?? null,
          });
        }
      }

      const now = Date.now();
      upsertAccountSync(accountId, now, null);
      if (cacheSettings.enabled) {
        pruneCache(cacheSettings);
      }
      setRuntimeStatus(accountId, {
        state: 'idle',
        progress: undefined,
        lastSyncAt: now,
        lastError: null,
      });

      return {
        accountId,
        folders: folderResults,
        lastSyncAt: now,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const now = Date.now();
      upsertAccountSync(accountId, now, msg);
      setRuntimeStatus(accountId, {
        state: 'error',
        progress: undefined,
        lastError: msg,
      });
      throw err;
    } finally {
      await source.close().catch(() => {});
    }
  });
}

async function syncSingleFolder(
  accountId: string,
  folderPath: string,
  remoteInfo: RemoteFolderItem | undefined,
  source: MailboxSource,
  cacheSettings: CacheSettings,
  olderPage: boolean
): Promise<SyncFolderResult> {
  const prevMeta = getFolderMeta(accountId, folderPath);
  const prevBounds = getFolderUidBounds(accountId, folderPath);

  if (!olderPage && prevMeta && prevBounds.count > 0 && remoteInfo?.status) {
    const st = remoteInfo.status;
    const sameUidValidity =
      st.uidValidity === undefined ||
      (prevMeta.uidValidity !== null && Number(st.uidValidity) === prevMeta.uidValidity);
    const sameUidNext =
      st.uidNext !== undefined && prevMeta.uidNext !== null && st.uidNext === prevMeta.uidNext;
    const sameMessages =
      st.messages !== undefined && prevMeta.messages !== null && st.messages === prevMeta.messages;
    const sameUnseen =
      st.unseen === undefined || prevMeta.unseen === null || st.unseen === prevMeta.unseen;
    const sameModseq =
      st.highestModseq === undefined ||
      (prevMeta.highestModseq !== null && String(st.highestModseq) === prevMeta.highestModseq);

    if (sameUidValidity && sameUidNext && sameMessages && sameUnseen && sameModseq) {
      const now = Date.now();
      updateFolderSyncState(accountId, folderPath, { lastSyncAt: now });
      return {
        path: folderPath,
        newCount: 0,
        updatedCount: 0,
        deletedCount: 0,
        skipped: true,
      };
    }
  }

  const opened = await source.openFolder(folderPath);
  const openedUidValidity = Number(opened.uidValidity);

  let uidValidityReset = false;
  if (prevMeta?.uidValidity && prevMeta.uidValidity !== openedUidValidity) {
    deleteFolderMessages(accountId, folderPath);
    uidValidityReset = true;
  }

  const bounds = uidValidityReset
    ? { count: 0, minUid: null, maxUid: null }
    : getFolderUidBounds(accountId, folderPath);

  let newCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  if (opened.exists === 0) {
    if (bounds.count > 0) {
      deletedCount = deleteFolderMessages(accountId, folderPath);
    }
    const now = Date.now();
    updateFolderSyncState(accountId, folderPath, {
      uidValidity: openedUidValidity,
      uidNext: opened.uidNext,
      highestModseq: opened.highestModseq,
      messages: 0,
      unseen: 0,
      lastSyncAt: now,
    });
    return {
      path: folderPath,
      newCount: 0,
      updatedCount: 0,
      deletedCount,
      skipped: false,
    };
  }

  const isInitialFolderSync = bounds.count === 0 || bounds.maxUid === null;
  let newUids: number[] = [];

  if (isInitialFolderSync) {
    const allUids = await source.searchUids();
    newUids = [...allUids]
      .sort((a, b) => b - a)
      .slice(0, cacheSettings.initialSyncCount);
  } else {
    const candidates = await source.searchUids(`${bounds.maxUid! + 1}:*`);
    newUids = candidates.filter((u) => u > bounds.maxUid!).sort((a, b) => b - a);
  }

  const newUidSet = new Set(newUids);
  const uidToRowid = new Map<number, number>();
  const bodyPrefetchCandidates: number[] = [];

  for (const batch of chunkArray(newUids, 100)) {
    const envs = await source.fetchEnvelopes(batch);
    const batchMap = upsertEnvelopes(
      accountId,
      folderPath,
      envs.map((e) => ({
        uid: e.uid,
        messageId: e.messageId,
        subject: e.subject,
        from: e.from,
        to: e.to,
        cc: e.cc,
        date: e.date,
        flags: e.flags,
        size: e.size,
        hasAttachments: e.hasAttachments,
      }))
    );
    for (const [u, rowid] of batchMap.entries()) {
      uidToRowid.set(u, rowid);
    }
    for (const e of envs) {
      if ((e.size ?? 0) <= cacheSettings.maxPrefetchBodyBytes) {
        bodyPrefetchCandidates.push(e.uid);
      }
    }
    newCount += envs.length;
  }

  if (olderPage && bounds.minUid !== null && bounds.minUid > 1) {
    const allUids = await source.searchUids();
    const olderUids = allUids
      .filter((u) => u < bounds.minUid!)
      .sort((a, b) => b - a)
      .slice(0, cacheSettings.olderPageSize);

    for (const batch of chunkArray(olderUids, 100)) {
      const envs = await source.fetchEnvelopes(batch);
      upsertEnvelopes(
        accountId,
        folderPath,
        envs.map((e) => ({
          uid: e.uid,
          messageId: e.messageId,
          subject: e.subject,
          from: e.from,
          to: e.to,
          cc: e.cc,
          date: e.date,
          flags: e.flags,
          size: e.size,
          hasAttachments: e.hasAttachments,
        }))
      );
      newCount += envs.length;
    }
  }

  if (cacheSettings.enabled && bodyPrefetchCandidates.length > 0) {
    const sortedPrefetch = [...bodyPrefetchCandidates].sort((a, b) => b - a);
    const limitedPrefetch = isInitialFolderSync
      ? sortedPrefetch.slice(0, cacheSettings.prefetchBodyCount)
      : sortedPrefetch;
    const toFetchBodies = limitedPrefetch.filter((u) => {
      const rowid = uidToRowid.get(u);
      return rowid !== undefined && !hasCachedBody(rowid);
    });

    for (const batch of chunkArray(toFetchBodies, 20)) {
      const rawMsgs = await source.fetchSources(batch);
      for (const item of rawMsgs) {
        const rowid = uidToRowid.get(item.uid) ?? getMessageRow(accountId, folderPath, item.uid)?.rowid;
        if (!rowid) continue;
        try {
          const parsed = await parseMessageSource(item.source);
          storeBody(rowid, parsed, cacheSettings);
        } catch {
          // Ignore single malformed message parse error during background prefetch
        }
      }
    }
  }

  // Incremental flag sync & expunge reconciliation on already cached messages
  if (!isInitialFolderSync && bounds.minUid !== null) {
    const cachedWindowUids = getCachedUidsInWindow(accountId, folderPath, bounds.minUid, 2000);
    if (cachedWindowUids.length > 0) {
      const windowMin = Math.min(...cachedWindowUids);
      const storedModseq = !uidValidityReset ? toBigIntOrUndefined(prevMeta?.highestModseq) : undefined;
      const openedModseq = toBigIntOrUndefined(opened.highestModseq);

      if (storedModseq !== undefined && openedModseq !== undefined) {
        if (openedModseq > storedModseq) {
          const flagChanges = await source.fetchFlags(`${windowMin}:*`, storedModseq);
          const filtered = flagChanges.filter((fc) => !newUidSet.has(fc.uid));
          updatedCount = updateFlags(accountId, folderPath, filtered);
        }
      } else {
        const flagList = await source.fetchFlags(`${windowMin}:*`);
        const filtered = flagList.filter((fc) => !newUidSet.has(fc.uid));
        updatedCount = updateFlags(accountId, folderPath, filtered);
      }

      const serverWindowUids = new Set(await source.searchUids(`${windowMin}:*`));
      const expunged = cachedWindowUids.filter((u) => !serverWindowUids.has(u));
      if (expunged.length > 0) {
        deletedCount = deleteUids(accountId, folderPath, expunged);
      }
    }
  }

  const finalBounds = getFolderUidBounds(accountId, folderPath);
  const now = Date.now();
  const folderRowUpdated = getFolders(accountId).find((f) => f.path === folderPath);
  const unseenCount = remoteInfo?.status?.unseen ?? folderRowUpdated?.unseen ?? null;

  updateFolderSyncState(accountId, folderPath, {
    uidValidity: openedUidValidity,
    uidNext: opened.uidNext,
    highestModseq: opened.highestModseq,
    messages: opened.exists,
    unseen: unseenCount,
    oldestSyncedUid: finalBounds.minUid,
    lastSyncAt: now,
  });

  return {
    path: folderPath,
    newCount,
    updatedCount,
    deletedCount,
    skipped: false,
  };
}

export async function syncAll(options: {
  wait?: boolean;
  folders?: string[];
  olderPage?: boolean;
} = {}): Promise<
  | { started: true; accounts: string[] }
  | { results: SyncAccountResult[]; errors: Array<{ accountId: string; error: string }> }
> {
  const accounts = listAccounts({ onlyEnabled: true }).filter((a) => a.policy.allowRead);

  if (options.wait === false) {
    for (const acc of accounts) {
      syncAccount(acc.id, {
        folders: options.folders,
        olderPage: options.olderPage,
      }).catch(() => {
        // Error recorded inside account_sync and runtime status
      });
    }
    return {
      started: true,
      accounts: accounts.map((a) => a.id),
    };
  }

  const settled = await Promise.allSettled(
    accounts.map((acc) =>
      syncAccount(acc.id, {
        folders: options.folders,
        olderPage: options.olderPage,
      })
    )
  );

  const results: SyncAccountResult[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  settled.forEach((res, idx) => {
    const accountId = accounts[idx].id;
    if (res.status === 'fulfilled') {
      results.push(res.value);
    } else {
      errors.push({
        accountId,
        error: res.reason instanceof Error ? res.reason.message : String(res.reason),
      });
    }
  });

  return { results, errors };
}

export function triggerAccountSyncInBackground(
  accountId: string,
  options: { folders?: string[]; olderPage?: boolean } = {}
): void {
  syncAccount(accountId, options).catch(() => {
    // Error captured in getSyncStatus()
  });
}
