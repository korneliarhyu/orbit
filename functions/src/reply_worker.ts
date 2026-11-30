import { onSchedule } from "firebase-functions/v2/scheduler";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, Timestamp, getFirestore, } from "firebase-admin/firestore";
import { getFunctions } from "firebase-admin/functions";
import { onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onTaskDispatched } from "firebase-functions/v2/tasks";
import { HttpsError, onRequest, } from "firebase-functions/v2/https";
import { processNpcReply } from "./reply_as_npc";
import { isActiveRelationship } from "./relationship_state";
import { sendNpcNotification } from "./push_notifications";

// ==================================================
// CONFIGURATION
// ==================================================

const REGION = "asia-southeast1";
const MAX_ATTEMPTS = 5;
const MAX_RECOVERY_ATTEMPTS = 2;
const RECOVERY_INTERVAL_MS = 10 * 60_000;
const RECOVERY_BATCH_LIMIT = 20;

interface ReplyJob {
  uid: string;
  npcId: string;
  revision: number;
  messageId: string;
}

function workerEnabled(): boolean {
  // Local-only rollout for Step 8.4B.
  return (
    process.env.ORBIT_BACKGROUND_WORKER === "true" &&
    process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.ORBIT_MOCK_NPC === "true" &&
    !!process.env.FIRESTORE_EMULATOR_HOST &&
    !!process.env.CLOUD_TASKS_EMULATOR_HOST
  );
}

function initAdmin() {
  const defaultApp = getApps().find(
    (app) => app.name === "[DEFAULT]"
  );

  return defaultApp ?? initializeApp();
}

// ==================================================
// 1. FIRESTORE QUEUE TRIGGER
// ==================================================

export const enqueueNpcReply = onDocumentUpdated(
  {
    document: "players/{uid}/matches/{npcId}",
    region: REGION,
    retry: true,
  },
  async (event) => {
    if (!workerEnabled() || !event.data) return;

    const before = event.data.before;
    const after = event.data.after;

    const queue = after.get("replyQueue");

    if (!queue) return;

    const revision = queue.revision;
    const messageId = queue.latestMessageId;

    if (
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      typeof messageId !== "string"
    ) {
      return;
    }

    // Ignore unrelated match updates.
    if (before.get("replyQueue.revision") === revision) {
      return;
    }

    if (!isActiveRelationship(
      after.get("relationshipStatus")
    )) {
      return;
    }

    const app = initAdmin();

    const taskQueue = getFunctions(app).taskQueue(
      `locations/${REGION}/functions/processNpcReplyTask`,
    );

    const notBefore = queue.notBefore;

    const scheduledAt =
      notBefore instanceof Timestamp
        ? Math.max(Date.now(), notBefore.toMillis())
        : Date.now();

    const job: ReplyJob = {
      uid: event.params.uid,
      npcId: event.params.npcId,
      revision,
      messageId,
    };

    await taskQueue.enqueue(job, {
      scheduleTime: new Date(scheduledAt),
      dispatchDeadlineSeconds: 60,
    });

    console.log("ORBIT Worker: Job enqueued", {
      revision,
    });
  },
);

// ==================================================
// 2. BACKGROUND REPLY WORKER
// ==================================================

