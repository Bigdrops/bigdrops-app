package com.bigdrops.app.plugins;

import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONTokener;

/**
 * Native long-press bridge for the document peek card (PRD 18).
 *
 * The OS owns the gesture timing, not a JavaScript timer. A touch listener on
 * the WebView watches the same touch stream the WebView uses and always
 * returns false, so scrolling, pull-to-refresh, and normal taps are unchanged.
 * When the finger stays inside the move tolerance for the hold duration, the
 * plugin asks the page which element sits under the finger and sends that
 * element's data-document-id to JavaScript through the 'longPress' event.
 *
 * Pixels: the touch event is in view pixels, the page asks in CSS pixels, so
 * the coordinates are divided by the display density before the lookup.
 */
@CapacitorPlugin(name = "LongPress")
public class LongPressPlugin extends Plugin {
    private static final String EVENT_NAME = "longPress";
    private static final long HOLD_MS = 500L;
    private static final float MOVE_TOLERANCE_DP = 10f;

    private final Handler handler = new Handler(Looper.getMainLooper());

    @Nullable
    private WebView webView;

    @Nullable
    private View.OnTouchListener previousTouchListener;

    @Nullable
    private View.OnLongClickListener previousLongClickListener;

    @Nullable
    private Runnable pendingHold;

    private boolean listening = false;

    private float downX = 0f;
    private float downY = 0f;

    @PluginMethod
    public void start(PluginCall call) {
        WebView view = getBridge() == null ? null : getBridge().getWebView();

        if (view == null) {
            JSObject result = new JSObject();
            result.put("attached", false);
            call.resolve(result);
            return;
        }

        attach(view);

        JSObject result = new JSObject();
        result.put("attached", true);
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        detach();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        detach();
        super.handleOnDestroy();
    }

    private void attach(@NonNull WebView view) {
        if (listening && webView == view) {
            return;
        }

        detach();

        webView = view;
        previousLongClickListener = null;
        listening = true;

        view.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View touched, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = event.getX();
                        downY = event.getY();
                        scheduleHold(downX, downY);
                        break;
                    case MotionEvent.ACTION_MOVE:
                        if (pendingHold != null && movedTooFar(event)) {
                            cancelHold();
                        }
                        break;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        cancelHold();
                        break;
                    default:
                        break;
                }

                // Never consume the event: the WebView still scrolls and taps.
                return false;
            }
        });

        // Swallow the WebView's own long-press so text selection does not
        // compete with the peek.
        view.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return true;
            }
        });
    }

    private void detach() {
        cancelHold();

        if (webView != null) {
            webView.setOnTouchListener(previousTouchListener);
            if (previousLongClickListener != null) {
                webView.setOnLongClickListener(previousLongClickListener);
            }
        }

        webView = null;
        previousTouchListener = null;
        previousLongClickListener = null;
        listening = false;
    }

    private void scheduleHold(final float viewX, final float viewY) {
        cancelHold();

        pendingHold = new Runnable() {
            @Override
            public void run() {
                pendingHold = null;
                deliver(viewX, viewY);
            }
        };

        handler.postDelayed(pendingHold, HOLD_MS);
    }

    private void cancelHold() {
        if (pendingHold != null) {
            handler.removeCallbacks(pendingHold);
            pendingHold = null;
        }
    }

    private boolean movedTooFar(@NonNull MotionEvent event) {
        WebView view = webView;
        if (view == null) {
            return true;
        }

        float tolerance = MOVE_TOLERANCE_DP * view.getResources().getDisplayMetrics().density;

        // Batched history samples are checked too, so a fast flick that leaves
        // the tolerance between two delivered events still cancels the hold.
        for (int index = 0; index < event.getHistorySize(); index++) {
            if (distance(event.getHistoricalX(index), event.getHistoricalY(index)) > tolerance) {
                return true;
            }
        }

        return distance(event.getX(), event.getY()) > tolerance;
    }

    private float distance(float x, float y) {
        return (float) Math.hypot(x - downX, y - downY);
    }

    private void deliver(float viewX, float viewY) {
        final WebView view = webView;
        if (view == null || !listening) {
            return;
        }

        float density = view.getResources().getDisplayMetrics().density;
        if (density <= 0f) {
            density = 1f;
        }

        final float cssX = viewX / density;
        final float cssY = viewY / density;

        String script =
            "(function(){"
                + "var el=document.elementFromPoint(" + Float.toString(cssX) + "," + Float.toString(cssY) + ");"
                + "var row=el&&el.closest?el.closest('[data-document-id]'):null;"
                + "return row?row.getAttribute('data-document-id'):null;"
                + "})()";

        view.evaluateJavascript(script, value -> {
            String documentId = readJsonString(value);
            if (documentId == null || documentId.isEmpty()) {
                return;
            }

            JSObject payload = new JSObject();
            payload.put("documentId", documentId);
            payload.put("x", cssX);
            payload.put("y", cssY);
            notifyListeners(EVENT_NAME, payload);
        });
    }

    /**
     * evaluateJavascript returns a JSON literal: a quoted string, or "null".
     * The tokener removes the quotes and decodes any escape in one step.
     */
    @Nullable
    private String readJsonString(@Nullable String value) {
        if (value == null) {
            return null;
        }

        try {
            Object parsed = new JSONTokener(value).nextValue();
            return parsed instanceof String ? (String) parsed : null;
        } catch (Exception e) {
            return null;
        }
    }
}
