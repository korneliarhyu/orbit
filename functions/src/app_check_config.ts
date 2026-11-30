import { defineBoolean } from "firebase-functions/params";

export const enforceAppCheck = defineBoolean(
  "ORBIT_ENFORCE_APP_CHECK",
  { default: false },
);