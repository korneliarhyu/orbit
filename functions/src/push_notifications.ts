import { applicationDefault } from "firebase-admin/app";
import {
  Firestore,
  Timestamp,
} from "firebase-admin/firestore";

import { isActiveRelationship } from "./relationship_state";
import { isDemoTester } from "./demo_access";
import { isEmulatorEnvironment } from "./worker_config";

// ==================================================
// ORBIT — NPC PUSH NOTIFICATIONS
// ==================================================
const PROJECT_ID = "orbit-9cd6b";

export async function sendNpcNotification(
  db: Firestore,
  uid: string,
  npcId: string,
  messageId: string,
): Promise<void> {
  if (process.env.ORBIT_PUSH_ENABLED !== "true") {
    return;
  }

  const previewEnabled =
    process.env.ORBIT_PUSH_PREVIEW_ENABLED === "true";

  // ================================================
  // ENVIRONMENT VALIDATION
  // ================================================
  const isLocal =
    process.env.FUNCTIONS_EMULATOR === "true" &&
    !!process.env.FIRESTORE_EMULATOR_HOST;

  const emulatorDetected = isEmulatorEnvironment();

  if (emulatorDetected && !isLocal) return;
  if (!(await isDemoTester(db, uid))) {
    console.log("ORBIT Push: Skipped — tester access disabled");
    return;
  }

  // ================================================
  // FETCH REGISTERED DEVICES
  // ================================================
  const devices = await db
    .collection("orbitPushDevices")
    .where("uid", "==", uid)
    .limit(10)
    .get();

  const verifiedDevices = devices.docs.filter((doc) => {
    const verifiedUntil = doc.get("verifiedUntil");

    return (
      doc.get("verified") === true &&
      doc.get("platform") === "android" &&
      doc.get("verificationMode") ===
        (isLocal ? "local" : "fcm") &&
      verifiedUntil instanceof Timestamp &&
      verifiedUntil.toMillis() > Date.now() &&
      /^[A-Za-z0-9_-]{22}$/.test(doc.id)
    );
  });

  // ================================================
  // FETCH NPC INFORMATION
  // ================================================
  const matchRef = db.doc(
    `players/${uid}/matches/${npcId}`,
  );

  const match = await matchRef.get();

  if (
    !match.exists ||
    !isActiveRelationship(
      match.get("relationshipStatus"),
    )
  ) {
    return;
  }

  const rawName = match.get("name");

  const npcName =
    typeof rawName === "string" &&
    rawName.trim().length > 0
      ? rawName.trim()
      : "ORBIT";

  // ================================================
  // FETCH ACTUAL NPC MESSAGE PREVIEW
  // ================================================
  let notificationTitle = "ORBIT";
  let notificationBody = "You have a new message 💜";
  let previewPrepared = false;

  if (previewEnabled) {
    notificationTitle = npcName;

    const messagesRef = matchRef.collection("messages");

    const playerMessage = await messagesRef
      .doc(messageId)
      .get();

    const batchId = playerMessage.get("replyBatchId");

    if (
      playerMessage.exists &&
      playerMessage.get("sender") === "player" &&
      typeof batchId === "string" &&
      /^[A-Za-z0-9_-]{1,140}$/.test(batchId)
    ) {
      const npcMessage = await messagesRef
        .doc(`npc_reply_${batchId}_0`)
        .get();

      const rawText = npcMessage.get("text");
      const displayAt = npcMessage.get("displayAt");

      if (
        npcMessage.exists &&
        npcMessage.get("sender") === "npc" &&
        npcMessage.get("batchId") === batchId &&
        npcMessage.get("bubbleIndex") === 0 &&
        displayAt instanceof Timestamp &&
        displayAt.toMillis() <= Date.now() &&
        typeof rawText === "string" &&
        rawText.trim().length > 0
      ) {
        const cleanText = rawText
          .replace(/\s+/g, " ")
          .trim();

        const characters = Array.from(cleanText);

        notificationBody =
          characters.length > 180
            ? characters.slice(0, 180).join("") + "…"
            : cleanText;

        previewPrepared = true;
      }
    }
  }

  // ================================================
  // LOCAL DRY RUN — NEVER CONTACT REAL FCM
  // ================================================
  if (!(await isDemoTester(db, uid))) return;

  if (emulatorDetected) {
    console.log("ORBIT Push: Dry run", {
      registeredDevices: devices.size,
      verifiedDevices: verifiedDevices.length,
      previewEnabled,
      previewPrepared,
    });

    return;
  }

  if (verifiedDevices.length === 0) {
    return;
  }

  // ================================================
  // CLOUD AUTHENTICATION
  // ================================================
  const credential = applicationDefault();
  const token = await credential.getAccessToken();

  // ================================================
  // SEND NATIVE PUSH NOTIFICATIONS
  // ================================================
  await Promise.all(
    verifiedDevices.map(async (device) => {
      try {
        // Recheck ownership before sending.
        const currentDevice = await device.ref.get();
        const verifiedUntil =
          currentDevice.get("verifiedUntil");

        if (
          !currentDevice.exists ||
          currentDevice.get("uid") !== uid ||
          currentDevice.get("verified") !== true ||
          currentDevice.get("verificationMode") !== "fcm" ||
          !(verifiedUntil instanceof Timestamp) ||
          verifiedUntil.toMillis() <= Date.now()
        ) {
          return;
        }

        if (!(await isDemoTester(db, uid))) return;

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
                fid: device.id,

                notification: {
                  title: notificationTitle,
                  body: notificationBody,
                },

                data: {
                  type: "npc_reply",
                  npcId,
                  uid,
                },

                android: {
                  priority: "HIGH",
                  ttl: "60s",

                  notification: {
                    tag: npcId,
                    channel_id: "orbit_npc_messages",
                    icon: "ic_orbit_notification",
                    color: "#B8A1E3",
                    visibility: "PRIVATE",
                  },
                },
              },
            }),

            signal: AbortSignal.timeout(5000),
          },
        );

        if (!response.ok) {
          console.warn("ORBIT Push: Delivery rejected", {
            status: response.status,
          });

          return;
        }

        console.log("ORBIT Push: Message accepted by FCM");
      } catch (error) {
        console.warn("ORBIT Push: Delivery failed", {
          errorType:
            error instanceof Error
              ? error.name
              : "unknown",
        });
      }
    }),
  );
}