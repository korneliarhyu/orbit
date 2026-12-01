import { randomBytes, createHash } from "node:crypto";
import { applicationDefault } from "firebase-admin/app";
import { initAdmin } from "./firebase_admin";
import { FieldValue, Timestamp, getFirestore, } from "firebase-admin/firestore";
import { onCall, HttpsError, } from "firebase-functions/v2/https";
import { enforceAppCheck } from "./app_check_config";
import { demoTesterRef, assertDemoTesterSnapshot, assertDemoTester } from "./demo_access";
import { isEmulatorEnvironment } from "./worker_config";
import { requirePlayerUid } from "./request_validation";

// ==================================================
// ORBIT PUSH DEVICE VERIFICATION
// ==================================================
const PROJECT_ID = "orbit-9cd6b";
const CHALLENGE_TTL = 2 * 60_000;
const VERIFICATION_TTL = 7 * 24 * 60 * 60_000;
const RATE_WINDOW = 60_000;

function hash(value: string): string {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

// ==================================================
// SEND VERIFICATION CHALLENGE THROUGH FCM
// ==================================================
async function sendChallenge(
  uid: string,
  fid: string,
  nonce: string,
): Promise<void> {
  const credential = applicationDefault();
  const token = await credential.getAccessToken();

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          fid,
          data: {
            type: "device_verification",
            uid,
            fid,
            nonce,
          },
          android: {
            priority: "NORMAL",
            ttl: "120s",
          },
        },
      }),
      signal: AbortSignal.timeout(5000),
    },
  );

  if (!response.ok) {
    console.warn("ORBIT Push: Challenge rejected", {
      status: response.status,
    });

    throw new HttpsError(
      "unavailable",
      "Device verification unavailable.",
    );
  }
}

