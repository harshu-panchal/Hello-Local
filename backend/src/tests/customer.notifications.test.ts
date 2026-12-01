import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Notification from "../models/Notification";
import NotificationRead from "../models/NotificationRead";
import Customer from "../models/Customer";
import {
  internalLink, inboxEntryForPush, recordCustomerPush, getInbox, getUnreadCount, markRead, markAllRead,
} from "../services/customerNotificationService";
import * as adminNotifications from "../modules/admin/controllers/adminNotificationController";

/** Customer notification inbox: behaviour against an in-memory store that applies the real queries. */

const oid = () => new mongoose.Types.ObjectId();
const NOW = new Date("2026-12-01T10:00:00Z");
const DAY = 86_400_000;
const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");

// ---- tiny MongoDB-like matcher (only the operators the service uses)
const norm = (v: any) => (v instanceof mongoose.Types.ObjectId ? String(v) : v);
function matches(doc: any, filter: any): boolean {
  return Object.entries(filter).every(([key, want]: [string, any]) => {
    if (key === "$or") return want.some((sub: any) => matches(doc, sub));
    if (key === "$and") return want.every((sub: any) => matches(doc, sub));
    const have = norm(doc[key]);
    if (want && typeof want === "object" && !(want instanceof Date) && !(want instanceof mongoose.Types.ObjectId)) {
      return Object.entries(want).every(([op, arg]: [string, any]) => {
        if (op === "$in") return arg.map(norm).includes(have ?? null);
        if (op === "$exists") return arg ? have !== undefined : have === undefined;
        if (op === "$ne") return arg === null ? have != null : have !== norm(arg);
        if (op === "$gt") return have != null && have > arg;
        if (op === "$gte") return have != null && have >= arg;
        return false;
      });
    }
    if (want === null) return have == null;
    return have === norm(want);
  });
}
const lean = (get: () => any) => {
  const q: any = { select: () => q, lean: () => q, limit: (n: number) => { const g = get; get = () => g().slice(0, n); return q; },
    sort: (spec: any) => { const g = get; const [[k, d]] = Object.entries(spec) as any; get = () => [...g()].sort((a, b) => (new Date(b[k]).getTime() - new Date(a[k]).getTime()) * (d === -1 ? 1 : -1)); return q; },
    then: (res: any, rej: any) => new Promise(r => r(get())).then(res, rej) };
  return q;
};

function world(t: any, joinedDaysAgo = 90) {
  const me = String(oid()), other = String(oid());
  const notifications: any[] = [], reads: any[] = [];
  t.mock.method(Customer, "findById", (id: any) => lean(() => (String(id) === me || String(id) === other
    ? { _id: id, createdAt: new Date(NOW.getTime() - joinedDaysAgo * DAY) } : null)));
  t.mock.method(Notification, "find", (filter: any) => lean(() => notifications.filter(n => matches(n, filter))));
  t.mock.method(Notification, "findOne", (filter: any) => lean(() => notifications.find(n => matches(n, filter)) ?? null));
  t.mock.method(Notification, "countDocuments", async (filter: any) => notifications.filter(n => matches(n, filter)).length);
  t.mock.method(Notification, "create", async (doc: any) => { const made = { _id: oid(), createdAt: doc.sentAt ?? new Date(), ...doc }; notifications.push(made); return made; });
  t.mock.method(Notification, "updateOne", async (filter: any, update: any) => {
    const hit = notifications.find(n => matches(n, filter));
    if (!hit) return { matchedCount: 0 };
    Object.assign(hit, update.$set); return { matchedCount: 1 };
  });
  t.mock.method(Notification, "updateMany", async (filter: any, update: any) => {
    const hits = notifications.filter(n => matches(n, filter)); hits.forEach(n => Object.assign(n, update.$set)); return { modifiedCount: hits.length };
  });
  t.mock.method(NotificationRead, "find", (filter: any) => lean(() => reads.filter(r => matches(r, filter))));
  t.mock.method(NotificationRead, "updateOne", async (filter: any, update: any) => {
    if (!reads.some(r => matches(r, filter))) reads.push({ ...Object.fromEntries(Object.entries(filter).map(([k, v]) => [k, norm(v)])), ...update.$setOnInsert });
    return {};
  });
  t.mock.method(NotificationRead, "bulkWrite", async (ops: any[]) => {
    for (const { updateOne: op } of ops) if (!reads.some(r => matches(r, op.filter))) reads.push({ ...Object.fromEntries(Object.entries(op.filter).map(([k, v]) => [k, norm(v)])), ...op.update.$setOnInsert });
    return {};
  });
  const add = (extra: any) => { const n = { _id: oid(), createdAt: new Date(NOW.getTime() - 1000), ...extra }; notifications.push(n); return n; };
  const mine = (extra: any = {}) => add({ recipientType: "Customer", recipientId: me, title: "T", message: "M", type: "Order", priority: "Medium", isRead: false,
    sentAt: new Date(NOW.getTime() - 60_000), ...extra });
  const broadcast = (extra: any = {}) => add({ recipientType: "Customer", title: "Sale", message: "Big sale", type: "Info", priority: "Medium", isRead: false,
    sentAt: new Date(NOW.getTime() - 120_000), ...extra });
  return { me, other, notifications, reads, add, mine, broadcast };
}

