package com.bigdrops.app.plugins;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Pure post-processing helpers ported from Apache 2.0 indra_ocr (ctc.py,
 * order_post.py, table_rel.py). Kept free of Android/ONNX types for JVM tests.
 */
final class IndraOcrMath {
    private static final int SAME_CELL = 0;
    private static final int SAME_ROW = 1;
    private static final int SAME_COL = 2;
    private static final int TAG_HEAD = 0;
    private static final int TAG_OUT = 1;

    private IndraOcrMath() {}

    static String ctcDecode(long[] ids, int length, List<String> vocab) {
        StringBuilder text = new StringBuilder();
        long previous = -1;
        int count = Math.min(length, ids.length);
        for (int i = 0; i < count; i += 1) {
            long id = ids[i];
            if (id != previous && id > 0 && id < vocab.size()) text.append(vocab.get((int) id));
            previous = id;
        }
        return text.toString().trim();
    }

    static float sigmoid(float value) {
        return 1f / (1f + (float) Math.exp(-value));
    }

    /** Pairwise reading order from the order model's [N,N] logits. */
    static int[] decodeOrder(float[] a, int n) {
        if (n <= 0) return new int[0];
        Integer[] boxed = new Integer[n];
        for (int i = 0; i < n; i += 1) boxed[i] = i;
        if (n == 1) return new int[]{0};
        double[] score = new double[n];
        for (int i = 0; i < n; i += 1) {
            double sum = 0;
            for (int j = 0; j < n; j += 1) {
                if (i == j) continue;
                sum += -Math.log1p(Math.exp(-a[i * n + j]));
                sum -= -Math.log1p(Math.exp(-a[j * n + i]));
            }
            score[i] = sum;
        }
        List<Integer> order = new ArrayList<>(Arrays.asList(boxed));
        order.sort(Comparator.comparingDouble((Integer i) -> -score[i]).thenComparingInt(i -> i));
        for (int sweep = 0; sweep < 4; sweep += 1) {
            boolean improved = false;
            for (int x : new ArrayList<>(order)) {
                List<Integer> rest = new ArrayList<>(order);
                rest.remove(Integer.valueOf(x));
                double[] gains = new double[rest.size() + 1];
                double running = 0;
                for (int k = 0; k < rest.size(); k += 1) {
                    running += -Math.log1p(Math.exp(-a[rest.get(k) * n + x]));
                    gains[k + 1] += running;
                }
                running = 0;
                for (int k = rest.size() - 1; k >= 0; k -= 1) {
                    running += -Math.log1p(Math.exp(-a[x * n + rest.get(k)]));
                    gains[k] += running;
                }
                int best = 0;
                for (int k = 1; k < gains.length; k += 1) if (gains[k] > gains[best]) best = k;
                int current = order.indexOf(x);
                if (best != current && gains[best] > gains[current] + 1e-6) {
                    order = new ArrayList<>(rest);
                    order.add(best, x);
                    improved = true;
                }
            }
            if (!improved) break;
        }
        int[] result = new int[n];
        for (int i = 0; i < n; i += 1) result[i] = order.get(i);
        return result;
    }

    /** Average-linkage clustering of positive same-group logits. */
    static List<List<Integer>> clusterAverage(float[] logits, int n) {
        List<List<Integer>> groups = new ArrayList<>();
        if (n == 0) return groups;
        for (int i = 0; i < n; i += 1) groups.add(new ArrayList<>(List.of(i)));
        while (groups.size() > 1) {
            int bestA = -1, bestB = -1;
            double bestMean = 0;
            for (int a = 0; a < groups.size(); a += 1) {
                for (int b = a + 1; b < groups.size(); b += 1) {
                    double sum = 0;
                    int count = 0;
                    for (int x : groups.get(a)) for (int y : groups.get(b)) {
                        sum += logits[x * n + y];
                        count += 1;
                    }
                    double mean = count == 0 ? 0 : sum / count;
                    if (mean > bestMean) {
                        bestMean = mean;
                        bestA = a;
                        bestB = b;
                    }
                }
            }
            if (bestA < 0) break;
            List<Integer> merged = new ArrayList<>(groups.get(bestA));
            merged.addAll(groups.get(bestB));
            groups.set(bestA, merged);
            groups.remove(bestB);
        }
        return groups;
    }

    private static float[][] meanLogit(float[] pair, List<List<Integer>> cells, int kind, int n) {
        int m = cells.size();
        float[][] out = new float[m][m];
        for (int a = 0; a < m; a += 1) {
            for (int b = 0; b < m; b += 1) {
                double sum = 0;
                int count = 0;
                for (int x : cells.get(a)) for (int y : cells.get(b)) {
                    sum += pair[kind * n * n + x * n + y];
                    count += 1;
                }
                out[a][b] = count == 0 ? -1f : (float) (sum / count);
            }
        }
        return out;
    }

