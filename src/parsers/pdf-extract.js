/**
 * Offline layout-aware PDF text extractor built on vendored pdf.js.
 * Properly reconstructs reading order for BOTH:
 *  - Two-column printable PDFs (e.g., Chinese/English Infinity list cards)
 *  - Single-column official Infinity Army PDFs
 */

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const mod = await import('../../vendor/pdfjs/pdf.min.mjs');
      mod.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return mod;
    })();
  }
  return pdfjsLibPromise;
}

function groupIntoLines(items, yTolerance = 3.2) {
  if (!items.length) return [];
  // Sort top-to-bottom (descending PDF y), then left-to-right (ascending x)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > yTolerance) return b.y - a.y;
    return a.x - b.x;
  });

  const lines = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = null;
    for (const it of line.items) {
      const s = it.str;
      if (!s) continue;
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        const spaceThreshold = Math.max(2.2, (it.h || 8) * 0.22);
        if (gap > spaceThreshold && !text.endsWith(' ') && !s.startsWith(' ')) {
          text += ' ';
        }
      }
      text += s;
      prevEnd = it.x + Math.max(it.w || 0, s.length * (it.h || 8) * 0.4);
    }
    return {
      y: line.y,
      xMin: line.items[0].x,
      xMax: line.items[line.items.length - 1].x + (line.items[line.items.length - 1].w || 0),
      text: text.replace(/\s+/g, ' ').trim(),
    };
  }).filter((l) => l.text.length > 0);
}

