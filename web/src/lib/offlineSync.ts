/* ==========================================================================
   Offline Cache, Mutation Queue & Auto-Sync Engine
   - Caches GET responses in localStorage ('edg_offline_cache', bounded)
   - Queues POST/PUT/PATCH mutations on network disconnect ('edg_offline_queue')
   - Drains queue sequentially on reconnect + triggers /api/sync/trigger
   - Publishes unified SyncStatus for CorbelShell Profile Pill indicator
   ========================================================================== */

export type SyncState = 'synced' | 'syncing' | 'offline' | 'pending';

export interface SyncStatus {
  state: SyncState;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  mode: 'online' | 'offline-mirror';
}

export interface OfflineQueueItem {
  id: string;
  path: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  branchId?: string | null;
  createdAt: string;
}

const CACHE_STORAGE_KEY = 'edg_offline_cache';
const QUEUE_STORAGE_KEY = 'edg_offline_queue';
const MAX_CACHE_ENTRIES = 28;
const MAX_CACHE_JSON_BYTES = 180_000;

interface CacheEntry {
  data: unknown;
  raw: Record<string, unknown>;
  at: number;
}

type SyncListener = (status: SyncStatus) => void;
const listeners = new Set<SyncListener>();

let isFlushing = false;
let serverPendingCount = 0;
let serverState: SyncState = 'synced';
let serverMode: 'online' | 'offline-mirror' = 'online';
let serverLastSyncedAt: string | null = null;
let serverLastError: string | null = null;

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export function getOfflineQueue(): OfflineQueueItem[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(queue: OfflineQueueItem[]): void {
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(QUEUE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getSyncStatus(): SyncStatus {
  const localQueueLen = getOfflineQueue().length;
  const totalPending = localQueueLen + serverPendingCount;
  const online = isOnline();

  let state: SyncState = 'synced';
  if (!online || serverState === 'offline') {
    state = 'offline';
  } else if (isFlushing || serverState === 'syncing') {
    state = 'syncing';
  } else if (totalPending > 0 || serverState === 'pending') {
    state = 'pending';
  }

  return {
    state,
    pendingCount: totalPending,
    lastSyncedAt: serverLastSyncedAt,
    lastError: serverLastError,
    mode: online ? serverMode : 'offline-mirror',
  };
}

function notifyListeners(): void {
  const snapshot = getSyncStatus();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribeSyncStatus(listener: SyncListener): () => void {
  listeners.add(listener);
  listener(getSyncStatus());
  return () => {
    listeners.delete(listener);
  };
}

export function updateServerSyncHeaders(syncModeHeader: string | null): void {
  if (syncModeHeader === 'offline-mirror') {
    serverMode = 'offline-mirror';
    serverState = 'offline';
    notifyListeners();
  } else if (syncModeHeader === 'online' && serverMode === 'offline-mirror') {
    serverMode = 'online';
    if (serverPendingCount === 0) serverState = 'synced';
    notifyListeners();
  }
}

export function getCachedGetResponse(
  cacheKey: string
): { data: unknown; raw: Record<string, unknown> } | null {
  try {
    const rawStore = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!rawStore) return null;
    const map = JSON.parse(rawStore) as Record<string, CacheEntry>;
    const hit = map[cacheKey];
    if (!hit) return null;
    return { data: hit.data, raw: hit.raw };
  } catch {
    return null;
  }
}

export function setCachedGetResponse(
  cacheKey: string,
  data: unknown,
  raw: Record<string, unknown>
): void {
  try {
    const serializedEntry = JSON.stringify({ data, raw, at: Date.now() });
    if (serializedEntry.length > MAX_CACHE_JSON_BYTES) return;

    const rawStore = window.localStorage.getItem(CACHE_STORAGE_KEY);
    const map: Record<string, CacheEntry> = rawStore ? (JSON.parse(rawStore) as Record<string, CacheEntry>) : {};
    map[cacheKey] = { data, raw, at: Date.now() };

    const keys = Object.keys(map);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys
        .sort((a, b) => (map[a]?.at || 0) - (map[b]?.at || 0))
        .slice(0, keys.length - MAX_CACHE_ENTRIES)
        .forEach((oldestKey) => {
          delete map[oldestKey];
        });
    }

    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function enqueueOfflineMutation(
  item: Omit<OfflineQueueItem, 'id' | 'createdAt'>
): OfflineQueueItem {
  const entry: OfflineQueueItem = {
    ...item,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  const queue = getOfflineQueue();
  queue.push(entry);
  saveOfflineQueue(queue);
  notifyListeners();
  return entry;
}

function buildSyncUrl(path: string): string {
  return path.startsWith('/api') || path.startsWith('http')
    ? path
    : `/api${path.startsWith('/') ? '' : '/'}${path}`;
}

export async function refreshServerSyncStatus(): Promise<void> {
  if (!isOnline()) {
    notifyListeners();
    return;
  }
  try {
    const res = await fetch('/api/sync/status', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return;
    const json = (await res.json()) as { data?: Record<string, unknown> };
    const data = json?.data || {};
    if (typeof data.pendingCount === 'number') serverPendingCount = data.pendingCount;
    if (
      data.state === 'synced' ||
      data.state === 'syncing' ||
      data.state === 'offline' ||
      data.state === 'pending'
    ) {
      serverState = data.state;
    }
    if (data.mode === 'online' || data.mode === 'offline-mirror') {
      serverMode = data.mode;
    }
    if (typeof data.lastSyncedAt === 'string' || data.lastSyncedAt === null) {
      serverLastSyncedAt = data.lastSyncedAt;
    }
    if (typeof data.lastError === 'string' || data.lastError === null) {
      serverLastError = data.lastError;
    }
    notifyListeners();
  } catch {
    // Keep existing status on transient errors
  }
}

export async function flushOfflineQueue(csrfToken?: string | null): Promise<void> {
  if (isFlushing || !isOnline()) return;
  const queue = getOfflineQueue();
  if (queue.length === 0 && serverPendingCount === 0 && serverState !== 'offline') {
    return;
  }

  isFlushing = true;
  notifyListeners();

  try {
    const remaining: OfflineQueueItem[] = [];
    let networkStopped = false;

    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (networkStopped) {
        remaining.push(item);
        continue;
      }

      try {
        const headers = new Headers({ Accept: 'application/json' });
        if (item.body !== undefined) {
          headers.set('Content-Type', 'application/json');
        }
        if (item.branchId) {
          headers.set('X-Branch-Id', item.branchId);
        }
        if (csrfToken) {
          headers.set('X-XSRF-TOKEN', csrfToken);
        }

        const res = await fetch(buildSyncUrl(item.path), {
          method: item.method,
          credentials: 'include',
          headers,
          body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
        });

        // Drop item if accepted (or client validation error so it doesn't poison queue forever)
        if (!res.ok && res.status >= 500) {
          remaining.push(item);
        }
      } catch {
        networkStopped = true;
        remaining.push(item);
      }
    }

    saveOfflineQueue(remaining);

    if (!networkStopped) {
      try {
        const trigHeaders = new Headers({ Accept: 'application/json' });
        if (csrfToken) trigHeaders.set('X-XSRF-TOKEN', csrfToken);
        const trigRes = await fetch('/api/sync/trigger', {
          method: 'POST',
          credentials: 'include',
          headers: trigHeaders,
        });
        if (trigRes.ok) {
          const json = (await trigRes.json()) as { data?: Record<string, unknown> };
          const data = json?.data || {};
          if (typeof data.pendingCount === 'number') serverPendingCount = data.pendingCount;
          if (
            data.state === 'synced' ||
            data.state === 'syncing' ||
            data.state === 'offline' ||
            data.state === 'pending'
          ) {
            serverState = data.state;
          }
          if (data.mode === 'online' || data.mode === 'offline-mirror') {
            serverMode = data.mode;
          }
          if (typeof data.lastSyncedAt === 'string' || data.lastSyncedAt === null) {
            serverLastSyncedAt = data.lastSyncedAt;
          }
          if (typeof data.lastError === 'string' || data.lastError === null) {
            serverLastError = data.lastError;
          }
        }
      } catch {
        // Ignore trigger error; retry loop will pick up
      }
    }
  } finally {
    isFlushing = false;
    notifyListeners();
  }
}

export function startOfflineSyncLoop(
  enabled: boolean,
  getCsrf: () => string | null
): () => void {
  if (!enabled || typeof window === 'undefined') return () => {};

  const onOnline = () => {
    notifyListeners();
    void flushOfflineQueue(getCsrf());
  };
  const onOffline = () => {
    notifyListeners();
  };

  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  void refreshServerSyncStatus().then(() => {
    const status = getSyncStatus();
    if (isOnline() && status.pendingCount > 0) {
      void flushOfflineQueue(getCsrf());
    }
  });

  const timer = window.setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (!isOnline()) return;
    const status = getSyncStatus();
    if (status.pendingCount > 0 || status.state === 'offline' || status.state === 'pending') {
      void flushOfflineQueue(getCsrf());
    }
  }, 60000);

  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    window.clearInterval(timer);
  };
}
