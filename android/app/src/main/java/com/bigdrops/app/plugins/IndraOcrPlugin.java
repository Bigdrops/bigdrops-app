package com.bigdrops.app.plugins;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.CRC32;
import java.util.Queue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * On-device, single-image Indra Tiny reader. No network, no PDF rendering, no math.
 *
 * Ported from the Apache 2.0 indra_ocr image-only pipeline. The detector,
 * orientation, recognizer and table models are the Apache 2.0 indra-tiny@v1
 * weights shipped in assets/models/indra-tiny/.
 */
@CapacitorPlugin(name = "IndraOcr")
public class IndraOcrPlugin extends Plugin {
    private static final String TAG = "IndraOcr";
    private static final String MODEL_DIR = "models/indra-tiny/";
    private static final int DET_LONG_SIDE = 1024;
    private static final int DET_MULTIPLE = 32;
    private static final int ORIENT_SIZE = 768;
    private static final int REC_HEIGHT = 96;
    private static final int MAX_EDGE = 2048;
    private static final int MAX_WIDTH = 4096;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ConcurrentHashMap<String, AtomicBoolean> active = new ConcurrentHashMap<>();
    private final Object lock = new Object();

    private OrtEnvironment env;
    private Models models;

    private static final class Models {
        OrtSession det;
        OrtSession orient;
        OrtSession rec;
        OrtSession order;
        OrtSession tsrSplit;
        OrtSession tsrRel;
        List<String> vocab;
        JSONObject tableVerify;
    }

    /** tsr_rel.onnx custom metadata from the Apache 2.0 model: n_vocab = 4096. */
    private static final int WORD_VOCAB = 4096;
    private static final int TABLE_CLASS = 5;
    private static final int LAYOUT_CLASSES = 10;

    private static final class Box {
        float x0, y0, x1, y1, score;
        String text = "";
        int layoutClass = 0;
    }

    private static final class Gray {
        int[] pixels;
        int width;
        int height;

        Gray(int[] pixels, int width, int height) {
            this.pixels = pixels;
            this.width = width;
            this.height = height;
        }
    }


