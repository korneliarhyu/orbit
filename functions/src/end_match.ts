import { initAdmin } from "./firebase_admin";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { enforceAppCheck } from "./app_check_config";
import { demoTesterRef, assertDemoTesterSnapshot } from "./demo_access";
import { isActiveRelationship } from "./relationship_state";
import { requirePlayerUid, validId, } from "./request_validation";

export const endMatch = onCall(
  {
    region: "asia-southeast1",
    enforceAppCheck,
    timeoutSeconds: 30,
    maxInstances: 2,
  },
  async (request) => {
    const uid = requirePlayerUid(request.auth);
    const npcId: unknown = request.data?.npcId;

    if (!validId(npcId)) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid NPC ID.",
      );
    }

   const db = getFirestore(initAdmin());

    const matchRef = db.doc(`players/${uid}/matches/${npcId}`);

    return db.runTransaction(async (tx) => {
      const [match, tester] = await Promise.all([
        tx.get(matchRef),
        tx.get(demoTesterRef(db, uid)),
      ]);
      assertDemoTesterSnapshot(tester);

      if (!match.exists) {
        throw new HttpsError("not-found", "Match not found.");
      }

      if (!isActiveRelationship(match.get("relationshipStatus"))) {
        return { ended: true, alreadyEnded: true };
      }

      tx.update(matchRef, {
        relationshipStatus: "unmatched_player",
        unmatchReason: "player_choice",
        unmatchedAt: FieldValue.serverTimestamp(),
        replyLock: FieldValue.delete(),
      });

      return { ended: true, alreadyEnded: false };
    });
  },
);