test("links: only same-app paths are ever opened from a notification", () => {
  for (const ok of ["/orders/123", "/account", "/product/abc?x=1"]) assert.equal(internalLink(ok), ok);
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil", "javascript:alert(1)", "orders/1", "/x y", "/a\nb", "", " ", 5, null, "/javascript:alert(1)", "/" + "a".repeat(400)]) {
    assert.equal(internalLink(bad as any), undefined, String(bad));
  }
});

test("what is saved: order and payment pushes yes; the OTP never in readable form; admin broadcasts never copied", () => {
  const orderId = String(oid());
  const placed = inboxEntryForPush({ title: "Order Placed Successfully", body: "Your order #A1 is confirmed.", data: { type: "ORDER_PLACED", orderId } })!;
  assert.deepEqual([placed.type, placed.link], ["Order", `/orders/${orderId}`]);
  assert.equal(inboxEntryForPush({ title: "Payment received", body: "x", data: { type: "PAYMENT_CAPTURED" } })!.type, "Payment");
  const otp = inboxEntryForPush({ title: "Delivery OTP", body: "Your delivery OTP for order #A1 is 4821. Share it only when you receive the order.", data: { type: "DELIVERY_OTP", orderId } })!;
  assert.doesNotMatch(JSON.stringify(otp), /4821/);
  assert.equal(otp.priority, "High");
  assert.equal(inboxEntryForPush({ title: "Sale", body: "x", data: { type: "ADMIN_BROADCAST" } }), null);
  for (const bad of [{ title: "", body: "x" }, { title: "x", body: "  " }, { title: 1, body: "x" }, {}]) assert.equal(inboxEntryForPush(bad as any), null);
  assert.equal(inboxEntryForPush({ title: "x", body: "y", data: { link: "https://evil.example" } })!.link, undefined, "external links are dropped");
});

test("saving a push: stored for that customer only, expires, and an identical repeat within 2 minutes is skipped", async t => {
  const w = world(t);
  const payload = { title: "Order Placed Successfully", body: "Your order #A1 is confirmed.", data: { type: "ORDER_PLACED", orderId: String(oid()) } };
  const first: any = await recordCustomerPush(w.me, payload, NOW);
  assert.deepEqual([first.recipientType, String(first.recipientId), first.origin, first.isRead], ["Customer", w.me, "customerPush", false]);
  assert.ok(first.expiresAt > NOW && first.sentAt);
  assert.equal(await recordCustomerPush(w.me, payload, new Date(NOW.getTime() + 30_000)), null, "duplicate skipped");
  w.notifications[0].createdAt = new Date(NOW.getTime() - 3 * 60_000);
  assert.ok(await recordCustomerPush(w.me, payload, NOW), "same message later is a new notification");
  assert.equal(await recordCustomerPush("not-an-id", payload, NOW), null);
  assert.equal(await recordCustomerPush(w.me, { title: "x", body: "y", data: { type: "ADMIN_BROADCAST" } }, NOW), null);
  assert.equal(w.notifications.length, 2);
});

