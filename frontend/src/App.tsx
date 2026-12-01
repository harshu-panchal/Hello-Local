import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Suspense, lazy } from "react";
import { CartProvider } from "./context/CartContext";
import { OrdersProvider } from "./context/OrdersContext";
import { AuthProvider } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { LocationProvider } from "./context/LocationContext";
import { ToastProvider } from "./context/ToastContext";

import { LoadingProvider } from "./context/LoadingContext";
import { AxiosLoadingInterceptor } from "./context/AxiosLoadingInterceptor";
import IconLoader from "./components/loaders/IconLoader";
import RouteLoaderTrigger from "./components/loaders/RouteLoaderTrigger";
import AppLayout from "./components/AppLayout";
import LegacyProductsRedirect from "./modules/user/LegacyProductsRedirect";
import ProtectedRoute from "./components/ProtectedRoute";
import RequireCustomer from "./components/RequireCustomer";
import PublicRoute from "./components/PublicRoute";
import LoadingSpinner from "./components/LoadingSpinner";
import ErrorBoundary from "./components/ErrorBoundary";
import RouteTransition from "./components/RouteTransition";
import { useEffect } from "react";
import { initializePushNotifications, setupForegroundNotificationHandler } from "./services/pushNotificationService";
import { initSmoothScroll } from "./utils/smoothScroll";
import { SellerSocketProvider } from "./context/SellerSocketContext";

// Lazy loaded routes for code splitting
const Home = lazy(() => import("./modules/user/Home"));
const Cart = lazy(() => import("./modules/user/Cart"));
const Checkout = lazy(() => import("./modules/user/Checkout"));
const CheckoutAddress = lazy(() => import("./modules/user/CheckoutAddress"));
const ProductDetail = lazy(() => import("./modules/user/ProductDetail"));

// Lazy load less critical routes for code splitting
const Search = lazy(() => import("./modules/user/Search"));
const Orders = lazy(() => import("./modules/user/Orders"));
const OrderDetail = lazy(() => import("./modules/user/OrderDetail"));
const OrderAgain = lazy(() => import("./modules/user/OrderAgain"));
const Account = lazy(() => import("./modules/user/Account"));
const Notifications = lazy(() => import("./modules/user/Notifications"));
const Categories = lazy(() => import("./modules/user/Categories"));
const Category = lazy(() => import("./modules/user/Category"));
const Invoice = lazy(() => import("./modules/user/Invoice"));
const Login = lazy(() => import("./modules/user/Login"));

const AboutUs = lazy(() => import("./modules/user/AboutUs"));
const FAQ = lazy(() => import("./modules/user/FAQ"));
const UserSupport = lazy(() => import("./modules/user/UserSupport"));
const UserPrivacy = lazy(() => import("./modules/user/UserPrivacy"));
const Wishlist = lazy(() => import("./modules/user/Wishlist"));
const Addresses = lazy(() => import("./modules/user/Addresses"));
const AddressBook = lazy(() => import("./modules/user/AddressBook"));
const LocalSetu = lazy(() => import("./modules/user/LocalSetu"));
const HomemadeHub = lazy(() => import("./modules/user/homemade/HomemadeHub"));
const HomemadeCategoryListing = lazy(() => import("./modules/user/homemade/HomemadeCategoryListing"));
const SpiritualStore = lazy(() => import("./modules/user/SpiritualStore"));
const PharmaStore = lazy(() => import("./modules/user/PharmaStore"));
const EGiftStore = lazy(() => import("./modules/user/EGiftStore"));
const PetStore = lazy(() => import("./modules/user/PetStore"));
const SportsStore = lazy(() => import("./modules/user/SportsStore"));
const FashionStore = lazy(() => import("./modules/user/FashionStore"));
const ToyStore = lazy(() => import("./modules/user/ToyStore"));
const HobbyStore = lazy(() => import("./modules/user/HobbyStore"));
const StorePage = lazy(() => import("./modules/user/StorePage"));
const ShopByStores = lazy(() => import("./modules/user/ShopByStores"));
// Lazy load delivery routes
const DeliveryLayout = lazy(() => import("./modules/delivery/components/DeliveryLayout"));
const DeliveryDashboard = lazy(() => import("./modules/delivery/pages/DeliveryDashboard"));
const DeliveryOrders = lazy(() => import("./modules/delivery/pages/DeliveryOrders"));
const DeliveryOrderDetail = lazy(() => import("./modules/delivery/pages/DeliveryOrderDetail"));
const DeliveryNotifications = lazy(() => import("./modules/delivery/pages/DeliveryNotifications"));
const DeliveryMenu = lazy(() => import("./modules/delivery/pages/DeliveryMenu"));
const DeliveryPendingOrders = lazy(() => import("./modules/delivery/pages/DeliveryPendingOrders"));
const DeliveryAllOrders = lazy(() => import("./modules/delivery/pages/DeliveryAllOrders"));
const DeliveryReturnOrders = lazy(() => import("./modules/delivery/pages/DeliveryReturnOrders"));
const DeliveryProfile = lazy(() => import("./modules/delivery/pages/DeliveryProfile"));
const DeliveryEarnings = lazy(() => import("./modules/delivery/pages/DeliveryEarnings"));
const DeliveryWallet = lazy(() => import("./modules/delivery/pages/DeliveryWallet"));
const DeliverySettings = lazy(() => import("./modules/delivery/pages/DeliverySettings"));
const DeliveryHelp = lazy(() => import("./modules/delivery/pages/DeliveryHelp"));
const DeliveryAbout = lazy(() => import("./modules/delivery/pages/DeliveryAbout"));
const DeliverySupport = lazy(() => import("./modules/delivery/pages/DeliverySupport"));
const DeliveryPrivacy = lazy(() => import("./modules/delivery/pages/DeliveryPrivacy"));
const DeliverySellersInRange = lazy(() => import("./modules/delivery/pages/DeliverySellersInRange"));
const DeliveryLogin = lazy(() => import("./modules/delivery/pages/DeliveryLogin"));
const DeliverySignUp = lazy(() => import("./modules/delivery/pages/DeliverySignUp"));

