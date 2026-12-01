import {
  HttpsError,
  type CallableRequest,
} from "firebase-functions/v2/https";

export function requirePlayerUid(
  auth: CallableRequest["auth"],
): string {
  const uid = auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "Sign in first.",
    );
  }

  if (auth?.token.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError(
      "permission-denied",
      "Anonymous accounts are not supported.",
    );
  }

  return uid;
}

export function validId(value: unknown): value is string {
  return typeof value === "string" &&
    /^[A-Za-z0-9_-]{1,140}$/.test(value);
}