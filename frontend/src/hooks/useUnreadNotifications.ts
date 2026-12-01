import { useEffect, useSyncExternalStore } from 'react';
import { getUnreadCount } from '../services/api/customerNotificationService';

/**
 * One shared unread-notification count for every bell on the page (mobile + desktop)
 * and the notifications page. Polls lightly while a bell is mounted and the tab is visible.
 */

const POLL_MS = 60_000;
let count = 0;
let subscribers = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(listener => listener());

export function setUnreadNotifications(next: number) {
  const value = Math.max(0, Math.floor(next) || 0);
  if (value !== count) {
    count = value;
    emit();
  }
}

export async function refreshUnreadNotifications() {
  try {
    setUnreadNotifications(await getUnreadCount());
  } catch {
    // keep the last known count; the bell must never break the page
  }
}

const onWake = () => {
  if (document.visibilityState === 'visible') void refreshUnreadNotifications();
};

function start() {
  void refreshUnreadNotifications();
  timer = setInterval(onWake, POLL_MS);
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('focus', onWake);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = undefined;
  document.removeEventListener('visibilitychange', onWake);
  window.removeEventListener('focus', onWake);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** `enabled` should be true only for a signed-in customer. */
export function useUnreadNotifications(enabled: boolean): number {
  const value = useSyncExternalStore(subscribe, () => count, () => 0);
  useEffect(() => {
    if (!enabled) return;
    subscribers += 1;
    if (subscribers === 1) start();
    else void refreshUnreadNotifications();
    return () => {
      subscribers -= 1;
      if (subscribers === 0) stop();
    };
  }, [enabled]);
  return enabled ? value : 0;
}
