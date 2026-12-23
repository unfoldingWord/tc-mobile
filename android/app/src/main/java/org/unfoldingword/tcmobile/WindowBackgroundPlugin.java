package org.unfoldingword.tcmobile;

import android.app.Activity;
import android.util.TypedValue;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Paints the window behind the web view in the app's floor colour, so the
 * status-bar and navigation-bar areas follow the app's theme rather than the
 * phone's day/night setting (#2015).
 *
 * Capacitor's core SystemBars plugin pads the web view clear of the bars on
 * WebViews older than 140, and on every setStyle it paints the window's root
 * view with the activity theme's android:windowBackground. AppTheme.NoActionBar
 * is a DayNight theme, so that colour follows the phone, not the app. Applying
 * a style overlay to the activity theme changes what windowBackground resolves
 * to, so SystemBars' own repaints (its setStyle and its configuration-change
 * handler) read the app's colour as well instead of overwriting it.
 *
 * The two colours are res/values/colors.xml's tc_floor_dark and
 * tc_floor_light; tests/window-background.test.ts pins them to --s-floor.
 */
@CapacitorPlugin(name = "WindowBackground")
public class WindowBackgroundPlugin extends Plugin {

    @PluginMethod
    public void set(final PluginCall call) {
        String theme = call.getString("theme", "");
        final int style;
        if ("light".equals(theme)) {
            style = R.style.TcWindowLight;
        } else if ("dark".equals(theme)) {
            style = R.style.TcWindowDark;
        } else {
            call.reject("Unknown theme: " + theme);
            return;
        }

        // Every path ends in resolve or reject, and nothing escapes onto the
        // main looper: an exception there would crash the app over a colour.
        // A reject reaches hooks/system-bars.ts's once-per-page failure row.
        getBridge().executeOnMainThread(() -> {
            Activity activity = getActivity();
            if (activity == null || activity.getWindow() == null) {
                call.reject("Activity unavailable");
                return;
            }
            try {
                activity.getTheme().applyStyle(style, true);
                TypedValue value = new TypedValue();
                boolean resolved = activity.getTheme().resolveAttribute(android.R.attr.windowBackground, value, true);
                if (!resolved || value.type < TypedValue.TYPE_FIRST_COLOR_INT || value.type > TypedValue.TYPE_LAST_COLOR_INT) {
                    call.reject("windowBackground did not resolve to a colour");
                    return;
                }
                activity.getWindow().getDecorView().setBackgroundColor(value.data);
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Failed to paint the window background", e);
            }
        });
    }
}