// ==================================================
// DEVICE MANAGEMENT CALLABLE
// ==================================================
export const managePushDevice = onCall(
  {
    region: "asia-southeast1",
    enforceAppCheck,
    timeoutSeconds: 30,
    maxInstances: 2,
  },
  async (request) => {
    const isLocal =
      process.env.FUNCTIONS_EMULATOR === "true" &&
      !!process.env.FIRESTORE_EMULATOR_HOST;

    const emulatorDetected = isEmulatorEnvironment();

    const productionEnabled =
      !emulatorDetected &&
      process.env.ORBIT_PUSH_REGISTRATION_ENABLED === "true" &&
      enforceAppCheck.value() === true;

    const uid = requirePlayerUid(request.auth);

    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "Sign in first.",
      );
    }

    if (
      request.auth?.token.firebase?.sign_in_provider ===
      "anonymous"
    ) {
      throw new HttpsError(
        "permission-denied",
        "Anonymous accounts are not supported.",
      );
    }

    const fid: unknown = request.data?.fid;
    const action: unknown = request.data?.action;
    const nonce: unknown = request.data?.nonce;

    if (
      typeof fid !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(fid) ||
      (
        action !== "register" &&
        action !== "verify" &&
        action !== "revoke"
      )
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid device registration.",
      );
    }

    // Revocation of an owned binding remains available even if registration
    // is disabled, but never in an unsafe partial emulator environment.
    if (
      (!isLocal && (emulatorDetected || enforceAppCheck.value() !== true)) ||
      (action !== "revoke" && !isLocal && !productionEnabled)
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Push registration is not enabled.",
      );
    }

    const app = initAdmin();

    const db = getFirestore(app);

    const deviceRef = db.doc(
      `orbitPushDevices/${fid}`,
    );

    const challengeRef = db.doc(
      `orbitPushChallenges/${fid}`,
    );

    const mode = isLocal ? "local" : "fcm";

    // ==============================================
    // 1. REVOKE DEVICE
    // ==============================================
    if (action === "revoke") {
      await db.runTransaction(async (tx) => {
        const device = await tx.get(deviceRef);
        const challenge = await tx.get(challengeRef);

        if (
          device.exists &&
          device.get("uid") === uid
        ) {
          tx.delete(deviceRef);
        }

        if (
          challenge.exists &&
          challenge.get("uid") === uid
        ) {
          tx.delete(challengeRef);
        }
      });

      console.log("ORBIT Push: Device revoked");

      return {
        success: true,
        action,
      };
    }

    // ==============================================
    // 2. VERIFY DEVICE OWNERSHIP
    // ==============================================
    if (action === "verify") {
      if (
        typeof nonce !== "string" ||
        !/^[a-f0-9]{64}$/.test(nonce)
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Invalid verification challenge.",
        );
      }

      const nonceHash = hash(nonce);

      await db.runTransaction(async (tx) => {
        const [challenge, tester] = await Promise.all([
          tx.get(challengeRef),
          tx.get(demoTesterRef(db, uid)),
        ]);
        assertDemoTesterSnapshot(tester);
        const expiresAt = challenge.get("expiresAt");

        if (
          !challenge.exists ||
          challenge.get("uid") !== uid ||
          challenge.get("nonceHash") !== nonceHash ||
          challenge.get("mode") !== mode ||
          !(expiresAt instanceof Timestamp) ||
          expiresAt.toMillis() <= Date.now()
        ) {
          throw new HttpsError(
            "permission-denied",
            "Device verification failed.",
          );
        }

        // Only a successfully verified installation
        // may create or replace a device binding.
        tx.set(deviceRef, {
          uid,
          platform: "android",
          verified: true,
          verificationMode: mode,
          verifiedAt: FieldValue.serverTimestamp(),
          verifiedUntil: Timestamp.fromMillis(
            Date.now() + VERIFICATION_TTL,
          ),
          updatedAt: FieldValue.serverTimestamp(),
        });

        // Challenge is single-use.
        tx.delete(challengeRef);
      });

      console.log("ORBIT Push: Device verified", {
        mode,
      });

      return {
        success: true,
        action,
        verified: true,
      };
    }

    // ==============================================
    // 3. CREATE VERIFICATION CHALLENGE
    // ==============================================
    const challengeNonce =
      randomBytes(32).toString("hex");

    const uidRateRef = db.doc(
      `orbitPushRateLimits/uid_${hash(uid)}`,
    );

    const fidRateRef = db.doc(
      `orbitPushRateLimits/fid_${hash(fid)}`,
    );

    await db.runTransaction(async (tx) => {
      const [uidRate, fidRate, tester] = await Promise.all([
        tx.get(uidRateRef),
        tx.get(fidRateRef),
        tx.get(demoTesterRef(db, uid)),
      ]);
      assertDemoTesterSnapshot(tester);

      const now = Date.now();

      const nextRate = (
        data: FirebaseFirestore.DocumentData | undefined,
        limit: number,
      ) => {
        const previous = data?.windowStartedAt;

        const sameWindow =
          previous instanceof Timestamp &&
          now - previous.toMillis() < RATE_WINDOW;

        const count = sameWindow
          ? Number(data?.count ?? 0)
          : 0;

        if (count >= limit) {
          throw new HttpsError(
            "resource-exhausted",
            "Too many registration attempts.",
          );
        }

        return {
          count: count + 1,
          windowStartedAt: sameWindow
            ? previous
            : Timestamp.fromMillis(now),
        };
      };

      const nextUidRate = nextRate(uidRate.data(), 6);
      const nextFidRate = nextRate(fidRate.data(), 3);

      tx.set(uidRateRef, nextUidRate);
      tx.set(fidRateRef, nextFidRate);

      tx.set(challengeRef, {
        uid,
        nonceHash: hash(challengeNonce),
        mode,
        expiresAt: Timestamp.fromMillis(
          now + CHALLENGE_TTL,
        ),
        createdAt: FieldValue.serverTimestamp(),
      });
    });

    // LOCAL ONLY:
    // Simulate receiving the FCM challenge.
    // Never return the actual challenge in production.
    if (isLocal) {
      console.log(
        "ORBIT Push: Local verification challenge created",
      );

      return {
        success: true,
        action,
        localChallenge: challengeNonce,
      };
    }

    // PRODUCTION:
    // Only the target installation receives the challenge.
    await assertDemoTester(db, uid);
    await sendChallenge(uid, fid, challengeNonce);

    console.log("ORBIT Push: FCM challenge sent");

    return {
      success: true,
      action,
    };
  },
);