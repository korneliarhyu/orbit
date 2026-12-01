import {
  FieldValue,
  type Firestore,
} from "firebase-admin/firestore";

import { HttpsError } from "firebase-functions/v2/https";
import { demoTesterRef, assertDemoTesterSnapshot } from "./demo_access";

// ==================================================
// ORBIT — AI QUOTA & COST PROTECTION
// ==================================================
// Per-account limits.
const AI_MINUTE_LIMIT = 5;
const AI_DAILY_LIMIT = 30;
const AI_PARALLEL_LIMIT = 2;

// Global private demo limits.
const GLOBAL_DAILY_LIMIT = 150;
const GLOBAL_DEMO_LIMIT = 500;

const WINDOW_MS = 60_000;
const LEASE_MS = 90_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

type Lease = {
  id: string;
  expiresAt: number;
};

// ==================================================
// HELPERS
// ==================================================
function activeLeases(
  value: unknown,
  now: number,
): Lease[] {
  if (!Array.isArray(value)) return [];

  return value.filter(
    (item): item is Lease =>
      item !== null &&
      typeof item === "object" &&
      typeof item.id === "string" &&
      typeof item.expiresAt === "number" &&
      Number.isFinite(item.expiresAt) &&
      item.expiresAt > now,
  );
}

function wibDay(now: number): string {
  return new Date(now + WIB_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

function safeCount(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Invalid AI budget configuration.",
    );
  }

  return value;
}

// ==================================================
// PRIVATE DEMO ACCESS CONTROL
// ==================================================
export function assertAiAccess(uid: string): void {
  const localMock =
    process.env.FUNCTIONS_EMULATOR === "true" &&
    !!process.env.FIRESTORE_EMULATOR_HOST &&
    process.env.ORBIT_MOCK_NPC === "true";

  // Allow existing local mock tests.
  if (localMock) return;

  const allowedUids = new Set(
    (process.env.ORBIT_AI_ALLOWED_UIDS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );

  // Fail closed when no production tester is registered.
  if (!allowedUids.has(uid)) {
    throw new HttpsError(
      "permission-denied",
      "AI access is not available for this account.",
    );
  }
}

// ==================================================
// RESERVE AI REQUEST
// ==================================================
export async function reserveAiRequest(
  db: Firestore,
  uid: string,
  leaseId: string,
): Promise<boolean> {
  assertAiAccess(uid);

  const ref = db.doc(`orbitRateLimits/${uid}`);

  const globalRef = db.doc("orbitAiBudget/demo");

  return db.runTransaction(async (tx) => {
    const [snapshot, globalSnapshot, tester] =
      await Promise.all([
        tx.get(ref),
        tx.get(globalRef),
        tx.get(demoTesterRef(db, uid)),
      ]);

    assertDemoTesterSnapshot(tester);

    const now = Date.now();
    const day = wibDay(now);

    // ==============================================
    // ACCOUNT DAILY QUOTA
    // ==============================================
    const storedCount: unknown =
      snapshot.get("aiDailyCount");

    const dailyCount =
      snapshot.get("aiDayKey") === day &&
      typeof storedCount === "number" &&
      Number.isSafeInteger(storedCount) &&
      storedCount >= 0
        ? storedCount
        : 0;

    // ==============================================
    // ACCOUNT RATE LIMIT & LEASES
    // ==============================================
    const storedTimes: unknown =
      snapshot.get("aiRequestTimestamps");

    const recent: number[] =
      Array.isArray(storedTimes)
        ? storedTimes.filter(
            (value): value is number =>
              typeof value === "number" &&
              Number.isFinite(value) &&
              value > now - WINDOW_MS,
          )
        : [];

    const leases = activeLeases(
      snapshot.get("aiActiveLeases"),
      now,
    );

    // ==============================================
    // GLOBAL AI BUDGET
    // ==============================================
    const globalDailyCount =
      globalSnapshot.exists &&
      globalSnapshot.get("dayKey") === day
        ? safeCount(globalSnapshot.get("dailyCount"))
        : 0;

    const globalTotalCount =
      globalSnapshot.exists
        ? safeCount(globalSnapshot.get("totalCount"))
        : 0;

    // ==============================================
    // ENFORCE ACCOUNT LIMITS
    // ==============================================
    if (dailyCount >= AI_DAILY_LIMIT) {
      throw new HttpsError(
        "resource-exhausted",
        "Daily AI quota reached.",
        { reason: "ai_daily_quota" },
      );
    }

    if (recent.length >= AI_MINUTE_LIMIT) {
      throw new HttpsError(
        "resource-exhausted",
        "AI request rate limit reached.",
        { reason: "ai_rate_limit" },
      );
    }

    if (leases.length >= AI_PARALLEL_LIMIT) {
      return false;
    }

    // ==============================================
    // ENFORCE GLOBAL LIMITS
    // ==============================================
    if (
      globalDailyCount >= GLOBAL_DAILY_LIMIT ||
      globalTotalCount >= GLOBAL_DEMO_LIMIT
    ) {
      throw new HttpsError(
        "resource-exhausted",
        "Demo AI quota reached.",
        { reason: "ai_daily_quota" },
      );
    }

    // ==============================================
    // RESERVE BOTH QUOTAS ATOMICALLY
    // ==============================================
    tx.set(
      ref,
      {
        aiDayKey: day,
        aiDailyCount: dailyCount + 1,
        aiRequestTimestamps: [...recent, now],

        aiActiveLeases: [
          ...leases,
          {
            id: leaseId,
            expiresAt: now + LEASE_MS,
          },
        ],

        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    tx.set(
      globalRef,
      {
        dayKey: day,
        dailyCount: globalDailyCount + 1,
        totalCount: globalTotalCount + 1,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return true;
  });
}

// ==================================================
// RELEASE AI REQUEST LEASE
// ==================================================
export async function releaseAiRequest(
  db: Firestore,
  uid: string,
  leaseId: string,
): Promise<void> {
  const ref = db.doc(`orbitRateLimits/${uid}`);

  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);

    if (!snapshot.exists) return;

    const leases = activeLeases(
      snapshot.get("aiActiveLeases"),
      Date.now(),
    );

    tx.update(ref, {
      aiActiveLeases: leases.filter(
        (lease) => lease.id !== leaseId,
      ),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}