import { Router } from "express";
import { authenticate, requireUserType, authorize } from "../middleware/auth";

// Dashboard Controllers
import * as dashboardController from "../modules/admin/controllers/adminDashboardController";

// Product Controllers
import * as productController from "../modules/admin/controllers/adminProductController";

// Order Controllers
import * as orderController from "../modules/admin/controllers/adminOrderController";

// Customer Controllers
import * as customerController from "../modules/admin/controllers/adminCustomerController";

// Delivery Controllers
import * as deliveryController from "../modules/admin/controllers/adminDeliveryController";

// Settings Controllers
import * as settingsController from "../modules/admin/controllers/adminSettingsController";
// Shipment operations (Phase 5)
import * as shipmentController from "../modules/admin/controllers/adminShipmentController";
// Adloggs (Phase 6)
import * as adloggsController from "../modules/admin/controllers/adminAdloggsController";

// Coupon Controllers
import * as couponController from "../modules/admin/controllers/adminCouponController";

// Notification Controllers
import * as notificationController from "../modules/admin/controllers/adminNotificationController";

// Wallet Controllers
import * as walletController from "../modules/admin/controllers/adminWalletController";
import * as withdrawalController from "../modules/admin/controllers/adminWithdrawalController";



// Tax Controllers
import * as taxController from "../modules/admin/controllers/adminTaxController";

// Cash Collection Controllers
import * as cashCollectionController from "../modules/admin/controllers/adminCashCollectionController";

// FAQ Controllers
import * as faqController from "../modules/admin/controllers/adminFAQController";

// Role Controllers - Manage Roles functionality removed
// import * as roleController from "../modules/admin/controllers/adminRoleController";

import * as policyController from "../modules/admin/controllers/adminPolicyController";
import * as sellerController from "../modules/admin/controllers/adminSellerController";

// Profile Controllers
import * as profileController from "../modules/admin/controllers/adminProfileController";

// Shop Controllers (Shop by Store)
import {
  createShop,
  getAllShops,
  getShopById,
  updateShop,
  deleteShop,
} from "../modules/admin/controllers/adminShopController";

// System User Controllers
import * as systemUserController from "../modules/admin/controllers/adminSystemUserController";

// Home Section Controllers
import * as homeSectionController from "../modules/admin/controllers/adminHomeSectionController";

// Bestseller Card Controllers
import * as bestsellerCardController from "../modules/admin/controllers/adminBestsellerCardController";

// Lowest Prices Controllers
import * as lowestPricesController from "../modules/admin/controllers/adminLowestPricesController";

// PromoStrip Controllers
import * as promoStripController from "../modules/admin/controllers/adminPromoStripController";

// Shop Ad Controllers
import * as shopAdController from "../modules/admin/controllers/adminShopAdController";

// Contact Controllers
import * as contactController from "../modules/website/controllers/contactController";

// Review moderation (#H-21)
import * as reviewController from "../modules/admin/controllers/adminReviewController";

const router = Router();

// All routes require admin authentication
router.use(authenticate);
router.use(requireUserType("Admin"));

// ==================== Profile Routes ====================
router.get("/profile", profileController.getProfile);
router.put("/profile", profileController.updateProfile);
router.put("/profile/password", profileController.changePassword);

// ==================== Dashboard Routes ====================
router.get("/dashboard/stats", dashboardController.getDashboardStatsController);
router.get(
  "/dashboard/analytics",
  dashboardController.getSalesAnalyticsController
);
router.get(
  "/dashboard/top-sellers",
  dashboardController.getTopSellersController
);
router.get(
  "/dashboard/recent-orders",
  dashboardController.getRecentOrdersController
);
router.get(
  "/dashboard/sales-by-location",
  dashboardController.getSalesByLocationController
);
router.get(
  "/dashboard/today-sales",
  dashboardController.getTodaySalesController
);
router.get(
  "/dashboard/order-analytics",
  dashboardController.getOrderAnalyticsController
);

// ==================== Category Routes ====================
router.post("/categories", productController.createCategory);
router.get("/categories", productController.getCategories);
router.put("/categories/reorder", productController.updateCategoryOrder);
router.put("/categories/:id", productController.updateCategory);
router.delete("/categories/:id", productController.deleteCategory);
router.patch("/categories/:id/status", productController.toggleCategoryStatus);
router.post("/categories/bulk-delete", productController.bulkDeleteCategories);

