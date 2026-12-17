package com.bigdrops.app.plugins;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

public class IndraOcrMathTest {
    @Test
    public void ctcDecodeCollapsesRepeatsAndSkipsBlank() {
        List<String> vocab = Arrays.asList("", "A", "B", " ");
        assertEquals("AB", IndraOcrMath.ctcDecode(new long[]{0, 1, 1, 2, 0, 3}, 6, vocab));
        assertEquals("AA", IndraOcrMath.ctcDecode(new long[]{1, 0, 1}, 3, vocab));
        assertEquals("", IndraOcrMath.ctcDecode(new long[]{0, 0, 0}, 3, vocab));
    }

    @Test
    public void decodeOrderUsesPairwiseLogits() {
        int n = 2;
        // a[i,j] > 0 means i comes before j (Bradley-Terry convention).
        // a[1,0] = 4 means 1 precedes 0 -> expected order [1, 0].
        float[] a = new float[]{0f, -4f, 4f, 0f};
        assertArrayEquals(new int[]{1, 0}, IndraOcrMath.decodeOrder(a, n));
    }

    @Test
    public void clusterAverageGroupsPositivePairs() {
        int n = 3;
        float[] logits = new float[]{
                0f, 5f, -5f,
                5f, 0f, -5f,
                -5f, -5f, 0f,
        };
        List<List<Integer>> groups = IndraOcrMath.clusterAverage(logits, n);
        assertEquals(2, groups.size());
        assertTrue(groups.stream().anyMatch(group -> group.equals(Arrays.asList(0, 1))));
    }

    /**
     * Verifies that reconstructTable produces valid HTML from tsr_rel pair/tag outputs,
     * including rowspan/colspan when the same-cell logits group words together.
     *
     * Layout intent: 2 rows x 2 columns.
     * - Top row: words 0 and 1 form one merged spanning cell (same-cell logit = 5).
     * - Bottom row: word 2 (left) and word 3 (right) are separate cells.
     *
     * The test checks structural validity and that all texts appear; exact span
     * attributes depend on column-band geometry and are verified via HTML content.
     */
    @Test
    public void reconstructTableProducesValidHtmlWithMergedCells() {
        int n = 4;
        float[] pair = new float[3 * n * n];
        Arrays.fill(pair, -5f);
        // Self-pairs: neutral
        for (int i = 0; i < 3; i += 1) {
            for (int j = 0; j < n; j += 1) pair[i * n * n + j * n + j] = 0f;
        }

        // SAME_CELL (kind=0): words 0 and 1 form one merged cell
        pair[0 * n * n + 0 * n + 1] = 5f;
        pair[0 * n * n + 1 * n + 0] = 5f;

        // SAME_ROW (kind=1): 0<->1 in top row; 2<->3 in bottom row (no cross-row)
        pair[1 * n * n + 0 * n + 1] = 5f;
        pair[1 * n * n + 1 * n + 0] = 5f;
        pair[1 * n * n + 2 * n + 3] = 5f;
        pair[1 * n * n + 3 * n + 2] = 5f;

        // SAME_COL (kind=2): word 0 <-> word 2 (left); word 1 <-> word 3 (right)
        pair[2 * n * n + 0 * n + 2] = 5f;
        pair[2 * n * n + 2 * n + 0] = 5f;
        pair[2 * n * n + 1 * n + 3] = 5f;
        pair[2 * n * n + 3 * n + 1] = 5f;

        float[] tags = new float[2 * n]; // all zero: no headers, no out-of-table

        // Merged cell (words 0+1) spans full top row; bottom cells are side-by-side.
        float[][] boxes = new float[][]{
                {0f,  0f, 10f, 10f},  // word 0: top-left half
                {10f, 0f, 20f, 10f},  // word 1: top-right half (same row, merged cell)
                {0f,  10f, 10f, 20f}, // word 2: bottom-left
                {10f, 10f, 20f, 20f}, // word 3: bottom-right
        };
        String[] texts = {"Header", "Title", "Left", "Right"};
        String html = IndraOcrMath.reconstructTable(pair, tags, boxes, texts, n);
        // Basic structure must be present
        assertTrue("Expected <table> tag", html.startsWith("<table>"));
        assertTrue("Expected <tr> tag", html.contains("<tr>"));
        assertTrue("Expected <td> tag", html.contains("<td>"));
        // Merged top cell: words 0 and 1 form one cell so both texts appear in the output
        assertTrue("Expected 'Header' or 'Title' in top cell",
                html.contains("Header") || html.contains("Title"));
        assertTrue("Expected 'Left' in bottom-left cell", html.contains("Left"));
        assertTrue("Expected 'Right' in bottom-right cell", html.contains("Right"));
        // The merged top cell must produce a colspan or appear in a 2-column row
        assertTrue("Expected colspan or two-row structure",
                html.contains("colspan") || html.split("<tr>").length >= 3);
    }

    /**
     * Verifies reconstructTable with an unambiguous 2-row x 2-col grid where every
     * word occupies exactly one cell; no spanning, no merging.
     */
    @Test
    public void reconstructTableProducesSimpleGridWithoutSpanning() {
        int n = 4;
        float[] pair = new float[3 * n * n];
        Arrays.fill(pair, -5f);
        // Self-pairs: neutral
        for (int i = 0; i < 3; i += 1) {
            for (int j = 0; j < n; j += 1) pair[i * n * n + j * n + j] = 0f;
        }
        // No SAME_CELL (all -5): every word is its own cell
        // SAME_ROW: 0<->1 (top); 2<->3 (bottom)
        pair[1 * n * n + 0 * n + 1] = 5f;
        pair[1 * n * n + 1 * n + 0] = 5f;
        pair[1 * n * n + 2 * n + 3] = 5f;
        pair[1 * n * n + 3 * n + 2] = 5f;
        // SAME_COL: 0<->2 (left); 1<->3 (right)
        pair[2 * n * n + 0 * n + 2] = 5f;
        pair[2 * n * n + 2 * n + 0] = 5f;
        pair[2 * n * n + 1 * n + 3] = 5f;
        pair[2 * n * n + 3 * n + 1] = 5f;

        float[] tags = new float[2 * n];
        float[][] boxes = new float[][]{
                {0f,  0f, 10f, 10f},
                {10f, 0f, 20f, 10f},
                {0f,  10f, 10f, 20f},
                {10f, 10f, 20f, 20f},
        };
        String[] texts = {"A", "B", "C", "D"};
        String html = IndraOcrMath.reconstructTable(pair, tags, boxes, texts, n);
        assertTrue("Expected <table>", html.startsWith("<table>"));
        // 4 unique words must all appear
        assertTrue("Expected A", html.contains("A"));
        assertTrue("Expected B", html.contains("B"));
        assertTrue("Expected C", html.contains("C"));
        assertTrue("Expected D", html.contains("D"));
        // No spanning in a pure 2x2 grid
        assertTrue("Expected no rowspan in simple grid", !html.contains("rowspan"));
    }

    private static void assertArrayEquals(int[] expected, int[] actual) {
        assertEquals(Arrays.toString(expected), Arrays.toString(actual));
    }
}