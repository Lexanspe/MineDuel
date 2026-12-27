package com.mineduel.app;

import android.app.ActivityManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int DEFAULT_BG_COLOR = Color.parseColor("#262522");
    private static final String THEME_PREFS_NAME = "mineduel_theme";
    private static final String KEY_BG_COLOR = "bg_color";
    private static final String KEY_NAV_COLOR = "nav_color";
    private static final String KEY_IS_LIGHT = "is_light";

    private int currentBgColor = DEFAULT_BG_COLOR;
    private int currentNavColor = DEFAULT_BG_COLOR;
    private boolean currentIsLight = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        loadSavedThemeColors();
        configureSystemBarsAndEdgeToEdge();
        configureBackNavigation();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applySystemBarIconContrast(getWindow(), currentIsLight);
        }
    }

    private void loadSavedThemeColors() {
        SharedPreferences prefs = getSharedPreferences(THEME_PREFS_NAME, MODE_PRIVATE);
        currentBgColor = prefs.getInt(KEY_BG_COLOR, DEFAULT_BG_COLOR);
        currentNavColor = prefs.getInt(KEY_NAV_COLOR, DEFAULT_BG_COLOR);
        currentIsLight = prefs.getBoolean(KEY_IS_LIGHT, false);
    }

    private void configureSystemBarsAndEdgeToEdge() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            webView.addJavascriptInterface(new ThemeBridge(), "MineDuelAndroid");
            ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

                ViewGroup.LayoutParams params = view.getLayoutParams();
                if (params instanceof ViewGroup.MarginLayoutParams mlp) {
                    mlp.leftMargin = bars.left;
                    mlp.topMargin = bars.top;
                    mlp.rightMargin = bars.right;
                    mlp.bottomMargin = Math.max(bars.bottom, ime.bottom);
                    view.setLayoutParams(mlp);
                }
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(webView);
        }

        applyThemeColors(currentBgColor, currentNavColor, currentIsLight);
    }

    private void applyThemeColors(int bgColor, int navColor, boolean isLight) {
        currentBgColor = bgColor;
        currentNavColor = navColor;
        currentIsLight = isLight;

        Window window = getWindow();
        window.getDecorView().setBackgroundColor(bgColor);
        setLegacySystemBarColors(window, bgColor, navColor);
        applySystemBarIconContrast(window, isLight);
        applyTaskDescription(bgColor);

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.setBackgroundColor(bgColor);
            if (webView.getParent() instanceof View parentView) {
                parentView.setBackgroundColor(bgColor);
            }
        }
    }

    private void applyTaskDescription(int bgColor) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setTaskDescription(new ActivityManager.TaskDescription.Builder().setPrimaryColor(bgColor).build());
        } else {
            setTaskDescriptionDeprecated(bgColor);
        }
    }

    @SuppressWarnings("deprecation")
    private void setTaskDescriptionDeprecated(int bgColor) {
        setTaskDescription(new ActivityManager.TaskDescription(null, null, bgColor));
    }

    @SuppressWarnings("deprecation")
    private void setLegacySystemBarColors(Window window, int statusColor, int navColor) {
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(statusColor);
        window.setNavigationBarColor(navColor);
    }

    private void applySystemBarIconContrast(Window window, boolean isLight) {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(isLight);
        controller.setAppearanceLightNavigationBars(isLight);
    }

    private static int parseHexColor(String hex, int fallback) {
        if (hex == null || !hex.matches("^#[0-9a-fA-F]{6}$")) {
            return fallback;
        }
        try {
            return Color.parseColor(hex);
        } catch (IllegalArgumentException ignored) {
            return fallback;
        }
    }

    @SuppressWarnings("deprecation")
    private int getInstalledVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return (int) info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (PackageManager.NameNotFoundException ignored) {
            return 1;
        }
    }

    private String getInstalledVersionName() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionName != null && !info.versionName.isEmpty() ? info.versionName : "1.0";
        } catch (PackageManager.NameNotFoundException ignored) {
            return "1.0";
        }
    }

    private final class ThemeBridge {
        @JavascriptInterface
        public void setSystemBarsColor(String bgHex, String navHex, boolean isLight) {
            int parsedBg = parseHexColor(bgHex, DEFAULT_BG_COLOR);
            int parsedNav = parseHexColor(navHex, parsedBg);
            SharedPreferences prefs = getSharedPreferences(THEME_PREFS_NAME, MODE_PRIVATE);
            prefs.edit()
                .putInt(KEY_BG_COLOR, parsedBg)
                .putInt(KEY_NAV_COLOR, parsedNav)
                .putBoolean(KEY_IS_LIGHT, isLight)
                .apply();
            runOnUiThread(() -> applyThemeColors(parsedBg, parsedNav, isLight));
        }

        @JavascriptInterface
        public int getAppVersionCode() {
            return getInstalledVersionCode();
        }

        @JavascriptInterface
        public String getAppVersionName() {
            return getInstalledVersionName();
        }

        @JavascriptInterface
        public boolean openExternalUrl(String rawUrl) {
            if (rawUrl == null || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
                return false;
            }
            final Uri uri = Uri.parse(rawUrl);
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (ActivityNotFoundException ignored) {
                    // No external browser available to handle URL.
                }
            });
            return true;
        }
    }

    private void configureBackNavigation() {
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                    if (webView != null && webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    setEnabled(false);
                    try {
                        getOnBackPressedDispatcher().onBackPressed();
                    } finally {
                        setEnabled(true);
                    }
                }
            }
        );
    }
}