// ==================== SubCategory Routes ====================
router.post("/subcategories", productController.createSubCategory);
router.get("/subcategories", productController.getSubCategories);
router.put("/subcategories/:id", productController.updateSubCategory);
router.delete("/subcategories/:id", productController.deleteSubCategory);

// ==================== Brand Routes ====================
router.post("/brands", productController.createBrand);
router.get("/brands", productController.getBrands);
router.put("/brands/:id", productController.updateBrand);
router.delete("/brands/:id", productController.deleteBrand);

// ==================== Product Routes ====================
router.post("/products", productController.createProduct);
router.get("/products", productController.getProducts);
// Product order functionality removed
// router.put("/products/order", productController.updateProductOrder);
router.get("/products/:id", productController.getProductById);
router.put("/products/:id", productController.updateProduct);
router.delete("/products/:id", productController.deleteProduct);
// Product approval no longer needed - products show directly in list
// router.patch("/products/:id/approve", productController.approveProductRequest);
router.post("/products/bulk-import", productController.bulkImportProducts);
router.put("/products/bulk-update", productController.bulkUpdateProducts);

// ==================== Order Routes ====================
router.get("/orders", orderController.getAllOrders);
router.get("/orders/export/csv", orderController.exportOrders);
router.get("/orders/status/:status", orderController.getOrdersByStatus);
router.get("/orders/:id", orderController.getOrderById);
router.patch("/orders/:id/status", orderController.updateOrderStatus);
router.patch("/orders/:id/assign-delivery", orderController.assignDeliveryBoy);

// ==================== Shipment Operations (read-only + idempotent re-sync) ====================
router.get("/shipments", shipmentController.getShipments);
router.get("/shipments/exceptions", shipmentController.getShipmentExceptionSummary);
router.get("/shipments/:id/reconciliation", shipmentController.getShipmentReconciliationView);
router.post("/shipments/orders/:orderId/reconcile", shipmentController.reconcileOrderShipmentsNow);
router.post("/shipments/:id/adloggs/resolve-outcome", adloggsController.resolveBookingOutcome);
router.post("/shipments/:id/adloggs/retry-booking", adloggsController.retryBooking);
router.post("/shipments/:id/adloggs/cancellation", adloggsController.resolveExternalCancellation);
router.get("/shipments/:id/adloggs/rto-preview", adloggsController.getRtoPreview);

// ==================== Adloggs (admin-only; no secrets returned, no bookings made) ====================
router.get("/delivery-providers/adloggs", adloggsController.getAdloggsStatus);
router.get("/delivery-providers/adloggs/overview", adloggsController.getOverview);
router.get("/delivery-providers/adloggs/products-missing-weight", adloggsController.getProductsMissingWeight);
router.put("/delivery-providers/adloggs/products/:productId/weight", adloggsController.updateProductWeight);
router.post("/delivery-providers/adloggs/connectivity-test", adloggsController.testAdloggsConnectivity);
router.get("/delivery-providers/adloggs/wallet", adloggsController.getAdloggsWallet);
router.get("/delivery-providers/adloggs/readiness", adloggsController.getAdloggsReadiness);
router.get("/delivery-providers/adloggs/webhook-events", adloggsController.getAdloggsWebhookEvents);
router.get("/delivery-providers/adloggs/cod-remittances", adloggsController.getCodRemittances);
router.post("/orders/:id/adloggs/cod-remittance", adloggsController.confirmOrderCodRemittance);
router.put("/delivery-providers/adloggs/sellers/:sellerId/profile", adloggsController.updateSellerProfile);

// ==================== Return Request Routes ====================
router.get("/return-requests", orderController.getReturnRequests);
router.get("/return-requests/:id", orderController.getReturnRequestById);
router.put("/return-requests/:id", orderController.processReturnRequest);
// Legacy route support if needed, but frontend uses /return-requests
router.patch("/returns/:id/process", orderController.processReturnRequest);

// ==================== Customer Routes ====================
router.get("/customers", customerController.getAllCustomers);
router.get("/customers/:id", customerController.getCustomerById);
router.patch("/customers/:id/status", customerController.updateCustomerStatus);
router.get("/customers/:id/orders", customerController.getCustomerOrders);