    /** HTML table from tsr_rel pair/tag outputs, with rowspan/colspan expansion. */
    static String reconstructTable(float[] pair, float[] tags, float[][] boxes, String[] texts, int n) {
        if (n < 2 || pair.length < 3 * n * n || tags.length < 2 * n) return "";
        List<Integer> keep = new ArrayList<>();
        for (int i = 0; i < n; i += 1) if (tags[i * 2 + TAG_OUT] <= 0) keep.add(i);
        if (keep.size() < 2) return "";

        float[] sub = new float[keep.size() * keep.size()];
        for (int a = 0; a < keep.size(); a += 1) {
            for (int b = 0; b < keep.size(); b += 1) {
                sub[a * keep.size() + b] = pair[SAME_CELL * n * n + keep.get(a) * n + keep.get(b)];
            }
        }
        List<List<Integer>> cellGroups = clusterAverage(sub, keep.size());
        List<List<Integer>> cells = new ArrayList<>();
        for (List<Integer> group : cellGroups) {
            List<Integer> words = new ArrayList<>();
            for (int index : group) words.add(keep.get(index));
            cells.add(words);
        }
        int m = cells.size();
        if (m < 2) return "";

        float[][] cb = new float[m][4];
        for (int c = 0; c < m; c += 1) {
            cb[c][0] = Float.MAX_VALUE; cb[c][1] = Float.MAX_VALUE;
            cb[c][2] = -Float.MAX_VALUE; cb[c][3] = -Float.MAX_VALUE;
            for (int word : cells.get(c)) {
                cb[c][0] = Math.min(cb[c][0], boxes[word][0]);
                cb[c][1] = Math.min(cb[c][1], boxes[word][1]);
                cb[c][2] = Math.max(cb[c][2], boxes[word][2]);
                cb[c][3] = Math.max(cb[c][3], boxes[word][3]);
            }
        }
        float[] sameRowSub = new float[m * m];
        float[] sameColSub = new float[m * m];
        for (int a = 0; a < m; a += 1) {
            for (int b = 0; b < m; b += 1) {
                float r = 0f, col = 0f;
                int count = 0;
                for (int x : cells.get(a)) for (int y : cells.get(b)) {
                    r += pair[SAME_ROW * n * n + x * n + y];
                    col += pair[SAME_COL * n * n + x * n + y];
                    count += 1;
                }
                sameRowSub[a * m + b] = count == 0 ? -1f : r / count;
                sameColSub[a * m + b] = count == 0 ? -1f : col / count;
            }
        }
        List<List<Integer>> rowGroups = clusterAverage(sameRowSub, m);
        List<List<Integer>> colGroups = clusterAverage(sameColSub, m);
        rowGroups.sort(Comparator.comparingDouble((List<Integer> group) -> median(cb, group, 1)));
        colGroups.sort(Comparator.comparingDouble((List<Integer> group) -> median(cb, group, 0)));

        int rows = rowGroups.size();
        int cols = colGroups.size();
        if (rows < 1 || cols < 1) return "";
        float[] rowBandLo = new float[rows], rowBandHi = new float[rows];
        float[] colBandLo = new float[cols], colBandHi = new float[cols];
        for (int r = 0; r < rows; r += 1) {
            rowBandLo[r] = median(cb, rowGroups.get(r), 1);
            rowBandHi[r] = median(cb, rowGroups.get(r), 3);
        }
        for (int c = 0; c < cols; c += 1) {
            colBandLo[c] = median(cb, colGroups.get(c), 0);
            colBandHi[c] = median(cb, colGroups.get(c), 2);
        }
        int[] rowOf = new int[m], colOf = new int[m];
        for (int r = 0; r < rows; r += 1) for (int c : rowGroups.get(r)) rowOf[c] = r;
        for (int c = 0; c < cols; c += 1) for (int i : colGroups.get(c)) colOf[i] = c;

        int[][] occupied = new int[rows][cols];
        for (int[] row : occupied) Arrays.fill(row, -1);
        Map<Integer, int[]> anchors = new HashMap<>();
        Map<Integer, List<Integer>> anchorWords = new HashMap<>();
        for (int c = 0; c < m; c += 1) {
            int r0 = span(cb[c][1], cb[c][3], rowBandLo, rowBandHi, rowOf[c]);
            int r1 = span(cb[c][1], cb[c][3], rowBandLo, rowBandHi, rowOf[c], true);
            int c0 = span(cb[c][0], cb[c][2], colBandLo, colBandHi, colOf[c]);
            int c1 = span(cb[c][0], cb[c][2], colBandLo, colBandHi, colOf[c], true);
            boolean clash = false;
            for (int r = r0; r <= r1; r += 1) for (int k = c0; k <= c1; k += 1) if (occupied[r][k] >= 0) clash = true;
            if (clash) { r1 = r0; c1 = c0; }
            if (occupied[r0][c0] >= 0) {
                int owner = occupied[r0][c0];
                anchorWords.get(owner).addAll(cells.get(c));
                continue;
            }
            for (int r = r0; r <= r1; r += 1) for (int k = c0; k <= c1; k += 1) occupied[r][k] = c;
            anchors.put(c, new int[]{r0, c0, r1 - r0 + 1, c1 - c0 + 1});
            anchorWords.put(c, new ArrayList<>(cells.get(c)));
        }

        int headerRows = 0;
        for (int c : anchors.keySet()) {
            int r0 = anchors.get(c)[0];
            float head = 0;
            for (int word : anchorWords.get(c)) head = Math.max(head, tags[word * 2 + TAG_HEAD]);
            if (head > 0) headerRows = Math.max(headerRows, r0 + 1);
        }
        headerRows = Math.min(headerRows, rows - 1);

        StringBuilder html = new StringBuilder("<table>");
        for (int r = 0; r < rows; r += 1) {
            html.append("<tr>");
            for (int k = 0; k < cols; k += 1) {
                Integer owner = null;
                for (Map.Entry<Integer, int[]> entry : anchors.entrySet()) {
                    int[] a = entry.getValue();
                    if (r >= a[0] && r < a[0] + a[2] && k >= a[1] && k < a[1] + a[3]) { owner = entry.getKey(); break; }
                }
                String tag = r < headerRows ? "th" : "td";
                if (owner == null) {
                    html.append('<').append(tag).append("></").append(tag).append('>');
                    continue;
                }
                int[] bounds = anchors.get(owner);
                boolean firstCell = true;
                for (Map.Entry<Integer, int[]> entry : anchors.entrySet()) {
                    int[] a = entry.getValue();
                    if (a[0] < bounds[0] || a[1] < bounds[1]) {
                        if (r >= a[0] && r < a[0] + a[2] && k >= a[1] && k < a[1] + a[3]) firstCell = false;
                    }
                }
                if (!firstCell) continue;
                html.append('<').append(tag);
                if (bounds[2] > 1) html.append(" rowspan=\"").append(bounds[2]).append('"');
                if (bounds[3] > 1) html.append(" colspan=\"").append(bounds[3]).append('"');
                html.append('>').append(escape(cellText(anchorWords.get(owner), texts)))
                    .append("</").append(tag).append('>');
            }
            html.append("</tr>");
        }
        return html.append("</table>").toString();
    }