    @PluginMethod
    public void scanImage(PluginCall call) {
        String path = call.getString("path");
        String jobId = call.getString("jobId");
        if (path == null || path.isEmpty() || jobId == null || jobId.isEmpty()) {
            call.reject("path and jobId are required");
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean(false);
        active.put(jobId, cancelled);
        executor.execute(() -> {
            try {
                Models local = ensureModels();
                check(cancelled);
                Bitmap bitmap = loadBitmap(path);
                check(cancelled);
                Result result = read(bitmap, local, cancelled, jobId);
                JSObject out = new JSObject();
                JSArray tables = new JSArray();
                for (String table : result.tables) tables.put(table);
                out.put("htmlTables", tables);
                out.put("markdown", result.markdown);
                out.put("rotation", result.rotation);
                out.put("skew", result.skew);
                call.resolve(out);
            } catch (Throwable error) {
                Log.e(TAG, "scanImage failed", error);
                call.reject("INDRA_SCAN_FAILED", error.getMessage() == null ? "Reading failed" : error.getMessage());
            } finally {
                active.remove(jobId);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String jobId = call.getString("jobId");
        AtomicBoolean flag = jobId == null ? null : active.get(jobId);
        if (flag != null) flag.set(true);
        JSObject out = new JSObject();
        out.put("cancelled", flag != null);
        call.resolve(out);
    }

    private static final class Result {
        List<String> tables = new ArrayList<>();
        String markdown = "";
        int rotation = 0;
        float skew = 0f;
    }

    private static void check(AtomicBoolean cancelled) throws Exception {
        if (cancelled.get()) throw new Exception("Reading cancelled");
    }

    private Models ensureModels() throws Exception {
        synchronized (lock) {
            if (models != null) return models;
            OrtEnvironment environment = OrtEnvironment.getEnvironment();
            OrtSession.SessionOptions options = new OrtSession.SessionOptions();
            options.setIntraOpNumThreads(1);
            options.setInterOpNumThreads(1);

            Models loaded = new Models();
            loaded.det = session(environment, options, "det.onnx");
            loaded.orient = session(environment, options, "orient.onnx");
            loaded.rec = session(environment, options, "rec.onnx");
            loaded.order = session(environment, options, "order.onnx");
            loaded.tsrSplit = session(environment, options, "tsr_split.onnx");
            loaded.tsrRel = session(environment, options, "tsr_rel.onnx");

            JSONObject meta = new JSONObject(new String(readAsset(MODEL_DIR + "meta.json"), StandardCharsets.UTF_8));
            loaded.tableVerify = new JSONObject(new String(readAsset(MODEL_DIR + "table_verify.json"), StandardCharsets.UTF_8));
            JSONObject vocab = new JSONObject(meta.getString("vocab"));
            JSONArray chars = vocab.getJSONArray("chars");
            loaded.vocab = new ArrayList<>();
            loaded.vocab.add(""); // blank
            for (int i = 0; i < chars.length(); i += 1) loaded.vocab.add(chars.getString(i));

            env = environment;
            models = loaded;
            return loaded;
        }
    }

    private OrtSession session(OrtEnvironment environment, OrtSession.SessionOptions options, String name) throws Exception {
        return environment.createSession(readAsset(MODEL_DIR + name), options);
    }

    private byte[] readAsset(String path) throws Exception {
        try (InputStream stream = getContext().getAssets().open(path);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = stream.read(buffer)) != -1) output.write(buffer, 0, read);
            return output.toByteArray();
        }
    }

    private Bitmap loadBitmap(String path) throws Exception {
        String cleaned = path.startsWith("file://") ? path.substring(7) : path;
        File file = new File(cleaned);
        if (!file.exists()) throw new Exception("The cached image is missing");

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(cleaned, bounds);
        int sample = Math.max(1, (int) Math.ceil(Math.max(bounds.outWidth, bounds.outHeight) / (double) MAX_EDGE));
        BitmapFactory.Options decode = new BitmapFactory.Options();
        decode.inSampleSize = sample;
        Bitmap bitmap = BitmapFactory.decodeFile(cleaned, decode);
        if (bitmap == null) throw new Exception("The image could not be decoded");

        int orientation = ExifInterface.ORIENTATION_NORMAL;
        try {
            ExifInterface exif = new ExifInterface(cleaned);
            orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        } catch (Exception ignored) {
            // No EXIF block; keep the decoded orientation.
        }
        int degrees = orientation == ExifInterface.ORIENTATION_ROTATE_90 ? 90
                : orientation == ExifInterface.ORIENTATION_ROTATE_180 ? 180
                : orientation == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
        if (degrees == 0) return bitmap;
        Matrix matrix = new Matrix();
        matrix.postRotate(degrees);
        Bitmap rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
        bitmap.recycle();
        return rotated;
    }

    private Result read(Bitmap bitmap, Models local, AtomicBoolean cancelled, String jobId) throws Exception {
        Result result = new Result();
        int rotation = orientationClass(bitmap, local, cancelled);
        result.rotation = rotation;
        check(cancelled);
        Bitmap oriented = rotation == 0 ? bitmap : rotate(bitmap, rotation);
        Gray gray = grayscale(oriented);
        List<Box> lines = detect(oriented, local, cancelled);
        check(cancelled);
        orderLines(gray, lines, local, cancelled);
        check(cancelled);
        recognize(oriented, lines, local, cancelled);
        check(cancelled);
        result.markdown = markdown(lines);

        List<Box> tableLines = new ArrayList<>();
        for (Box line : lines) if (line.layoutClass == TABLE_CLASS) tableLines.add(line);
        if (tableLines.size() < 2) tableLines = lines;
        if (tableLines.size() >= 2) {
            String html = readTables(gray, tableLines, local, cancelled);
            check(cancelled);
            if (!html.isEmpty() && !isFalseTable(html, tableLines, local)) result.tables.add(html);
        }
        return result;
    }

    private Bitmap rotate(Bitmap bitmap, int degrees) {
        Matrix matrix = new Matrix();
        matrix.postRotate(degrees);
        Bitmap rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
        bitmap.recycle();
        return rotated;
    }

    private int orientationClass(Bitmap bitmap, Models local, AtomicBoolean cancelled) throws Exception {
        Bitmap scaled = Bitmap.createScaledBitmap(bitmap, ORIENT_SIZE, ORIENT_SIZE, true);
        float[] ink = new float[ORIENT_SIZE * ORIENT_SIZE];
        gray(scaled, ink, ORIENT_SIZE, ORIENT_SIZE);
        scaled.recycle();
        try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(ink),
                new long[]{1, 1, ORIENT_SIZE, ORIENT_SIZE});
             OrtSession.Result output = local.orient.run(Map.of("x", tensor))) {
            check(cancelled);
            float[] p = floats((OnnxTensor) output.get(0));
            int best = 0;
            for (int i = 1; i < Math.min(4, p.length); i += 1) if (p[i] > p[best]) best = i;
            return best * 90;
        }
    }

