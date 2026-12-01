import mongoose from "mongoose";
import Notification from "../models/Notification";
import NotificationRead from "../models/NotificationRead";
import Customer from "../models/Customer";

/**
 * Customer in-app notification inbox.
 *
 * Two kinds of entries:
 *  - PERSONAL: a copy of every push sent to this customer (order updates, payment
 *    confirmations ...), saved when the push is sent (see `recordCustomerPush`).
 *  - BROADCAST: admin notifications sent to all customers. One shared record;
 *    each customer's read state lives in NotificationRead. Customers only see
 *    broadcasts sent after they joined, and only recent ones.
 *
 * A customer can only ever read or change their own entries.
 */

export const CUSTOMER_PUSH_ORIGIN = "customerPush";
const RETENTION_MS = 60 * 24 * 60 * 60 * 1000;
const BROADCAST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DEDUPE_WINDOW_MS = 2 * 60 * 1000;
export const INBOX_LIMIT = 50;

const notExpired = (now: Date) => ({ $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }] });

/** Only same-app paths may be opened from a notification ("/orders/123"); never external or script links. */
export function internalLink(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const link = value.trim();
  if (!link || link.length > 300) return undefined;
  if (!link.startsWith("/") || link.startsWith("//") || /[\\\u0000-\u001f\s]/.test(link) || /^\/[a-z][a-z0-9+.-]*:/i.test(link)) return undefined;
  return link;
}

export interface PushPayload { title?: unknown; body?: unknown; data?: Record<string, unknown> }
export interface InboxEntry {
  title: string; message: string; type: "Order" | "Payment" | "Info"; priority: "Medium" | "High"; link?: string;
}

/**
 * What to keep for a push, or null when it must not be saved:
 *  - admin broadcasts are shown from the shared record instead (no duplicate);
 *  - the delivery OTP is never stored in readable form (it is shown in the order).
 */
export function inboxEntryForPush(payload: PushPayload): InboxEntry | null {
  const data = payload?.data ?? {};
  const kind = typeof data.type === "string" ? data.type : "";
  if (kind === "ADMIN_BROADCAST") return null;
  const title = typeof payload?.title === "string" ? payload.title.trim().slice(0, 200) : "";
  let message = typeof payload?.body === "string" ? payload.body.trim().slice(0, 1000) : "";
  if (!title || !message) return null;
  const orderId = typeof data.orderId === "string" && mongoose.Types.ObjectId.isValid(data.orderId) ? data.orderId : undefined;
  const link = internalLink(data.link) ?? (orderId ? `/orders/${orderId}` : undefined);
  if (kind === "DELIVERY_OTP") {
    message = "Your delivery OTP is ready. Open your order to view it, and share it only when you receive the order.";
    return { title, message, type: "Order", priority: "High", link };
  }
  const type: InboxEntry["type"] = /PAYMENT|REFUND/i.test(kind) ? "Payment" : orderId || /^ORDER/i.test(kind) ? "Order" : "Info";
  return { title, message, type, priority: "Medium", link };
}

/** Saves the in-app copy of a push. Skips an identical message sent within the last 2 minutes. */
export async function recordCustomerPush(customerId: string, payload: PushPayload, now = new Date()) {
  if (!mongoose.Types.ObjectId.isValid(customerId)) return null;
  const entry = inboxEntryForPush(payload);
  if (!entry) return null;
  const duplicate = await Notification.findOne({
    recipientType: "Customer", recipientId: customerId, title: entry.title, message: entry.message,
    createdAt: { $gte: new Date(now.getTime() - DEDUPE_WINDOW_MS) },
  }).select("_id").lean();
  if (duplicate) return null;
  return Notification.create({
    recipientType: "Customer", recipientId: customerId, ...entry, isRead: false, sentAt: now,
    expiresAt: new Date(now.getTime() + RETENTION_MS), origin: CUSTOMER_PUSH_ORIGIN,
  });
}

async function joinedAt(customerId: string): Promise<Date | null> {
  const customer: any = await Customer.findById(customerId).select("createdAt").lean();
  return customer ? new Date(customer.createdAt ?? 0) : null;
}

