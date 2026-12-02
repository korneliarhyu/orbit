import { assertAiAccess } from "./ai_quota";
import { demoTesterRef, assertDemoTesterSnapshot } from "./demo_access";
import { workerEnabled } from "./worker_config";
import { enforceAppCheck } from "./app_check_config";
import { initAdmin } from "./firebase_admin";
import {
  FieldValue,
  Timestamp,
  getFirestore,
} from "firebase-admin/firestore";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { isActiveRelationship } from "./relationship_state";
import {
  requirePlayerUid,
  validId,
} from "./request_validation";

// ==========================================
// RATE LIMIT & QUEUE CONFIGURATION
// ==========================================
const MESSAGE_LIMIT = 5;
const MESSAGE_WINDOW_MS = 60_000;

const NORMAL_DEBOUNCE_MS = 2_000;
const CONTINUATION_DEBOUNCE_MS = 3_500;
const MAX_BATCH_WINDOW_MS = 8_000;

// ==========================================
// ADAPTIVE CONVERSATION DEBOUNCE
// ==========================================

function getReplyDebounceMs(text: string): number {
  const normalized = text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!?,…]+$/g, "")
    .trim();

  const continuationPatterns = [
    /^(eh+|hei+|oi+|btw)$/,
    /^(bentar|sebentar|tunggu|wait|wait a sec)$/,
    /^(tau|tahu) (ga|gak|ngga|nggak|enggak)$/,
    /^(eh |btw )?(kamu )?(tau|tahu) (ga|gak|ngga|nggak|enggak)$/,
    /^(aku|gue|gw) (mau|pengen|ingin) cerita$/,
    /^(aku|gue|gw) (mau|pengen) bilang sesuatu$/,
    /^(jadi gini|gini loh|gini nih)$/,
    /^(terus|trus|abis itu|habis itu)$/,
    /^(guess what|you know what)$/,
    /^(i want to tell you something)$/,
  ];

  const likelyContinuation = continuationPatterns.some(
    (pattern) => pattern.test(normalized),
  );

  return likelyContinuation
    ? CONTINUATION_DEBOUNCE_MS
    : NORMAL_DEBOUNCE_MS;
}

// ==========================================
// SEND PLAYER MESSAGE
// ==========================================
export const sendPlayerMessage = onCall(
  {
    region: "asia-southeast1",
    enforceAppCheck,
    timeoutSeconds: 30,
    maxInstances: 2,
  },
  async (request) => {
    const uid = requirePlayerUid(request.auth);
    const npcId: unknown = request.data?.npcId;
    const text: unknown = request.data?.text;

    // Authentication
    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "Sign in first.",
      );
    }

    // Block anonymous accounts
    if (
      request.auth?.token.firebase?.sign_in_provider ===
      "anonymous"
    ) {
      throw new HttpsError(
        "permission-denied",
        "Anonymous accounts are not supported.",
      );
    }

    // Input validation
    if (
      !validId(npcId) ||
      typeof text !== "string" ||
      !text.trim() ||
      text.trim().length > 1000
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid message.",
      );
    }

    // ==========================================
    // PRIVATE DEMO ACCESS PROTECTION
    // ==========================================
    assertAiAccess(uid);

    if (!workerEnabled()) {
      throw new HttpsError(
        "unavailable",
        "The messaging service is temporarily unavailable.",
      );
    }

    const messageText = text.trim();
    const debounceMs = getReplyDebounceMs(messageText);

    const db = getFirestore(initAdmin());

    const matchRef = db.doc(
      `players/${uid}/matches/${npcId}`,
    );

    const messageRef = matchRef
      .collection("messages")
      .doc();

    // Server-only rate limit document
    const limitRef = db.doc(
      `orbitRateLimits/${uid}`,
    );

    await db.runTransaction(async (tx) => {
      // All reads before writes
      const [match, limitSnapshot, tester] = await Promise.all([
        tx.get(matchRef),
        tx.get(limitRef),
        tx.get(demoTesterRef(db, uid)),
      ]);

      assertDemoTesterSnapshot(tester);

      // Validate conversation
      if (!match.exists) {
        throw new HttpsError(
          "not-found",
          "Match not found.",
        );
      }

      if (
        !isActiveRelationship(
          match.get("relationshipStatus"),
        )
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This conversation has ended.",
        );
      }

      // ======================================
      // ROLLING WINDOW RATE LIMIT
      // ======================================
      const now = Date.now();

      // Track the beginning of the current message batch.
      const currentQueue = match.get("replyQueue");

      const existingBatchStart =
        currentQueue?.batchStartedAt;

      const hasActiveBatch =
        currentQueue?.status === "queued" &&
        currentQueue.revision !==
          currentQueue.finishedRevision &&
        existingBatchStart instanceof Timestamp;

      const batchStartedAt = hasActiveBatch
        ? existingBatchStart.toMillis()
        : now;

      // Reset the debounce when a new bubble arrives,
      // without extending the original batch window.
      const replyNotBefore = Math.max(
        now,
        Math.min(
          now + debounceMs,
          batchStartedAt + MAX_BATCH_WINDOW_MS,
        ),
      );

      const storedTimestamps: unknown =
        limitSnapshot.get("messageTimestamps");

      const recentTimestamps: number[] =
        Array.isArray(storedTimestamps)
          ? storedTimestamps.filter(
              (value): value is number =>
                typeof value === "number" &&
                Number.isFinite(value) &&
                value > now - MESSAGE_WINDOW_MS,
            )
          : [];

      if (recentTimestamps.length >= MESSAGE_LIMIT) {
        throw new HttpsError(
          "resource-exhausted",
          "You're sending messages too quickly. Try again shortly.",
        );
      }

      // Update rate limit
      tx.set(
        limitRef,
        {
          messageTimestamps: [
            ...recentTimestamps,
            now,
          ],
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      // ======================================
      // CREATE PLAYER MESSAGE
      // ======================================
      tx.create(messageRef, {
        sender: "player",
        text: messageText,
        createdAt: FieldValue.serverTimestamp(),

        // Delivery & read receipts
        deliveredAt: null,
        readAt: null,
      });

      // ======================================
      // PERSISTENT NPC REPLY QUEUE
      // ======================================
      tx.update(matchRef, {
        "replyQueue.latestMessageId": messageRef.id,
        "replyQueue.revision": FieldValue.increment(1),
        "replyQueue.requestedAt":
          FieldValue.serverTimestamp(),
        "replyQueue.batchStartedAt":
          Timestamp.fromMillis(batchStartedAt),

        "replyQueue.notBefore":
          Timestamp.fromMillis(replyNotBefore),

        // Background worker state
        "replyQueue.status": "queued",
        "replyQueue.failureReason": null,
        "replyQueue.finishedAt": null,

        // Recovery state
        "replyQueue.recoveryAttempts": 0,
        "replyQueue.recoveryAfter": Timestamp.fromMillis(
          now + 10 * 60_000,
        ),
      });
    });

    return {
      messageId: messageRef.id,
    };
  },
);