// Lazy load seller routes
const SellerLayout = lazy(() => import("./modules/seller/components/SellerLayout"));
const SellerDashboard = lazy(() => import("./modules/seller/pages/SellerDashboard"));
const SellerPOSBilling = lazy(() => import("./modules/seller/pages/SellerPOSBilling"));
const SellerBills = lazy(() => import("./modules/seller/pages/SellerBills"));
const SellerBillDetail = lazy(() => import("./modules/seller/pages/SellerBillDetail"));
const SellerOrders = lazy(() => import("./modules/seller/pages/SellerOrders"));
const SellerOrderDetail = lazy(() => import("./modules/seller/pages/SellerOrderDetail"));
const SellerCategory = lazy(() => import("./modules/seller/pages/SellerCategory"));
const SellerSubCategory = lazy(() => import("./modules/seller/pages/SellerSubCategory"));
const SellerAddProduct = lazy(() => import("./modules/seller/pages/SellerAddProduct"));
const SellerTaxes = lazy(() => import("./modules/seller/pages/SellerTaxes"));
const SellerProductList = lazy(() => import("./modules/seller/pages/SellerProductList"));
const SellerStockManagement = lazy(() => import("./modules/seller/pages/SellerStockManagement"));
const SellerWallet = lazy(() => import("./modules/seller/pages/SellerWallet"));
const SellerSalesReport = lazy(() => import("./modules/seller/pages/SellerSalesReport"));
const SellerReturnRequest = lazy(() => import("./modules/seller/pages/SellerReturnRequest"));
const SellerAccountSettings = lazy(() => import("./modules/seller/pages/SellerAccountSettings"));
const SellerProfile = lazy(() => import("./modules/seller/pages/SellerProfile"));
const SellerCustomers = lazy(() => import("./modules/seller/pages/SellerCustomers"));
const SellerSuppliers = lazy(() => import("./modules/seller/pages/SellerSuppliers"));
const SellerWhatsApp = lazy(() => import("./modules/seller/pages/SellerWhatsApp"));
const SellerStorePreview = lazy(() => import("./modules/seller/pages/SellerStorePreview"));
const SellerLogin = lazy(() => import("./modules/seller/pages/SellerLogin"));
const SellerSignUp = lazy(() => import("./modules/seller/pages/SellerSignUp"));
const SellerSupport = lazy(() => import("./modules/seller/pages/SellerSupport"));
const SellerPrivacy = lazy(() => import("./modules/seller/pages/SellerPrivacy"));
const SellerSubscription = lazy(() => import("./modules/seller/pages/SellerSubscription"));

