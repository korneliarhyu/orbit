import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'package:firebase_app_check/firebase_app_check.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_auth/firebase_auth.dart';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';

import 'package:device_info_plus/device_info_plus.dart';

import 'firebase_options.dart';
import 'features/auth/auth_gate.dart';

import 'core/theme/app_theme.dart';
import 'core/theme/app_colors.dart';
import 'core/services/global_message_listener.dart';
import 'core/utils/orbit_logger.dart';
import 'core/services/push_device_service.dart';

bool _usingLocalFirebase = false;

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
    // Development on physical Android devices only.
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
  // Release and profile builds always use Firebase Cloud.
  if (!kDebugMode) {
    OrbitLogger.debug('ORBIT Firebase: RELEASE/PROFILE -> CLOUD');

    await configureAppCheck();
    return;
  }

  // This configuration targets Android devices.
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
    OrbitLogger.debug('ORBIT Firebase: NON-ANDROID -> CLOUD');
    return;
  }

  try {
    final deviceInfo = DeviceInfoPlugin();
    final androidInfo = await deviceInfo.androidInfo;

    final bool isPhysicalDevice = androidInfo.isPhysicalDevice;

    OrbitLogger.debug('ORBIT Device: ${androidInfo.model}');

    // ================================================
    // PHYSICAL ANDROID DEVICE
    // ================================================
    if (isPhysicalDevice) {
      OrbitLogger.debug('ORBIT Firebase: PHYSICAL DEVICE -> CLOUD');

      await configureAppCheck();
      return;
    }

    // ================================================
    // ANDROID EMULATOR
    // ================================================
    OrbitLogger.debug('ORBIT Firebase: ANDROID EMULATOR -> LOCAL');

    const String host = '10.0.2.2';

    // Firebase Authentication Emulator
    await FirebaseAuth.instance.useAuthEmulator(host, 9099);

    // Cloud Firestore Emulator
    FirebaseFirestore.instance.useFirestoreEmulator(host, 8080);

    // Cloud Functions Emulator
    FirebaseFunctions.instanceFor(region: 'asia-southeast1')
        .useFunctionsEmulator(host, 5001);

    _usingLocalFirebase = true;

    OrbitLogger.debug('ORBIT Firebase: LOCAL EMULATORS CONFIGURED');

    OrbitLogger.debug('ORBIT App Check: LOCAL EMULATOR -> SKIPPED');

    OrbitLogger.debug('Auth: $host:9099');
    OrbitLogger.debug('Firestore: $host:8080');
    OrbitLogger.debug('Functions: $host:5001');
  } catch (error) {
    OrbitLogger.debug('ORBIT Firebase: Configuration failed: $error');

    rethrow;
  }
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