    private List<Box> detect(Bitmap bitmap, Models local, AtomicBoolean cancelled) throws Exception {
        float scale = DET_LONG_SIDE / (float) Math.max(bitmap.getWidth(), bitmap.getHeight());
        int width = Math.max(1, Math.round(bitmap.getWidth() * scale));
        int height = Math.max(1, Math.round(bitmap.getHeight() * scale));
        int paddedWidth = (int) (Math.ceil(width / (double) DET_MULTIPLE) * DET_MULTIPLE);
        int paddedHeight = (int) (Math.ceil(height / (double) DET_MULTIPLE) * DET_MULTIPLE);
        Bitmap resized = Bitmap.createScaledBitmap(bitmap, width, height, true);
        float[] ink = new float[paddedWidth * paddedHeight];
        float[] small = new float[width * height];
        gray(resized, small, width, height);
        resized.recycle();
        for (int y = 0; y < height; y += 1) {
            System.arraycopy(small, y * width, ink, y * paddedWidth, width);
        }

        try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(ink),
                new long[]{1, 1, paddedHeight, paddedWidth});
             OrtSession.Result output = local.det.run(Map.of("x", tensor))) {
            check(cancelled);
            float[] out = floats((OnnxTensor) output.get(0));
            return decodeBoxes(out, paddedHeight / 2, paddedWidth / 2, scale);
        }
    }

    private void gray(Bitmap bitmap, float[] target, int width, int height) {
        int[] pixels = new int[width * height];
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
        for (int i = 0; i < pixels.length; i += 1) {
            int color = pixels[i];
            int r = (color >> 16) & 0xff;
            int g = (color >> 8) & 0xff;
            int b = color & 0xff;
            target[i] = 1f - ((r * 299 + g * 587 + b * 114) / 1000f) / 255f;
        }
    }

    private List<Box> decodeBoxes(float[] out, int h, int w, float scale) {
        List<Box> boxes = new ArrayList<>();
        boolean[] visited = new boolean[h * w];
        int stride = h * w;
        for (int y = 0; y < h; y += 1) {
            for (int x = 0; x < w; x += 1) {
                int index = y * w + x;
                if (visited[index] || sigmoid(out[index]) <= 0.5f) continue;
                float minX = x, minY = Float.MAX_VALUE, maxX = x, maxY = Float.MIN_VALUE, sum = 0f;
                int count = 0;
                Queue<Integer> queue = new LinkedList<>();
                queue.add(index);
                visited[index] = true;
                while (!queue.isEmpty()) {
                    int current = queue.poll();
                    int cy = current / w;
                    int cx = current % w;
                    float top = cy - out[stride + current];
                    float bottom = cy + out[2 * stride + current];
                    minY = Math.min(minY, top);
                    maxY = Math.max(maxY, bottom);
                    minX = Math.min(minX, cx);
                    maxX = Math.max(maxX, cx);
                    sum += sigmoid(out[current]);
                    count += 1;
                    int[] neighbours = {current - 1, current + 1, current - w, current + w};
                    for (int next : neighbours) {
                        if (next < 0 || next >= visited.length || visited[next]) continue;
                        if (Math.abs(next / w - cy) + Math.abs(next % w - cx) != 1) continue;
                        if (sigmoid(out[next]) <= 0.5f) continue;
                        visited[next] = true;
                        queue.add(next);
                    }
                }
                if (count < 2) continue;
                Box box = new Box();
                float lineHeight = Math.max(1f, maxY - minY);
                box.x0 = (minX * 2f - 0.15f * lineHeight) / scale;
                box.x1 = ((maxX + 1) * 2f + 0.15f * lineHeight) / scale;
                box.y0 = minY * 2f / scale;
                box.y1 = maxY * 2f / scale;
                box.score = sum / count;
                boxes.add(box);
            }
        }
        return boxes;
    }

    private static float sigmoid(float value) {
        return 1f / (1f + (float) Math.exp(-value));
    }

    private void recognize(Bitmap bitmap, List<Box> lines, Models local, AtomicBoolean cancelled) throws Exception {
        for (Box line : lines) {
            check(cancelled);
            float[] crop = cropLine(bitmap, line);
            int width = crop.length / REC_HEIGHT;
            try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(crop),
                    new long[]{1, 1, REC_HEIGHT, width});
                 OnnxTensor widths = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{width}), new long[]{1});
                 OrtSession.Result output = local.rec.run(Map.of("x", tensor, "widths", widths))) {
                check(cancelled);
                long[] ids = longs((OnnxTensor) output.get(0));
                long[] lengths = longs((OnnxTensor) output.get(1));
                int count = lengths.length > 0 ? (int) Math.min(lengths[0], ids.length) : ids.length;
                StringBuilder text = new StringBuilder();
                long previous = -1;
                for (int i = 0; i < count; i += 1) {
                    long id = ids[i];
                    if (id != previous && id > 0 && id < local.vocab.size()) text.append(local.vocab.get((int) id));
                    previous = id;
                }
                line.text = text.toString().trim();
            }
        }
    }

    private float[] cropLine(Bitmap bitmap, Box box) {
        float height = Math.max(1f, box.y1 - box.y0);
        int x0 = (int) Math.floor(box.x0 - 0.3f * height);
        int x1 = (int) Math.ceil(box.x1 + 0.3f * height);
        int y0 = (int) Math.floor(box.y0 - 0.2f * height);
        int y1 = (int) Math.ceil(box.y1 + 0.2f * height);
        int cropWidth = Math.max(8, x1 - x0);
        int cropHeight = Math.max(1, y1 - y0);
        int outWidth = Math.min(MAX_WIDTH, Math.max(8, Math.round(cropWidth * REC_HEIGHT / (float) cropHeight)));
        outWidth = (int) (Math.ceil(outWidth / 8d) * 8);
        Bitmap crop = Bitmap.createBitmap(outWidth, REC_HEIGHT, Bitmap.Config.ARGB_8888);
        int[] pixels = new int[outWidth * REC_HEIGHT];
        Arrays.fill(pixels, 0xffffffff);
        int sx0 = Math.max(0, x0), sy0 = Math.max(0, y0);
        int sx1 = Math.min(bitmap.getWidth(), x1), sy1 = Math.min(bitmap.getHeight(), y1);
        if (sx1 > sx0 && sy1 > sy0) {
            Bitmap region = Bitmap.createBitmap(bitmap, sx0, sy0, sx1 - sx0, sy1 - sy0);
            Bitmap resized = Bitmap.createScaledBitmap(region, outWidth, REC_HEIGHT, true);
            int[] regionPixels = new int[outWidth * REC_HEIGHT];
            resized.getPixels(regionPixels, 0, outWidth, 0, 0, outWidth, REC_HEIGHT);
            // Paste at the crop offset when the box was near the page edge.
            int offsetX = sx0 - x0;
            int offsetY = Math.round((sy0 - y0) * REC_HEIGHT / (float) cropHeight);
            for (int y = 0; y < REC_HEIGHT; y += 1) {
                int targetY = y + offsetY;
                if (targetY < 0 || targetY >= REC_HEIGHT) continue;
                System.arraycopy(regionPixels, y * outWidth, pixels, targetY * outWidth, outWidth);
            }
            resized.recycle();
            region.recycle();
        }
        crop.setPixels(pixels, 0, outWidth, 0, 0, outWidth, REC_HEIGHT);
        float[] ink = new float[outWidth * REC_HEIGHT];
        for (int i = 0; i < pixels.length; i += 1) {
            int color = pixels[i];
            int r = (color >> 16) & 0xff;
            int g = (color >> 8) & 0xff;
            int b = color & 0xff;
            ink[i] = 1f - ((r * 299 + g * 587 + b * 114) / 1000f) / 255f;
        }
        crop.recycle();
        return ink;
    }

    private Gray grayscale(Bitmap bitmap) {
        int width = bitmap.getWidth();
        int height = bitmap.getHeight();
        int[] pixels = new int[width * height];
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
        int[] gray = new int[pixels.length];
        for (int i = 0; i < pixels.length; i += 1) {
            int color = pixels[i];
            gray[i] = ((color >> 16 & 0xff) * 299 + (color >> 8 & 0xff) * 587 + (color & 0xff) * 114) / 1000;
        }
        return new Gray(gray, width, height);
    }

    /** Reading order and layout classes from order.onnx; reorders `lines` in place. */
    private void orderLines(Gray gray, List<Box> lines, Models local, AtomicBoolean cancelled) throws Exception {
        int n = lines.size();
        if (n < 2) return;
        float[] heights = new float[n];
        for (int i = 0; i < n; i += 1) heights[i] = Math.max(1f, lines.get(i).y1 - lines.get(i).y0);
        float[] sortedHeights = heights.clone();
        Arrays.sort(sortedHeights);
        float medianHeight = Math.max(1f, sortedHeights[n / 2]);
        float[] features = new float[n * 16];
        float[] thumbs = new float[n * 1 * 12 * 48];
        float[] hasImage = new float[n];
        ByteBuffer maskBytes = ByteBuffer.allocate(n);
        for (int i = 0; i < n; i += 1) maskBytes.put((byte) 1);
        maskBytes.rewind();
        Arrays.fill(hasImage, 1f);
        for (int i = 0; i < n; i += 1) {
            Box box = lines.get(i);
            float w = Math.max(1e-3f, box.x1 - box.x0);
            float h = heights[i];
            int base = i * 16;
            features[base] = box.x0 / gray.width;
            features[base + 1] = box.y0 / gray.height;
            features[base + 2] = box.x1 / gray.width;
            features[base + 3] = box.y1 / gray.height;
            features[base + 4] = (box.x0 + box.x1) / (2f * gray.width);
            features[base + 5] = (box.y0 + box.y1) / (2f * gray.height);
            features[base + 6] = w / gray.width;
            features[base + 7] = (float) Math.log(h / medianHeight);
            features[base + 8] = (float) (Math.log(w / h) / 4d);
            features[base + 9] = medianHeight / gray.height * 20f;

            int top = Math.max(0, (int) (box.y0 - 0.25f * h));
            int bottom = Math.min(gray.height, (int) (box.y1 + 0.25f * h));
            int left = Math.max(0, (int) box.x0);
            int right = Math.min(gray.width, (int) box.x1);
            if (bottom > top && right > left) {
                int cropHeight = bottom - top;
                int cropWidth = right - left;
                int thumbWidth = Math.max(1, Math.min(48, Math.round(cropWidth * 12f / cropHeight)));
                int thumbBase = i * 12 * 48;
                for (int ty = 0; ty < 12; ty += 1) {
                    int sy = top + Math.min(cropHeight - 1, (int) (ty * cropHeight / 12f));
                    for (int tx = 0; tx < thumbWidth; tx += 1) {
                        int sx = left + Math.min(cropWidth - 1, (int) (tx * cropWidth / (float) thumbWidth));
                        thumbs[thumbBase + ty * 48 + tx] = (255 - gray.pixels[sy * gray.width + sx]) / 255f;
                    }
                }
            }
        }
        try (OnnxTensor feats = OnnxTensor.createTensor(env, FloatBuffer.wrap(features), new long[]{1, n, 16});
             OnnxTensor masks = OnnxTensor.createTensor(env, maskBytes, new long[]{1, n});
             OnnxTensor thumbTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(thumbs), new long[]{1, n, 1, 12, 48});
             OnnxTensor images = OnnxTensor.createTensor(env, FloatBuffer.wrap(hasImage), new long[]{1, n});
             OrtSession.Result output = local.order.run(Map.of(
                 "feats", feats, "mask", masks, "thumbs", thumbTensor, "has_img", images))) {
            check(cancelled);
            float[] adjacency = floats((OnnxTensor) output.get(0));
            float[] classes = floats((OnnxTensor) output.get(1));
            int[] order = IndraOcrMath.decodeOrder(adjacency, n);
            List<Box> ordered = new ArrayList<>(n);
            for (int index : order) {
                Box box = lines.get(index);
                if (classes.length > index * LAYOUT_CLASSES + TABLE_CLASS) {
                    int best = 0;
                    for (int c = 1; c < LAYOUT_CLASSES; c += 1) {
                        if (classes[index * 10 + c] > classes[index * 10 + best]) best = c;
                    }
                    box.layoutClass = best;
                }
                ordered.add(box);
            }
            lines.clear();
            lines.addAll(ordered);
        }
    }

    /** tsr_split + tsr_rel reconstruction of one table block. */
    private String readTables(Gray gray, List<Box> lines, Models local, AtomicBoolean cancelled) throws Exception {
        int n = lines.size();
        if (n < 2) return "";
        float[] min = {Float.MAX_VALUE, Float.MAX_VALUE};
        float[] max = {-Float.MAX_VALUE, -Float.MAX_VALUE};
        float[] heights = new float[n];
        String[] texts = new String[n];
        float[][] boxes = new float[n][4];
        for (int i = 0; i < n; i += 1) {
            Box box = lines.get(i);
            boxes[i] = new float[]{box.x0, box.y0, box.x1, box.y1};
            texts[i] = box.text;
            heights[i] = Math.max(1f, box.y1 - box.y0);
            min[0] = Math.min(min[0], box.x0); min[1] = Math.min(min[1], box.y0);
            max[0] = Math.max(max[0], box.x1); max[1] = Math.max(max[1], box.y1);
        }
        Arrays.sort(heights);
        float medianHeight = Math.max(1f, heights[n / 2]);
        float[] split = splitFeatures(gray, lines, local, min, max, medianHeight, cancelled);
        float[] features = new float[n * 41];
        for (int i = 0; i < n; i += 1) {
            Box box = lines.get(i);
            float h = Math.max(1f, box.y1 - box.y0);
            float tableWidth = Math.max(1f, max[0] - min[0]);
            float tableHeight = Math.max(1f, max[1] - min[1]);
            int base = i * 41;
            features[base] = (box.x0 - min[0]) / tableWidth;
            features[base + 1] = (box.y0 - min[1]) / tableHeight;
            features[base + 2] = (box.x1 - min[0]) / tableWidth;
            features[base + 3] = (box.y1 - min[1]) / tableHeight;
            features[base + 4] = (box.x0 - min[0]) / medianHeight / 50f;
            features[base + 5] = (box.y0 - min[1]) / medianHeight / 50f;
            features[base + 6] = (box.x1 - box.x0) / medianHeight / 20f;
            features[base + 7] = h / medianHeight;
            String text = texts[i] == null ? "" : texts[i];
            features[base + 8] = (float) (Math.log1p(text.length()) / 4d);
            int digits = 0, letters = 0, capitals = 0, punctuation = 0;
            for (int c = 0; c < text.length(); c += 1) {
                char ch = text.charAt(c);
                if (Character.isDigit(ch)) digits += 1;
                else if (Character.isLetter(ch)) {
                    letters += 1;
                    if (Character.isUpperCase(ch)) capitals += 1;
                } else punctuation += 1;
            }
            float length = Math.max(1, text.length());
            features[base + 9] = digits / length;
            features[base + 10] = letters / length;
            features[base + 11] = capitals / length;
            features[base + 12] = punctuation / length;
            features[base + 13] = 0f;
            features[base + 14] = text.isEmpty() ? 0f : (Character.isDigit(text.charAt(0)) ? 1f : 0f);
            features[base + 15] = text.endsWith(":") ? 1f : 0f;
            features[base + 16] = (float) i / Math.max(1, n - 1);
            features[base + 17] = i == 0 ? 1f : 0f;
            features[base + 18] = i == n - 1 ? 1f : 0f;
            if (i > 0) features[base + 19] = Math.min(10f, (box.x0 - lines.get(i - 1).x1) / h) / 10f;
            if (i < n - 1) features[base + 20] = Math.min(10f, (lines.get(i + 1).x0 - box.x1) / h) / 10f;
            features[base + 32] = 1f;
            if (split.length >= n * 8) System.arraycopy(split, i * 8, features, base + 33, 8);
        }
        float[] normalized = new float[n * 4];
        float originX = min[0], originY = min[1];
        for (int i = 0; i < n; i += 1) {
            normalized[i * 4] = (boxes[i][0] - originX) / medianHeight;
            normalized[i * 4 + 1] = (boxes[i][1] - originY) / medianHeight;
            normalized[i * 4 + 2] = (boxes[i][2] - originX) / medianHeight;
            normalized[i * 4 + 3] = (boxes[i][3] - originY) / medianHeight;
        }
        long[] wordIds = new long[n];
        CRC32 crc = new CRC32();
        for (int i = 0; i < n; i += 1) {
            String text = texts[i] == null ? "" : texts[i].toLowerCase(Locale.ROOT).replaceAll("\\d", "0");
            crc.reset();
            crc.update(text.getBytes(StandardCharsets.UTF_8));
            int buckets = WORD_VOCAB;
            wordIds[i] = crc.getValue() % (buckets - 1) + 1;
        }
        try (OnnxTensor featTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(features), new long[]{1, n, 41});
             OnnxTensor boxTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(normalized), new long[]{1, n, 4});
             OnnxTensor widTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(wordIds), new long[]{1, n});
             OrtSession.Result output = local.tsrRel.run(Map.of("feat", featTensor, "box", boxTensor, "wid", widTensor))) {
            check(cancelled);
            float[] pair = floats((OnnxTensor) output.get(0));
            float[] tags = floats((OnnxTensor) output.get(1));
            return IndraOcrMath.reconstructTable(pair, tags, boxes, texts, n);
        }
    }

    /** tsr_split probability bands around each word; 8 features per word. */
    private float[] splitFeatures(Gray gray, List<Box> lines, Models local, float[] min, float[] max, float medianHeight, AtomicBoolean cancelled) throws Exception {
        int n = lines.size();
        float[] out = new float[n * 8];
        float margin = 1.5f * medianHeight;
        int x0 = Math.max(0, (int) (min[0] - margin));
        int y0 = Math.max(0, (int) (min[1] - margin));
        int x1 = Math.min(gray.width, (int) Math.ceil(max[0] + margin));
        int y1 = Math.min(gray.height, (int) Math.ceil(max[1] + margin));
        int cropWidth = x1 - x0;
        int cropHeight = y1 - y0;
        if (cropWidth < 16 || cropHeight < 16) return out;
        float scale = 12f / Math.max(1f, medianHeight);
        if (Math.max(cropWidth, cropHeight) * scale > 1024f) scale = 1024f / Math.max(cropWidth, cropHeight);
        int smallWidth = Math.max(1, Math.round(cropWidth * scale));
        int smallHeight = Math.max(1, Math.round(cropHeight * scale));
        if (Math.min(smallWidth, smallHeight) < 16) return out;
        int paddedWidth = (int) (Math.ceil(smallWidth / 32d) * 32);
        int paddedHeight = (int) (Math.ceil(smallHeight / 32d) * 32);
        float[] input = new float[paddedHeight * paddedWidth];
        for (int y = 0; y < smallHeight; y += 1) {
            for (int x = 0; x < smallWidth; x += 1) {
                input[y * paddedWidth + x] = (255 - gray.pixels[(y0 + y * cropHeight / smallHeight) * gray.width
                        + x0 + x * cropWidth / smallWidth]) / 255f;
            }
        }
        try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(input), new long[]{1, 1, paddedHeight, paddedWidth});
             OrtSession.Result output = local.tsrSplit.run(Map.of("x", tensor))) {
            check(cancelled);
            float[] logits = floats((OnnxTensor) output.get(0));
            int mapHeight = (int) Math.ceil(smallHeight / 2d);
            int mapWidth = (int) Math.ceil(smallWidth / 2d);
            float[] row = new float[mapHeight * mapWidth];
            float[] column = new float[mapHeight * mapWidth];
            float[] header = new float[mapHeight * mapWidth];
            for (int c = 0; c < 3; c += 1) {
                float[] target = c == 0 ? row : c == 1 ? column : header;
                for (int p = 0; p < target.length; p += 1) {
                    int index = c * mapHeight * mapWidth + p;
                    target[p] = index < logits.length ? IndraOcrMath.sigmoid(logits[index]) : 0f;
                }
            }
            float mapScale = scale / 2f;
            for (int i = 0; i < n; i += 1) {
                Box box = lines.get(i);
                float bx0 = (box.x0 - x0) * mapScale;
                float bx1 = (box.x1 - x0) * mapScale;
                float by0 = (box.y0 - y0) * mapScale;
                float by1 = (box.y1 - y0) * mapScale;
                float h = Math.max(1f, by1 - by0);
                int base = i * 8;
                out[base] = band(row, mapWidth, mapHeight, by1 - 0.1f * h, by1 + 0.8f * h, bx0, bx1);
                out[base + 1] = band(row, mapWidth, mapHeight, by0 - 0.8f * h, by0 + 0.1f * h, bx0, bx1);
                out[base + 2] = bandTransposed(column, mapWidth, mapHeight, bx0 - 2f * h, bx0 + 0.1f * h, by0, by1);
                out[base + 3] = bandTransposed(column, mapWidth, mapHeight, bx1 - 0.1f * h, bx1 + 2f * h, by0, by1);
                out[base + 4] = band(row, mapWidth, mapHeight, by0 + 0.3f * h, by1 - 0.3f * h, bx0, bx1);
                out[base + 5] = bandTransposed(column, mapWidth, mapHeight, bx0 + 0.2f * h, bx1 - 0.2f * h, by0, by1);
                out[base + 6] = band(header, mapWidth, mapHeight, by0, by1, bx0, bx1);
                out[base + 7] = 1f;
            }
        }
        return out;
    }

    private static float band(float[] probabilities, int width, int height, float a, float b, float lo, float hi) {
        float best = 0f;
        for (int k = 0; k < 8; k += 1) {
            int y = Math.round(a + (b - a) * (k + 0.5f) / 8f);
            if (y < 0 || y >= height) continue;
            float sum = 0f;
            int count = 0;
            for (int x = Math.max(0, (int) lo); x < Math.min(width, (int) hi); x += 1) {
                sum += probabilities[y * width + x];
                count += 1;
            }
            if (count > 0) best = Math.max(best, sum / count);
        }
        return best;
    }

    private static float bandTransposed(float[] probabilities, int width, int height, float a, float b, float lo, float hi) {
        float[] transposed = new float[width * height];
        for (int y = 0; y < height; y += 1) {
            for (int x = 0; x < width; x += 1) transposed[x * height + y] = probabilities[y * width + x];
        }
        return band(transposed, height, width, a, b, lo, hi);
    }

    /** table_verify.json logistic; returns true when the layout should stay prose. */
    private boolean isFalseTable(String html, List<Box> lines, Models local) {
        try {
            JSONArray features = local.tableVerify.getJSONArray("features");
            JSONArray mean = local.tableVerify.getJSONArray("mean");
            JSONArray scale = local.tableVerify.getJSONArray("scale");
            JSONArray weights = local.tableVerify.getJSONArray("weights");
            Map<String, Integer> index = new HashMap<>();
            for (int i = 0; i < features.length(); i += 1) index.put(features.getString(i), i);
            float[] values = new float[features.length()];
            setVerify(values, index, "cells", lines.size());
            setVerify(values, index, "rows", html.split("<tr", -1).length - 1);
            setVerify(values, index, "tsr", 1f);
            double score = local.tableVerify.getDouble("bias");
            for (int i = 0; i < weights.length() && i < mean.length() && i < scale.length(); i += 1) {
                double divisor = scale.getDouble(i);
                if (divisor == 0) divisor = 1e-6d;
                score += ((values[i] - mean.getDouble(i)) / divisor) * weights.getDouble(i);
            }
            return IndraOcrMath.sigmoid((float) score) >= local.tableVerify.getDouble("threshold");
        } catch (Exception ignored) {
            return false;
        }
    }

    private static void setVerify(float[] values, Map<String, Integer> index, String name, float value) {
        Integer at = index.get(name);
        if (at != null && at < values.length) values[at] = value;
    }

    private static float[] floats(OnnxTensor value) {
        FloatBuffer buffer = value.getFloatBuffer();
        float[] result = new float[buffer.remaining()];
        buffer.get(result);
        return result;
    }

    private static long[] longs(OnnxTensor value) {
        LongBuffer buffer = value.getLongBuffer();
        long[] result = new long[buffer.remaining()];
        buffer.get(result);
        return result;
    }

    private static String markdown(List<Box> lines) {
        StringBuilder builder = new StringBuilder();
        for (Box line : lines) if (!line.text.isEmpty()) builder.append(line.text).append('\n');
        return builder.toString();
    }

    private static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /** Releases ONNX sessions and workers; call on plugin teardown. */
    public void release() {
        executor.shutdownNow();
        synchronized (lock) {
            close(models == null ? null : models.det);
            close(models == null ? null : models.orient);
            close(models == null ? null : models.rec);
            close(models == null ? null : models.order);
            close(models == null ? null : models.tsrSplit);
            close(models == null ? null : models.tsrRel);
            models = null;
        }
    }

    private static void close(OrtSession session) {
        if (session != null) {
            try { session.close(); } catch (Exception ignored) { Log.w(TAG, "session close failed"); }
        }
    }
}