test("inbox: own notifications only; drafts, expired and other people's are never shown", async t => {
  const w = world(t);
  const a = w.mine({ title: "A" });
  w.mine({ title: "draft", sentAt: undefined });
  w.mine({ title: "expired", expiresAt: new Date(NOW.getTime() - 1000) });
  w.add({ recipientType: "Customer", recipientId: w.other, title: "someone else", message: "m", sentAt: NOW });
  w.add({ recipientType: "Seller", recipientId: w.me, title: "seller copy", message: "m", sentAt: NOW });
  const inbox = (await getInbox(w.me, NOW))!;
  assert.deepEqual(inbox.notifications.map(n => n.title), ["A"]);
  assert.equal(inbox.notifications[0].id, String(a._id));
  assert.equal(inbox.unreadCount, 1);
  assert.deepEqual(Object.keys(inbox.notifications[0]).sort(), ["createdAt", "id", "isRead", "kind", "link", "message", "priority", "title", "type"].sort());
  assert.equal(await getInbox(String(oid()), NOW), null, "unknown customer");
});

test("broadcasts: shown to everyone targeted, only if sent, recent, unexpired and sent after the customer joined", async t => {
  const w = world(t, 10); // joined 10 days ago
  w.broadcast({ title: "all-customers", recipientType: "Customer" });
  w.broadcast({ title: "everyone", recipientType: "All" });
  w.broadcast({ title: "sellers only", recipientType: "Seller" });
  w.broadcast({ title: "draft", sentAt: undefined });
  w.broadcast({ title: "before I joined", sentAt: new Date(NOW.getTime() - 20 * DAY) });
  w.broadcast({ title: "expired", expiresAt: new Date(NOW.getTime() - 1000) });
  w.broadcast({ title: "targeted at another", recipientId: w.other });
  const titles = (await getInbox(w.me, NOW))!.notifications.map(n => n.title).sort();
  assert.deepEqual(titles, ["all-customers", "everyone"]);
  const old = world(t, 90);
  old.broadcast({ title: "35 days ago", sentAt: new Date(NOW.getTime() - 35 * DAY) });
  assert.deepEqual((await getInbox(old.me, NOW))!.notifications, [], "broadcasts older than 30 days are hidden");
});

test("read state: personal ones individually; broadcasts per customer; everything idempotent", async t => {
  const w = world(t);
  const p1 = w.mine({ title: "P1" }), p2 = w.mine({ title: "P2" });
  const b = w.broadcast({ title: "B" });
  assert.equal(await getUnreadCount(w.me, NOW), 3);

  assert.equal(await markRead(w.me, String(p1._id), NOW), true);
  assert.equal(await markRead(w.me, String(p1._id), NOW), true, "repeat is fine");
  assert.equal(await getUnreadCount(w.me, NOW), 2);
  assert.equal(await markRead(w.me, String(b._id), NOW), true);
  await markRead(w.me, String(b._id), NOW);
  assert.equal(w.reads.length, 1, "one marker per customer and broadcast");
  assert.equal(await getUnreadCount(w.me, NOW), 1);
  assert.equal(await getUnreadCount(w.other, NOW), 1, "another customer still sees the broadcast as unread");
  const items = (await getInbox(w.me, NOW))!.notifications;
  assert.deepEqual(items.map(n => [n.title, n.isRead]).sort(), [["B", true], ["P1", true], ["P2", false]]);

  await markAllRead(w.me, NOW);
  assert.equal(await getUnreadCount(w.me, NOW), 0);
  assert.equal(p2.isRead, true);
  await markAllRead(w.me, NOW);
  assert.equal(w.reads.length, 1);
  assert.equal(await getUnreadCount(w.other, NOW), 1, "mark-all never touches other customers");
});

