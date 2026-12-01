import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useUnreadNotifications } from '../hooks/useUnreadNotifications';
import { BellIcon } from '../modules/user/components/common/UserIcons';

interface NotificationBellProps {
  className?: string;
  iconSize?: number;
}

/** Bell with a real unread badge. Opens the customer's notification inbox. */
export default function NotificationBell({ className = '', iconSize = 17 }: NotificationBellProps) {
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();
  const isCustomer = isAuthenticated && user?.userType === 'Customer';
  const unread = useUnreadNotifications(isCustomer);

  return (
    <button
      type="button"
      onClick={() => navigate('/notifications')}
      className={`relative w-9 h-9 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/80 flex items-center justify-center text-slate-700 shadow-2xs active:scale-95 transition-all flex-shrink-0 ${className}`}
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
    >
      <BellIcon size={iconSize} className="text-slate-700" />
      {unread > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF2E7A] text-white text-[10px] font-bold leading-none flex items-center justify-center ring-2 ring-white">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
}