// ==================== Delivery Routes ====================
router.post("/delivery", deliveryController.createDeliveryBoy);
router.get("/delivery", deliveryController.getAllDeliveryBoys);
router.get("/delivery/:id", deliveryController.getDeliveryBoyById);
router.put("/delivery/:id", deliveryController.updateDeliveryBoy);
router.patch("/delivery/:id/status", deliveryController.updateDeliveryStatus);
router.patch(
  "/delivery/:id/availability",
  deliveryController.updateDeliveryBoyAvailability
);
router.delete("/delivery/:id", deliveryController.deleteDeliveryBoy);
router.get(
  "/delivery/:id/assignments",
  deliveryController.getDeliveryAssignments
);
router.post("/delivery/:id/collect-cash", deliveryController.collectCash);
router.get(
  "/delivery/:id/cash-collections",
  deliveryController.getDeliveryBoyCashCollections
);

// ==================== Settings Routes ====================
router.get("/settings", settingsController.getAppSettings);
router.put("/settings", settingsController.updateAppSettings);
// In-house delivery ON/OFF (audited, drain mode). Admin-only via router.use above.
router.get("/settings/in-house-delivery", settingsController.getInHouseDeliverySettings);
router.put("/settings/in-house-delivery", settingsController.updateInHouseDeliverySettings);
router.post("/settings/in-house-delivery/recover", settingsController.retryInHouseDeliveryRecovery);
// Global delivery provider selection (readiness-checked, audited). Admin-only.
router.get("/settings/delivery-provider", settingsController.getDeliveryProviderSettings);
router.put("/settings/delivery-provider", settingsController.updateDeliveryProviderSettings);
router.get("/settings/payment-methods", settingsController.getPaymentMethods);
router.put(
  "/settings/payment-methods",
  settingsController.updatePaymentMethods
);
router.get("/store-settings", settingsController.getAdminStoreSettings);
router.put("/store-settings", settingsController.updateAdminStoreSettings);

// ==================== Coupon Routes ====================
router.post("/coupons", couponController.createCoupon);
router.get("/coupons", couponController.getCoupons);
router.get("/coupons/:id", couponController.getCouponById);
router.put("/coupons/:id", couponController.updateCoupon);
router.delete("/coupons/:id", couponController.deleteCoupon);
router.post("/coupons/validate", couponController.validateCoupon);

// ==================== Notification Routes ====================
router.post("/notifications", notificationController.createNotification);
router.get("/notifications", notificationController.getNotifications);
router.get("/notifications/:id", notificationController.getNotificationById);
router.put("/notifications/:id", notificationController.updateNotification);
router.delete("/notifications/:id", notificationController.deleteNotification);
router.post("/notifications/:id/send", notificationController.sendNotification);
router.patch(
  "/notifications/read-all",
  notificationController.markMultipleAsRead
);
router.patch(
  "/notifications/mark-read",
  notificationController.markMultipleAsRead
); // Legacy support
router.patch("/notifications/:id/read", notificationController.markAsRead);

// ==================== Wallet & Withdrawal Routes ====================
router.get("/financial/dashboard", walletController.getFinancialDashboard);
router.get("/wallet/earnings", walletController.getAdminEarnings);
router.get("/wallet/transactions", walletController.getWalletTransactions);
router.post("/wallet/transfer", walletController.createFundTransfer);

// Commission report for the Payments screen. The frontend has always called
// this path; the route simply did not exist, so the page 404'd on every
// load. (#H-28)
router.get("/wallet/commissions", async (req, res) => {
  try {
    const Commission = (await import("../models/Commission")).default;

    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const query: Record<string, unknown> = {};
    if (req.query.status) query.status = req.query.status;
    if (req.query.type) query.type = req.query.type;

    const [commissions, total, summaryAgg] = await Promise.all([
      Commission.find(query)
        .populate("order", "orderNumber total paymentMethod createdAt")
        .populate("seller", "storeName sellerName")
        .populate("deliveryBoy", "name mobile")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Commission.countDocuments(query),
      Commission.aggregate([
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            amount: { $sum: "$commissionAmount" },
          },
        },
      ]),
    ]);

    const byStatus = Object.fromEntries(
      summaryAgg.map((r: any) => [r._id, { count: r.count, amount: r.amount }]),
    );

    return res.status(200).json({
      success: true,
      data: {
        commissions,
        summary: {
          totalCommissions: summaryAgg.reduce((s: number, r: any) => s + (r.amount || 0), 0),
          paidCommissions: byStatus.Paid?.amount || 0,
          pendingCommissions: byStatus.Pending?.amount || 0,
          cancelledCommissions: byStatus.Cancelled?.amount || 0,
          count: total,
        },
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    });
  } catch (error: any) {
    console.error("Error building commission report:", error?.message || error);
    return res.status(500).json({ success: false, message: "Failed to load commission report" });
  }
});
router.get("/wallet/seller/:sellerId", walletController.getSellerWalletById);
router.get("/wallet/withdrawals", withdrawalController.getAllWithdrawals);
router.post("/wallet/withdrawal/process", walletController.processWithdrawalWrapper);

