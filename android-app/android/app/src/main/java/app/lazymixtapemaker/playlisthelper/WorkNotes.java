package app.lazymixtapemaker.playlisthelper;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

// The two kinds of notification: "working on it" (with a progress bar, shown while a job runs) and "finished".
final class WorkNotes {
    static final String WORK_CHANNEL = "work";
    static final String DONE_CHANNEL = "done";
    static final int WORK_ID = 1;
    private static int nextDoneId = 100;

    static String title = "Working";
    static String text = "";
    static int progress = 0;
    static int max = 0;

    private WorkNotes() {}

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel work = new NotificationChannel(WORK_CHANNEL, "Working in the background", NotificationManager.IMPORTANCE_LOW);
        work.setDescription("Shows what the app is doing while you use other apps");
        work.setShowBadge(false);
        nm.createNotificationChannel(work);
        NotificationChannel done = new NotificationChannel(DONE_CHANNEL, "Finished jobs", NotificationManager.IMPORTANCE_DEFAULT);
        done.setDescription("Tells you when a pack is saved, songs are added, or something went wrong");
        nm.createNotificationChannel(done);
    }

    // Tapping a notification brings the app back as it was.
    static PendingIntent openApp(Context c) {
        Intent i = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (i == null) i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static android.app.Notification working(Context c) {
        channels(c);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, WORK_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_mixtape)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openApp(c));
        if (max > 0) b.setProgress(max, Math.min(progress, max), false);
        else b.setProgress(0, 0, true);
        return b.build();
    }

    static void update(Context c) {
        if (!WorkService.running) return;
        try {
            NotificationManagerCompat.from(c).notify(WORK_ID, working(c));
        } catch (SecurityException e) {
            // notifications are turned off for the app: the work still goes on
        }
    }

    static void finished(Context c, String t, String body, boolean problem) {
        channels(c);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, DONE_CHANNEL)
            .setSmallIcon(problem ? android.R.drawable.stat_notify_error : R.drawable.ic_stat_mixtape)
            .setContentTitle(t)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(problem ? NotificationCompat.CATEGORY_ERROR : NotificationCompat.CATEGORY_STATUS)
            .setContentIntent(openApp(c));
        try {
            NotificationManagerCompat.from(c).notify(nextDoneId++, b.build());
        } catch (SecurityException e) {
            // notifications are turned off for the app
        }
    }
}