// Lazy load admin routes
const AdminLayout = lazy(() => import("./modules/admin/components/AdminLayout"));
const AdminDashboard = lazy(() => import("./modules/admin/pages/AdminDashboard"));
const AdminLogin = lazy(() => import("./modules/admin/pages/AdminLogin"));
const AdminCategory = lazy(() => import("./modules/admin/pages/AdminCategory"));
const AdminHeaderCategory = lazy(() => import("./modules/admin/pages/AdminHeaderCategory"));
const AdminSubCategory = lazy(() => import("./modules/admin/pages/AdminSubCategory"));
const AdminBrand = lazy(() => import("./modules/admin/pages/AdminBrand"));
const AdminTaxes = lazy(() => import("./modules/admin/pages/AdminTaxes"));
const AdminSellerTransaction = lazy(() => import("./modules/admin/pages/AdminSellerTransaction"));
const AdminSubscriptionPlans = lazy(() => import("./modules/admin/pages/AdminSubscriptionPlans"));
const AdminStockManagement = lazy(() => import("./modules/admin/pages/AdminStockManagement"));
const AdminAddProduct = lazy(() => import("./modules/admin/pages/AdminAddProduct"));
const AdminSubcategoryOrder = lazy(() => import("./modules/admin/pages/AdminSubcategoryOrder"));
const AdminManageSellerList = lazy(() => import("./modules/admin/pages/AdminManageSellerList"));
const AdminCoupon = lazy(() => import("./modules/admin/pages/AdminCoupon"));
const AdminNotification = lazy(() => import("./modules/admin/pages/AdminNotification"));
const AdminSellerLocation = lazy(() => import("./modules/admin/pages/AdminSellerLocation"));
const AdminContact = lazy(() => import("./modules/admin/pages/AdminContact"));

const AdminManageDeliveryBoy = lazy(() => import("./modules/admin/pages/AdminManageDeliveryBoy"));
const AdminFundTransfer = lazy(() => import("./modules/admin/pages/AdminFundTransfer"));
const AdminCashCollection = lazy(() => import("./modules/admin/pages/AdminCashCollection"));
const AdminReturnRequest = lazy(() => import("./modules/admin/pages/AdminReturnRequest"));
const AdminSystemUser = lazy(() => import("./modules/admin/pages/AdminSystemUser"));
const AdminUsers = lazy(() => import("./modules/admin/pages/AdminUsers"));
const AdminFAQ = lazy(() => import("./modules/admin/pages/AdminFAQ"));
const AdminHomeSection = lazy(() => import("./modules/admin/pages/AdminHomeSection"));
const AdminBestsellerCards = lazy(() => import("./modules/admin/pages/AdminBestsellerCards"));
const AdminPromoStrip = lazy(() => import("./modules/admin/pages/AdminPromoStrip"));
const AdminLowestPrices = lazy(() => import("./modules/admin/pages/AdminLowestPrices"));
const AdminShopByStore = lazy(() => import("./modules/admin/pages/AdminShopByStore"));
const AdminShopAds = lazy(() => import("./modules/admin/pages/AdminShopAds"));
const AdminAllOrders = lazy(() => import("./modules/admin/pages/AdminAllOrders"));
const AdminPendingOrders = lazy(() => import("./modules/admin/pages/AdminPendingOrders"));
const AdminReceivedOrders = lazy(() => import("./modules/admin/pages/AdminReceivedOrders"));
const AdminProcessedOrders = lazy(() => import("./modules/admin/pages/AdminProcessedOrders"));
const AdminShippedOrders = lazy(() => import("./modules/admin/pages/AdminShippedOrders"));
const AdminOutForDeliveryOrders = lazy(() => import("./modules/admin/pages/AdminOutForDeliveryOrders"));
const AdminDeliveredOrders = lazy(() => import("./modules/admin/pages/AdminDeliveredOrders"));
const AdminCancelledOrders = lazy(() => import("./modules/admin/pages/AdminCancelledOrders"));
const AdminCustomerAppPolicy = lazy(() => import("./modules/admin/pages/AdminCustomerAppPolicy"));
const AdminDeliveryAppPolicy = lazy(() => import("./modules/admin/pages/AdminDeliveryAppPolicy"));
const AdminOrders = lazy(() => import("./modules/admin/pages/AdminOrders"));
const AdminOrderDetail = lazy(() => import("./modules/admin/pages/AdminOrderDetail"));
const AdminShipments = lazy(() => import("./modules/admin/pages/AdminShipments"));
const DeliveryPartnerOverview = lazy(() => import("./modules/admin/pages/deliveryPartner/DeliveryPartnerOverview"));
const DeliveryPartnerShipments = lazy(() => import("./modules/admin/pages/deliveryPartner/DeliveryPartnerShipments"));
const DeliveryPartnerCod = lazy(() => import("./modules/admin/pages/deliveryPartner/DeliveryPartnerCod"));
const DeliveryPartnerSetup = lazy(() => import("./modules/admin/pages/deliveryPartner/DeliveryPartnerSetup"));
const AdminManageCustomer = lazy(() => import("./modules/admin/pages/AdminManageCustomer"));
const AdminProfile = lazy(() => import("./modules/admin/pages/AdminProfile"));

