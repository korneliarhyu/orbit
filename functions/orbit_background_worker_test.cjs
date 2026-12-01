
'use strict';

// LOCAL EMULATOR ONLY
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const {
  initializeApp,
  deleteApp
} = require('firebase-admin/app');

const {
  getFirestore
} = require('firebase-admin/firestore');

const {
  getAuth
} = require('firebase-admin/auth');

const PROJECT = 'orbit-9cd6b';

const app = initializeApp({
  projectId: PROJECT
});

const db = getFirestore(app);
const auth = getAuth(app);

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

let uid;
let passed = 0;

function pass(label) {
  passed++;
  console.log('PASS | ' + label);
}

async function run() {
  // ==========================================
  // 1. CREATE TEMPORARY TEST ACCOUNT
  // ==========================================

  const signup = await fetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: `worker_${randomUUID()}@example.com`,
        password: 'OrbitWorkerTest123!',
        returnSecureToken: true
      })
    }
  );

  const account = await signup.json();

  assert.ok(signup.ok, 'Auth emulator signup failed');

  uid = account.localId;

  const token = account.idToken;
  const npcId = 'background_test_npc';

  const player = db.doc(`players/${uid}`);
  const room = player.collection('matches').doc(npcId);

  await player.set({
    username: 'Worker QA'
  });

  await room.set({
    npcId,
    name: 'Background NPC',
    species: 'Human',
    archetype: 'Gentle Soul',
    traits: ['Kind', 'Serious'],
    career: 'Designer',
    npcStarts: false,
    opened: false,
    relationshipStatus: 'active',
    intimacy: {
      score: 0,
      level: 1,
      totalExchanges: 0,
      activeDays: 0,
      xpToday: 0,
      lastActiveDay: null
    }
  });

  pass('Temporary test account and NPC created');

  // ==========================================
  // 2. SEND MESSAGE WITHOUT FLUTTER
  // ==========================================

  const response = await fetch(
    `http://127.0.0.1:5001/${PROJECT}/asia-southeast1/sendPlayerMessage`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        data: {
          npcId,
          text: 'Heyyy, how are you today?'
        }
      })
    }
  );

  const body = await response.json();

  assert.ok(
    response.ok,
    JSON.stringify(body)
  );

  const messageId = body.result.messageId;

  assert.ok(messageId);

  pass('Player message saved without Flutter');

  // ==========================================
  // 3. VERIFY PERSISTENT QUEUE
  // ==========================================

  const queued = await room.get();

  assert.equal(
    queued.get('replyQueue.latestMessageId'),
    messageId
  );

  assert.equal(
    queued.get('replyQueue.revision'),
    1
  );

  pass('Persistent reply queue created');

  // ==========================================
  // 4. WAIT FOR BACKGROUND WORKER
  // ==========================================

  console.log('\nWaiting for background worker...');

  const deadline = Date.now() + 90000;
  let completed = false;
  let lastStatus;

  while (Date.now() < deadline) {
    const snapshot = await room.get();
    const status = snapshot.get('replyQueue.status');

    if (status !== lastStatus) {
      console.log('Queue status:', status);
      lastStatus = status;
    }

    if (status === 'failed') {
      throw new Error(
        'Worker failed: ' +
        snapshot.get('replyQueue.failureReason')
      );
    }

    if (
      status === 'completed' &&
      snapshot.get('replyQueue.finishedRevision') === 1
    ) {
      completed = true;
      break;
    }

    await sleep(1000);
  }

  assert.ok(
    completed,
    'Background worker timed out'
  );

  pass('Background worker completed the job');

  // ==========================================
  // 5. VERIFY NPC RESPONSE
  // ==========================================

  const replies = await room.collection('messages')
    .where('sender', '==', 'npc')
    .get();

  assert.equal(replies.size, 2);

  for (const reply of replies.docs) {
    assert.equal(
      reply.get('inReplyTo'),
      messageId
    );
  }

  pass('NPC generated two reply bubbles without Flutter');

  // ==========================================
  // 6. VERIFY MESSAGE INTEGRITY
  // ==========================================

  const original = await room
    .collection('messages')
    .doc(messageId)
    .get();

  assert.ok(original.get('deliveredAt'));
  assert.ok(original.get('readAt'));

  assert.equal(
    original.get('replyBatchId'),
    messageId
  );

  pass('Delivery, read receipts and batch ID are valid');

  // ==========================================
  // 7. VERIFY AI QUOTA
  // ==========================================

  const quota = await db
    .doc(`orbitRateLimits/${uid}`)
    .get();

  assert.equal(
    quota.get('aiDailyCount'),
    1
  );

  pass('Background worker consumed exactly one AI quota');

  // ==========================================
  // 8. CHECK FOR IMMEDIATE DUPLICATES
  // ==========================================

  await sleep(5000);

  const finalReplies = await room
    .collection('messages')
    .where('sender', '==', 'npc')
    .get();

  assert.equal(finalReplies.size, 2);

  const finalQuota = await db
    .doc(`orbitRateLimits/${uid}`)
    .get();

  assert.equal(
    finalQuota.get('aiDailyCount'),
    1
  );

  pass('No duplicate replies during observation window');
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
      if (uid && !failure) {
        await db.recursiveDelete(
          db.doc(`players/${uid}`)
        );

        await db.doc(
          `orbitRateLimits/${uid}`
        ).delete();

        await auth.deleteUser(uid);

        console.log('\nTest data cleaned up.');
      } else if (uid) {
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
