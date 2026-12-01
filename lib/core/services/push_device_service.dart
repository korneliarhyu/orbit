import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../utils/orbit_logger.dart';

class PushDeviceService {
  PushDeviceService._();

  static final instance = PushDeviceService._();

  final _auth = FirebaseAuth.instance;

  FirebaseMessaging get _messaging => FirebaseMessaging.instance;

  StreamSubscription<User?>? _authSubscription;
  StreamSubscription<String>? _registrationSubscription;
  StreamSubscription<RemoteMessage>? _verificationSubscription;

  Future<void> _tail = Future<void>.value();

  bool _started = false;
  bool _signingOut = false;

  String _storageKey(String uid) => 'orbit.push.fid.$uid';

  // Serialize registration and logout operations.
  Future<void> _enqueue(Future<void> Function() operation) {
    final result = _tail.then((_) => operation());

    _tail = result.then<void>(
      (_) {},
      onError: (Object error, StackTrace stackTrace) {
        OrbitLogger.debug(
          'ORBIT Push: Operation failed '
          '${error.runtimeType}',
        );
      },
    );

    return result;
  }

  bool _isCurrentOwner(String uid) {
    final user = _auth.currentUser;

    return !_signingOut && user != null && !user.isAnonymous && user.uid == uid;
  }

  // ================================================
  // START DEVICE REGISTRATION LISTENERS
  // ================================================
  void start() {
    if (_started) return;

    _started = true;

    _verificationSubscription = FirebaseMessaging.onMessage.listen((message) {
      final data = message.data;

      if (data['type'] != 'device_verification') return;

      final user = _auth.currentUser;
      final fid = data['fid'];
      final nonce = data['nonce'];

      if (user == null ||
          !_isCurrentOwner(user.uid) ||
          data['uid'] != user.uid ||
          fid is! String ||
          nonce is! String) {
        return;
      }

      unawaited(_enqueue(() => _confirmChallenge(user.uid, fid, nonce)));
    });

    // Listen before requesting FCM registration.
    _registrationSubscription = _messaging.onRegistered.listen(
      (fid) {
        final user = _auth.currentUser;

        if (user == null || user.isAnonymous || _signingOut) {
          return;
        }

        unawaited(_enqueue(() => _bindDevice(user.uid, fid)));
      },
      onError: (Object error) {
        OrbitLogger.debug('ORBIT Push: Registration event failed');
      },
    );

    _authSubscription = _auth.authStateChanges().listen((user) {
      if (user == null || user.isAnonymous) {
        return;
      }

      unawaited(_enqueue(() => _registerForUser(user.uid)));
    });
  }

  // ================================================
  // REQUEST FCM REGISTRATION
  // ================================================

  Future<void> _registerForUser(String uid) async {
    if (!_isCurrentOwner(uid)) return;

    await _messaging.setAutoInitEnabled(false);

    final settings = await _messaging.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );

    final authorized =
        settings.authorizationStatus == AuthorizationStatus.authorized ||
        settings.authorizationStatus == AuthorizationStatus.provisional;

    if (!authorized || !_isCurrentOwner(uid)) {
      return;
    }

    await _messaging.register();
  }

  // ================================================
  // BACKEND DEVICE MANAGEMENT
  // ================================================
  Future<Map<String, dynamic>> _manageDevice({
    required String action,
    required String fid,
    String? nonce,
  }) async {
    final functions = FirebaseFunctions.instanceFor(region: 'asia-southeast1');

    final callable = functions.httpsCallable(
      'managePushDevice',
      options: HttpsCallableOptions(timeout: const Duration(seconds: 15)),
    );

    final result = await callable.call({
      'action': action,
      'fid': fid,
      'nonce': ?nonce,
    });

    return Map<String, dynamic>.from(result.data as Map);
  }

  Future<void> _confirmChallenge(String uid, String fid, String nonce) async {
    if (!_isCurrentOwner(uid)) return;

    final prefs = await SharedPreferences.getInstance();

    final currentFid = prefs.getString(_storageKey(uid));

    if (currentFid != fid || !_isCurrentOwner(uid)) {
      return;
    }

    final result = await _manageDevice(
      action: 'verify',
      fid: fid,
      nonce: nonce,
    );

    if (result['verified'] == true && _isCurrentOwner(uid)) {
      OrbitLogger.debug('ORBIT Push: Device verification successful.');
    }
  }

  // ================================================
  // BIND DEVICE TO AUTHENTICATED PLAYER
  // ================================================
  Future<void> _bindDevice(String uid, String fid) async {
    if (!_isCurrentOwner(uid)) return;

    final prefs = await SharedPreferences.getInstance();

    final key = _storageKey(uid);
    final previousFid = prefs.getString(key);

    if (!_isCurrentOwner(uid)) return;

    // Remove an outdated installation binding.
    if (previousFid != null && previousFid != fid) {
      await _manageDevice(action: 'revoke', fid: previousFid);
    }

    if (!_isCurrentOwner(uid)) return;

    // Keep the identifier locally for logout cleanup.
    final saved = await prefs.setString(key, fid);

    if (!saved) {
      throw StateError('Unable to store push registration.');
    }

    if (!_isCurrentOwner(uid)) return;

    final result = await _manageDevice(action: 'register', fid: fid);

    OrbitLogger.debug('ORBIT Push: Device verification requested.');

    // The emulator simulates FCM challenge delivery.
    final localChallenge = result['localChallenge'];

    if (localChallenge is String && _isCurrentOwner(uid)) {
      await _confirmChallenge(uid, fid, localChallenge);
    }
  }

  // ================================================
  // LOGOUT & DEVICE REVOCATION
  // ================================================
  Future<void> signOut() async {
    final uid = _auth.currentUser?.uid;

    if (!_started) {
      await _auth.signOut();
      return;
    }

    _signingOut = true;

    try {
      await _enqueue(() async {
        if (uid != null && _auth.currentUser?.uid == uid) {
          try {
            final prefs = await SharedPreferences.getInstance();

            final key = _storageKey(uid);
            final fid = prefs.getString(key);

            if (fid != null) {
              await _manageDevice(action: 'revoke', fid: fid);

              await prefs.remove(key);

              OrbitLogger.debug('ORBIT Push: Device binding revoked.');
            }
          } catch (error) {
            OrbitLogger.debug('ORBIT Push: Revocation failed.');
          }
        }

        // Disable automatic FCM registration.
        try {
          await _messaging.setAutoInitEnabled(false);
          await _messaging.unregister();

          OrbitLogger.debug('ORBIT Push: FCM unregistered.');
        } catch (error) {
          OrbitLogger.debug('ORBIT Push: FCM unregister failed.');
        }

        // Do not prevent logout if push services fail.
        if (_auth.currentUser?.uid == uid) {
          await _auth.signOut();
        }
      });
    } finally {
      _signingOut = false;
    }
  }

  // ================================================
  // DISPOSE LISTENERS
  // ================================================
  void dispose() {
    unawaited(_authSubscription?.cancel());
    unawaited(_registrationSubscription?.cancel());
    unawaited(_verificationSubscription?.cancel());

    _authSubscription = null;
    _registrationSubscription = null;
    _verificationSubscription = null;

    _started = false;
  }
}
