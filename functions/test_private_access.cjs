// Run from functions/ after npm run build, with the local emulators running.
// Never contacts production. Creates and removes one isolated emulator account.
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');
Object.assign(process.env, {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FUNCTIONS_EMULATOR: 'true',
  CLOUD_TASKS_EMULATOR_HOST: '127.0.0.1:9499',
  ORBIT_MOCK_NPC: 'true',
  ORBIT_BACKGROUND_WORKER: 'true',
  ORBIT_PUSH_ENABLED: 'true',
  ORBIT_ENFORCE_APP_CHECK: 'false',
  GCLOUD_PROJECT: 'orbit-9cd6b',
});
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { reserveAiRequest } = require('./lib/ai_quota.js');
const { processNpcReply } = require('./lib/reply_as_npc.js');
const { sendNpcNotification } = require('./lib/push_notifications.js');
const app = initializeApp({ projectId: 'orbit-9cd6b' });
const db = getFirestore(app);
const base = 'http://127.0.0.1:5001/orbit-9cd6b/asia-southeast1';
const hash = (s) => createHash('sha256').update(s).digest('hex');
const fid = randomBytes(16).toString('base64url');
const npcId = 'private_access_test';
const messageId = 'test_message';
let uid, token;
let passed = 0;
function pass(s) { console.log('PASS: ' + s); passed++; }
async function call(name, data) {
  const response = await fetch(`${base}/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data }), signal: AbortSignal.timeout(30000),
  });
  const body = await response.json();
  return body;
}
async function denied(name, data) {
  const result = await call(name, data);
  assert.equal(result.error?.status, 'PERMISSION_DENIED', JSON.stringify(result));
  assert.match(result.error?.message ?? '', /Private demo access/);
}
async function exercise() {
  const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=local-test', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `orbit-audit-${randomBytes(8).toString('hex')}@example.test`, password: randomBytes(18).toString('hex'), returnSecureToken: true }),
    signal: AbortSignal.timeout(10000),
  });
  const account = await response.json();
  assert.ok(response.ok && account.localId && account.idToken, JSON.stringify(account.error ?? 'Local sign-up failed'));
  uid = account.localId; token = account.idToken;
  const tester = db.doc(`orbitDemoTesters/${uid}`);
  const match = db.doc(`players/${uid}/matches/${npcId}`);
  const message = match.collection('messages').doc(messageId);
  await denied('sendPlayerMessage', { npcId, text: 'test' }); pass('Unregistered send blocked');
  await denied('endMatch', { npcId }); pass('Unregistered endMatch blocked');
  await denied('managePushDevice', { action: 'register', fid }); pass('Unregistered push register blocked');
  await denied('managePushDevice', { action: 'verify', fid, nonce: 'a'.repeat(64) }); pass('Unregistered push verify blocked');
  await tester.set({ enabled: true });
  assert.equal((await call('sendPlayerMessage', { npcId, text: 'test' })).error?.status, 'NOT_FOUND'); pass('Registered send passes access gate');
  assert.equal((await call('endMatch', { npcId })).error?.status, 'NOT_FOUND'); pass('Registered endMatch passes access gate');
  const register = await call('managePushDevice', { action: 'register', fid });
  assert.equal(register.result?.success, true, JSON.stringify(register));
  assert.match(register.result?.localChallenge ?? '', /^[a-f0-9]{64}$/);
  const nonce = register.result.localChallenge;
  const verify = await call('managePushDevice', { action: 'verify', fid, nonce });
  assert.equal(verify.result?.verified, true, JSON.stringify(verify));
  assert.equal((await db.doc(`orbitPushDevices/${fid}`).get()).get('uid'), uid); pass('Registered push challenge and verify');
  await match.set({ relationshipStatus: 'active' });
  await message.set({ sender: 'player', text: 'test' });
  await tester.update({ enabled: false });
  await denied('sendPlayerMessage', { npcId, text: 'test' }); pass('Revoked send blocked');
  await denied('endMatch', { npcId }); pass('Revoked endMatch blocked');
  await denied('managePushDevice', { action: 'register', fid });
  await denied('managePushDevice', { action: 'verify', fid, nonce }); pass('Revoked push register and verify blocked');
  await assert.rejects(reserveAiRequest(db, uid, 'test-lease'), e => e.code === 'permission-denied'); pass('Revoked AI reservation blocked');
  await assert.rejects(processNpcReply(uid, npcId, messageId), e => e.code === 'permission-denied');
  assert.equal((await match.get()).get('replyLock'), undefined);
  assert.equal((await message.get()).get('replyBatchId'), undefined); pass('Revoked NPC engine blocked before reply lock');
  await sendNpcNotification(db, uid, npcId, messageId); // logs skipped; no real FCM in this process
  const revoked = await call('managePushDevice', { action: 'revoke', fid });
  assert.equal(revoked.result?.success, true, JSON.stringify(revoked));
  assert.equal((await db.doc(`orbitPushDevices/${fid}`).get()).exists, false); pass('Revoked tester can remove owned device');
  await tester.update({ enabled: true });
  assert.equal((await call('endMatch', { npcId })).result?.ended, true); pass('Restored tester can end match');
  console.log(`ORBIT Private Access: ${passed}/14 PASS`);
}
(async () => {
  try { await exercise(); }
  finally {
    try {
      if (uid) {
        const docs = [
          `players/${uid}/matches/${npcId}/messages/${messageId}`,
          `players/${uid}/matches/${npcId}`, `orbitDemoTesters/${uid}`,
          `orbitRateLimits/${uid}`, `orbitPushDevices/${fid}`, `orbitPushChallenges/${fid}`,
          `orbitPushRateLimits/uid_${hash(uid)}`, `orbitPushRateLimits/fid_${hash(fid)}`,
        ];
        const batch = db.batch(); docs.forEach(p => batch.delete(db.doc(p))); await batch.commit();
        await getAuth(app).deleteUser(uid);
        console.log('Local test fixtures cleaned up.');
      }
    } finally { await deleteApp(app); }
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
