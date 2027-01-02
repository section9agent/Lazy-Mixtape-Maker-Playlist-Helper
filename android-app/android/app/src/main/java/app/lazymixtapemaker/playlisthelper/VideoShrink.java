package app.lazymixtapemaker.playlisthelper;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.OptIn;
import androidx.media3.common.Effect;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// "Make smaller" on the phone (0.9.2): a re-encoded copy of a video, made by Android's own (hardware) video encoder
// through Google's Media3 Transformer. H.265 unless asked for H.264 (or the phone has no H.265 encoder, when
// Transformer falls back). The sound is carried over as it is where it can be, so it stays in step with the
// picture; a clip's copy has none (the mix plays clips silently). The copy is written under "<out>.part" and
// renamed when it's whole, so a copy cut short never passes for a finished one. It runs on the app's main thread
// (which Transformer needs) and goes on if the page is closed and started again; the page asks how it went.
@OptIn(markerClass = UnstableApi.class)
final class VideoShrink {
    private VideoShrink() {}

    interface Done {
        void progress(int pct);

        void ok(File out, long size, String encoder, int width, int height);

        void fail(String code, String message);
    }

    static volatile boolean running = false;
    static volatile String outPath = "";
    static volatile String lastResult = "";   // "OK\t<size>\t<encoder>\t<w>\t<h>" or "ERR\t<message>", for a page that was restarted
    private static Transformer current = null;
    private static Done currentDone = null;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    // The bitrate to ask the encoder for: enough for the picture size (about what phones record at for H.265, a bit
    // more for H.264), and never more than 60% of what the original uses, so the copy comes out smaller.
    static int bitrateFor(int w, int h, float fps, long sourceVideoBps, boolean h265) {
        double pixelsPerSecond = (double) w * h * (fps > 1 ? Math.min(fps, 60f) : 30f);
        double bpp = h265 ? 0.085 : 0.13;
        double want = pixelsPerSecond * bpp;
        if (sourceVideoBps > 0) want = Math.min(want, sourceVideoBps * 0.6);
        return (int) Math.max(500_000, Math.min(want, 40_000_000));
    }

    static void start(Context ctx, Uri in, File out, boolean h265, int maxSide, boolean removeAudio, long inSize, Done done) {
        int w = 0, h = 0, rot = 0;
        long durMs = 0, bitrate = 0;
        float fps = 30f;
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(ctx, in);
            w = parse(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            h = parse(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            rot = parse(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
            durMs = parse(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            bitrate = parse(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE));
            String f = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE);
            if (f != null) fps = Float.parseFloat(f);
        } catch (Exception e) {
            // the encoder still tries; Transformer says if it can't read the video
        } finally {
            try {
                r.release();
            } catch (Exception e) {
                // released already
            }
        }
        if (rot % 180 != 0) {
            int t = w;
            w = h;
            h = t;
        }
        if (bitrate <= 0 && durMs > 0 && inSize > 0) bitrate = inSize * 8000L / durMs;
        long videoBps = bitrate > 0 ? Math.max(bitrate - (removeAudio ? 0 : 192_000), bitrate / 2) : 0;
        int shortSide = Math.min(w, h);
        int targetShort = maxSide > 0 && shortSide > maxSide ? maxSide : shortSide;
        double scale = shortSide > 0 ? (double) targetShort / shortSide : 1;
        int tw = (int) Math.round(w * scale);
        int th = (int) Math.round(h * scale);
        final int bps = bitrateFor(Math.max(tw, 2), Math.max(th, 2), fps, videoBps, h265);
        // already at about the rate a re-encode would use (say it was made smaller before): re-encoding would
        // barely shrink it and would blur the picture, so the original stays
        if (videoBps > 0 && videoBps <= bitrateFor(Math.max(tw, 2), Math.max(th, 2), fps, 0, h265) * 1.15 && targetShort >= shortSide) {
            running = false;
            lastResult = "SMALL";
            done.fail("SMALL", "The video is already about as small as a re-encode would make it");
            return;
        }
        final File part = new File(out.getPath() + ".part");
        part.delete();
        final boolean resize = targetShort > 0 && targetShort < shortSide;
        final int outHeight = Math.max(2, th - (th % 2));   // (the picture's height as it's shown, kept even)
        running = true;
        outPath = out.getPath();
        lastResult = "";
        currentDone = done;
        MAIN.post(() -> {
            try {
                DefaultEncoderFactory enc = new DefaultEncoderFactory.Builder(ctx)
                    .setRequestedVideoEncoderSettings(new VideoEncoderSettings.Builder().setBitrate(bps).build())
                    .setEnableFallback(true)
                    .build();
                Transformer t = new Transformer.Builder(ctx)
                    .setVideoMimeType(h265 ? MimeTypes.VIDEO_H265 : MimeTypes.VIDEO_H264)
                    .setEncoderFactory(enc)
                    .addListener(new Transformer.Listener() {
                        @Override
                        public void onCompleted(Composition composition, ExportResult result) {
                            finish(part, out, result, null);
                        }

                        @Override
                        public void onError(Composition composition, ExportResult result, ExportException e) {
                            finish(part, out, result, e);
                        }
                    })
                    .build();
                List<Effect> video = new ArrayList<>();
                if (resize) video.add(Presentation.createForHeight(outHeight));
                EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(in))
                    .setRemoveAudio(removeAudio)
                    .setEffects(new Effects(Collections.emptyList(), video))
                    .build();
                current = t;
                t.start(item, part.getPath());
                poll();
            } catch (Exception e) {
                end("ERR\t" + e.getMessage());
                part.delete();
                done.fail("FAILED", "The phone's video encoder couldn't start: " + e.getMessage());
            }
        });
    }

    private static void poll() {
        MAIN.postDelayed(() -> {
            Transformer t = current;
            if (t == null) return;
            ProgressHolder p = new ProgressHolder();
            if (t.getProgress(p) == Transformer.PROGRESS_STATE_AVAILABLE && currentDone != null) currentDone.progress(p.progress);
            poll();
        }, 500);
    }

    private static void finish(File part, File out, ExportResult result, ExportException e) {
        Done done = currentDone;
        current = null;
        if (e != null) {
            part.delete();
            String why = e.getMessage() == null ? e.getErrorCodeName() : e.getMessage();
            end("ERR\t" + why);
            if (done != null) done.fail("FAILED", "The phone couldn't re-encode the video (" + e.getErrorCodeName() + "): " + why);
            return;
        }
        out.delete();
        if (!part.renameTo(out)) {
            part.delete();
            end("ERR\tCouldn't finish the copy");
            if (done != null) done.fail("FAILED", "Couldn't finish the smaller copy");
            return;
        }
        String encoder = result.videoEncoderName == null ? "" : result.videoEncoderName;
        end("OK\t" + out.length() + "\t" + encoder + "\t" + result.width + "\t" + result.height);
        if (done != null) done.ok(out, out.length(), encoder, result.width, result.height);
    }

    private static void end(String result) {
        lastResult = result;
        running = false;
        currentDone = null;
    }

    // Stops it: the half-made copy is deleted, the original was never touched.
    static void stop() {
        MAIN.post(() -> {
            Transformer t = current;
            Done done = currentDone;
            current = null;
            if (t != null) t.cancel();
            new File(outPath + ".part").delete();
            end("ERR\tStopped");
            if (done != null) done.fail("STOPPED", "Stopped before the smaller copy was finished");
        });
    }

    private static int parse(String s) {
        try {
            return s == null ? 0 : (int) Long.parseLong(s.trim());
        } catch (Exception e) {
            return 0;
        }
    }
}