    private static float median(float[][] cb, List<Integer> group, int axis) {
        float[] values = new float[group.size()];
        for (int i = 0; i < group.size(); i += 1) values[i] = cb[group.get(i)][axis];
        Arrays.sort(values);
        int middle = values.length / 2;
        return values.length % 2 == 0 ? (values[middle - 1] + values[middle]) / 2f : values[middle];
    }

    private static int span(float lo, float hi, float[] bandLo, float[] bandHi, int own) {
        return span(lo, hi, bandLo, bandHi, own, false);
    }

    private static int span(float lo, float hi, float[] bandLo, float[] bandHi, int own, boolean upper) {
        int result = own;
        for (int i = 0; i < bandLo.length; i += 1) {
            float width = bandHi[i] - bandLo[i];
            if (width <= 0) continue;
            if (Math.min(hi, bandHi[i]) - Math.max(lo, bandLo[i]) > 0.5f * width) result = i;
        }
        if (upper) {
            for (int i = result; i < bandLo.length; i += 1) {
                float width = bandHi[i] - bandLo[i];
                if (width > 0 && Math.min(hi, bandHi[i]) - Math.max(lo, bandLo[i]) > 0.5f * width) result = i;
            }
        }
        return result;
    }

    private static String cellText(List<Integer> words, String[] texts) {
        List<Integer> sorted = new ArrayList<>(words);
        sorted.sort(Comparator.comparingInt(i -> i));
        StringBuilder text = new StringBuilder();
        for (int i : sorted) {
            if (i >= texts.length || texts[i].isEmpty()) continue;
            if (text.length() > 0) text.append(' ');
            text.append(texts[i]);
        }
        return text.toString();
    }

    private static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }
}
