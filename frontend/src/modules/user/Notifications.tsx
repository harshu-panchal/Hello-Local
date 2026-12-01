import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, BellIcon } from './components/common/UserIcons';
import {
  CustomerNotification,
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/api/customerNotificationService';
import { refreshUnreadNotifications, setUnreadNotifications } from '../../hooks/useUnreadNotifications';

/** Only same-app paths are opened from a notification. */
const safeInternalPath = (link?: string): string | undefined =>
  link && link.startsWith('/') && !link.startsWith('//') && !/[\\\s]/.test(link) ? link : undefined;

const timeAgo = (iso: string): string => {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
};

export default function Notifications() {
  const navigate = useNavigate();
  const [items, setItems] = useState<CustomerNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const data = await getNotifications();
      setItems(data.notifications);
      setUnreadNotifications(data.unreadCount);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const open = (item: CustomerNotification) => {
    if (!item.isRead) {
      setItems(current => current.map(n => (n.id === item.id ? { ...n, isRead: true } : n)));
      markNotificationRead(item.id).then(setUnreadNotifications).catch(() => { void refreshUnreadNotifications(); });
    }
    const target = safeInternalPath(item.link);
    if (target) navigate(target);
  };

  const readAll = async () => {
    setItems(current => current.map(n => ({ ...n, isRead: true })));
    setUnreadNotifications(0);
    try {
      await markAllNotificationsRead();
    } catch {
      void load();
    }
  };

  const hasUnread = items.some(n => !n.isRead);

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-28 md:pb-16">
      <div className="sticky top-0 z-30 bg-white border-b border-slate-100 shadow-2xs user-safe-top">
        <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="w-8 h-8 flex items-center justify-center bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-full transition-colors touch-target-min"
              aria-label="Go back"
            >
              <ArrowLeftIcon size={18} />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">Notifications</h1>
          </div>
          {hasUnread && (
            <button type="button" onClick={readAll} className="text-xs sm:text-sm font-bold text-[#FF2E7A] hover:underline">
              Mark all as read
            </button>
          )}
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-3.5 sm:px-6 pt-3.5 md:pt-6 space-y-2.5">
        {loading && <p className="text-center text-sm text-slate-500 py-12">Loading notifications…</p>}

        {!loading && failed && (
          <div className="text-center py-12">
            <p className="text-sm text-slate-600 mb-3">Could not load your notifications.</p>
            <button type="button" onClick={() => void load()} className="px-4 py-2 rounded-xl bg-[#FF2E7A] text-white text-sm font-bold">
              Try again
            </button>
          </div>
        )}

        {!loading && !failed && items.length === 0 && (
          <div className="text-center py-16 text-slate-500">
            <BellIcon size={32} className="mx-auto mb-3 text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">No notifications yet</p>
            <p className="text-xs mt-1">Order updates and offers will show up here.</p>
          </div>
        )}

        {!loading && !failed && items.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => open(item)}
            className={`w-full text-left rounded-2xl border p-3.5 flex gap-3 transition-colors ${
              item.isRead ? 'bg-white border-slate-100' : 'bg-[#FFF8FA] border-[#FFE4EA]'
            }`}
          >
            <span className="mt-1.5 flex-shrink-0 w-2 h-2 rounded-full" style={{ background: item.isRead ? 'transparent' : '#FF2E7A' }} />
            <span className="flex-1 min-w-0">
              <span className="flex items-start justify-between gap-2">
                <span className={`text-sm text-slate-900 ${item.isRead ? 'font-semibold' : 'font-bold'}`}>{item.title}</span>
                <span className="text-[11px] text-slate-400 flex-shrink-0">{timeAgo(item.createdAt)}</span>
              </span>
              <span className="block text-xs sm:text-sm text-slate-600 mt-0.5 break-words">{item.message}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