export const processNpcReplyTask = onTaskDispatched<ReplyJob>(
  {
    region: REGION,
    invoker: "private",
    timeoutSeconds: 60,

    retryConfig: {
      maxAttempts: MAX_ATTEMPTS,
      minBackoffSeconds: 5,
      maxBackoffSeconds: 30,
    },

    rateLimits: {
      maxConcurrentDispatches: 3,
      maxDispatchesPerSecond: 2,
    },

    maxInstances: 2,
  },
  async (request) => {
    if (!workerEnabled()) return;

    const { uid, npcId, revision, messageId } =
      request.data;

    const validId = (value: unknown): value is string =>
      typeof value === "string" &&
      /^[A-Za-z0-9_-]{1,140}$/.test(value);

    if (
      !validId(uid) ||
      !validId(npcId) ||
      !validId(messageId) ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    ) {
      return;
    }

    const app = initAdmin();

    const db = getFirestore(app);

    const matchRef = db.doc(
      `players/${uid}/matches/${npcId}`,
    );

    const snapshot = await matchRef.get();

    if (!snapshot.exists) return;

    if (!isActiveRelationship(
      snapshot.get("relationshipStatus")
    )) {
      return;
    }

    // Ignore stale jobs superseded by newer messages.
    if (
      snapshot.get("replyQueue.revision") !== revision ||
      snapshot.get("replyQueue.latestMessageId") !== messageId
    ) {
      return;
    }

    // Ignore completed or previously failed jobs.
    if (
      snapshot.get("replyQueue.finishedRevision") === revision
    ) {
      return;
    }

    // Do not overwrite the status of a newer queue revision.
    const finishJob = async (
      status: string,
      failureReason: string | null = null,
    ) => {
      await db.runTransaction(async (tx) => {
        const current = await tx.get(matchRef);

        if (
          !current.exists ||
          current.get("replyQueue.revision") !== revision ||
          current.get("replyQueue.finishedRevision") === revision
        ) {
          return;
        }

        tx.update(matchRef, {
          "replyQueue.status": status,
          "replyQueue.finishedRevision": revision,
          "replyQueue.failureReason": failureReason,
          "replyQueue.finishedAt":
            FieldValue.serverTimestamp(),

          // Finished jobs no longer need recovery.
          "replyQueue.recoveryAfter": FieldValue.delete(),
        });
      });
    };

    try {
      const result = await processNpcReply(
        uid,
        npcId,
        messageId,
      );

      if (result.busy) {
        throw new HttpsError(
          "unavailable",
          "NPC worker is busy.",
        );
      }

      await finishJob("completed");

      console.log("ORBIT Worker: Job completed", {
        revision,
      });

      // Notify only when new NPC replies were committed.
      if (
        "alreadyReplied" in result &&
        result.alreadyReplied === false
      ) {
        try {
          const current = await matchRef.get();

          if (
            current.exists &&
            isActiveRelationship(
              current.get("relationshipStatus"),
            )
          ) {
            await sendNpcNotification(db, uid, npcId);
          }
        } catch (error) {
          console.warn("ORBIT Push: Notification failed", {
            errorType:
              error instanceof Error
                ? error.name
                : "unknown",
          });
        }
      }

    } catch (error) {
      const code =
        error instanceof HttpsError
          ? error.code
          : "internal";

      const retryable = [
        "unavailable",
        "deadline-exceeded",
        "aborted",
        "internal",
      ].includes(code);

      const lastAttempt =
        request.retryCount >= MAX_ATTEMPTS - 1;

      if (retryable && !lastAttempt) {
        throw error;
      }

      let reason: string = code;

      if (error instanceof HttpsError) {
        const details = error.details as
          | { reason?: unknown }
          | undefined;

        if (
          details?.reason === "ai_daily_quota" ||
          details?.reason === "ai_rate_limit"
        ) {
          reason = details.reason;
        }
      }

      await finishJob("failed", reason);

      console.warn("ORBIT Worker: Job failed", {
        revision,
        reason,
      });
    }
  },
);


// ==================================================
// 3. PERSISTENT QUEUE RECOVERY
// ==================================================

