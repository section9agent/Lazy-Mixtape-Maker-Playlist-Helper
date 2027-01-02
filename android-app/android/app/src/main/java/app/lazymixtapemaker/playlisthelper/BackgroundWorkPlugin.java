package app.lazymixtapemaker.playlisthelper;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.WebView;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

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
        WorkNotes.title = call.getString("title", WorkNotes.title);
        WorkNotes.text = call.getString("text", WorkNotes.text);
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

    // ---------- the file work of song packs (see PackFiles) ----------
    // One job at a time, on its own thread, so it keeps going whatever the web page is doing.
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private volatile boolean stopFiles = false;

    // The same folders the Filesystem plugin uses for these names.
    private File dirOf(String name) {
        Context c = getContext();
        if ("DOCUMENTS".equals(name)) return Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
        if ("CACHE".equals(name)) return c.getCacheDir();
        return c.getFilesDir();   // DATA
    }

    private File fileOf(String dir, String path) throws IOException {
        if (path == null || path.isEmpty() || path.contains("..")) throw new IOException("Not a usable file name");
        return new File(dirOf(dir), path);
    }

    // Progress for the page (when it's listening) and for the notification (always), not too often.
    private PackFiles.Progress progress(String job, String note) {
        final long[] lastPage = {0};
        final long[] lastNote = {0};
        return (done, total) -> {
            long now = System.currentTimeMillis();
            if (now - lastPage[0] > 400 || done >= total) {
                lastPage[0] = now;
                JSObject e = new JSObject();
                e.put("job", job);
                e.put("done", done);
                e.put("total", total);
                notifyListeners("fileProgress", e);
            }
            if (note != null && (now - lastNote[0] > 1500 || done >= total)) {
                lastNote[0] = now;
                WorkNotes.progress = (int) (total > 0 ? done * 1000 / total : 0);
                WorkNotes.max = 1000;
                WorkNotes.text = note + ": " + mb(done) + " of " + mb(total) + " MB";
                WorkNotes.update(getContext());
            }
            return !stopFiles;
        };
    }

    private static String mb(long n) {
        double v = n / 1048576.0;
        return v < 10 ? String.format(java.util.Locale.US, "%.1f", v) : String.format(java.util.Locale.US, "%,d", Math.round(v));
    }

    private void failed(PluginCall call, Exception e) {
        String m = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        if (e instanceof PackFiles.Stopped) call.reject(m, "STOPPED");
        else if (m.startsWith("NOSPACE:")) call.reject(m.substring(8), "NOSPACE");
        else if (m.contains("ENOSPC") || m.toLowerCase(java.util.Locale.US).contains("no space")) call.reject("The phone is out of space", "NOSPACE");
        else if (m.startsWith("READ:")) {
            // READ:<entry name>:<why>
            int at = m.indexOf(':', 5);
            JSObject d = new JSObject();
            d.put("entry", at > 0 ? m.substring(5, at) : "");
            call.reject(at > 0 ? m.substring(at + 1) : m, "READ", d);
        } else call.reject(m, "FAILED");
    }

    @PluginMethod
    public void stopFiles(PluginCall call) {
        stopFiles = true;
        call.resolve();
    }

    // Writes a song pack: entries [{ name, directory, path, offset, length }] in that order, to out ({ directory,
    // path }) as "<path>.saving", then puts it in place of the old pack in one step. Nothing replaces a good pack
    // until the new one is whole.
    @PluginMethod
    public void writePack(PluginCall call) {
        stopFiles = false;
        files.execute(() -> {
            File saving = null;
            try {
                JSObject out = call.getObject("out");
                JSArray list = call.getArray("entries");
                List<PackFiles.Entry> entries = new ArrayList<>();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject e = list.getJSONObject(i);
                    JSONArray segs = e.optJSONArray("segments");
                    if (segs != null) {
                        // a file that lies in pieces (in the parts of a pack saved earlier), read one piece after another
                        List<PackFiles.Seg> parts = new ArrayList<>();
                        for (int j = 0; j < segs.length(); j++) {
                            JSONObject g = segs.getJSONObject(j);
                            parts.add(new PackFiles.Seg(fileOf(g.getString("directory"), g.getString("path")), g.getLong("offset"), g.getLong("length")));
                        }
                        entries.add(new PackFiles.Entry(e.getString("name"), parts));
                    } else {
                        File f = fileOf(e.getString("directory"), e.getString("path"));
                        entries.add(new PackFiles.Entry(e.getString("name"), f, e.getLong("offset"), e.getLong("length")));
                    }
                }
                File target = fileOf(out.getString("directory"), out.getString("path"));
                saving = new File(target.getPath() + ".saving");
                // enough room for it (and the parts after it) before a byte is written
                long need = call.getData().optLong("need", call.getData().optLong("size", -1L));
                File folder = target.getParentFile();
                if (folder != null && !folder.isDirectory()) folder.mkdirs();
                long free = folder != null ? folder.getUsableSpace() : 0;
                if (need > 0 && free > 0 && free < need + 16L * 1024 * 1024) {
                    throw new IOException("NOSPACE:needs " + need + " bytes, " + free + " free");
                }
                long size = PackFiles.writeZip(saving, entries, call.getData().optInt("time", 0), call.getData().optInt("date", 0x21), progress("pack", call.getString("note")));
                long expect = call.getData().optLong("size", -1L);
                if (expect >= 0 && size != expect) throw new IOException("The pack came out a different size than planned (" + size + " instead of " + expect + ")");
                if (call.getData().optBoolean("stage", false)) {
                    // one part of a pack in parts: it stays "<path>.saving" until commitParts puts every part in place
                    JSObject r = new JSObject();
                    r.put("size", size);
                    r.put("uri", Uri.fromFile(target).toString());
                    saving = null;
                    call.resolve(r);
                    return;
                }
                PackFiles.replace(saving, target);
                JSObject r = new JSObject();
                r.put("size", size);
                r.put("uri", Uri.fromFile(target).toString());
                call.resolve(r);
            } catch (Exception e) {
                if (saving != null) saving.delete();
                failed(call, e);
            }
        });
    }

    // Puts the parts of a pack, each written as "<path>.saving" by writePack with stage, in place of the old ones:
    // { directory, paths: [...] }. Cut short, it's finished on the next start (tidyPacks).
    @PluginMethod
    public void commitParts(PluginCall call) {
        files.execute(() -> {
            try {
                String dir = call.getString("directory", "DOCUMENTS");
                JSArray paths = call.getArray("paths");
                List<File[]> moves = new ArrayList<>();
                for (int i = 0; i < paths.length(); i++) {
                    File target = fileOf(dir, paths.getString(i));
                    File fresh = new File(target.getPath() + ".saving");
                    if (!fresh.isFile()) throw new IOException("Part " + (i + 1) + " of the pack wasn't written");
                    moves.add(new File[] {fresh, target});
                }
                File first = fileOf(dir, paths.getString(0));
                PackFiles.commitAll(new File(first.getPath() + ".commit"), moves);
                call.resolve();
            } catch (Exception e) {
                failed(call, e);
            }
        });
    }

    // "Make smaller": a re-encoded copy of a video ({ uri } or { directory, path }, size, out { directory, path },
    // codec "h265"/"h264", maxSide, removeAudio, note). Answers { uri, size, encoder, width, height }.
    @PluginMethod
    public void shrinkVideo(PluginCall call) {
        try {
            if (VideoShrink.running) throw new IOException("Another video is being made smaller. Wait for it to finish.");
            Uri in = call.getData().has("uri") ? Uri.parse(call.getString("uri")) : Uri.fromFile(fileOf(call.getString("directory"), call.getString("path")));
            JSObject out = call.getObject("out");
            File to = fileOf(out.getString("directory"), out.getString("path"));
            File folder = to.getParentFile();
            if (folder != null && !folder.isDirectory()) folder.mkdirs();
            long size = call.getData().optLong("size", 0L);
            long free = folder != null ? folder.getUsableSpace() : 0;
            if (size > 0 && free > 0 && free < size + 64L * 1024 * 1024) throw new IOException("NOSPACE:needs " + size + " bytes, " + free + " free");
            String note = call.getString("note");
            VideoShrink.start(getContext().getApplicationContext(), in, to, !"h264".equals(call.getString("codec")), call.getData().optInt("maxSide", 1080),
                call.getData().optBoolean("removeAudio", false), size, new VideoShrink.Done() {
                    long last = 0;

                    @Override
                    public void progress(int pct) {
                        JSObject e = new JSObject();
                        e.put("job", "shrink");
                        e.put("done", pct);
                        e.put("total", 100);
                        notifyListeners("fileProgress", e);
                        long now = System.currentTimeMillis();
                        if (note != null && now - last > 1500) {
                            last = now;
                            WorkNotes.progress = pct * 10;
                            WorkNotes.max = 1000;
                            WorkNotes.text = note + ": " + pct + "%";
                            WorkNotes.update(getContext());
                        }
                    }

                    @Override
                    public void ok(File f, long n, String encoder, int width, int height) {
                        JSObject r = new JSObject();
                        r.put("uri", Uri.fromFile(f).toString());
                        r.put("size", n);
                        r.put("encoder", encoder);
                        r.put("width", width);
                        r.put("height", height);
                        call.resolve(r);
                    }

                    @Override
                    public void fail(String code, String message) {
                        call.reject(message, code);
                    }
                });
        } catch (Exception e) {
            failed(call, e);
        }
    }

    @PluginMethod
    public void stopShrink(PluginCall call) {
        VideoShrink.stop();
        call.resolve();
    }

    // How the last "Make smaller" went (for a page that was started again while it ran): { running, out, result }.
    @PluginMethod
    public void shrinkStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("running", VideoShrink.running);
        r.put("out", VideoShrink.outPath);
        r.put("result", VideoShrink.lastResult);
        call.resolve(r);
    }

    // Copies ranges of files, one after another, into one file: items [{ uri } or { directory, path }, with offset
    // and length], out { directory, path }. For a song or video that sits in pieces in a pack's parts. Answers { uri }.
    @PluginMethod
    public void joinParts(PluginCall call) {
        stopFiles = false;
        files.execute(() -> {
            try {
                JSArray list = call.getArray("items");
                JSObject out = call.getObject("out");
                ContentResolver cr = getContext().getContentResolver();
                List<PackFiles.InputStreamSource> from = new ArrayList<>();
                long total = 0;
                for (int i = 0; i < list.length(); i++) {
                    JSONObject it = list.getJSONObject(i);
                    final long off = it.getLong("offset");
                    final long len = it.getLong("length");
                    total += len;
                    if (it.has("uri")) {
                        final Uri uri = Uri.parse(it.getString("uri"));
                        from.add(new PackFiles.InputStreamSource() {
                            public java.io.InputStream open() throws IOException {
                                ParcelFileDescriptor pfd = cr.openFileDescriptor(uri, "r");
                                if (pfd == null) throw new IOException("The phone wouldn't open the file");
                                FileInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(pfd);
                                try {
                                    in.getChannel().position(off);
                                } catch (Exception seekFailed) {
                                    PackFiles.skipFully(in, off);
                                }
                                return in;
                            }
                            public long length() {
                                return len;
                            }
                        });
                    } else {
                        from.add(PackFiles.fileRange(fileOf(it.getString("directory"), it.getString("path")), off, len));
                    }
                }
                File to = fileOf(out.getString("directory"), out.getString("path"));
                long[] done = {0};
                PackFiles.join(from, to, progress("copy", call.getString("note")), done, total);
                JSObject r = new JSObject();
                r.put("uri", Uri.fromFile(to).toString());
                call.resolve(r);
            } catch (Exception e) {
                failed(call, e);
            }
        });
    }

    // Copies parts of a file the phone picked (a content:// address) into the app's own files, as separate files:
    // items [{ offset, length, directory, path }]. Answers { uris } in the same order.
    @PluginMethod
    public void copyParts(PluginCall call) {
        stopFiles = false;
        files.execute(() -> {
            try {
                Uri uri = Uri.parse(call.getString("uri"));
                JSArray list = call.getArray("items");
                long total = 0;
                for (int i = 0; i < list.length(); i++) total += list.getJSONObject(i).getLong("length");
                long[] done = {0};
                PackFiles.Progress p = progress("copy", call.getString("note"));
                JSArray uris = new JSArray();
                ContentResolver cr = getContext().getContentResolver();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject it = list.getJSONObject(i);
                    File to = fileOf(it.getString("directory"), it.getString("path"));
                    long off = it.getLong("offset");
                    long len = it.getLong("length");
                    try (ParcelFileDescriptor pfd = cr.openFileDescriptor(uri, "r")) {
                        if (pfd == null) throw new IOException("The phone wouldn't open the file");
                        try (FileInputStream in = new FileInputStream(pfd.getFileDescriptor())) {
                            try {
                                in.getChannel().position(off);
                            } catch (Exception seekFailed) {
                                PackFiles.skipFully(in, off);
                            }
                            PackFiles.copy(in, to, len, p, done, total);
                        }
                    }
                    uris.put(Uri.fromFile(to).toString());
                }
                JSObject r = new JSObject();
                r.put("uris", uris);
                call.resolve(r);
            } catch (Exception e) {
                failed(call, e);
            }
        });
    }

    // A few bytes of a picked file, as base64 (to read a pack's table of contents).
    @PluginMethod
    public void readPart(PluginCall call) {
        files.execute(() -> {
            try {
                Uri uri = Uri.parse(call.getString("uri"));
                long off = call.getData().optLong("offset", 0L);
                int len = call.getData().optInt("length", 0);
                if (len < 0 || len > 64 * 1024 * 1024) throw new IOException("Too much to read at once");
                byte[] b = new byte[len];
                int got = 0;
                try (ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(uri, "r")) {
                    if (pfd == null) throw new IOException("The phone wouldn't open the file");
                    try (FileInputStream in = new FileInputStream(pfd.getFileDescriptor())) {
                        try {
                            in.getChannel().position(off);
                        } catch (Exception seekFailed) {
                            PackFiles.skipFully(in, off);
                        }
                        while (got < len) {
                            int n = in.read(b, got, len - got);
                            if (n < 0) break;
                            got += n;
                        }
                    }
                }
                JSObject r = new JSObject();
                r.put("data", Base64.encodeToString(b, 0, got, Base64.NO_WRAP));
                call.resolve(r);
            } catch (Exception e) {
                failed(call, e);
            }
        });
    }

    // Is each of these files there, at least this big? files [{ directory, path, size }] -> { bad: [index] }
    @PluginMethod
    public void checkFiles(PluginCall call) {
        files.execute(() -> {
            try {
                JSArray list = call.getArray("files");
                JSArray bad = new JSArray();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject f = list.getJSONObject(i);
                    try {
                        File x = fileOf(f.getString("directory"), f.getString("path"));
                        if (!x.isFile() || !x.canRead() || x.length() < f.getLong("size")) bad.put(i);
                    } catch (Exception e) {
                        bad.put(i);
                    }
                }
                JSObject r = new JSObject();
                r.put("bad", bad);
                call.resolve(r);
            } catch (Exception e) {
                failed(call, e);
            }
        });
    }

    // After a save was cut short: a pack moved aside but not replaced goes back; half-written ones go.
    @PluginMethod
    public void tidyPacks(PluginCall call) {
        files.execute(() -> {
            int n = 0;
            try {
                File dir = fileOf(call.getString("directory", "DOCUMENTS"), call.getString("path", "LMM Playlist Helper"));
                File[] all = dir.listFiles();
                // first, parts of a pack that were being put in place when the app was closed: finished now
                if (all != null) {
                    for (File f : all) {
                        if (f.getName().endsWith(".commit")) {
                            try {
                                PackFiles.rollForward(f);
                                n++;
                            } catch (Exception e) {
                                // left for next time
                            }
                        }
                    }
                    all = dir.listFiles();
                }
                if (all != null) {
                    for (File f : all) {
                        String name = f.getName();
                        if (name.endsWith(".old")) {
                            File target = new File(dir, name.substring(0, name.length() - 4));
                            if (!target.exists() ? f.renameTo(target) : f.delete()) n++;
                        } else if (name.endsWith(".saving") || name.endsWith(".part") || name.endsWith(".commit.tmp")) {
                            if (f.delete()) n++;
                        }
                    }
                }
            } catch (Exception e) {
                // nothing to tidy
            }
            JSObject r = new JSObject();
            r.put("tidied", n);
            call.resolve(r);
        });
    }

    // Android's own file picker. Answers { uri, name, size, type } for the first file and { files: [...] } for all
    // of them, or { cancelled: true }. Options: multiple (several files), types (MIME types, like "audio/*").
    // Picked this way, the files reach the app even if Android closes it while the picker is open: Capacitor hands
    // the answer to the app when it starts again (the "appRestoredResult" event), with the options it was asked with.
    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        if (call.getBoolean("multiple", false)) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            JSArray types = call.getArray("types");
            if (types != null && types.length() > 0) {
                List<String> list = types.toList();
                if (!list.contains("*/*")) i.putExtra(Intent.EXTRA_MIME_TYPES, list.toArray(new String[0]));
            }
        } catch (Exception e) {
            // any file, then
        }
        startActivityForResult(call, i, "pickedFile");
    }

    @ActivityCallback
    private void pickedFile(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        Intent data = result.getData();
        List<Uri> uris = new ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                for (int k = 0; k < data.getClipData().getItemCount(); k++) {
                    Uri u = data.getClipData().getItemAt(k).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (data.getData() != null) uris.add(data.getData());
        }
        if (uris.isEmpty()) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        JSArray files = new JSArray();
        for (Uri u : uris) files.put(describePicked(u));
        JSObject first = describePicked(uris.get(0));
        r.put("uri", first.getString("uri"));
        r.put("name", first.getString("name"));
        r.put("size", first.optLong("size", -1));
        r.put("type", first.getString("type"));
        r.put("files", files);
        // what the pick was for, so the app can finish it if Android closed it meanwhile
        r.put("purpose", call.getString("purpose", ""));
        JSObject ctx = call.getObject("ctx");
        if (ctx != null) r.put("ctx", ctx);
        call.resolve(r);
    }

    private JSObject describePicked(Uri uri) {
        JSObject r = new JSObject();
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception e) {
            // only for this run, then
        }
        String name = "";
        long size = -1;
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int s = c.getColumnIndex(OpenableColumns.SIZE);
                if (n >= 0) name = c.getString(n);
                if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
            }
        } catch (Exception e) {
            // no details
        }
        if (size < 0) {
            try (ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(uri, "r")) {
                if (pfd != null) size = pfd.getStatSize();
            } catch (Exception e) {
                // still unknown
            }
        }
        r.put("uri", uri.toString());
        r.put("name", name == null ? "" : name);
        r.put("size", size);
        String type = getContext().getContentResolver().getType(uri);
        r.put("type", type == null ? "" : type);
        return r;
    }
}