test("ownership: a customer cannot mark someone else's or a hidden notification", async t => {
  const w = world(t);
  const theirs = w.add({ recipientType: "Customer", recipientId: w.other, title: "x", message: "m", isRead: false, sentAt: NOW });
  const draft = w.mine({ sentAt: undefined });
  const hiddenBroadcast = w.broadcast({ recipientType: "Seller" });
  for (const id of [String(theirs._id), String(draft._id), String(hiddenBroadcast._id), String(oid()), "garbage"]) {
    assert.equal(await markRead(w.me, id, NOW), false, id);
  }
  assert.equal(theirs.isRead, false);
  assert.equal(draft.isRead, false);
  assert.equal(w.reads.length, 0);
});

test("admin Notifications list: automatic customer copies are excluded; everything else is queried as before", async t => {
  let seen: any;
  t.mock.method(Notification, "find", (filter: any) => { seen = filter; const q: any = { populate: () => q, sort: () => q, skip: () => q, limit: () => q, then: (r: any) => Promise.resolve([]).then(r) }; return q; });
  t.mock.method(Notification, "countDocuments", async () => 0);
  const res: any = { status() { return this; }, json() { return this; } };
  await (adminNotifications.getNotifications as any)({ query: { recipientType: "Seller", isRead: "false" } }, res, () => undefined);
  assert.deepEqual(seen.origin, { $ne: "customerPush" });
  assert.equal(seen.recipientType, "Seller");
  assert.equal(seen.isRead, false);
});

test("wiring: customer-only routes, scoped controller, safe hook in the push sender", () => {
  const routes = src("routes/customerRoutes.ts");
  assert.ok(routes.indexOf("router.use(authenticate, requireUserType(\"Customer\"))") < routes.indexOf("/notifications"), "guarded before any notification route");
  assert.ok(routes.indexOf('"/notifications/read-all"') < routes.indexOf('"/notifications/:id/read"'), "static path before the :id route");
  const controller = src("modules/customer/controllers/customerNotificationController.ts");
  assert.match(controller, /String\(\(req as any\)\.user\?\.userId \?\? ""\)/, "customer comes from the session, never the request");
  assert.doesNotMatch(controller, /req\.(body|query)/);
  const push = src("services/firebaseAdmin.ts");
  assert.match(push, /if \(userType === 'Customer'\) \{[\s\S]*?void import\('\.\/customerNotificationService'\)[\s\S]*?\.catch\(/, "customer only, not awaited, errors swallowed");
  assert.ok(push.indexOf("customerNotificationService") < push.indexOf("No FCM tokens found"), "saved even when no device is registered");
});

test("UI: the bell shows a real unread count and opens the inbox on both mobile and desktop; the page is customer-only", () => {
  const bell = fe("components/NotificationBell.tsx");
  assert.match(bell, /navigate\('\/notifications'\)/);
  assert.match(bell, /unread > 0 &&/, "badge only when there is something unread");
  assert.doesNotMatch(bell, /navigate\('\/account'\)/);
  assert.match(fe("modules/user/components/UserTopHeader.tsx"), /<NotificationBell/);
  assert.doesNotMatch(fe("modules/user/components/UserTopHeader.tsx"), /navigate\('\/account'\)\}\s*className="relative w-9 h-9/);
  assert.match(fe("components/AppLayout.tsx"), /<NotificationBell/);
  assert.match(fe("App.tsx"), /path="notifications" element=\{<RequireCustomer><Notifications \/><\/RequireCustomer>\}/);
  const page = fe("modules/user/Notifications.tsx");
  assert.match(page, /safeInternalPath/, "links are checked before navigating");
  assert.match(page, /Mark all as read/);
  const api = fe("services/api/customerNotificationService.ts");
  assert.match(api, /'\/customer\/notifications/);
});
