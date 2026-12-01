import { Router } from "express";
import * as customerController from "../modules/customer/controllers/customerController";
import * as customerNotificationController from "../modules/customer/controllers/customerNotificationController";
import { authenticate, requireUserType } from "../middleware/auth";

const router = Router();

// Protect all customer routes: require both authentication and Customer userType
router.use(authenticate, requireUserType("Customer"));

// Get customer profile (protected route)
router.get("/profile", customerController.getProfile);

// Update customer profile (protected route)
router.put("/profile", customerController.updateProfile);

// Update customer location (protected route)
router.post("/location", customerController.updateLocation);

// Get customer location (protected route)
router.get("/location", customerController.getLocation);

// In-app notification inbox (protected; always scoped to the signed-in customer)
router.get("/notifications", customerNotificationController.getNotifications);
router.get("/notifications/unread-count", customerNotificationController.getUnread);
router.patch("/notifications/read-all", customerNotificationController.markAllNotificationsRead);
router.patch("/notifications/:id/read", customerNotificationController.markNotificationRead);

// Delete customer account (protected route)
router.delete("/account", customerController.deleteAccount);

export default router;
