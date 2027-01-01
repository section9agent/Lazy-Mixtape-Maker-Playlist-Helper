package app.lazymixtapemaker.playlisthelper;

import android.os.Bundle;
import android.os.SystemClock;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    // When the web view's own process dies (out of memory, or a crash inside it), Android closes the whole app unless
    // the app says it dealt with it, and after a few of those it offers to uninstall the web view's updates. So the
    // app deals with it: the dead web view is let go and the screen starts again, and the page puts back the mix
    // (auto save) and where you were. If it keeps dying straight away, it stops trying rather than loop.
    private static long lastGone = 0;
    private static int goneInARow = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackgroundWorkPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    long now = SystemClock.elapsedRealtime();
                    goneInARow = (now - lastGone < 60000) ? goneInARow + 1 : 1;
                    lastGone = now;
                    runOnUiThread(() -> {
                        try {
                            ViewGroup parent = (ViewGroup) view.getParent();
                            if (parent != null) parent.removeView(view);
                            view.destroy();
                        } catch (Exception e) {
                            // gone already
                        }
                        if (goneInARow <= 3) recreate();
                        else finish();
                    });
                    return true;
                }
            });
        }
    }
}
