import { processOrderEffects, recoverOrderEffects } from "./services/orderEffectService";
import express, { Application, Request, Response } from "express";
import { createServer } from "http";
import dns from "dns";
import cors from "cors";
import dotenv from "dotenv";
import connectDB from "./config/db";
import routes from "./routes";
import { errorHandler } from "./middleware/errorHandler";
import { notFound } from "./middleware/notFound";
import { clampPagination } from "./middleware/pagination";
import { generalRateLimiter } from "./middleware/rateLimiter";
import { ensureDefaultAdmin } from "./utils/ensureDefaultAdmin";
import { seedHeaderCategories } from "./utils/seedHeaderCategories";
import { seedStandardTaxes } from "./utils/seedStandardTaxes";
import { ensureSubscriptionHealth } from "./utils/ensureSubscriptionHealth";
import { ensurePlatformStoreFlag } from "./utils/platformStore";
import { initializeSocket } from "./socket/socketService";
import { initializeFirebaseAdmin } from "./services/firebaseAdmin";

// Load environment variables
dotenv.config();

dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1"]);

const app: Application = express();
const httpServer = createServer(app);

// Simple CORS configuration - Standard and reliable
const allowedOrigins = [
  "https://www.hellolocal.com",
  "https://hellolocal.com",
  // Add more origins from environment variable if needed
  ...(process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(",").map((url) => url.trim())
    : []),
];

const corsOptions = {
  origin: (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void,
  ) => {
    // Allow requests with no origin (mobile apps, Postman, etc.)
    if (!origin) {
      return callback(null, true);
    }

    // In development, allow localhost
    if (process.env.NODE_ENV !== "production") {
      if (
        origin.startsWith("http://localhost:") ||
        origin.startsWith("http://127.0.0.1:")
      ) {
        return callback(null, true);
      }
    }

    // Normalize origin (remove trailing slash)
    const normalizedOrigin = origin.replace(/\/$/, "");

    // Check if origin is in allowed list (exact match or normalized)
    const isAllowed = allowedOrigins.some((allowed) => {
      const normalizedAllowed = allowed.replace(/\/$/, "");
      return (
        origin === allowed ||
        normalizedOrigin === normalizedAllowed ||
        origin === normalizedAllowed ||
        normalizedOrigin === allowed
      );
    });

    if (isAllowed) {
      return callback(null, true);
    }

    // Reject if not allowed - return false instead of error for better handling
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Accept",
    "Origin",
  ],
  exposedHeaders: ["Content-Length", "Content-Type"],
  maxAge: 86400,
};

// Apply CORS middleware - This handles everything including preflight
app.use(cors(corsOptions));

// The Razorpay webhook must receive the exact bytes Razorpay signed, so the
// global parsers skip it; its route mounts express.raw() instead.
const jsonParser = express.json();
const urlencodedParser = express.urlencoded({ extended: true });
const isRazorpayWebhook = (req: express.Request) =>
  req.method === "POST" && /\/payment\/webhook\/?(\?.*)?$/.test(req.originalUrl);
app.use((req, res, next) => (isRazorpayWebhook(req) ? next() : jsonParser(req, res, next)));
app.use((req, res, next) => (isRazorpayWebhook(req) ? next() : urlencodedParser(req, res, next)));

// Initialize Socket.io
const io = initializeSocket(httpServer);
app.set("io", io);

// Routes
app.get("/", (_req: Request, res: Response) => {
  res.json({
    message: `Hello Local API Server is RELOADED at ${new Date().toISOString()}`,
    version: "1.0.0",
    socketIO: "Listening for WebSocket connections",
  });
});


// API Routes
//
// `generalRateLimiter` and the pagination clamp were both written but never
// mounted, so there was no broad abuse protection and `?limit=1000000` reached
// the database verbatim. (#M-09)
app.use("/api/v1", generalRateLimiter, clampPagination, routes);

// Error handling middleware (must be last)
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

