package com.infitac.n5;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Fully offline on-device PDF & Screenshot Chinese/English OCR engine.
 * Uses Android's built-in PdfRenderer (PDFium) + bundled ML Kit Chinese OCR
 * + two-column / same-row bounding-box layout reconstruction.
 */
public final class OcrLayoutEngine {

    public interface ProgressListener {
        void onProgress(String message);
    }

    public static final class ScanResult {
        public final String fileName;
        public final String method;
        public final int pageCount;
        public final String text;

        public ScanResult(String fileName, String method, int pageCount, String text) {
            this.fileName = fileName;
            this.method = method;
            this.pageCount = pageCount;
            this.text = text;
        }
    }

    private static final class BoxLine {
        final String text;
        final float left;
        final float top;
        final float right;
        final float bottom;
        final float cx;
        final float cy;
        final float height;

        BoxLine(String text, Rect r) {
            this.text = text.trim();
            this.left = r.left;
            this.top = r.top;
            this.right = r.right;
            this.bottom = r.bottom;
            this.cx = (r.left + r.right) * 0.5f;
            this.cy = (r.top + r.bottom) * 0.5f;
            this.height = Math.max(8f, r.height());
        }
    }

    private static final Pattern DISCLAIMER_LINE_RE = Pattern.compile(
            "^(?:These pieces of information are Private|IMPORTANT:\\s*Although the content|对手版军表|私人资料|武器表|WEAPONS?\\s*CHART|WEAPON\\s*TABLE|名称\\s+射程\\s+PS\\b|NAME\\s+RANGE\\s+PS\\b)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern GROUP_DIVIDER_RE = Pattern.compile(
            "^(?:(?:COMBAT\\s*)?GROUP|战斗群|戰鬥群)\\s*#?\\s*\\d+(?:\\b|$)",
            Pattern.CASE_INSENSITIVE
    );

    private final TextRecognizer recognizer;

    public OcrLayoutEngine() {
        this.recognizer = TextRecognition.getClient(
                new ChineseTextRecognizerOptions.Builder().build()
        );
    }

    public void close() {
        try {
            recognizer.close();
        } catch (Exception ignored) {
        }
    }

    public static String resolveDisplayName(Context ctx, Uri uri) {
        return queryDisplayName(ctx.getContentResolver(), uri);
    }

    public static boolean isPdfDocument(Context ctx, Uri uri, String fileName) {
        String lowerName = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        String mime = ctx.getContentResolver().getType(uri);
        String lowerMime = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        return lowerName.endsWith(".pdf") || lowerMime.contains("pdf");
    }

    public ScanResult scanUri(Context ctx, Uri uri, ProgressListener progress) throws Exception {
        ContentResolver cr = ctx.getContentResolver();
        String fileName = queryDisplayName(cr, uri);
        String mime = cr.getType(uri);
        String lowerName = fileName.toLowerCase(Locale.ROOT);
        String lowerMime = mime == null ? "" : mime.toLowerCase(Locale.ROOT);

        // Plain text file
        if (lowerName.endsWith(".txt") || lowerMime.startsWith("text/")) {
            progress.onProgress("读取文本文件...");
            String txt = readAllUtf8(cr, uri);
            return new ScanResult(fileName, "txt_file", 1, txt);
        }

        // PDF file (image-only OR vector PDF — PdfRenderer handles BOTH reliably!)
        if (lowerName.endsWith(".pdf") || lowerMime.contains("pdf")) {
            return scanPdfUri(ctx, cr, uri, fileName, progress);
        }

        // Image screenshot (PNG / JPG / WEBP)
        return scanImageUri(cr, uri, fileName, progress);
    }

    public ScanResult scanImageFile(
            File imgFile,
            String fileName,
            ProgressListener progress
    ) throws Exception {
        if (imgFile == null || !imgFile.exists()) {
            throw new IllegalStateException("未找到待识别的图片文件");
        }
        progress.onProgress("正在离线 OCR 识别截图...");
        Bitmap bmp = null;
        Bitmap scaled = null;
        try {
            bmp = BitmapFactory.decodeFile(imgFile.getAbsolutePath());
            if (bmp == null) throw new IllegalStateException("图片解码失败，请确认是 PNG/JPG 图片或 PDF");
            Bitmap target = bmp;
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            if (w > 2600) {
                float r = 2400f / w;
                scaled = Bitmap.createScaledBitmap(bmp, Math.round(w * r), Math.round(h * r), true);
                target = scaled;
            }
            String text = ocrBitmapWithLayout(target);
            return new ScanResult(fileName, "mlkit_image_ocr", 1, text.trim());
        } finally {
            if (scaled != null && scaled != bmp) scaled.recycle();
            if (bmp != null) bmp.recycle();
        }
    }

