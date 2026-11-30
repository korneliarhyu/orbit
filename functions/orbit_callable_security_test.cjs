// ORBIT local callable authorization tests. Run from functions/ with Node 18+.
'use strict';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const PROJECT = 'orbit-9cd6b';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=orbit-local-test';
const FUNCTIONS = `http://127.0.0.1:5001/${PROJECT}/asia-southeast1`;
const REST = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const app = initializeApp({ projectId: PROJECT }, 'orbit-callable-qa');
const db = getFirestore(app);
const users = [];
let passed = 0, failed = 0;

async function http(url, method, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(75000),
  });
  let data;
  try { data = await response.json(); } catch { data = {}; }
  return { ok: response.ok, status: response.status, data };
}
async function signup(anonymous = false) {
  const r = await http(AUTH, 'POST', null, {
    ...(anonymous ? {} : { email: `orbit-qa-${randomUUID()}@example.com`, password: randomUUID() }),
    returnSecureToken: true,
  });
  assert(r.ok && r.data.localId && r.data.idToken, `Auth fixture failed: HTTP ${r.status} ${r.data.error?.message || ''}`);
  const u = { uid: r.data.localId, token: r.data.idToken };
  users.push(u);
  const claims = JSON.parse(Buffer.from(u.token.split('.')[1], 'base64url').toString());
  assert.equal(claims.firebase?.sign_in_provider, anonymous ? 'anonymous' : 'password');
  return u;
}
function call(name, user, data) {
  return http(`${FUNCTIONS}/${name}`, 'POST', user?.token, { data });
}
function match(u, id) { return db.doc(`players/${u.uid}/matches/${id}`); }
function quota(u) { return db.doc(`orbitRateLimits/${u.uid}`); }
const intimacy = { score: 0, level: 1, totalExchanges: 0, activeDays: 0, xpToday: 0, lastActiveDay: null };
const profile = { username: 'Orbit QA', gender: 'Female', origin_sector: 'Earth', birth_month: 5, birth_day: 12, zodiac: 'Taurus', typeOfMan: ['Gentle'], updatedAt: FieldValue.serverTimestamp() };
async function seed(u, id, status = 'active') {
  const m = match(u, id);
  await m.set({ npcId: id, name: 'QA NPC', age: 24, species: 'Human', avatarIndex: 0, bio: 'Testing character.', archetypeId: 'gentle_soul', archetype: 'Gentle Soul', traits: ['Kind', 'Serious'], career: 'Analyst', npcStarts: false, firstMessage: null, opened: false, matchedAt: FieldValue.serverTimestamp(), relationshipStatus: status, intimacy });
  return m;
}
async function seedMessage(m, id, sender = 'player') {
  // Explicit stop request: even a successful reply does not call OpenAI.
  await m.collection('messages').doc(id).set({ sender, text: 'unmatch', createdAt: FieldValue.serverTimestamp(), deliveredAt: null, readAt: null });
}
async function check(label, action, required = false) {
  try { await action(); passed++; console.log(`PASS | ${label}`); return true; }
  catch (e) { failed++; console.log(`FAIL | ${label} | ${e.message}`); if (required) throw new Error('Positive control failed; remaining checks aborted.'); return false; }
}
const codes = { UNAUTHENTICATED: 401, PERMISSION_DENIED: 403, INVALID_ARGUMENT: 400, NOT_FOUND: 404, FAILED_PRECONDITION: 400, RESOURCE_EXHAUSTED: 429 };
async function expectError(name, user, data, code) {
  const r = await call(name, user, data);
  assert.equal(r.status, codes[code], `HTTP ${r.status}; expected ${codes[code]} (${code}); got ${r.data.error?.status || 'no error status'}`);
  assert.equal(r.data.error?.status, code);
}
async function expectOk(name, user, data) {
  const r = await call(name, user, data);
  assert(r.ok && r.data.result && !r.data.error, `HTTP ${r.status} ${r.data.error?.status || 'missing callable result'}`);
  return r.data.result;
}
async function run() {
  const a = await signup(), b = await signup(), guest = await signup(true);
  for (const u of users) await db.doc(`players/${u.uid}`).set(profile);
  const own = await seed(a, 'owner_room');
  const guestRoom = await seed(guest, 'owner_room');
  const ended = await seed(a, 'ended_room', 'unmatched_player');
  const replyRoom = await seed(a, 'reply_room');
  const endRoom = await seed(a, 'end_room');
  const rateRoom = await seed(a, 'rate_room');
  await seedMessage(own, 'player_trigger');
  await seedMessage(own, 'npc_trigger', 'npc');
  await seedMessage(guestRoom, 'player_trigger');
  await seedMessage(ended, 'player_trigger');
  await seedMessage(replyRoom, 'player_trigger');
  const send = { npcId: 'owner_room', text: 'unmatch' };
  const reply = { npcId: 'owner_room', messageId: 'player_trigger' };
  const end = { npcId: 'owner_room' };
  const cases = [['sendPlayerMessage', send], ['replyAsNpc', reply], ['endMatch', end]];
  const deny = (label, name, user, data, code) => check(label, () => expectError(name, user, data, code));

  console.log('\n=== AUTHORIZATION ===');
  for (const [name, data] of cases) {
    await deny(`${name}: unauthenticated`, name, null, data, 'UNAUTHENTICATED');
    await deny(`${name}: anonymous owner`, name, guest, data, 'PERMISSION_DENIED');
    await deny(`${name}: foreign room + spoofed uid`, name, b, { ...data, uid: a.uid, userId: a.uid }, 'NOT_FOUND');
  }
  await check('Firestore: anonymous owner cannot read own profile', async () => {
    const r = await http(`${REST}/players/${guest.uid}`, 'GET', guest.token);
    assert.equal(r.status, 403); assert.equal(r.data.error?.status, 'PERMISSION_DENIED');
  });
  await check('Firestore: anonymous owner cannot read own match', async () => {
    const r = await http(`${REST}/players/${guest.uid}/matches/owner_room`, 'GET', guest.token);
    assert.equal(r.status, 403); assert.equal(r.data.error?.status, 'PERMISSION_DENIED');
  });
  await check('Rejected requests did not alter foreign or anonymous room', async () => {
    for (const m of [own, guestRoom]) {
      assert.equal((await m.get()).get('relationshipStatus'), 'active');
      assert.equal((await m.collection('messages').doc('player_trigger').get()).get('replyBatchId'), undefined);
      assert.equal((await m.collection('messages').get()).size, m === own ? 2 : 1);
    }
    for (const u of [a, b, guest]) assert.equal((await quota(u).get()).exists, false);
  });

  console.log('\n=== INPUT AND STATE VALIDATION ===');
  for (const [name, data] of cases) {
    await deny(`${name}: invalid NPC ID`, name, a, { ...data, npcId: 'bad/id' }, 'INVALID_ARGUMENT');
    await deny(`${name}: missing NPC ID`, name, a, { ...data, npcId: null }, 'INVALID_ARGUMENT');
  }
  for (const [label, text] of [['empty text', '   '], ['non-string text', 123], ['oversized text', 'x'.repeat(1001)]]) {
    await deny(`sendPlayerMessage: ${label}`, 'sendPlayerMessage', a, { ...send, text }, 'INVALID_ARGUMENT');
  }
  await deny('replyAsNpc: invalid message ID', 'replyAsNpc', a, { ...reply, messageId: 'bad/id' }, 'INVALID_ARGUMENT');
  await deny('replyAsNpc: missing message ID', 'replyAsNpc', a, { ...reply, messageId: null }, 'INVALID_ARGUMENT');
  await deny('replyAsNpc: nonexistent message', 'replyAsNpc', a, { ...reply, messageId: 'does_not_exist' }, 'NOT_FOUND');
  await deny('replyAsNpc: NPC message cannot trigger reply', 'replyAsNpc', a, { ...reply, messageId: 'npc_trigger' }, 'PERMISSION_DENIED');
  await deny('sendPlayerMessage: ended relationship', 'sendPlayerMessage', a, { ...send, npcId: 'ended_room' }, 'FAILED_PRECONDITION');
  await deny('replyAsNpc: ended relationship', 'replyAsNpc', a, { ...reply, npcId: 'ended_room' }, 'FAILED_PRECONDITION');

  console.log('\n=== POSITIVE CONTROLS AND IDEMPOTENCY ===');
  await check('sendPlayerMessage: owner sends valid message', async () => {
    const r = await expectOk('sendPlayerMessage', a, { npcId: 'rate_room', text: '  Hello QA  ' });
    assert(typeof r.messageId === 'string');
    const m = await rateRoom.collection('messages').doc(r.messageId).get();
    assert.equal(m.get('sender'), 'player'); assert.equal(m.get('text'), 'Hello QA');
  }, true);
  await check('replyAsNpc: deterministic end request succeeds without AI', async () => {
    const r = await expectOk('replyAsNpc', a, { npcId: 'reply_room', messageId: 'player_trigger' });
    assert.equal(r.busy, false); assert.equal(r.endedByPlayer, true);
    assert.equal((await replyRoom.get()).get('relationshipStatus'), 'unmatched_player');
    const p = await replyRoom.collection('messages').doc('player_trigger').get();
    assert.equal(p.get('replyBatchId'), 'player_trigger'); assert(p.get('deliveredAt')); assert(p.get('readAt'));
    const msgs = await replyRoom.collection('messages').where('sender', '==', 'npc').get();
    assert.equal(msgs.size, 1);
    assert.equal((await quota(a).get()).get('aiDailyCount') ?? 0, 0);
  }, true);
  await check('replyAsNpc: replay does not create duplicate replies', async () => {
    const r = await expectOk('replyAsNpc', a, { npcId: 'reply_room', messageId: 'player_trigger' });
    assert.equal(r.alreadyReplied, true);
    assert.equal((await replyRoom.collection('messages').where('sender', '==', 'npc').get()).size, 1);
  });
  await check('endMatch: owner can end own relationship', async () => {
    const r = await expectOk('endMatch', a, { npcId: 'end_room' });
    assert.equal(r.ended, true); assert.equal(r.alreadyEnded, false);
    assert.equal((await endRoom.get()).get('relationshipStatus'), 'unmatched_player');
  }, true);
  await check('endMatch: repeated request is idempotent', async () => {
    const r = await expectOk('endMatch', a, { npcId: 'end_room' });
    assert.equal(r.ended, true); assert.equal(r.alreadyEnded, true);
  });

  console.log('\n=== MESSAGE RATE LIMIT (callable integration) ===');
  // Seed four recent reservations and send the fifth; no need to spam messages.
  await quota(a).set({ messageTimestamps: Array(4).fill(Date.now()) }, { merge: true });
  await check('sendPlayerMessage: fifth request accepted', async () => {
    await expectOk('sendPlayerMessage', a, { npcId: 'rate_room', text: 'QA fifth request' });
    assert.equal((await quota(a).get()).get('messageTimestamps').length, 5);
  }, true);
  await deny('sendPlayerMessage: sixth request rejected across rooms', 'sendPlayerMessage', a, { npcId: 'owner_room', text: 'QA sixth request' }, 'RESOURCE_EXHAUSTED');
  await check('Rate-limited request did not create a message', async () => {
    assert.equal((await own.collection('messages').get()).size, 2);
    assert.equal((await quota(a).get()).get('messageTimestamps').length, 5);
  });
}
(async () => {
  try { await run(); }
  catch (e) { failed++; console.error(`ABORT | ${e.message}`); }
  finally {
    for (const u of users) {
      for (const [label, action] of [
        ['profile', () => db.recursiveDelete(db.doc(`players/${u.uid}`))],
        ['quota', () => quota(u).delete()],
        ['auth', () => getAuth(app).deleteUser(u.uid)],
      ]) {
        try { await action(); } catch (e) { failed++; console.error(`Cleanup ${label} failed: ${e.message}`); }
      }
    }
    await deleteApp(app);
    console.log(`\nSUMMARY: ${passed} PASS | ${failed} FAIL`);
    if (!failed) console.log('ALL TESTS PASSED. Test accounts and documents cleaned up.');
    else process.exitCode = 1;
  }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
