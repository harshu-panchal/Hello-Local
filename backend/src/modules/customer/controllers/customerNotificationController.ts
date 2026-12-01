import { Request, Response } from "express";
import mongoose from "mongoose";
import { asyncHandler } from "../../../utils/asyncHandler";
import { getInbox, getUnreadCount, markAllRead, markRead } from "../../../services/customerNotificationService";

/**
 * Customer notification inbox. Mounted under the customer router, which already
 * requires an authenticated Customer; every query is scoped to that customer.
 */

const customerId = (req: Request) => String((req as any).user?.userId ?? "");

/** GET /customer/notifications */
export const getNotifications = asyncHandler(async (req: Request, res: Response) => {
  const inbox = await getInbox(customerId(req));
  if (!inbox) return res.status(404).json({ success: false, message: "Customer not found" });
  return res.status(200).json({ success: true, data: inbox });
});

/** GET /customer/notifications/unread-count — light call for the bell badge. */
export const getUnread = asyncHandler(async (req: Request, res: Response) => {
  return res.status(200).json({ success: true, data: { unreadCount: await getUnreadCount(customerId(req)) } });
});

/** PATCH /customer/notifications/:id/read */
export const markNotificationRead = asyncHandler(async (req: Request, res: Response) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid notification id" });
  const found = await markRead(customerId(req), req.params.id);
  if (!found) return res.status(404).json({ success: false, message: "Notification not found" });
  return res.status(200).json({ success: true, message: "Notification marked as read", data: { unreadCount: await getUnreadCount(customerId(req)) } });
});

/** PATCH /customer/notifications/read-all */
export const markAllNotificationsRead = asyncHandler(async (req: Request, res: Response) => {
  await markAllRead(customerId(req));
  return res.status(200).json({ success: true, message: "All notifications marked as read", data: { unreadCount: 0 } });
});
