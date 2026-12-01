// Local-only regression: exercise the internal engine
// against Firestore Emulator.
'use strict';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FUNCTIONS_EMULATOR = 'true';
process.env.ORBIT_MOCK_NPC = 'true';
process.env.ORBIT_NPC_AUTO_UNMATCH = 'false';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const {
  initializeApp,
  deleteApp
} = require('firebase-admin/app');

const {
  getFirestore,
  Timestamp
} = require('firebase-admin/firestore');

const {
  processNpcReply
} = require('./lib/reply_as_npc.js');

const app = initializeApp({
  projectId: 'orbit-9cd6b'
});

const db = getFirestore(app);
const uid = 'orbit_pending_qa_' + randomUUID();

const player = db.doc(`players/${uid}`);
const quota = db.doc(`orbitRateLimits/${uid}`);

const base = Date.now() - 10000;

let passed = 0;

const intimacy = {
  score: 0,
  level: 1,
  totalExchanges: 0,
  activeDays: 0,
  xpToday: 0,
  lastActiveDay: null
};

// ==========================================
// TEST HELPERS
// ==========================================
async function seedRoom(id) {
  const ref = player.collection('matches').doc(id);

  await ref.set({
    npcId: id,
    name: 'QA NPC',
    relationshipStatus: 'active',
    intimacy,
    traits: ['Kind', 'Serious'],
    npcStarts: false
  });

  return ref;
}

async function message(room, id, ms, text) {
  await room.collection('messages').doc(id).set({
    sender: 'player',
    text,
    createdAt: Timestamp.fromMillis(ms),
    deliveredAt: null,
    readAt: null
  });
}

async function getMessage(room, id) {
  return (
    await room.collection('messages').doc(id).get()
  ).data();
}

async function npcCount(room) {
  return (
    await room.collection('messages')
      .where('sender', '==', 'npc')
      .get()
  ).size;
}

function pass(label) {
  passed++;
  console.log('PASS | ' + label);
}

// ==========================================
// MESSAGE INTEGRITY TESTS
// ==========================================
async function run() {
  await player.set({
    username: 'Orbit QA'
  });

  const room = await seedRoom('inflight_room');

  // TEST 1
  // Simulate B arriving before A's reply is committed.
  await message(
    room,
    'message_A',
    base,
    'Heyyy'
  );

  await message(
    room,
    'message_B',
    base + 1000,
    'Lagi ngapain?'
  );

  const a = await processNpcReply(
    uid,
    'inflight_room',
    'message_A'
  );

  assert.equal(a.busy, false);
  assert.equal(a.bubbles, 2);

  assert.equal(
    (await getMessage(room, 'message_A')).replyBatchId,
    'message_A'
  );

  assert.equal(
    (await getMessage(room, 'message_B')).replyBatchId,
    undefined
  );

  pass('A gets its own reply; newer B remains pending');

  // TEST 2
  // B must still receive a reply.
  const b = await processNpcReply(
    uid,
    'inflight_room',
    'message_B'
  );

  assert.equal(b.busy, false);
  assert.equal(b.bubbles, 2);

  assert.equal(
    (await getMessage(room, 'message_B')).replyBatchId,
    'message_B'
  );

  assert.equal(await npcCount(room), 4);

  pass(
    'B is processed even though A reply was created later than B'
  );

  // TEST 3
  // Duplicate request must not generate another reply.

  const replay = await processNpcReply(
    uid,
    'inflight_room',
    'message_B'
  );

  assert.equal(replay.alreadyReplied, true);
  assert.equal(await npcCount(room), 4);

  assert.equal(
    (await quota.get()).get('aiDailyCount'),
    2
  );

  pass(
    'Replay is idempotent and does not reserve another AI request'
  );

  // TEST 4
  // Normal batching must still work.
  const batch = await seedRoom('batch_room');

  await message(
    batch,
    'message_C',
    base,
    'Halo'
  );

  await message(
    batch,
    'message_D',
    base + 1000,
    'Apa kabar?'
  );

  const grouped = await processNpcReply(
    uid,
    'batch_room',
    'message_D'
  );

  assert.equal(grouped.busy, false);
  assert.equal(grouped.bubbles, 2);

  assert.equal(
    (await getMessage(batch, 'message_C')).replyBatchId,
    'message_D'
  );

  assert.equal(
    (await getMessage(batch, 'message_D')).replyBatchId,
    'message_D'
  );

  assert.equal(await npcCount(batch), 2);

  assert.equal(
    (await quota.get()).get('aiDailyCount'),
    3
  );

  pass(
    'Normal batching still groups C and D into one AI request'
  );
}

// ==========================================
// RUN & CLEANUP
// ==========================================
(async () => {
  let failure;

  try {
    await run();
  } catch (e) {
    failure = e;
    console.error('FAIL |', e);
  } finally {
    try {
      await db.recursiveDelete(player);
      await quota.delete();

      console.log('Test documents cleaned up.');
    } catch (e) {
      failure ??= e;
      console.error('Cleanup failed:', e.message);
    } finally {
      await deleteApp(app);
    }
  }

  console.log(
    `SUMMARY: ${passed} PASS | ${failure ? 1 : 0} FAIL`
  );

  if (failure) process.exitCode = 1;
})();
