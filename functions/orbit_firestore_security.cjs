// ORBIT — local Firestore rules tests. Put this file in functions/.
// Requires Node 18+ and the project's existing firebase-admin package.
'use strict';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { randomUUID } = require('node:crypto');
const PROJECT = 'orbit-9cd6b';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const REST = `http://127.0.0.1:8080/v1/${ROOT}`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=orbit-local-test';
const app = initializeApp({ projectId: PROJECT });
const db = getFirestore(app);
const users = [];
let passed = 0, failed = 0;

async function http(url, method, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { method, headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000) });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = {}; }
  return { ok: response.ok, status: response.status, data };
}
async function signup() {
  const r = await http(AUTH, 'POST', null, {
    email: `orbit-qa-${randomUUID()}@example.com`,
    password: randomUUID(), returnSecureToken: true,
  });
  if (!r.ok || !r.data.localId || !r.data.idToken) {
    throw new Error(`Auth fixture failed: HTTP ${r.status} ${r.data.error?.message || ''}`);
  }
  const u = { uid: r.data.localId, token: r.data.idToken };
  users.push(u);
  return u;
}
function val(x) {
  if (x === null) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (Number.isInteger(x)) return { integerValue: String(x) };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(val) } };
  if (typeof x === 'object') return { mapValue: { fields: fields(x) } };
  throw new Error('Unsupported fixture value');
}
function fields(data) {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, val(value)]));
}
function write(path, data, { create = false, mask, timestamp } = {}) {
  return {
    update: { name: `${ROOT}/${path}`, fields: fields(data) },
    currentDocument: { exists: !create },
    ...(mask ? { updateMask: { fieldPaths: mask } } : {}),
    ...(timestamp ? { updateTransforms: [{ fieldPath: timestamp, setToServerValue: 'REQUEST_TIME' }] } : {}),
  };
}
function commit(token, w) { return http(`${REST}:commit`, 'POST', token, { writes: [w] }); }
function read(token, path) { return http(`${REST}/${path}`, 'GET', token); }
function remove(token, path) { return commit(token, { delete: `${ROOT}/${path}` }); }
function receipt(token, path) { return commit(token, { currentDocument: { exists: true }, transform: { document: `${ROOT}/${path}`, fieldTransforms: [{ fieldPath: 'playerReadAt', setToServerValue: 'REQUEST_TIME' }] } }); }
async function check(label, expected, action) {
  try {
    const r = await action();
    const correct = expected === 'ALLOW' ? r.ok : r.status === 403 && r.data.error?.status === 'PERMISSION_DENIED';
    if (correct) { passed++; console.log(`PASS | ${expected} | ${label}`); }
    else { failed++; console.log(`FAIL | Expected ${expected} | ${label} | HTTP ${r.status} ${r.data.error?.status || ''}`); }
    return correct;
  } catch (e) { failed++; console.log(`FAIL | ${label} | ${e.message}`); return false; }
}
async function baseline(label, action) {
  if (!await check(label, 'ALLOW', action)) throw new Error('Positive control failed; aborting to avoid misleading security results.');
}
const profile = { username: 'Orbit QA', gender: 'Female', origin_sector: 'Earth', birth_month: 5, birth_day: 12, zodiac: 'Taurus', typeOfMan: ['Gentle'] };
const intimacy = { score: 0, level: 1, totalExchanges: 0, activeDays: 0, xpToday: 0, lastActiveDay: null };
function npc(id, extra = {}) { return { npcId: id, name: 'QA NPC', age: 24, species: 'Human', avatarIndex: 0, bio: 'Testing character.', archetypeId: 'gentle_soul', archetype: 'Gentle Soul', traits: ['Kind', 'Serious'], career: 'Analyst', npcStarts: false, firstMessage: null, opened: false, relationshipStatus: 'active', intimacy, ...extra }; }
async function run() {
  const a = await signup(), b = await signup();
  const p = `players/${a.uid}`, q = `orbitRateLimits/${a.uid}`;
  const m = `${p}/matches/qa_npc`, visible = `${m}/messages/visible`, future = `${m}/messages/future`;
  const makeMatch = (id, extra) => commit(a.token, write(`${p}/matches/${id}`, npc(id, extra), { create: true, timestamp: 'matchedAt' }));
  console.log('\n=== POSITIVE CONTROLS (authenticated client REST) ===');
  await baseline('Owner creates valid profile', () => commit(a.token, write(p, profile, { create: true, timestamp: 'updatedAt' })));
  await baseline('Second user creates valid profile', () => commit(b.token, write(`players/${b.uid}`, profile, { create: true, timestamp: 'updatedAt' })));
  await baseline('Owner creates valid match', () => makeMatch('qa_npc'));
  await baseline('Owner reads profile', () => read(a.token, p));
  await baseline('Owner reads match', () => read(a.token, m));
  // Admin SDK only seeds server-owned documents; it is never used for assertions.
  const now = Date.now();
  await db.doc(visible).set({ sender: 'npc', text: 'Test reply', createdAt: Timestamp.fromMillis(now - 10000), playerReadAt: null });
  await db.doc(future).set({ sender: 'npc', text: 'Scheduled reply', createdAt: Timestamp.fromMillis(now), displayAt: Timestamp.fromMillis(now + 600000), playerReadAt: null });
  await db.doc(q).set({ aiDailyCount: 4 });
  await baseline('Owner reads visible message', () => read(a.token, visible));
  console.log('\n=== NEGATIVE TESTS (must return PERMISSION_DENIED) ===');
  const deny = (label, action) => check(label, 'DENY', action);
  const patch = (token, path, data, timestamp) => commit(token, write(path, data, { mask: Object.keys(data), timestamp }));
  await deny('Unauthenticated profile read', () => read(null, p));
  await deny('Other user reads profile', () => read(b.token, p));
  await deny('Other user reads match', () => read(b.token, m));
  await deny('Other user reads message', () => read(b.token, visible));
  await deny('Other user edits profile', () => patch(b.token, p, { username: 'Other user' }, 'updatedAt'));
  await deny('Other user creates match', () => commit(b.token, write(`${p}/matches/cross_user`, npc('cross_user'), { create: true, timestamp: 'matchedAt' })));
  await deny('Unknown profile field', () => patch(a.token, p, { admin: true }, 'updatedAt'));
  await deny('Invalid username', () => patch(a.token, p, { username: 'x' }, 'updatedAt'));
  await deny('Invalid birthday', () => patch(a.token, p, { birth_month: 2, birth_day: 30 }, 'updatedAt'));
  await deny('Invalid preferences', () => patch(a.token, p, { typeOfMan: ['Invalid trait'] }, 'updatedAt'));
  await deny('Underage NPC', () => makeMatch('invalid_age', { age: 17 }));
  await deny('Invalid NPC traits', () => makeMatch('invalid_traits', { traits: ['Kind', 'Invalid trait'] }));
  await deny('Nonzero initial intimacy', () => makeMatch('invalid_intimacy', { intimacy: { ...intimacy, score: 99 } }));
  await deny('Owner changes NPC identity', () => patch(a.token, m, { name: 'Changed' }));
  await deny('Owner changes intimacy', () => patch(a.token, m, { intimacy: { ...intimacy, score: 99 } }));
  await deny('Owner changes relationship status', () => patch(a.token, m, { relationshipStatus: 'unmatched_player' }));
  for (const sender of ['npc', 'player']) {
    await deny(`Client creates fake ${sender} message`, () => commit(a.token, write(`${m}/messages/fake_${sender}`, { sender, text: 'Injected' }, { create: true, timestamp: 'createdAt' })));
  }
  await deny('Owner rewrites message', () => patch(a.token, visible, { text: 'Changed' }));
  await deny('Owner deletes message', () => remove(a.token, visible));
  await deny('Owner reads quota document', () => read(a.token, q));
  await deny('Owner resets quota', () => patch(a.token, q, { aiDailyCount: 0 }));
  await deny('Owner deletes quota document', () => remove(a.token, q));
  await deny('Owner marks scheduled message read early', () => receipt(a.token, future));
  console.log('\n=== ALLOWED STATE CHANGES ===');
  await baseline('Owner marks match opened', () => patch(a.token, m, { opened: true }));
  await baseline('Owner marks visible NPC message read', () => receipt(a.token, visible));
  await deny('Owner changes opened back to false', () => patch(a.token, m, { opened: false }));
  await deny('Owner changes read receipt again', () => receipt(a.token, visible));
  await deny('Owner deletes match', () => remove(a.token, m));
  await deny('Owner deletes profile', () => remove(a.token, p));
}
(async () => {
  try { await run(); }
  catch (e) { failed++; console.error(`ABORT | ${e.message}`); }
  finally {
    for (const u of users) {
      // Only generated test-user paths, never existing player accounts.
      try { await db.recursiveDelete(db.doc(`players/${u.uid}`)); }
      catch (e) { failed++; console.error(`Cleanup profile failed: ${e.message}`); }
      try { await db.doc(`orbitRateLimits/${u.uid}`).delete(); }
      catch (e) { failed++; console.error(`Cleanup quota failed: ${e.message}`); }
      try { await getAuth(app).deleteUser(u.uid); }
      catch (e) { failed++; console.error(`Cleanup auth failed: ${e.message}`); }
    }
    await deleteApp(app);
    console.log(`\nSUMMARY: ${passed} PASS | ${failed} FAIL`);
    if (failed === 0) console.log('ALL TESTS PASSED. Test accounts and documents cleaned up.');
    else process.exitCode = 1;
  }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