// Direct withdrawal routes (if used elsewhere)
router.put("/withdrawals/:id/approve", withdrawalController.approveWithdrawal);
router.put("/withdrawals/:id/reject", withdrawalController.rejectWithdrawal);
router.put("/withdrawals/:id/complete", withdrawalController.completeWithdrawal);



// ==================== Tax Routes ====================
router.get("/taxes", taxController.getTaxes);
router.get("/taxes/:id", taxController.getTaxById);
router.post("/taxes", taxController.createTax);
router.put("/taxes/:id", taxController.updateTax);
router.patch("/taxes/:id/status", taxController.updateTaxStatus);
router.delete("/taxes/:id", taxController.deleteTax);

// ==================== Cash Collection Routes ====================
router.get("/cash-collections", cashCollectionController.getCashCollections);
router.get(
  "/cash-collections/:id",
  cashCollectionController.getCashCollectionById
);
router.post("/cash-collections", cashCollectionController.createCashCollection);
router.put(
  "/cash-collections/:id",
  cashCollectionController.updateCashCollection
);
router.delete(
  "/cash-collections/:id",
  cashCollectionController.deleteCashCollection
);

// ==================== FAQ Routes ====================
router.get("/faqs", faqController.getFAQs);
router.post("/faqs", faqController.createFAQ);
router.put("/faqs/order", faqController.updateFAQOrder);
router.get("/faqs/:id", faqController.getFAQById);
router.put("/faqs/:id", faqController.updateFAQ);
router.patch("/faqs/:id/status", faqController.updateFAQStatus);
router.delete("/faqs/:id", faqController.deleteFAQ);

// ==================== Role Routes ====================
// Manage Roles functionality removed from admin panel
// router.get("/roles/permissions", roleController.getPermissions);
// router.get("/roles", roleController.getRoles);
// router.get("/roles/:id", roleController.getRoleById);
// router.post("/roles", roleController.createRole);
// router.put("/roles/:id", roleController.updateRole);
// router.delete("/roles/:id", roleController.deleteRole);

// ==================== Policy Routes ====================
router.post("/policies", policyController.createPolicy);
router.get("/policies", policyController.getPolicies);
router.put("/policies/:id", policyController.updatePolicy);
router.delete("/policies/:id", policyController.deletePolicy);

// ==================== Seller Routes ====================
router.get("/sellers", sellerController.getAllSellers);

// ==================== Shop Management ====================
// Legacy routes (keep for backward compatibility)
router.post("/shop/create", createShop);
router.get("/shops", getAllShops);
router.get("/shop/:id", getShopById);
router.put("/shop/:id", updateShop);
router.delete("/shop/:id", deleteShop);

// Shop by Store routes (matching frontend API expectations)
router.post("/shop-by-stores", createShop);
router.get("/shop-by-stores", getAllShops);
router.get("/shop-by-stores/:id", getShopById);
router.put("/shop-by-stores/:id", updateShop);
router.delete("/shop-by-stores/:id", deleteShop);

// ==================== System User Routes ====================
// Managing admin accounts is a Super Admin capability. `authorize` existed but
// was never mounted anywhere, so any Admin could create a Super Admin, promote
// themselves, or reset another admin's password. (#C-05 / #H-33)
const superAdminOnly = authorize("Super Admin");

router.get("/system-users", superAdminOnly, systemUserController.getAllSystemUsers);
router.get("/system-users/check-existence", superAdminOnly, systemUserController.checkAdminExistence);
router.get("/system-users/:id", superAdminOnly, systemUserController.getSystemUserById);
router.post("/system-users", superAdminOnly, systemUserController.createSystemUser);
router.put("/system-users/:id", superAdminOnly, systemUserController.updateSystemUser);
router.delete("/system-users/:id", superAdminOnly, systemUserController.deleteSystemUser);

