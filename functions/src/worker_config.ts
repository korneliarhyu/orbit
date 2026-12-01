export function isEmulatorEnvironment(): boolean {
  return (
    process.env.FUNCTIONS_EMULATOR === "true" ||
    !!process.env.FIRESTORE_EMULATOR_HOST ||
    !!process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    !!process.env.CLOUD_TASKS_EMULATOR_HOST
  );
}

function localWorkerEnabled(): boolean {
  return (
    process.env.ORBIT_BACKGROUND_WORKER === "true" &&
    process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.ORBIT_MOCK_NPC === "true" &&
    !!process.env.FIRESTORE_EMULATOR_HOST &&
    !!process.env.CLOUD_TASKS_EMULATOR_HOST
  );
}

export function workerEnabled(): boolean {
  if (isEmulatorEnvironment()) {
    return localWorkerEnabled();
  }

  return (
    process.env.ORBIT_BACKGROUND_WORKER === "true" &&
    process.env.ORBIT_PRODUCTION_WORKER_ENABLED === "true" &&
    process.env.ORBIT_MOCK_NPC === "false" &&
    process.env.ORBIT_ENFORCE_APP_CHECK === "true"
  );
}