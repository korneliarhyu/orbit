import type { DocumentSnapshot, Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

export function demoTesterRef(db: Firestore, uid: string) {
  return db.collection("orbitDemoTesters").doc(uid);
}

export function isEnabledTester(snapshot: DocumentSnapshot): boolean {
  return snapshot.exists && snapshot.get("enabled") === true;
}

export function assertDemoTesterSnapshot(snapshot: DocumentSnapshot): void {
  if (!isEnabledTester(snapshot)) {
    throw new HttpsError(
      "permission-denied",
      "Private demo access is not available for this account.",
    );
  }
}

export async function assertDemoTester(db: Firestore, uid: string): Promise<void> {
  assertDemoTesterSnapshot(await demoTesterRef(db, uid).get());
}

export async function isDemoTester(db: Firestore, uid: string): Promise<boolean> {
  return isEnabledTester(await demoTesterRef(db, uid).get());
}