export const recoverNpcReplies = onSchedule(
  {
    schedule: "every 5 minutes",
    region: REGION,
    timeoutSeconds: 60,
    maxInstances: 1,
  },
  async () => {
    // Keep recovery local-only during development.
    if (!workerEnabled()) return;

    const app = initAdmin();
    const db = getFirestore(app);

    const taskQueue = getFunctions(app).taskQueue(
      `locations/${REGION}/functions/processNpcReplyTask`,
    );

    const candidates = await db
      .collectionGroup("matches")
      .where(
        "replyQueue.recoveryAfter",
        "<=",
        Timestamp.now(),
      )
      .limit(RECOVERY_BATCH_LIMIT)
      .get();

    let recovered = 0;
    let failed = 0;

    for (const candidate of candidates.docs) {
      const parts = candidate.ref.path.split("/");

      if (
        parts.length !== 4 ||
        parts[0] !== "players" ||
        parts[2] !== "matches"
      ) {
        continue;
      }

      const uid = parts[1];
      const npcId = parts[3];

      try {
        // Claim recovery atomically before enqueueing.
        const job = await db.runTransaction(
          async (tx): Promise<ReplyJob | null> => {
            const current = await tx.get(candidate.ref);

            if (!current.exists) return null;

            const queue = current.get("replyQueue");

            if (!queue) return null;

            const revision = queue.revision;
            const messageId = queue.latestMessageId;

            if (
              queue.status !== "queued" ||
              queue.finishedRevision === revision ||
              !isActiveRelationship(
                current.get("relationshipStatus"),
              )
            ) {
              tx.update(candidate.ref, {
                "replyQueue.recoveryAfter":
                  FieldValue.delete(),
              });

              return null;
            }

            if (
              !Number.isSafeInteger(revision) ||
              revision < 1 ||
              typeof messageId !== "string" ||
              !/^[A-Za-z0-9_-]{1,140}$/.test(messageId)
            ) {
              tx.update(candidate.ref, {
                "replyQueue.recoveryAfter":
                  FieldValue.delete(),
              });

              return null;
            }

            const recoveryAfter = queue.recoveryAfter;

            if (
              !(recoveryAfter instanceof Timestamp) ||
              recoveryAfter.toMillis() > Date.now()
            ) {
              return null;
            }

            const attempts =
              Number.isSafeInteger(queue.recoveryAttempts)
                ? Math.max(0, queue.recoveryAttempts)
                : 0;

            // Stop automatic recovery after the limit.
            if (attempts >= MAX_RECOVERY_ATTEMPTS) {
              tx.update(candidate.ref, {
                "replyQueue.status": "failed",
                "replyQueue.failureReason":
                  "worker_recovery_exhausted",
                "replyQueue.finishedRevision": revision,
                "replyQueue.finishedAt":
                  FieldValue.serverTimestamp(),
                "replyQueue.recoveryAfter":
                  FieldValue.delete(),
              });

              return null;
            }

            // Prevent concurrent recovery scans from
            // enqueueing the same revision repeatedly.
            tx.update(candidate.ref, {
              "replyQueue.recoveryAttempts": attempts + 1,
              "replyQueue.recoveryAfter":
                Timestamp.fromMillis(
                  Date.now() + RECOVERY_INTERVAL_MS,
                ),
              "replyQueue.lastRecoveryAt":
                FieldValue.serverTimestamp(),
            });

            return {
              uid,
              npcId,
              revision,
              messageId,
            };
          },
        );

        if (!job) continue;

        await taskQueue.enqueue(job, {
          dispatchDeadlineSeconds: 60,
        });

        recovered++;

        console.log("ORBIT Recovery: Job re-enqueued", {
          revision: job.revision,
        });
      } catch (error) {
        failed++;

        console.warn("ORBIT Recovery: Enqueue failed", {
          errorType:
            error instanceof Error
              ? error.name
              : "unknown",
        });
      }
    }

    console.log("ORBIT Recovery: Scan completed", {
      scanned: candidates.size,
      recovered,
      failed,
    });
  },
);

// ==================================================
// TEMPORARY LOCAL RECOVERY TEST ENDPOINT
// REMOVE BEFORE PRODUCTION DEPLOYMENT
// ==================================================
export const debugRecoverNpcReplies = onRequest(
  {
    region: REGION,
    timeoutSeconds: 60,
    invoker: "private",
  },
  async (request, response) => {
    // Never execute outside the local mock environment.
    if (!workerEnabled()) {
      response.status(403).json({
        error: "Local mock worker is not enabled.",
      });
      return;
    }

    if (request.method !== "POST") {
      response.status(405).send("Method not allowed");
      return;
    }

    try {
      console.log("ORBIT Recovery: Manual trigger started");

      await recoverNpcReplies.run({
        scheduleTime: new Date().toISOString(),
      });

      response.status(200).json({
        success: true,
      });
    } catch (error) {
      console.error("ORBIT Recovery: Manual trigger failed", error);

      response.status(500).json({
        success: false,
        error: error instanceof Error
          ? error.message
          : "Unknown error",
      });
    }
  },
);