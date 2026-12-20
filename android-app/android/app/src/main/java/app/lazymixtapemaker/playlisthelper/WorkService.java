package app.lazymixtapemaker.playlisthelper;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.ServiceCompat;

// Runs while the app is busy with a job (adding songs, saving or opening a pack, reading a playlist), so Android
// keeps the app going when you switch apps or the screen goes off. It holds the processor awake for the job only.
public class WorkService extends Service {
    static volatile boolean running = false;
    private PowerManager.WakeLock lock;

    static void begin(Context c) {
        Intent i = new Intent(c, WorkService.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    static void end(Context c) {
        c.stopService(new Intent(c, WorkService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        ServiceCompat.startForeground(this, WorkNotes.WORK_ID, WorkNotes.working(this), type);
        running = true;
        if (lock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LMMPlaylistHelper:work");
                lock.setReferenceCounted(false);
                lock.acquire(3 * 60 * 60 * 1000L);   // a safety limit; the job lets go of it as soon as it ends
            }
        }
        return START_NOT_STICKY;
    }

    // Android 15 and later give this kind of work about 6 hours a day.
    @Override
    public void onTimeout(int startId, int fgsType) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (lock != null && lock.isHeld()) lock.release();
        lock = null;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
