import { getApps, initializeApp } from "firebase-admin/app";

export function initAdmin() {
  const defaultApp = getApps().find(
    (app) => app.name === "[DEFAULT]",
  );

  return defaultApp ?? initializeApp();
}