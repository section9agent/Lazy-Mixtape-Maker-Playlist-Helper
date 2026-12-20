package app.lazymixtapemaker.playlisthelper;

import android.Manifest;
import android.os.Build;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

// Lets the web part of the app say "I'm busy" (keep running in the background, with a progress notification),
// "I'm done" (a finished notification) and ask once for permission to show notifications (Android 13 and later).
@CapacitorPlugin(name = "BackgroundWork", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class BackgroundWorkPlugin extends Plugin {

    private void keepPageAwake(boolean on) {
        WebView w = getBridge().getWebView();
        if (w == null || Build.VERSION.SDK_INT < 26) return;
        // While a job runs, the page keeps its full priority even when it's off screen.
        w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, !on);
    }

    @PluginMethod
    public void start(PluginCall call) {
        WorkNotes.title = call.getString("title", "Working");
        WorkNotes.text = call.getString("text", "");
        WorkNotes.progress = 0;
        WorkNotes.max = 0;
        try {
            if (WorkService.running) WorkNotes.update(getContext());
            else WorkService.begin(getContext());
            getActivity().runOnUiThread(() -> keepPageAwake(true));
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't keep working in the background: " + e.getMessage());
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        if (call.hasOption("title")) WorkNotes.title = call.getString("title", WorkNotes.title);
        if (call.hasOption("text")) WorkNotes.text = call.getString("text", WorkNotes.text);
        WorkNotes.progress = call.getInt("progress", 0);
        WorkNotes.max = call.getInt("max", 0);
        WorkNotes.update(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        WorkService.end(getContext());
        getActivity().runOnUiThread(() -> keepPageAwake(false));
        call.resolve();
    }

    @PluginMethod
    public void finished(PluginCall call) {
        WorkNotes.finished(getContext(), call.getString("title", "Done"), call.getString("text", ""), Boolean.TRUE.equals(call.getBoolean("problem", false)));
        call.resolve();
    }

    private boolean needsAsking() {
        return Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED;
    }

    @PluginMethod
    public void checkNotify(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", !needsAsking());
        call.resolve(r);
    }

    @PluginMethod
    public void askNotify(PluginCall call) {
        if (!needsAsking()) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("notifications", call, "askedNotify");
    }

    @PermissionCallback
    private void askedNotify(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", !needsAsking());
        call.resolve(r);
    }
}
