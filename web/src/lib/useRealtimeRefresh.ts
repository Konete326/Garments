import { useEffect, useRef } from 'react';

const EVENT_NAME = 'edg:data-changed';
const CHANNEL_NAME = 'edg_data_sync';

interface DataChangedDetail {
  scope?: string;
  at: number;
}

let sharedChannel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return sharedChannel;
}

/**
 * Notifies current and other open tabs that backend data changed so active
 * table lists refresh silently in real time.
 */
export function emitDataChanged(scope?: string): void {
  if (typeof window === 'undefined') return;
  const detail: DataChangedDetail = { scope, at: Date.now() };
  window.dispatchEvent(new CustomEvent<DataChangedDetail>(EVENT_NAME, { detail }));
  try {
    getChannel()?.postMessage(detail);
  } catch {
    // Ignore closed/unsupported channel errors
  }
}

export interface UseRealtimeRefreshOptions {
  intervalMs?: number;
  enabled?: boolean;
}

/**
 * Keeps a table/list fresh automatically without forcing a manual Refresh click:
 * - Reacts immediately to same-tab and cross-tab mutations via emitDataChanged()
 * - Refreshes when the browser tab regains focus/visibility
 * - Runs a gentle background poll while the tab is visible (no overlap)
 */
export function useRealtimeRefresh(
  onRefresh: () => void | Promise<unknown>,
  { intervalMs = 60000, enabled = true }: UseRealtimeRefreshOptions = {}
): void {
  const refreshRef = useRef(onRefresh);
  const inFlightRef = useRef(false);
  const lastRunRef = useRef(0);

  refreshRef.current = onRefresh;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const effectiveInterval = intervalMs > 0 ? Math.max(60000, intervalMs) : 0;

    const trigger = (force = false) => {
      if (document.hidden || document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (inFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastRunRef.current < 1500) return;

      lastRunRef.current = now;
      inFlightRef.current = true;
      try {
        const result = refreshRef.current();
        if (result && typeof (result as Promise<unknown>).finally === 'function') {
          (result as Promise<unknown>).finally(() => {
            inFlightRef.current = false;
          });
        } else {
          inFlightRef.current = false;
        }
      } catch {
        inFlightRef.current = false;
      }
    };

    const onLocalEvent = () => trigger(true);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') trigger(false);
    };
    const onFocus = () => trigger(false);

    window.addEventListener(EVENT_NAME, onLocalEvent);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    const channel = getChannel();
    const onChannelMessage = () => trigger(true);
    channel?.addEventListener('message', onChannelMessage);

    const timer =
      effectiveInterval > 0
        ? window.setInterval(() => {
            trigger(false);
          }, effectiveInterval)
        : null;

    return () => {
      window.removeEventListener(EVENT_NAME, onLocalEvent);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      channel?.removeEventListener('message', onChannelMessage);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [intervalMs, enabled]);
}
