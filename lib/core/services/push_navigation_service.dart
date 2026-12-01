import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import '../utils/orbit_logger.dart';

// ==================================================
// ORBIT — PUSH NOTIFICATION NAVIGATION
// ==================================================

class PushNavigationService {
  PushNavigationService({required this.onOpenConversation});

  final void Function(String npcId) onOpenConversation;

  final _auth = FirebaseAuth.instance;
  final _firestore = FirebaseFirestore.instance;

  StreamSubscription<RemoteMessage>? _openedSubscription;

  bool _started = false;
  String? _ownerUid;
  String? _lastMessageId;

  int _requestVersion = 0;

  // ================================================
  // START NOTIFICATION TAP LISTENERS
  // ================================================

  void start() {
    if (_started) return;

    final user = _auth.currentUser;

    if (user == null || user.isAnonymous) return;

    _started = true;
    _ownerUid = user.uid;

    // Application opened from background.
    _openedSubscription = FirebaseMessaging.onMessageOpenedApp.listen(
      (message) {
        unawaited(_handleMessage(message));
      },
      onError: (Object error) {
        OrbitLogger.debug('ORBIT Push: Navigation listener failed.');
      },
    );

    // Application opened from terminated state.
    unawaited(_readInitialMessage());
  }

  // ================================================
  // COLD START NOTIFICATION
  // ================================================

  Future<void> _readInitialMessage() async {
    try {
      final message = await FirebaseMessaging.instance.getInitialMessage();

      if (message != null && _started) {
        await _handleMessage(message);
      }
    } catch (error) {
      OrbitLogger.debug('ORBIT Push: Initial notification failed.');
    }
  }

  bool _isCurrentOwner(String uid) {
    final user = _auth.currentUser;

    return _started &&
        _ownerUid == uid &&
        user != null &&
        !user.isAnonymous &&
        user.uid == uid;
  }

  // ================================================
  // VALIDATE NOTIFICATION PAYLOAD
  // ================================================

  Future<void> _handleMessage(RemoteMessage message) async {
    if (!_started) return;

    final data = message.data;

    // Ignore verification messages and unknown types.
    if (data['type'] != 'npc_reply') return;

    final uid = data['uid'];
    final npcId = data['npcId'];

    if (uid is! String || npcId is! String) {
      return;
    }

    final validId = RegExp(r'^[A-Za-z0-9_-]{1,140}$');

    if (!validId.hasMatch(uid) || !validId.hasMatch(npcId)) {
      return;
    }

    // Never open a different account's conversation.
    if (!_isCurrentOwner(uid)) {
      OrbitLogger.debug('ORBIT Push: Notification account mismatch.');

      return;
    }

    final messageId = message.messageId;

    // Prevent duplicate navigation.
    if (messageId != null && messageId == _lastMessageId) {
      return;
    }

    final version = ++_requestVersion;

    try {
      // Validate the match against the server,
      // not only cached notification data.
      final match = await _firestore
          .collection('players')
          .doc(uid)
          .collection('matches')
          .doc(npcId)
          .get(const GetOptions(source: Source.server))
          .timeout(const Duration(seconds: 10));

      if (!_isCurrentOwner(uid) || version != _requestVersion) {
        return;
      }

      final status = match.data()?['relationshipStatus'];

      // Ignore missing or ended relationships.
      if (!match.exists || (status != null && status != 'active')) {
        OrbitLogger.debug('ORBIT Push: Conversation unavailable.');

        return;
      }

      _lastMessageId = messageId;

      OrbitLogger.debug('ORBIT Push: Notification navigation accepted.');

      onOpenConversation(npcId);
    } catch (error) {
      OrbitLogger.debug('ORBIT Push: Conversation validation failed.');
    }
  }

  // ================================================
  // DISPOSE LISTENERS
  // ================================================

  void dispose() {
    _started = false;
    _requestVersion++;

    unawaited(_openedSubscription?.cancel());

    _openedSubscription = null;
    _ownerUid = null;
    _lastMessageId = null;
  }
}