// ==================== Home Section Routes ====================
router.get("/home-sections", homeSectionController.getHomeSections);
router.post("/home-sections", homeSectionController.createHomeSection);
router.put("/home-sections/reorder", homeSectionController.reorderHomeSections);
router.get("/home-sections/:id", homeSectionController.getHomeSectionById);
router.put("/home-sections/:id", homeSectionController.updateHomeSection);
router.delete("/home-sections/:id", homeSectionController.deleteHomeSection);

// ==================== Bestseller Card Routes ====================
router.get("/bestseller-cards", bestsellerCardController.getBestsellerCards);
router.post("/bestseller-cards", bestsellerCardController.createBestsellerCard);
router.put("/bestseller-cards/reorder", bestsellerCardController.reorderBestsellerCards);
router.get("/bestseller-cards/:id", bestsellerCardController.getBestsellerCardById);
router.put("/bestseller-cards/:id", bestsellerCardController.updateBestsellerCard);
router.delete("/bestseller-cards/:id", bestsellerCardController.deleteBestsellerCard);

// ==================== Lowest Prices Product Routes ====================
router.get("/lowest-prices-products", lowestPricesController.getLowestPricesProducts);
router.post("/lowest-prices-products", lowestPricesController.createLowestPricesProduct);
router.put("/lowest-prices-products/reorder", lowestPricesController.reorderLowestPricesProducts);
router.get("/lowest-prices-products/:id", lowestPricesController.getLowestPricesProductById);
router.put("/lowest-prices-products/:id", lowestPricesController.updateLowestPricesProduct);
router.delete("/lowest-prices-products/:id", lowestPricesController.deleteLowestPricesProduct);

// ==================== PromoStrip Routes ====================
router.get("/promo-strips", promoStripController.getAllPromoStrips);
router.get("/promo-strips/:id", promoStripController.getPromoStripById);
router.post("/promo-strips", promoStripController.createPromoStrip);
router.put("/promo-strips/:id", promoStripController.updatePromoStrip);
router.delete("/promo-strips/:id", promoStripController.deletePromoStrip);

// ==================== Shop Ad Carousel Routes ====================
router.get("/shop-ads", shopAdController.getAllShopAds);
router.post("/shop-ads", shopAdController.createShopAd);
router.put("/shop-ads/reorder", shopAdController.reorderShopAds);
router.get("/shop-ads/:id", shopAdController.getShopAdById);
router.put("/shop-ads/:id", shopAdController.updateShopAd);
router.delete("/shop-ads/:id", shopAdController.deleteShopAd);
router.patch("/shop-ads/:id/toggle", shopAdController.toggleShopAdStatus);

// ==================== Review Moderation Routes (#H-21) ====================
router.get("/reviews", reviewController.getReviews);
router.patch("/reviews/:id/status", reviewController.moderateReview);
router.delete("/reviews/:id", reviewController.deleteReview);

// ==================== Refund Routes (#H-06) ====================
router.get("/refunds", async (req, res) => {
  try {
    const { listRefunds } = await import("../services/refundService");
    const result = await listRefunds({
      status: req.query.status as string | undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 20,
    });
    return res.status(200).json({ success: true, data: result.refunds, pagination: result.pagination });
  } catch (error: any) {
    console.error("Error listing refunds:", error?.message || error);
    return res.status(500).json({ success: false, message: "Failed to list refunds" });
  }
});

router.post("/orders/:id/refund", async (req, res) => {
  try {
    const { refundOrder } = await import("../services/refundService");
    const outcome = await refundOrder(
      req.params.id,
      req.body?.reason || "Refunded by admin",
      req.body?.amount,
    );
    return res.status(outcome.refunded ? 200 : 400).json({
      success: outcome.refunded,
      message: outcome.refunded
        ? `Refunded Rs.${outcome.amount}`
        : outcome.reason || "Refund not issued",
      data: outcome,
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    return res.status(status).json({ success: false, message: error?.message || "Refund failed" });
  }
});

// ==================== Contact Inquiry Routes ====================
router.get("/contact-inquiries", contactController.getContactInquiries);
router.post("/contact-inquiries/reply", contactController.replyToContactInquiry);
router.delete("/contact-inquiries/:id", contactController.deleteContactInquiry);

export default router;
