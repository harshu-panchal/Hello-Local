import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isInsufficientBalance, LOW_BALANCE_RETRY_MS, LOW_BALANCE_MAX_ATTEMPTS } from "../services/adloggs/adloggsBookingService";

/** Live (7 Dec 2026): Adloggs refused a booking with BUSINESS_REJECTION "Insufficient balance" (wallet ₹0). */

const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");

test("recognises Adloggs' wallet refusal (and nothing else)", () => {
  for (const text of ["Insufficient balance", "insufficient wallet balance", "Insufficient funds in wallet", "Low wallet balance", "Wallet balance is too low"]) {
    assert.equal(isInsufficientBalance(text), true, text);
  }
  for (const text of ["Order total weight cannot exceed 15 kg.", "Order category must be ...", "", null, undefined]) {
    assert.equal(isInsufficientBalance(text as any), false, String(text));
  }
});

test("booking: an empty wallet is retried every 5 minutes for about 3 hours, instead of failing for good", () => {
  assert.equal(LOW_BALANCE_RETRY_MS, 5 * 60_000);
  assert.equal(LOW_BALANCE_MAX_ATTEMPTS, 36);
  const code = src("services/adloggs/adloggsBookingService.ts");
  const walletCheck = code.indexOf("if (isInsufficientBalance(providerText)) {");
  const otherRejections = code.indexOf('const retryable = error.kind === "RIDER_UNAVAILABLE" || error.kind === "AUTH";');
  assert.ok(walletCheck > 0 && walletCheck < otherRejections, "checked first, only for definitive refusals");
  assert.ok(code.lastIndexOf("if (error instanceof AdloggsError && error.definitive) {", walletCheck) > 0, "only when Adloggs definitively created nothing");
  assert.match(code, /true, LOW_BALANCE_RETRY_MS, "REJECTED", LOW_BALANCE_MAX_ATTEMPTS\);/);
  assert.match(code, /Top up the Adloggs wallet; we retry automatically every few minutes\./);
});

test("overview: red wallet line in the To-do list, red headline when empty, with Open Adloggs and Re-check", () => {
  const page = fe("modules/admin/pages/deliveryPartner/DeliveryPartnerOverview.tsx");
  assert.match(page, /const LOW_WALLET_RUPEES = 100;/);
  assert.match(page, /`Adloggs wallet is ₹0, bookings will fail\. Top up now \(checked \$\{since\(wallet\?\.retrievedAt\)\} ago\)\.`/);
  assert.match(page, /key: "wallet",\s*tone: "red"/);
  assert.match(page, /Adloggs wallet is empty: new bookings will fail/);
  assert.match(page, /href=\{ADLOGGS_DASHBOARD_URL\} target="_blank" rel="noopener noreferrer"/);
  assert.match(page, /onClick=\{\(\) => void recheckWallet\(\)\}/);
  assert.match(page, /await testAdloggsConnectivity\(\);\s*setStatus\(\(await getAdloggsStatus\(\)\)\.data\);/, "re-check only reads the wallet");
});
