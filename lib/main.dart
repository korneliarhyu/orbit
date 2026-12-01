import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'package:firebase_app_check/firebase_app_check.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_auth/firebase_auth.dart';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';

import 'firebase_options.dart';
import 'features/auth/auth_gate.dart';

import 'core/theme/app_theme.dart';
import 'core/theme/app_colors.dart';
import 'core/services/global_message_listener.dart';
import 'core/utils/orbit_logger.dart';
import 'core/services/push_device_service.dart';

const String _firebaseEnvironment = String.fromEnvironment(
  'ORBIT_FIREBASE_ENV',
  defaultValue: '',
);

const bool _usingLocalFirebase = kDebugMode && _firebaseEnvironment == 'local';

const bool _enableCloudPush = bool.fromEnvironment(
  'ORBIT_ENABLE_CLOUD_PUSH',
  defaultValue: false,
);

// ==================================================
// ORBIT - MAIN
// ==================================================
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // 1. Initialize Firebase
  await Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform);

  // 2. Configure Firebase and App Check
  await configureFirebase();

  // 3. Launch ORBIT
  runApp(const OrbitApp());
}

// ==================================================
// FIREBASE APP CHECK
// ==================================================
Future<void> configureAppCheck() async {
  // Android is currently ORBIT's supported target.
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
    OrbitLogger.debug('ORBIT App Check: UNSUPPORTED PLATFORM -> SKIPPED');
    return;
  }

  if (kDebugMode) {
    // Cloud debugging requires a registered App Check debug token.
    await FirebaseAppCheck.instance.activate(
      providerAndroid: const AndroidDebugProvider(),
    );

    OrbitLogger.debug('ORBIT App Check: DEBUG PROVIDER');
  } else {
    // Profile and release builds use real attestation.
    await FirebaseAppCheck.instance.activate(
      providerAndroid: const AndroidPlayIntegrityProvider(),
    );

    OrbitLogger.debug('ORBIT App Check: PLAY INTEGRITY');
  }
}

// ==================================================
// AUTOMATIC FIREBASE CONFIGURATION
// ==================================================
Future<void> configureFirebase() async {
  // Make debug environment selection explicit to avoid accidental cloud use.
  if (kDebugMode &&
      _firebaseEnvironment != 'local' &&
      _firebaseEnvironment != 'cloud') {
    throw StateError(
      'Select ORBIT_FIREBASE_ENV=local or cloud for debug builds.',
    );
  }

  // Local Firebase is never allowed in profile or release builds.
  if (!kDebugMode &&
      _firebaseEnvironment.isNotEmpty &&
      _firebaseEnvironment != 'cloud') {
    throw StateError('Profile and release builds require Firebase Cloud.');
  }

  if (_usingLocalFirebase) {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
      throw UnsupportedError('Local mode targets the Android emulator.');
    }

    const host = '10.0.2.2';
    await FirebaseAuth.instance.useAuthEmulator(host, 9099);
    FirebaseFirestore.instance.useFirestoreEmulator(host, 8080);
    FirebaseFunctions.instanceFor(region: 'asia-southeast1')
        .useFunctionsEmulator(host, 5001);

    OrbitLogger.debug('ORBIT Firebase: LOCAL');
    return;
  }

  OrbitLogger.debug('ORBIT Firebase: CLOUD');
  await configureAppCheck();
}

// ==================================================
// ORBIT APPLICATION
// ==================================================
class OrbitApp extends StatefulWidget {
  const OrbitApp({super.key});

  @override
  State<OrbitApp> createState() => _OrbitAppState();
}

class _OrbitAppState extends State<OrbitApp> {
  final _navigatorKey = GlobalKey<NavigatorState>();
  late final GlobalMessageListener _messageListener;

  @override
  void initState() {
    super.initState();

    _messageListener = GlobalMessageListener(navigatorKey: _navigatorKey);

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;

      _messageListener.start();

      final cloudPushEnabled =
          _enableCloudPush &&
          kReleaseMode &&
          !kIsWeb &&
          defaultTargetPlatform == TargetPlatform.android;

      if (_usingLocalFirebase || cloudPushEnabled) {
        PushDeviceService.instance.start();

        OrbitLogger.debug(
          'ORBIT Push: ${_usingLocalFirebase ? "LOCAL" : "CLOUD"} MODE',
        );
      }
    });
  }

  @override
  void dispose() {
    _messageListener.dispose();

    PushDeviceService.instance.dispose();

    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      navigatorKey: _navigatorKey,
      debugShowCheckedModeBanner: false,
      title: 'ORBIT',

      // ==============================================
      // GLOBAL APP THEME
      // ==============================================
      themeMode: ThemeMode.dark,

      theme: AppTheme.darkTheme.copyWith(
        scaffoldBackgroundColor: Colors.transparent,
      ),

      builder: (context, child) {
        return AnnotatedRegion<SystemUiOverlayStyle>(
          value: const SystemUiOverlayStyle(
            statusBarColor: Colors.transparent,
            statusBarIconBrightness: Brightness.light,
            statusBarBrightness: Brightness.dark,
            systemNavigationBarColor: Colors.transparent,
            systemNavigationBarIconBrightness: Brightness.light,
          ),
          child: ColoredBox(
            color: AppColors.background,
            child: Stack(
              fit: StackFit.expand,
              children: [
                // background image
                Positioned.fill(
                  child: IgnorePointer(
                    child: Image.asset(
                      'lib/core/assets/bg.jpg',
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => const SizedBox.expand(),
                    ),
                  ),
                ),

                // dark overlay
                Positioned.fill(
                  child: IgnorePointer(
                    child: ColoredBox(
                      color: AppColors.background.withValues(alpha: 0.72),
                    ),
                  ),
                ),

                if (child != null) Positioned.fill(child: child),
              ],
            ),
          ),
        );
      },

      // ==============================================
      // AUTHENTICATION GATE
      // ==============================================
      home: const AuthGate(),
    );
  }
}