function formatBandTwoColAware(bandItems, midX, pageWidth, { peelTopBanner = false } = {}) {
  if (!bandItems.length) return '';

  let bodyItems = bandItems;
  let headerCutoff = Infinity;

  if (peelTopBanner) {
    // Identify where the right column's actual card text starts (near center gutter, not a far-right page cap like "300" at x=545)
    const rightColStarters = bandItems.filter((it) => it.x >= midX - 6 && it.x < pageWidth * 0.78);
    if (rightColStarters.length) {
      const rightTopY = Math.max(...rightColStarters.map((it) => it.y));
      headerCutoff = rightTopY + 10;
      bodyItems = bandItems.filter((it) => it.y <= headerCutoff);
    }
  }

  const leftItems = bodyItems.filter((it) => it.x + it.w * 0.5 < midX);
  const rightItems = bodyItems.filter((it) => it.x >= midX - 6);
  const crossingItems = bodyItems.filter((it) => it.x < midX - 10 && it.x + it.w > midX + 10);

  const isTwoColumn =
    leftItems.length >= 6 &&
    rightItems.length >= 6 &&
    crossingItems.length <= Math.max(3, bodyItems.length * 0.05);

  if (!isTwoColumn) {
    return groupIntoLines(bandItems).map((l) => l.text).join('\n');
  }

  const headerItems = [];
  const leftCol = [];
  const rightCol = [];

  for (const it of bandItems) {
    if (it.y > headerCutoff) {
      headerItems.push(it);
    } else if (it.x + it.w * 0.5 < midX) {
      leftCol.push(it);
    } else {
      rightCol.push(it);
    }
  }

  return [
    groupIntoLines(headerItems).map((l) => l.text).join('\n'),
    groupIntoLines(leftCol).map((l) => l.text).join('\n'),
    groupIntoLines(rightCol).map((l) => l.text).join('\n'),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Reorder a single PDF page's text items into clean reading order.
 * Exported separately so unit tests can verify two-column layout logic in Node!
 */
export function layoutItemsToText(rawItems, pageWidth, pageHeight) {
  const items = rawItems
    .filter((it) => it && typeof it.str === 'string' && it.str.trim().length > 0)
    .map((it) => {
      const tr = it.transform || [1, 0, 0, 1, it.x || 0, it.y || 0];
      return {
        str: it.str,
        x: tr[4],
        y: tr[5],
        w: it.width || 0,
        h: Math.abs(tr[3]) || it.height || 10,
      };
    });

  if (!items.length) return '';

  const effectivePageHeight = pageHeight || Math.max(842, ...items.map((it) => it.y + it.h));
  const midX = pageWidth * 0.49;
  let footerCutoff = effectivePageHeight * 0.04;

  // Detect official Infinity Army full-width disclaimer / footer / Weapons Chart blocks
  // (e.g. Page 2: "These pieces of information are Private..." OR "武器表" / "WEAPONS CHART")
  // so they NEVER pollute two-column detection for the unit cards sitting above them!
  const preLines = groupIntoLines(items);
  for (const ln of preLines) {
    if (
      /^(?:These pieces of information are Private|IMPORTANT:\s*Although the content|对手版军表|私人资料|武器表|WEAPONS?\s*CHART|WEAPON\s*TABLE|名称\s+射程\s+PS\b|NAME\s+RANGE\s+PS\b)/i.test(ln.text)
    ) {
      footerCutoff = Math.max(footerCutoff, ln.y + 6);
    }
  }

  const footerItems = items.filter((it) => it.y <= footerCutoff);
  const nonFooterItems = items.filter((it) => it.y > footerCutoff);

  // Split horizontally at full-width / left-aligned "GROUP 1" / "GROUP 2" / "战斗群 1" dividers
  // so multi-group single pages AND Page 2 headers (where cards start right below GROUP 2 near the top)
  // each get clean independent two-column reconstruction!
  const groupDividers = preLines.filter(
    (ln) =>
      ln.y > footerCutoff &&
      ln.xMin < pageWidth * 0.28 &&
      /^(?:(?:COMBAT\s*)?GROUP|战斗群|戰鬥群)\s*#?\s*\d+(?:\b|$)/i.test(ln.text)
  );

  const sections = [];

  if (groupDividers.length > 0) {
    const firstG = groupDividers[0];
    const topHeaderItems = nonFooterItems.filter((it) => it.y > firstG.y + 4);
    if (topHeaderItems.length) {
      sections.push(groupIntoLines(topHeaderItems).map((l) => l.text).join('\n'));
    }

    for (let gIdx = 0; gIdx < groupDividers.length; gIdx++) {
      const gLine = groupDividers[gIdx];
      const nextG = groupDividers[gIdx + 1];
      const dividerRowItems = nonFooterItems.filter((it) => Math.abs(it.y - gLine.y) <= 4);
      if (dividerRowItems.length) {
        sections.push(groupIntoLines(dividerRowItems).map((l) => l.text).join('\n'));
      }
      const lowerBound = nextG ? nextG.y + 4 : footerCutoff;
      const bandItems = nonFooterItems.filter((it) => it.y < gLine.y - 4 && it.y > lowerBound);
      const bandText = formatBandTwoColAware(bandItems, midX, pageWidth, { peelTopBanner: false });
      if (bandText) sections.push(bandText);
    }
  } else {
    const bandText = formatBandTwoColAware(nonFooterItems, midX, pageWidth, { peelTopBanner: true });
    if (bandText) sections.push(bandText);
  }

  if (footerItems.length) {
    const footerText = groupIntoLines(footerItems).map((l) => l.text).join('\n');
    if (footerText) sections.push(footerText);
  }

  return sections.filter(Boolean).join('\n');
}

export async function extractTextFromPdfFile(file) {
  const pdfjs = await getPdfJs();
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const content = await page.getTextContent();
    const pageText = layoutItemsToText(content.items, viewport.width, viewport.height);
    pages.push(pageText);
  }

  const fullText = pages.join('\n\n').trim();
  const nonSpaceChars = fullText.replace(/\s+/g, '').length;
  return {
    text: fullText,
    pageCount: pdf.numPages,
    isScanned: nonSpaceChars < 25,
    fileName: file.name || 'list.pdf',
  };
}

/**
 * Convert an image Blob/File into a normalized JPEG/PNG Data URL suitable for
 * DeepSeek Vision (`image_url`), downscaling oversized camera photos cleanly
 * while preserving razor-sharp Infinity stat table digits & Chinese text.
 */
export async function imageBlobToDataUrl(
  blobOrFile,
  { maxDim = 2048, quality = 0.88 } = {}
) {
  if (!blobOrFile) throw new Error('缺少图片文件');

  const readAsDataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(blob);
    });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return readAsDataUrl(blobOrFile);
  }

  let objectUrl = '';
  try {
    const mime = String(blobOrFile.type || '').toLowerCase();
    objectUrl = URL.createObjectURL(blobOrFile);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 0;
    const srcH = img.naturalHeight || img.height || 0;
    if (!srcW || !srcH) return readAsDataUrl(blobOrFile);

    // Keep already-compact PNG/JPEG/WebP lossless if well within dimension & size limits
    const alreadyCompact =
      Math.max(srcW, srcH) <= maxDim &&
      (blobOrFile.size || 0) > 0 &&
      blobOrFile.size <= 1200 * 1024 &&
      (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp');
    if (alreadyCompact) {
      return readAsDataUrl(blobOrFile);
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return readAsDataUrl(blobOrFile);

    // Fill white background so transparent PNGs never turn black in JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(img, 0, 0, dstW, dstH);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return readAsDataUrl(blobOrFile);
  } finally {
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Render PDF pages to high-resolution JPEG Data URLs via vendored pdf.js + <canvas>.
 * Serves as the resilient Vision fallback when DeepSeek Files API is unavailable
 * (e.g. third-party OpenAI-compatible proxy or CORS restriction).
 */
export async function renderPdfToImageDataUrls(
  fileOrBlob,
  { maxPages = 6, scale = 2.0, maxDim = 2048, quality = 0.88, onProgress = null } = {}
) {
  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持将 PDF 渲染为页面图片');
  }
  const pdfjs = await getPdfJs();
  const buf = await fileOrBlob.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  const limit = Math.min(pdf.numPages, Math.max(1, maxPages));
  const images = [];

  for (let p = 1; p <= limit; p++) {
    if (typeof onProgress === 'function') {
      onProgress(`正在渲染 PDF 第 ${p} / ${limit} 页...`);
    }
    const page = await pdf.getPage(p);
    const baseVp = page.getViewport({ scale: 1.0 });
    const rawScale = Math.min(scale, maxDim / Math.max(baseVp.width || 1, baseVp.height || 1));
    const vp = page.getViewport({ scale: Math.max(1.0, rawScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 Canvas 渲染 PDF 页面');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    images.push(canvas.toDataURL('image/jpeg', quality));
    canvas.width = 0;
    canvas.height = 0;
  }

  return {
    images,
    pageCount: pdf.numPages,
    renderedPages: limit,
    fileName: fileOrBlob.name || 'list.pdf',
  };
}