const AdminWithdrawals = lazy(() => import("./modules/admin/pages/AdminWithdrawals"));
const AdminPayments = lazy(() => import("./modules/admin/pages/AdminPayments"));
const AdminWallet = lazy(() => import("./modules/admin/pages/AdminWallet"));
const AdminBillingSettings = lazy(() => import("./modules/admin/pages/AdminBillingSettings"));
const AdminStoreSettings = lazy(() => import("./modules/admin/pages/AdminStoreSettings"));
const SellerAdRequests = lazy(() => import("./modules/seller/pages/SellerAdRequests"));
const WebsiteHome = lazy(() => import("./modules/website/pages/WebsiteHome"));

// Helper for legacy redirects
const NavigateToNewPath = () => {
  const { pathname, search } = useLocation();
  const newPath = pathname.replace(/^\/user/, '') || '/';
  return <Navigate to={`${newPath}${search}`} replace />;
};

const UserProviders = ({ children }: { children: React.ReactNode }) => {
  return (
    <LocationProvider>
      <CartProvider>
        <OrdersProvider>
          {children}
        </OrdersProvider>
      </CartProvider>
    </LocationProvider>
  );
};

function App() {
  // Initialize push notifications on app load
  useEffect(() => {
    initSmoothScroll();
    initializePushNotifications();

    // Setup foreground notification handler
    const unsubscribe = setupForegroundNotificationHandler((payload) => {
      console.log('Notification received in app:', payload);
      // You can add custom handling here (e.g., show toast, update UI)
    });
    return unsubscribe;
  }, []);

  return (
    <ErrorBoundary>
      <LoadingProvider>
        <AxiosLoadingInterceptor>
          <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AuthProvider>
            <ThemeProvider>
              <IconLoader />
              <ToastProvider>
                  <RouteLoaderTrigger />
                  <Routes>
                    {/* Public Routes */}
                    {/* Dedicated Unrestricted Static Pages for Seller & Delivery */}
                    <Route
                      path="/seller/support"
                      element={
                        <Suspense fallback={<IconLoader forceShow />}>
                          <SellerSupport />
                        </Suspense>
                      }
                    />
                    <Route
                      path="/seller/privacy"
                      element={
                        <Suspense fallback={<IconLoader forceShow />}>
                          <SellerPrivacy />
                        </Suspense>
                      }
                    />
                    <Route
                      path="/delivery/support"
                      element={
                        <Suspense fallback={<IconLoader forceShow />}>
                          <DeliverySupport />
                        </Suspense>
                      }
                    />
                    <Route
                      path="/delivery/privacy"
                      element={
                        <Suspense fallback={<IconLoader forceShow />}>
                          <DeliveryPrivacy />
                        </Suspense>
                      }
                    />
                    <Route
                      path="/login"
                      element={
                        <PublicRoute>
                          <Suspense fallback={<IconLoader forceShow />}>
                            <Login />
                          </Suspense>
                        </PublicRoute>
                      }
                    />

                    <Route
                      path="/seller/login"
                      element={
                        <PublicRoute>
                          <Suspense fallback={<IconLoader forceShow />}>
                            <SellerLogin />
                          </Suspense>
                        </PublicRoute>
                      }
                    />
                    <Route
                      path="/seller/signup"
                      element={
                        <PublicRoute>
                          <Suspense fallback={<IconLoader forceShow />}>
                            <SellerSignUp />
                          </Suspense>
                        </PublicRoute>
                      }
                    />
                    <Route
                      path="/delivery/login"
                      element={
                        <PublicRoute>
                          <Suspense fallback={<IconLoader forceShow />}>
                            <DeliveryLogin />
                          </Suspense>
                        </PublicRoute>
                      }
                    />
                    <Route
                      path="/delivery/signup"
                      element={
                        <PublicRoute>
                          <Suspense fallback={<IconLoader forceShow />}>
                            <DeliverySignUp />
                          </Suspense>
                        </PublicRoute>
                      }
                    />
                    <Route
                      path="/admin/login"
                      element={
                        <PublicRoute>
                          <Suspense fallback={<IconLoader forceShow />}>
                            <AdminLogin />
                          </Suspense>
                        </PublicRoute>
                      }
                    />

                    {/* Module Routes */}
                    <Route
                      path="/delivery/*"
                      element={
                        <ProtectedRoute requiredUserType="Delivery" redirectTo="/delivery/login">
                          <Suspense fallback={<IconLoader forceShow />}>
                            <DeliveryLayout>
                              <Routes>
                                <Route path="/" element={<DeliveryDashboard />} />
                                <Route path="orders" element={<DeliveryOrders />} />
                                <Route path="orders/:id" element={<DeliveryOrderDetail />} />
                                <Route path="orders/pending" element={<DeliveryPendingOrders />} />
                                <Route path="orders/all" element={<DeliveryAllOrders />} />
                                <Route path="orders/return" element={<DeliveryReturnOrders />} />
                                <Route path="notifications" element={<DeliveryNotifications />} />
                                <Route path="menu" element={<DeliveryMenu />} />
                                <Route path="profile" element={<DeliveryProfile />} />
                                <Route path="earnings" element={<DeliveryEarnings />} />
                                <Route path="wallet" element={<DeliveryWallet />} />
                                <Route path="settings" element={<DeliverySettings />} />
                                <Route path="help" element={<DeliveryHelp />} />
                                <Route path="about" element={<DeliveryAbout />} />
                                <Route path="support" element={<DeliverySupport />} />
                                <Route path="privacy" element={<DeliveryPrivacy />} />
                                <Route path="sellers-in-range" element={<DeliverySellersInRange />} />
                              </Routes>
                            </DeliveryLayout>
                          </Suspense>
                        </ProtectedRoute>
                      }
                    />

                    <Route
                      path="/seller/*"
                      element={
                        <ProtectedRoute requiredUserType="Seller" redirectTo="/seller/login">
                          <Suspense fallback={<IconLoader forceShow />}>
                            <SellerSocketProvider>
                              <SellerLayout>
                                <Routes>
                                <Route path="/" element={<SellerDashboard />} />
                                <Route path="pos" element={<SellerPOSBilling />} />
                                <Route path="bills" element={<SellerBills />} />
                                <Route path="bills/:id" element={<SellerBillDetail />} />
                                <Route path="orders" element={<SellerOrders />} />
                                <Route path="orders/:id" element={<SellerOrderDetail />} />
                                <Route path="category" element={<SellerCategory />} />
                                <Route path="subcategory" element={<SellerSubCategory />} />
                                <Route path="product/add" element={<SellerAddProduct />} />
                                <Route path="product/edit/:id" element={<SellerAddProduct />} />
                                <Route path="product/taxes" element={<SellerTaxes />} />
                                <Route path="product/list" element={<SellerProductList />} />
                                <Route path="product/stock" element={<SellerStockManagement />} />
                                <Route path="return" element={<SellerReturnRequest />} />
                                <Route path="return-order" element={<SellerReturnRequest />} />
                                <Route path="wallet" element={<SellerWallet />} />
                                <Route path="reports/sales" element={<SellerSalesReport />} />
                                <Route path="account-settings" element={<SellerAccountSettings />} />
                                <Route path="profile" element={<SellerProfile />} />
                                <Route path="store" element={<SellerStorePreview />} />
                                <Route path="customers" element={<SellerCustomers />} />
                                <Route path="suppliers" element={<SellerSuppliers />} />
                                <Route path="whatsapp" element={<SellerWhatsApp />} />
                                <Route path="support" element={<SellerSupport />} />
                                <Route path="privacy" element={<SellerPrivacy />} />
                                <Route path="ad-requests" element={<SellerAdRequests />} />
                                <Route path="subscription" element={<SellerSubscription />} />
                                </Routes>
                              </SellerLayout>
                            </SellerSocketProvider>
                          </Suspense>
                        </ProtectedRoute>
                      }
                    />

                    <Route
                      path="/admin/*"
                      element={
                        <ProtectedRoute requiredUserType="Admin" redirectTo="/admin/login">
                          <Suspense fallback={<IconLoader forceShow />}>
                            <AdminLayout>
                              <Routes>
                                <Route path="/" element={<AdminDashboard />} />
                                <Route path="dashboard" element={<AdminDashboard />} />
                                <Route path="profile" element={<AdminProfile />} />
                                <Route path="category" element={<AdminCategory />} />
                                <Route path="category/header" element={<AdminHeaderCategory />} />
                                <Route path="subcategory" element={<AdminSubCategory />} />
                                <Route path="subcategory-order" element={<AdminSubcategoryOrder />} />
                                <Route path="brand" element={<AdminBrand />} />
                                <Route path="product/taxes" element={<AdminTaxes />} />
                                <Route path="product/list" element={<AdminStockManagement />} />
                                <Route path="product/add" element={<AdminAddProduct />} />
                                <Route path="product/edit/:id" element={<AdminAddProduct />} />
                                <Route path="manage-seller/list" element={<AdminManageSellerList />} />
                                <Route path="manage-seller/transaction" element={<AdminSellerTransaction />} />
                                <Route path="manage-seller/subscriptions" element={<AdminSubscriptionPlans />} />
                                <Route path="delivery-boy/manage" element={<AdminManageDeliveryBoy />} />
                                <Route path="delivery-boy/fund-transfer" element={<AdminFundTransfer />} />
                                <Route path="delivery-boy/cash-collection" element={<AdminCashCollection />} />
                                <Route path="manage-location/seller-location" element={<AdminSellerLocation />} />

                                <Route path="coupon" element={<AdminCoupon />} />
                                <Route path="return" element={<AdminReturnRequest />} />
                                <Route path="notification" element={<AdminNotification />} />
                                <Route path="contact" element={<AdminContact />} />
                                <Route path="orders" element={<AdminOrders />} />
                                <Route path="customers" element={<AdminManageCustomer />} />
                                <Route path="collect-cash" element={<AdminCashCollection />} />
                                <Route path="system-user" element={<AdminSystemUser />} />
                                <Route path="customer-app-policy" element={<AdminCustomerAppPolicy />} />
                                <Route path="delivery-app-policy" element={<AdminDeliveryAppPolicy />} />
                                <Route path="users" element={<AdminUsers />} />
                                <Route path="faq" element={<AdminFAQ />} />
                                <Route path="home-section" element={<AdminHomeSection />} />
                                <Route path="bestseller-cards" element={<AdminBestsellerCards />} />
                                <Route path="promo-strip" element={<AdminPromoStrip />} />
                                <Route path="lowest-prices" element={<AdminLowestPrices />} />
                                <Route path="shop-by-store" element={<AdminShopByStore />} />
                                <Route path="shop-ads" element={<AdminShopAds />} />
                                <Route path="orders/all" element={<AdminAllOrders />} />
                                <Route path="orders/pending" element={<AdminPendingOrders />} />
                                <Route path="orders/received" element={<AdminReceivedOrders />} />
                                <Route path="orders/processed" element={<AdminProcessedOrders />} />
                                <Route path="orders/shipped" element={<AdminShippedOrders />} />
                                <Route path="orders/out-for-delivery" element={<AdminOutForDeliveryOrders />} />
                                <Route path="orders/delivered" element={<AdminDeliveredOrders />} />
                                <Route path="orders/cancelled" element={<AdminCancelledOrders />} />
                                <Route path="orders/:id" element={<AdminOrderDetail />} />
                                {/* Shipment Operations moved under Delivery Partner; old links keep working */}
                                <Route path="shipments" element={<Navigate to="/admin/delivery-partner/shipments" replace />} />
                                <Route path="delivery-partner" element={<Navigate to="/admin/delivery-partner/overview" replace />} />
                                <Route path="delivery-partner/overview" element={<DeliveryPartnerOverview />} />
                                <Route path="delivery-partner/shipments" element={<DeliveryPartnerShipments />} />
                                <Route path="delivery-partner/shipments/advanced" element={<AdminShipments />} />
                                <Route path="delivery-partner/cod" element={<DeliveryPartnerCod />} />
                                <Route path="delivery-partner/setup" element={<DeliveryPartnerSetup />} />

                                <Route path="withdrawals" element={<AdminWithdrawals />} />
                                <Route path="payments" element={<AdminPayments />} />
                                <Route path="wallet" element={<AdminWallet />} />
                                <Route path="billing-settings" element={<AdminBillingSettings />} />
                                <Route path="store-settings" element={<AdminStoreSettings />} />
                                <Route path="*" element={<Navigate to="/admin" replace />} />
                              </Routes>
                            </AdminLayout>
                          </Suspense>
                        </ProtectedRoute>
                      }
                    />

                    {/* User App Routes - Now at Root */}
                    <Route
                      path="/*"
                      element={
                        <UserProviders>
                          <AppLayout>
                            <Suspense fallback={<IconLoader forceShow />}>
                              <Routes>
                                <Route path="/" element={<Home />} />
                                <Route path="home" element={<Home />} />
                                <Route path="search" element={<Search />} />
                                <Route path="products" element={<LegacyProductsRedirect />} />
                                {/* Pages that are meaningless without a session.
                                    These were reachable while signed out and
                                    simply rendered empty shells that 401'd. (#M-08) */}
                                <Route path="orders" element={<RequireCustomer><Orders /></RequireCustomer>} />
                                <Route path="orders/:id" element={<RequireCustomer><OrderDetail /></RequireCustomer>} />
                                <Route path="order-again" element={<RequireCustomer><OrderAgain /></RequireCustomer>} />
                                <Route path="account" element={<RequireCustomer><Account /></RequireCustomer>} />
                                <Route path="notifications" element={<RequireCustomer><Notifications /></RequireCustomer>} />
                                <Route path="about-us" element={<AboutUs />} />
                                <Route path="faq" element={<FAQ />} />
                                <Route path="support" element={<UserSupport />} />
                                <Route path="privacy" element={<UserPrivacy />} />
                                <Route path="wishlist" element={<RequireCustomer><Wishlist /></RequireCustomer>} />
                                <Route path="categories" element={<Categories />} />
                                <Route path="category/:id" element={<Category />} />
                                <Route path="address-book" element={<RequireCustomer><AddressBook /></RequireCustomer>} />
                                <Route path="local-setu" element={<Navigate to="/homemade" replace />} />
                                <Route path="homemade" element={<HomemadeHub />} />
                                <Route path="homemade/category/:categorySlug" element={<HomemadeCategoryListing />} />
                                <Route path="checkout" element={<RequireCustomer><Checkout /></RequireCustomer>} />
                                <Route path="checkout/address" element={<RequireCustomer><CheckoutAddress /></RequireCustomer>} />
                                <Route path="product/:id" element={<ProductDetail />} />
                                <Route path="invoice/:id" element={<RequireCustomer><Invoice /></RequireCustomer>} />
                                <Route path="cart" element={<Cart />} />
                                <Route path="addresses" element={<RequireCustomer><Addresses /></RequireCustomer>} />
                                <Route path="store/:slug" element={<StorePage />} />
                                <Route path="store/spiritual" element={<SpiritualStore />} />
                                <Route path="store/pharma" element={<PharmaStore />} />
                                <Route path="store/e-gifts" element={<EGiftStore />} />
                                <Route path="store/pet" element={<PetStore />} />
                                <Route path="store/sports" element={<SportsStore />} />
                                <Route path="store/fashion-basics" element={<FashionStore />} />
                                <Route path="store/toy" element={<ToyStore />} />
                                <Route path="store/hobby" element={<HobbyStore />} />
                                <Route path="shop-by-stores" element={<ShopByStores />} />
                                
                                {/* Legacy /user redirect - preserves subpath */}
                                <Route path="user" element={<Navigate to="/" replace />} />
                                <Route path="user/*" element={<NavigateToNewPath />} />
                                <Route path="*" element={<Navigate to="/" replace />} />
                              </Routes>
                            </Suspense>
                          </AppLayout>
                        </UserProviders>
                      }
                    />

                    {/* Catch-all for legacy paths or typos */}
                    <Route path="*" element={<Navigate to="/" replace />} />

                  </Routes>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
          </BrowserRouter>
        </AxiosLoadingInterceptor>
      </LoadingProvider>
    </ErrorBoundary>
  );
}

export default App;
