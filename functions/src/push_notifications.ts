import { applicationDefault } from "firebase-admin/app";
import { Firestore } from "firebase-admin/firestore";

// ==================================================
// ORBIT — NPC PUSH NOTIFICATIONS
// ==================================================

const PROJECT_ID = "orbit-9cd6b";

export async function sendNpcNotification(
db: Firestore,
uid: string,
npcId: string,
): Promise<void> {
if (process.env.ORBIT_PUSH_ENABLED !== "true") {
return;
}

const devices = await db
    .collection("orbitPushDevices")
    .where("uid", "==", uid)
    .limit(10)
    .get();

const verifiedDevices = devices.docs.filter(
(doc) =>
doc.get("verified") === true &&
doc.get("platform") === "android" &&
/^[A-Za-z0-9_-]{22}$/.test(doc.id),
);

// Local testing: never contact real FCM.
if (
process.env.FUNCTIONS_EMULATOR === "true" ||
process.env.FIRESTORE_EMULATOR_HOST
) {
console.log("ORBIT Push: Dry run", {
registeredDevices: devices.size,
verifiedDevices: verifiedDevices.length,
});

return;
}

if (verifiedDevices.length === 0) return;

// Cloud Functions supplies its own credentials.
const credential = applicationDefault();
const token = await credential.getAccessToken();

await Promise.all(
verifiedDevices.map(async (device) => {
try {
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
title: "ORBIT",
body: "You have a new message 💜",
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
