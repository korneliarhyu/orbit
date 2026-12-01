package com.example.orbit

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Bundle

import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        createNpcNotificationChannel()
    }

    // ==============================================
    // ORBIT NPC NOTIFICATION CHANNEL
    // ==============================================

    private fun createNpcNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {

            val channel = NotificationChannel(
                "orbit_npc_messages",
                "NPC Messages",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description =
                    "New messages from your ORBIT companions"

                enableVibration(true)
                setShowBadge(true)

                lockscreenVisibility =
                    Notification.VISIBILITY_PRIVATE
            }

            val manager = getSystemService(
                Context.NOTIFICATION_SERVICE
            ) as NotificationManager

            manager.createNotificationChannel(channel)
        }
    }
}
