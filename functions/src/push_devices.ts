import { getApps, initializeApp } from "firebase-admin/app";
import {
  FieldValue,
  getFirestore,
} from "firebase-admin/firestore";
import {
  onCall,
  HttpsError,
} from "firebase-functions/v2/https";

import { enforceAppCheck } from "./app_check_config";

// ==================================================
// ORBIT PUSH DEVICE REGISTRATION
// ==================================================

export const managePushDevice = onCall(
  {
    region: "asia-southeast1",
    enforceAppCheck,
    timeoutSeconds: 30,
  },
  async (request) => {
    // Local development only.
    // Production activation requires further validation.
    if (
      process.env.FUNCTIONS_EMULATOR !== "true" ||
      !process.env.FIRESTORE_EMULATOR_HOST
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Push registration is not enabled.",
      );
    }

    const uid = request.auth?.uid;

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

    // Validate registration input.
    if (
      typeof fid !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(fid) ||
      (action !== "register" && action !== "revoke")
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid device registration.",
      );
    }

    const app =
      getApps().find((app) => app.name === "[DEFAULT]") ??
      initializeApp();

    const db = getFirestore(app);

    const deviceRef = db.doc(
      `orbitPushDevices/${fid}`,
    );

    await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(deviceRef);

      // Never overwrite or delete another account's binding.
      if (
        snapshot.exists &&
        snapshot.get("uid") !== uid
      ) {
        throw new HttpsError(
          "permission-denied",
          "Device registration conflict.",
        );
      }

      // Remove the current account's binding.
      if (action === "revoke") {
        if (snapshot.exists) {
          tx.delete(deviceRef);
        }

        return;
      }

      // Register or refresh the same installation.
      tx.set(deviceRef, {
        uid,
        platform: "android",

        // Registration alone is not proof of FID ownership.
        verified: false,

        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    console.log("ORBIT Push: Device action completed", {
      action,
    });

    return {
      success: true,
      action,
    };
  },
);