async function startServer() {
  // Connect DB then ensure default admin exists
  await connectDB();
  let financeWorkerRunning = false;
  const retryFinancialTasks = async () => {
    if (financeWorkerRunning) return;
    financeWorkerRunning = true;
    try { await recoverOrderEffects(); await processOrderEffects(); }
    catch (error) { console.error("Order financial worker:", error); }
    finally { financeWorkerRunning = false; }
  };
  const financeInterval = setInterval(retryFinancialTasks, 60000);
  financeInterval.unref();
  void retryFinancialTasks();

  // Finishes a waiting-order recovery requested when in-house delivery was
  // switched back ON but not completed (crash or DB error during the admin
  // request). A no-op unless a recovery is pending; the settings-document
  // lease prevents overlapping runs.
  let deliveryRecoveryRunning = false;
  const resumeDeliveryRecovery = async () => {
    if (deliveryRecoveryRunning) return;
    deliveryRecoveryRunning = true;
    try {
      const { runInHouseDeliveryRecovery } = await import("./services/inHouseDeliveryRecoveryService");
      await runInHouseDeliveryRecovery(io, { trigger: "worker" });
    } catch (error) { console.error("In-house delivery recovery worker:", error); }
    // Retry shipment syncs left pending by flows outside an order transaction (returns).
    try {
      const { reconcilePendingShipmentSyncs } = await import("./services/shipmentService");
      await reconcilePendingShipmentSyncs();
    } catch (error) { console.error("Shipment reconciliation worker:", error); }
    finally { deliveryRecoveryRunning = false; }
  };
  const deliveryRecoveryInterval = setInterval(resumeDeliveryRecovery, 60000);
  deliveryRecoveryInterval.unref();

  // Adloggs workers (Phase 6). Each is registered ONLY when its capability is
  // explicitly enabled (development host only in this phase). Bounded batches,
  // atomic claims and leases; an ambiguous booking is never retried.
  const { adloggsCapabilities } = await import("./services/adloggs/adloggsConfig");
  const adloggs = adloggsCapabilities();
  const scheduleAdloggs = (name: string, enabled: boolean, everyMs: number, run: () => Promise<unknown>) => {
    if (!enabled) return;
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try { await run(); } catch (error: any) { console.error(`Adloggs ${name} worker:`, error?.message); }
      finally { running = false; }
    }, everyMs);
    timer.unref();
    console.log(`Adloggs ${name} worker enabled (${adloggs.environment}).`);
  };
  const { ADLOGGS_PICKUP_SEMANTICS_CONFIRMED } = await import("./services/adloggs/adloggsConfig");
  scheduleAdloggs("booking", adloggs.bookingReady && ADLOGGS_PICKUP_SEMANTICS_CONFIRMED, 30_000, async () => {
    const { runAdloggsBookingBatch } = await import("./services/adloggs/adloggsBookingService");
    await runAdloggsBookingBatch(5);
  });
  scheduleAdloggs("status", adloggs.statusReconciliationReady, 30_000, async () => {
    const { pollAdloggsStatuses } = await import("./services/adloggs/adloggsTrackingService");
    await pollAdloggsStatuses({ limit: 10 });
  });
  scheduleAdloggs("cancellation", adloggs.cancellationReady, 30_000, async () => {
    const { runAdloggsCancellationOnce } = await import("./services/adloggs/adloggsCancellationService");
    for (let i = 0; i < 5; i++) if (["IDLE", "DISABLED"].includes((await runAdloggsCancellationOnce()).outcome)) break;
  });
  // Database-only (no provider calls): completes deferred cancellations whose
  // provider side is already verified, or blocks them for admin escalation.
  scheduleAdloggs("deferred-cancellation", true, 60_000, async () => {
    const { runDeferredCancellationSweep, runExternalOutcomeSweep, runRtoEscalationSweep } = await import("./services/adloggs/adloggsCancellationWorkflow");
    const { releaseHeldExternalSettlements } = await import("./services/adloggs/adloggsOrderOutcomeService");
    await runDeferredCancellationSweep(20);
    await runExternalOutcomeSweep(20);
    await runRtoEscalationSweep();
    await releaseHeldExternalSettlements(); // no-op while ADLOGGS_EXTERNAL_SETTLEMENT_ALLOWED = false
  });
  await ensureDefaultAdmin();
  await seedHeaderCategories();
  await seedStandardTaxes();
  await ensureSubscriptionHealth();
  await ensurePlatformStoreFlag();

  // Initialize Firebase Admin SDK for push notifications
  initializeFirebaseAdmin();

  // Handle server errors gracefully (e.g., port already in use)
  httpServer.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`\n\x1b[31m✗ Port ${PORT} is already in use!\x1b[0m`);
      console.error(
        `\x1b[33m  → Another instance of the server may be running.\x1b[0m`,
      );
      console.error(
        `\x1b[33m  → Run: taskkill /f /im node.exe (Windows) or killall node (Mac/Linux)\x1b[0m`,
      );
      console.error(`\x1b[33m  → Or change PORT in .env file\x1b[0m\n`);
      process.exit(1);
    } else {
      console.error("\n\x1b[31m✗ Server error:\x1b[0m", error);
      process.exit(1);
    }
  });

  httpServer.listen(PORT, () => {
    console.log("\n\x1b[32m✓\x1b[0m \x1b[1mHello Local Server Started\x1b[0m");
    console.log(`   \x1b[36mPort:\x1b[0m http://localhost:${PORT}`);
    console.log(
      `   \x1b[36mEnvironment:\x1b[0m ${process.env.NODE_ENV || "development"}`,
    );
    console.log(`   \x1b[36mSocket.IO:\x1b[0m ✓ Ready for connections\n`);

    // Periodically sweep abandoned pending orders (older than 30m) to return locked stock and coupons
    const sweepInterval = setInterval(async () => {
      try {
        const { cleanupExpiredPendingOrders } = await import("./modules/customer/controllers/customerOrderController");
        await cleanupExpiredPendingOrders();
      } catch (sweepErr) {
        console.error("Pending orders sweep error:", sweepErr);
      }
    }, 15 * 60 * 1000);
    if (typeof (sweepInterval as any)?.unref === "function") {
      (sweepInterval as any).unref();
    }
  });
}

startServer().catch((err) => {
  console.error("\n\x1b[31m✗ Failed to start server\x1b[0m");
  console.error(err);
  process.exit(1);
});
