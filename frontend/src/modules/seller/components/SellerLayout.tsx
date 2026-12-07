import React, { ReactNode, useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import SellerHeader from './SellerHeader';
import SellerSidebar from './SellerSidebar';
import { useSellerSocketContext, SellerNotification } from '../../../context/SellerSocketContext';
import SellerNotificationAlert from './SellerNotificationAlert';
import { useAuth } from '../../../context/AuthContext';
import { getSellerProfile } from '../../../services/api/auth/sellerAuthService';
import { getMySubscriptionSeller, SellerSubscriptionStatus } from '../../../services/api/subscriptionService';
import SellerResubscribeModal from './SellerResubscribeModal';
import { SELLER_BOTTOM_NAV_ITEMS } from '../config/sellerNavigation';
import { missingPickupDetails, PICKUP_DETAILS_SAVED_EVENT } from '../../../utils/deliveryCategory';
import '../styles/sellerTokens.css';

interface SellerLayoutProps {
  children: ReactNode;
}

export default function SellerLayout({ children }: SellerLayoutProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 1024;
    }
    return false;
  });
  const [activeNotification, setActiveNotification] = useState<SellerNotification | null>(null);
  const [subStatus, setSubStatus] = useState<SellerSubscriptionStatus | null>(null);
  const [isResubscribeOpen, setIsResubscribeOpen] = useState(false);
  const location = useLocation();

  // Consume shared socket context (single connection for the whole seller panel)
  const { lastNotification, clearNotification } = useSellerSocketContext();

  const checkSubscription = (forceOpenModal: boolean = false) => {
    getMySubscriptionSeller()
      .then((statusRes) => {
        setSubStatus(statusRes);
        const expiredOrInactive = Boolean(statusRes && (statusRes.isExpired || !statusRes.isActive));
        const isDismissed = sessionStorage.getItem('resubscribe_modal_dismissed') === 'true';
        if (expiredOrInactive && (!isDismissed || forceOpenModal)) {
          setIsResubscribeOpen(true);
        }
      })
      .catch((err) => {
        console.error("Subscription check failed", err);
      });
  };

  useEffect(() => {
    checkSubscription(false);
  }, [location.pathname]);

  // Refresh the seller's approval status on panel load so that a seller approved
  // by admin while logged in becomes unblocked (e.g. can add products) without a
  // manual re-login. (#admin-approval)
  const { user, updateUser, logout } = useAuth();
  const navigate = useNavigate();
  // Pickup details the store still needs before customers can order ([] = complete, null = unknown).
  const [pickupMissing, setPickupMissing] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    getSellerProfile()
      .then((res) => {
        if (active && res?.success && res.data) setPickupMissing(missingPickupDetails(res.data));
        if (
          active &&
          res?.success &&
          res.data?.status &&
          (user as any)?.status !== res.data.status
        ) {
          updateUser({ ...(user as any), status: res.data.status });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-check after the seller saves pickup details, so the banner disappears at once.
  useEffect(() => {
    const refresh = () => {
      getSellerProfile()
        .then((res) => { if (res?.success && res.data) setPickupMissing(missingPickupDetails(res.data)); })
        .catch(() => {});
    };
    window.addEventListener(PICKUP_DETAILS_SAVED_EVENT, refresh);
    return () => window.removeEventListener(PICKUP_DETAILS_SAVED_EVENT, refresh);
  }, []);

  // Show popup whenever a new notification arrives
  useEffect(() => {
    if (lastNotification) {
      setActiveNotification(lastNotification);
    }
  }, [lastNotification]);

  // Lock background scroll while the mobile sidebar drawer is open.
  // `overflow: hidden` alone doesn't stop touch/momentum scroll on iOS Safari,
  // so we freeze the page with position: fixed and restore the scroll position
  // on close. (Desktop keeps scrolling — the sidebar isn't an overlay there.)
  useEffect(() => {
    const isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;
    if (!(isSidebarOpen && isMobile)) return;

    const scrollY = window.scrollY;
    const { body } = document;
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';

    return () => {
      body.style.position = '';
      body.style.top = '';
      body.style.left = '';
      body.style.right = '';
      body.style.width = '';
      window.scrollTo(0, scrollY);
    };
  }, [isSidebarOpen]);

  const toggleSidebar = () => setIsSidebarOpen(prev => !prev);

  const closeNotification = () => {
    setActiveNotification(null);
    clearNotification(); // also clear from context so SellerOrders picks it up cleanly
  };

  // Gate the whole panel until the seller is approved. A Pending/Rejected seller
  // sees a blocking notice instead of any functional page. (#pending-disable)
  // Default to approved when status is missing so we never lock out valid sellers.
  const status = (user as any)?.status;
  const isApproved = !status || status === 'Approved';

  if (!isApproved) {
    const rejected = status === 'Rejected';
    return (
      <div className="min-h-screen bg-neutral-50 flex flex-col items-center justify-center px-4 text-center">
        <div className="bg-white rounded-2xl shadow-xl border border-neutral-200 max-w-md w-full p-8">
          <img src="/logo.png?v=4" alt="Hello Local" className="h-16 w-auto mx-auto mb-4 object-contain" />
          <div className={`mx-auto mb-4 w-14 h-14 rounded-full flex items-center justify-center ${rejected ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-600'}`}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {rejected ? <><path d="M18 6 6 18M6 6l12 12" /></> : <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}
            </svg>
          </div>
          <h1 className="text-xl font-bold text-neutral-900 mb-2">
            {rejected ? 'Account Not Approved' : 'Awaiting Admin Approval'}
          </h1>
          <p className="text-sm text-neutral-600 mb-6">
            {rejected
              ? 'Your seller account application was not approved. Please contact support for assistance.'
              : 'Your seller account is under review. All features and your 7-Day Free Trial will be activated once an admin approves your account.'}
          </p>
          <div className="flex flex-col gap-2">
            <button
              onClick={() => window.location.reload()}
              className="w-full py-2.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold transition-colors shadow-xs touch-target-44"
            >
              Check Again
            </button>
            <button
              onClick={() => { logout(); navigate('/seller/login'); }}
              className="w-full py-2.5 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50 text-sm font-semibold transition-colors touch-target-44"
            >
              Log Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-neutral-50 seller-panel-root">
      {/* Real-time Notification Alert (popup) */}
      <SellerNotificationAlert
        notification={activeNotification}
        onClose={closeNotification}
      />

      {/* Mobile sidebar overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-40 lg:hidden transition-opacity"
          onClick={toggleSidebar}
        />
      )}

      {/* Sidebar – fixed */}
      <div
        data-lenis-prevent="true"
        data-lenis-prevent-wheel="true"
        data-lenis-prevent-touch="true"
        className={`fixed left-0 top-0 h-screen h-[100dvh] w-64 z-50 transition-transform duration-300 ease-in-out ${
          isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <SellerSidebar onClose={() => setIsSidebarOpen(false)} />
      </div>

      {/* Main content */}
      <div
        className={`flex-1 flex flex-col transition-all duration-300 w-full min-w-0 ${
          isSidebarOpen ? 'ml-64' : 'ml-0'
        }`}
      >
        {subStatus && (subStatus.isExpired || !subStatus.isActive) && (
          <div className="bg-rose-600 text-white px-4 py-2.5 text-xs md:text-sm font-semibold flex items-center justify-between shadow-xs sticky top-0 z-30">
            <div className="flex items-center gap-2">
              <span>⚠️</span>
              <span>
                <strong>Subscription Expired:</strong> Your store subscription has ended. Customer ordering and product updates are paused.
              </span>
            </div>
            <button
              onClick={() => {
                sessionStorage.removeItem('resubscribe_modal_dismissed');
                setIsResubscribeOpen(true);
              }}
              className="ml-3 px-3 py-1 bg-white text-rose-700 hover:bg-rose-50 font-bold rounded-lg text-xs shadow-xs transition-colors shrink-0 cursor-pointer"
            >
              Resubscribe Now
            </button>
          </div>
        )}
        {!!pickupMissing?.length && (
          <div role="status" className="bg-amber-500 text-white px-4 py-2.5 text-xs md:text-sm font-semibold flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span aria-hidden="true">📦</span>
              <span>
                <strong>Add your pickup details so customers can order.</strong>{' '}
                <span className="font-medium">Missing: {pickupMissing.join(', ')}. Until then, new products stay hidden.</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/seller/account-settings?tab=location')}
              className="px-3 py-1 bg-white text-amber-700 hover:bg-amber-50 font-bold rounded-lg text-xs shadow-xs transition-colors shrink-0 cursor-pointer"
            >
              Add pickup details
            </button>
          </div>
        )}
        <SellerHeader onMenuClick={toggleSidebar} isSidebarOpen={isSidebarOpen} />
        <main
          data-lenis-prevent="true"
          data-lenis-prevent-wheel="true"
          data-lenis-prevent-touch="true"
          className="flex-1 overflow-y-auto p-3 sm:p-4 md:p-6 pb-[calc(env(safe-area-inset-bottom)+4.5rem)] lg:pb-6 bg-neutral-50"
        >
          {children}
        </main>
      </div>

      {/* Resubscribe Popup Modal */}
      <SellerResubscribeModal
        isOpen={isResubscribeOpen}
        onClose={() => {
          sessionStorage.setItem('resubscribe_modal_dismissed', 'true');
          setIsResubscribeOpen(false);
        }}
        onSuccess={() => {
          sessionStorage.removeItem('resubscribe_modal_dismissed');
          setIsResubscribeOpen(false);
          checkSubscription(false);
        }}
        isExpired={Boolean(subStatus?.isExpired || (subStatus && !subStatus.isActive))}
        currentExpiryDate={subStatus?.subscription?.endDate}
      />

      {/* Mobile Bottom Navigation — hidden on desktop (lg+) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/80 flex items-stretch h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] shadow-lg">
        {SELLER_BOTTOM_NAV_ITEMS.map((item) => {
          const active = item.isActive(location.pathname);
          const handleClick = () => {
            if (item.isAction) {
              toggleSidebar();
            } else {
              navigate(item.path);
            }
          };

          return (
            <button
              key={item.path}
              onClick={handleClick}
              className={`relative flex-1 flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors min-h-[44px] cursor-pointer ${
                active ? 'text-purple-600' : 'text-slate-400 active:text-slate-700'
              }`}
            >
              {item.isStoreTab ? (
                <div
                  className={`px-3 py-0.5 rounded-xl transition-all ${
                    active ? 'bg-purple-100 text-purple-700 shadow-2xs' : 'bg-purple-50/90 text-purple-600'
                  }`}
                >
                  {item.icon}
                </div>
              ) : (
                item.icon
              )}
              <span className={`text-[10px] font-bold ${active ? 'text-purple-600' : 'text-slate-500'}`}>
                {item.label}
              </span>
              {active && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-purple-600 rounded-t-full" />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