    public ScanResult scanPdfFile(
            File pdfFile,
            String fileName,
            ProgressListener progress
    ) throws Exception {
        if (pdfFile == null || !pdfFile.exists()) {
            throw new IllegalStateException("未找到待识别的 PDF 文件");
        }
        try (ParcelFileDescriptor pfd = ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY);
             PdfRenderer renderer = new PdfRenderer(pfd)) {
            int totalPages = renderer.getPageCount();
            if (totalPages <= 0) {
                throw new IllegalStateException("PDF 页数为 0");
            }
            int limit = Math.min(totalPages, 12);
            StringBuilder fullText = new StringBuilder();

            for (int i = 0; i < limit; i++) {
                progress.onProgress("正在离线 OCR 识别第 " + (i + 1) + " / " + limit + " 页...");
                PdfRenderer.Page page = renderer.openPage(i);
                Bitmap bmp = null;
                try {
                    int pw = Math.max(1, page.getWidth());
                    int ph = Math.max(1, page.getHeight());
                    // Render around 2000-2200px wide for crisp Chinese + tiny stat-table digits
                    float scale = Math.min(3.5f, Math.max(2.4f, 2100f / pw));
                    int bw = Math.min(2600, Math.round(pw * scale));
                    int bh = Math.min(3800, Math.round(ph * scale));
                    bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
                    Canvas canvas = new Canvas(bmp);
                    canvas.drawColor(Color.WHITE);
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

                    String pageText = ocrBitmapWithLayout(bmp);
                    if (!pageText.isEmpty()) {
                        if (fullText.length() > 0) fullText.append("\n\n");
                        fullText.append(pageText);
                    }
                } finally {
                    if (bmp != null) bmp.recycle();
                    page.close();
                }
            }
            return new ScanResult(fileName, "mlkit_pdf_ocr", limit, fullText.toString().trim());
        }
    }

    private ScanResult scanPdfUri(
            Context ctx,
            ContentResolver cr,
            Uri uri,
            String fileName,
            ProgressListener progress
    ) throws Exception {
        // Copy content:// stream to a seekable local temp file (required for WeChat/Downloads URIs)
        File tmpPdf = new File(ctx.getCacheDir(), "infi_scan_" + System.currentTimeMillis() + ".pdf");
        try {
            progress.onProgress("正在读取 PDF 文件...");
            try (InputStream in = cr.openInputStream(uri);
                 FileOutputStream out = new FileOutputStream(tmpPdf)) {
                if (in == null) throw new IllegalStateException("无法打开选中的 PDF 文件");
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
            }
            return scanPdfFile(tmpPdf, fileName, progress);
        } finally {
            // Clean up temp PDF immediately
            //noinspection ResultOfMethodCallIgnored
            tmpPdf.delete();
        }
    }

    private ScanResult scanImageUri(
            ContentResolver cr,
            Uri uri,
            String fileName,
            ProgressListener progress
    ) throws Exception {
        progress.onProgress("正在离线 OCR 识别截图...");
        Bitmap bmp = null;
        Bitmap scaled = null;
        try (InputStream in = cr.openInputStream(uri)) {
            if (in == null) throw new IllegalStateException("无法打开选中的图片文件");
            bmp = BitmapFactory.decodeStream(in);
            if (bmp == null) throw new IllegalStateException("图片解码失败，请确认是 PNG/JPG 图片或 PDF");

            Bitmap target = bmp;
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            if (w > 2600) {
                float r = 2400f / w;
                scaled = Bitmap.createScaledBitmap(bmp, Math.round(w * r), Math.round(h * r), true);
                target = scaled;
            }
            String text = ocrBitmapWithLayout(target);
            return new ScanResult(fileName, "mlkit_image_ocr", 1, text.trim());
        } finally {
            if (scaled != null && scaled != bmp) scaled.recycle();
            if (bmp != null) bmp.recycle();
        }
    }

    private String ocrBitmapWithLayout(Bitmap bmp) throws Exception {
        InputImage img = InputImage.fromBitmap(bmp, 0);
        Text visionText = Tasks.await(recognizer.process(img));
        return reconstructPageText(visionText, bmp.getWidth(), bmp.getHeight());
    }

    /**
     * Reconstruct crisp reading order from ML Kit bounding boxes:
     *  - Peels official Infinity Army bottom disclaimer blocks BEFORE two-column detection
     *  - Splits horizontally across "GROUP 1" / "GROUP 2" / "战斗群 1" dividers into independent bands
     *  - Detects two-column Infinity printable PDF pages (header -> left col -> right col -> footer)
     *  - Re-merges horizontally split stat-table fragments on the same visual row!
     */
    private static String reconstructPageText(Text visionText, int pageWidth, int pageHeight) {
        List<BoxLine> all = new ArrayList<>();
        for (Text.TextBlock block : visionText.getTextBlocks()) {
            for (Text.Line line : block.getLines()) {
                Rect r = line.getBoundingBox();
                String t = line.getText();
                if (r != null && t != null && !t.trim().isEmpty()) {
                    all.add(new BoxLine(t, r));
                }
            }
        }
        if (all.isEmpty()) return "";

        float midX = pageWidth * 0.495f;
        float footerCut = pageHeight * 0.96f;

        // Pull full-width disclaimer/footer lines (e.g. Page 2 "These pieces of information are Private...")
        // into footer BEFORE running two-column detection on the cards sitting above them.
        for (BoxLine b : all) {
            if (DISCLAIMER_LINE_RE.matcher(b.text).find()) {
                footerCut = Math.min(footerCut, b.top - 6f);
            }
        }

        List<BoxLine> nonFooter = new ArrayList<>();
        List<BoxLine> footer = new ArrayList<>();
        List<BoxLine> groupDividers = new ArrayList<>();

        for (BoxLine b : all) {
            if (b.top >= footerCut) {
                footer.add(b);
            } else {
                nonFooter.add(b);
                if (b.left < pageWidth * 0.28f && GROUP_DIVIDER_RE.matcher(b.text).find()) {
                    groupDividers.add(b);
                }
            }
        }

        StringBuilder sb = new StringBuilder();

        if (!groupDividers.isEmpty()) {
            Collections.sort(groupDividers, new Comparator<BoxLine>() {
                @Override
                public int compare(BoxLine a, BoxLine b) {
                    return Float.compare(a.cy, b.cy);
                }
            });

            BoxLine firstG = groupDividers.get(0);
            float firstTol = Math.max(8f, firstG.height * 0.6f);
            List<BoxLine> topHeader = new ArrayList<>();
            for (BoxLine b : nonFooter) {
                if (b.cy < firstG.cy - firstTol) {
                    topHeader.add(b);
                }
            }
            appendSection(sb, mergeRowsToText(topHeader));

            for (int gIdx = 0; gIdx < groupDividers.size(); gIdx++) {
                BoxLine gLine = groupDividers.get(gIdx);
                BoxLine nextG = (gIdx + 1 < groupDividers.size()) ? groupDividers.get(gIdx + 1) : null;
                float gTol = Math.max(8f, gLine.height * 0.6f);
                float nextUpper = nextG != null ? (nextG.cy - Math.max(8f, nextG.height * 0.6f)) : footerCut;

                List<BoxLine> dividerRow = new ArrayList<>();
                List<BoxLine> bandItems = new ArrayList<>();
                for (BoxLine b : nonFooter) {
                    if (Math.abs(b.cy - gLine.cy) <= gTol) {
                        dividerRow.add(b);
                    } else if (b.cy > gLine.cy + gTol && b.cy < nextUpper) {
                        bandItems.add(b);
                    }
                }
                appendSection(sb, mergeRowsToText(dividerRow));
                appendSection(sb, formatBandTwoColAware(bandItems, midX, pageWidth, pageHeight, false));
            }
        } else {
            appendSection(sb, formatBandTwoColAware(nonFooter, midX, pageWidth, pageHeight, true));
        }

        appendSection(sb, mergeRowsToText(footer));
        return sb.toString().trim();
    }

    private static String formatBandTwoColAware(
            List<BoxLine> bandItems,
            float midX,
            int pageWidth,
            int pageHeight,
            boolean peelTopBanner
    ) {
        if (bandItems.isEmpty()) return "";

        float headerCut = -1f;
        List<BoxLine> body = bandItems;

        if (peelTopBanner) {
            float minRightTop = pageHeight;
            boolean foundRightStart = false;
            for (BoxLine b : bandItems) {
                // True right-column card text starts near center gutter, NOT a far-right points cap ("300")
                if (b.left >= midX - pageWidth * 0.02f && b.left < pageWidth * 0.78f) {
                    if (b.top < minRightTop) {
                        minRightTop = b.top;
                        foundRightStart = true;
                    }
                }
            }
            if (foundRightStart) {
                headerCut = minRightTop - Math.max(8f, pageHeight * 0.008f);
                body = new ArrayList<>();
                for (BoxLine b : bandItems) {
                    if (b.bottom > headerCut) body.add(b);
                }
            }
        }

        int leftCount = 0;
        int rightCount = 0;
        int crossingCount = 0;
        for (BoxLine b : body) {
            if (b.left < midX - pageWidth * 0.04f && b.right > midX + pageWidth * 0.04f) {
                crossingCount++;
            } else if (b.cx < midX) {
                leftCount++;
            } else {
                rightCount++;
            }
        }

        boolean isTwoColumn = leftCount >= 4
                && rightCount >= 4
                && crossingCount <= Math.max(3, (int) (body.size() * 0.06f));

        if (!isTwoColumn) {
            return mergeRowsToText(bandItems);
        }

        List<BoxLine> header = new ArrayList<>();
        List<BoxLine> leftCol = new ArrayList<>();
        List<BoxLine> rightCol = new ArrayList<>();

        for (BoxLine b : bandItems) {
            if (peelTopBanner && headerCut > 0f && b.bottom <= headerCut) {
                header.add(b);
            } else if (b.cx < midX) {
                leftCol.add(b);
            } else {
                rightCol.add(b);
            }
        }

        StringBuilder sb = new StringBuilder();
        appendSection(sb, mergeRowsToText(header));
        appendSection(sb, mergeRowsToText(leftCol));
        appendSection(sb, mergeRowsToText(rightCol));
        return sb.toString().trim();
    }

    private static void appendSection(StringBuilder sb, String part) {
        if (part == null || part.isEmpty()) return;
        if (sb.length() > 0) sb.append('\n');
        sb.append(part);
    }

    /**
     * Cluster OCR fragments that sit on the same visual horizontal row and sort left-to-right.
     * Crucial for wide-spaced Infinity stat rows ("4-4  16  13  11  13  3  3  1  2").
     */
    private static String mergeRowsToText(List<BoxLine> items) {
        if (items.isEmpty()) return "";
        List<BoxLine> sorted = new ArrayList<>(items);
        Collections.sort(sorted, new Comparator<BoxLine>() {
            @Override
            public int compare(BoxLine a, BoxLine b) {
                return Float.compare(a.cy, b.cy);
            }
        });

        List<List<BoxLine>> rows = new ArrayList<>();
        List<Float> rowCy = new ArrayList<>();
        List<Float> rowH = new ArrayList<>();

        for (BoxLine it : sorted) {
            int matchIdx = -1;
            for (int i = rows.size() - 1; i >= 0; i--) {
                // Tighten vertical row merge tolerance (0.42x) so tightly stacked 7pt "MOV CC BS"
                // header rows and "6-2 20 14..." value rows in official Infinity Army cards never fuse!
                float tol = Math.max(it.height, rowH.get(i)) * 0.42f;
                if (Math.abs(it.cy - rowCy.get(i)) <= tol) {
                    matchIdx = i;
                    break;
                }
                if (it.cy - rowCy.get(i) > tol * 2.5f) break;
            }
            if (matchIdx >= 0) {
                rows.get(matchIdx).add(it);
                int cnt = rows.get(matchIdx).size();
                rowCy.set(matchIdx, (rowCy.get(matchIdx) * (cnt - 1) + it.cy) / cnt);
                rowH.set(matchIdx, Math.max(rowH.get(matchIdx), it.height));
            } else {
                List<BoxLine> nr = new ArrayList<>();
                nr.add(it);
                rows.add(nr);
                rowCy.add(it.cy);
                rowH.add(it.height);
            }
        }

        StringBuilder out = new StringBuilder();
        for (List<BoxLine> row : rows) {
            Collections.sort(row, new Comparator<BoxLine>() {
                @Override
                public int compare(BoxLine a, BoxLine b) {
                    return Float.compare(a.left, b.left);
                }
            });
            StringBuilder line = new StringBuilder();
            for (BoxLine seg : row) {
                if (line.length() > 0) line.append(' ');
                line.append(seg.text);
            }
            if (out.length() > 0) out.append('\n');
            out.append(line.toString().replaceAll("\\s+", " ").trim());
        }
        return out.toString();
    }

    private static String queryDisplayName(ContentResolver cr, Uri uri) {
        try (Cursor c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.trim().isEmpty()) return name;
            }
        } catch (Exception ignored) {
        }
        String last = uri.getLastPathSegment();
        return last != null ? last : "document.pdf";
    }

    private static String readAllUtf8(ContentResolver cr, Uri uri) throws Exception {
        try (InputStream in = cr.openInputStream(uri);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            if (in == null) return "";
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