/** Shared admin notifications this customer may see (sent, not expired, recent, sent after they joined). */
async function visibleBroadcasts(joined: Date, now: Date, fields: string) {
  const since = new Date(Math.max(joined.getTime(), now.getTime() - BROADCAST_WINDOW_MS));
  return Notification.find({
    recipientType: { $in: ["Customer", "All"] }, recipientId: null, sentAt: { $gte: since }, ...notExpired(now),
  }).select(fields).sort({ sentAt: -1 }).limit(INBOX_LIMIT).lean() as unknown as Promise<any[]>;
}

async function readBroadcastIds(customerId: string, ids: unknown[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows: any[] = await NotificationRead.find({ recipientId: customerId, notification: { $in: ids } }).select("notification").lean();
  return new Set(rows.map(row => String(row.notification)));
}

export interface InboxItem {
  id: string; kind: "PERSONAL" | "BROADCAST"; title: string; message: string; type: string; priority: string;
  link?: string; isRead: boolean; createdAt: Date;
}

export async function getInbox(customerId: string, now = new Date()): Promise<{ notifications: InboxItem[]; unreadCount: number } | null> {
  const joined = await joinedAt(customerId);
  if (!joined) return null;
  const direct: any[] = await Notification.find({
    recipientType: "Customer", recipientId: customerId, sentAt: { $ne: null }, ...notExpired(now),
  }).sort({ sentAt: -1 }).limit(INBOX_LIMIT).lean();
  const broadcasts = await visibleBroadcasts(joined, now, "title message type priority link sentAt createdAt");
  const read = await readBroadcastIds(customerId, broadcasts.map(row => row._id));
  const items: InboxItem[] = [
    ...direct.map(row => ({ id: String(row._id), kind: "PERSONAL" as const, title: row.title, message: row.message, type: row.type, priority: row.priority,
      link: internalLink(row.link), isRead: !!row.isRead, createdAt: row.sentAt ?? row.createdAt })),
    ...broadcasts.map(row => ({ id: String(row._id), kind: "BROADCAST" as const, title: row.title, message: row.message, type: row.type, priority: row.priority,
      link: internalLink(row.link), isRead: read.has(String(row._id)), createdAt: row.sentAt ?? row.createdAt })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, INBOX_LIMIT);
  return { notifications: items, unreadCount: await getUnreadCount(customerId, now) };
}

export async function getUnreadCount(customerId: string, now = new Date()): Promise<number> {
  const joined = await joinedAt(customerId);
  if (!joined) return 0;
  const personal = await Notification.countDocuments({
    recipientType: "Customer", recipientId: customerId, isRead: false, sentAt: { $ne: null }, ...notExpired(now),
  });
  const broadcasts = await visibleBroadcasts(joined, now, "_id");
  const read = await readBroadcastIds(customerId, broadcasts.map(row => row._id));
  return personal + broadcasts.filter(row => !read.has(String(row._id))).length;
}

const isDuplicateKey = (error: any) => error?.code === 11000;

/** Marks one notification read. Returns false when it is not one of this customer's entries. Idempotent. */
export async function markRead(customerId: string, notificationId: string, now = new Date()): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) return false;
  const own = await Notification.updateOne(
    { _id: notificationId, recipientType: "Customer", recipientId: customerId, sentAt: { $ne: null } },
    { $set: { isRead: true, readAt: now } },
  );
  if (own.matchedCount) return true;
  const joined = await joinedAt(customerId);
  if (!joined) return false;
  const visible = (await visibleBroadcasts(joined, now, "_id")).some(row => String(row._id) === String(notificationId));
  if (!visible) return false;
  try {
    await NotificationRead.updateOne({ recipientId: customerId, notification: notificationId }, { $setOnInsert: { readAt: now } }, { upsert: true });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error; // a concurrent request already marked it
  }
  return true;
}

export async function markAllRead(customerId: string, now = new Date()): Promise<void> {
  await Notification.updateMany(
    { recipientType: "Customer", recipientId: customerId, isRead: false, sentAt: { $ne: null } },
    { $set: { isRead: true, readAt: now } },
  );
  const joined = await joinedAt(customerId);
  if (!joined) return;
  const broadcasts = await visibleBroadcasts(joined, now, "_id");
  if (!broadcasts.length) return;
  try {
    await NotificationRead.bulkWrite(broadcasts.map(row => ({
      updateOne: { filter: { recipientId: customerId, notification: row._id }, update: { $setOnInsert: { readAt: now } }, upsert: true },
    })) as any, { ordered: false });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}
