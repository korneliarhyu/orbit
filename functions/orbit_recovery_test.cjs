
'use strict';

// LOCAL EMULATOR ONLY
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.PUBSUB_EMULATOR_HOST = '127.0.0.1:8085';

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

const PROJECT = 'orbit-9cd6b';

const app = initializeApp({
  projectId: PROJECT
});

const db = getFirestore(app);

const uid = 'recovery_qa_' + randomUUID();
const player = db.doc(`players/${uid}`);
const quota = db.doc(`orbitRateLimits/${uid}`);

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

let passed = 0;

function pass(label) {
  passed++;
  console.log('PASS | ' + label);
}

// ==========================================
// SEED TEST QUEUE
// ==========================================

async function seedRoom(id, attempts, completed = false) {
  const room = player.collection('matches').doc(id);
  const expired = Timestamp.fromMillis(Date.now() - 60000);

  // Create the message before the match document.
  // The normal worker listens to match updates,
  // not initial document creation.

  await room.collection('messages').doc('message_1').set({
    sender: 'player',
    text: 'Hey, how are you today?',
    createdAt: expired,
    deliveredAt: completed ? expired : null,
    readAt: completed ? expired : null,
    ...(completed ? { replyBatchId: 'message_1' } : {})
  });

  if (completed) {
    for (let i = 0; i < 2; i++) {
      await room.collection('messages').doc(`existing_${i}`).set({
        sender: 'npc',
        text: 'Existing reply',
        inReplyTo: 'message_1',
        createdAt: Timestamp.now()
      });
    }
  }

  await room.set({
    npcId: id,
    name: 'Recovery QA NPC',
    species: 'Human',
    traits: ['Kind', 'Serious'],
    career: 'Designer',
    npcStarts: false,
    relationshipStatus: 'active',

    intimacy: {
      score: 0,
      level: 1,
      totalExchanges: 0,
      activeDays: 0,
      xpToday: 0,
      lastActiveDay: null
    },

    replyQueue: {
      latestMessageId: 'message_1',
      revision: 1,
      requestedAt: expired,
      notBefore: expired,
      status: completed ? 'completed' : 'queued',
      finishedRevision: completed ? 1 : 0,
      failureReason: null,
      recoveryAttempts: attempts,
      recoveryAfter: expired
    }
  });

  return room;
}

// ==========================================
// TRIGGER SCHEDULER MANUALLY
// ==========================================
async function triggerRecovery() {
  const url =
    `http://127.0.0.1:5001/${PROJECT}` +
    `/asia-southeast1/debugRecoverNpcReplies`;

  console.log('Triggering recovery via HTTP...');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({})
  });

  const result = await response.text();

  assert.ok(
    response.ok,
    `Recovery trigger failed: ${result}`
  );

  assert.equal(
    JSON.parse(result).success,
    true
  );

  console.log('Recovery response:', result);
}

// ==========================================
// TEST HELPERS
// ==========================================

async function waitFor(check, label) {
  const deadline = Date.now() + 90000;

  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(1000);
  }

  throw new Error('Timeout: ' + label);
}

async function npcCount(room) {
  return (
    await room.collection('messages')
      .where('sender', '==', 'npc')
      .get()
  ).size;
}

// ==========================================
// RECOVERY TESTS
// ==========================================

async function run() {
  await player.set({
    username: 'Recovery QA'
  });

  const orphan = await seedRoom('orphan_room', 0);
  const completed = await seedRoom('completed_room', 0, true);
  const exhausted = await seedRoom('exhausted_room', 2);

  assert.equal(await npcCount(orphan), 0);
  assert.equal(await npcCount(exhausted), 0);

  pass('Three recovery test scenarios created');

  await triggerRecovery();

  pass('Recovery scheduler triggered manually');

  // TEST: Recover an abandoned queue

  await waitFor(async () => {
    const snap = await orphan.get();
    const status = snap.get('replyQueue.status');

    if (status === 'failed') {
      throw new Error(
        'Recovery failed: ' +
        snap.get('replyQueue.failureReason')
      );
    }

    return status === 'completed';
  }, 'Orphan queue recovery');

  const recovered = await orphan.get();

  assert.equal(
    recovered.get('replyQueue.recoveryAttempts'),
    1
  );

  assert.equal(await npcCount(orphan), 2);

  assert.equal(
    recovered.get('replyQueue.recoveryAfter'),
    undefined
  );

  pass('Abandoned queue recovered successfully');

  // TEST: Do not process completed queue

  await waitFor(async () => {
    const snap = await completed.get();

    return snap.get('replyQueue.recoveryAfter') === undefined;
  }, 'Completed queue cleanup');

  assert.equal(await npcCount(completed), 2);

  assert.equal(
    (await completed.get()).get('replyQueue.status'),
    'completed'
  );

  pass('Completed queue was not processed again');

  // TEST: Enforce recovery limit

  await waitFor(async () => {
    return (await exhausted.get())
      .get('replyQueue.status') === 'failed';
  }, 'Recovery attempt limit');

  assert.equal(
    (await exhausted.get()).get('replyQueue.failureReason'),
    'worker_recovery_exhausted'
  );

  assert.equal(await npcCount(exhausted), 0);

  pass('Recovery stops after maximum attempts');

  // TEST: Quota accounting

  assert.equal(
    (await quota.get()).get('aiDailyCount'),
    1
  );

  pass('Only one AI quota consumed');

  // TEST: Trigger recovery again

  await triggerRecovery();
  await sleep(5000);

  assert.equal(await npcCount(orphan), 2);
  assert.equal(await npcCount(completed), 2);
  assert.equal(await npcCount(exhausted), 0);

  assert.equal(
    (await quota.get()).get('aiDailyCount'),
    1
  );

  pass('Repeated recovery produced no immediate duplicates');
}

// ==========================================
// EXECUTION & CLEANUP
// ==========================================

(async () => {
  let failure;

  try {
    await run();
  } catch (error) {
    failure = error;
    console.error('FAIL |', error);
  } finally {
    try {
      if (!failure) {
        await db.recursiveDelete(player);
        await quota.delete();

        console.log('Test data cleaned up.');
      } else {
        console.log('Failed test UID retained:', uid);
      }
    } catch (error) {
      failure ??= error;
      console.error('Cleanup failed:', error.message);
    } finally {
      await deleteApp(app);
    }
  }

  console.log(
    `SUMMARY: ${passed} PASS | ${failure ? 1 : 0} FAIL`
  );

  if (failure) process.exitCode = 1;
})();
