package com.driveverse.game;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

/**
 * Driveverse runs full screen: the status and navigation bars stay hidden and
 * come back for a moment with a swipe from the edge, the screen stays on while
 * the game is in front, and the phone's font size does not resize the game
 * (it has its own Larger text setting).
 *
 * The game fills the whole screen, under a camera cutout too; the page is
 * told how much room the cutout takes (--safe-area-inset-* in CSS px) and
 * keeps its buttons clear of it. Nothing pads the view, on any WebView.
 */
public class MainActivity extends BridgeActivity {

    /** The cutout's (and any shown bar's) room on each side, in screen pixels. */
    private Insets safe = Insets.NONE;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (getBridge() != null) {
            WebView webView = getBridge().getWebView();
            if (webView != null) webView.getSettings().setTextZoom(100);
        }
        hideSystemBars();
        ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (v, insets) -> {
            safe = insets.getInsets(WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.systemBars());
            sendSafeArea();
            // Passed on untouched: newer WebViews also read them for env(safe-area-inset-*).
            return insets;
        });
        if (getBridge() != null) {
            getBridge().addWebViewListener(
                new WebViewListener() {
                    @Override
                    public void onPageLoaded(WebView webView) {
                        sendSafeArea();
                    }
                }
            );
        }
    }

    /** Hands the page the safe room, in CSS pixels. */
    private void sendSafeArea() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        float d = getResources().getDisplayMetrics().density;
        String js = String.format(
            Locale.US,
            "(function(){var s=document.documentElement&&document.documentElement.style;if(!s)return;" +
            "s.setProperty('--safe-area-inset-top','%.1fpx');s.setProperty('--safe-area-inset-right','%.1fpx');" +
            "s.setProperty('--safe-area-inset-bottom','%.1fpx');s.setProperty('--safe-area-inset-left','%.1fpx');})()",
            safe.top / d,
            safe.right / d,
            safe.bottom / d,
            safe.left / d
        );
        WebView webView = getBridge().getWebView();
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    @Override
    public void onResume() {
        super.onResume();
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
    }
}
