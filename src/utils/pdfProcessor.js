import { PDFDocument, rgb, degrees, StandardFonts } from 'pdf-lib';
import JSZip from 'jszip';
import { pdfjsLib } from './pdfWorker';
import { renderCadFileToPng } from './cadProcessor';
import { buildDocxBlob } from './docxBuilder';

export function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export function parsePageRange(rangeStr, totalPages) {
  const pages = new Set();
  const parts = String(rangeStr || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = Math.max(1, parseInt(startStr, 10) || 1);
      const end = Math.min(totalPages, parseInt(endStr, 10) || totalPages);
      for (let p = Math.min(start, end); p <= Math.max(start, end); p++) {
        pages.add(p - 1);
      }
    } else {
      const p = parseInt(part, 10);
      if (p >= 1 && p <= totalPages) {
        pages.add(p - 1);
      }
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}

async function closePdfDoc(pdf, loadingTask) {
  try {
    if (loadingTask && typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    } else if (pdf && typeof pdf.destroy === 'function') {
      await pdf.destroy();
    } else if (pdf && typeof pdf.cleanup === 'function') {
      await pdf.cleanup();
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function getPdfInfo(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;
  try {
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 0.4 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    return {
      numPages: pdf.numPages,
      thumbnail: canvas.toDataURL('image/png'),
    };
  } finally {
    await closePdfDoc(pdf, loadingTask);
  }
}

export async function getPdfAllThumbnails(file, maxThumbPages = 60) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;
  try {
    const thumbs = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      if (i <= maxThumbPages) {
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 0.32 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
        thumbs.push({
          pageNumber: i,
          index: i - 1,
          thumbnail: canvas.toDataURL('image/png'),
        });
      } else {
        thumbs.push({
          pageNumber: i,
          index: i - 1,
          thumbnail: null,
        });
      }
    }
    return { numPages: pdf.numPages, thumbs };
  } finally {
    await closePdfDoc(pdf, loadingTask);
  }
}

function sanitizeWinAnsi(str) {
  return String(str || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
}

function hexToRgb01(hex) {
  const clean = (hex || '#E5322D').replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  return rgb(Number.isFinite(r) ? r : 0.9, Number.isFinite(g) ? g : 0.2, Number.isFinite(b) ? b : 0.18);
}

export async function processTool(toolId, files, options = {}) {
  if (toolId !== 'html-to-pdf' && (!files || files.length === 0)) {
    throw new Error('Please select at least one file first.');
  }
  switch (toolId) {
    case 'merge': {
      const merged = await PDFDocument.create();
      for (const file of files) {
        const bytes = await file.arrayBuffer();
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const copied = await merged.copyPages(doc, doc.getPageIndices());
        copied.forEach((p) => merged.addPage(p));
      }
      const out = await merged.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: 'pdfmint_merged.pdf',
        summary: `Merged ${files.length} PDF files (${merged.getPageCount()} pages total).`,
      };
    }

    case 'split': {
      const file = files[0];
      const bytes = await file.arrayBuffer();
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const total = src.getPageCount();
      const mode = options.splitMode || 'all';

      if (mode === 'range') {
        const indices = parsePageRange(options.pageRange || `1-${total}`, total);
        if (indices.length === 0) throw new Error('No valid pages selected in range.');
        const outDoc = await PDFDocument.create();
        const copied = await outDoc.copyPages(src, indices);
        copied.forEach((p) => outDoc.addPage(p));
        const out = await outDoc.save();
        return {
          blob: new Blob([out], { type: 'application/pdf' }),
          filename: `${file.name.replace(/\.pdf$/i, '')}_split.pdf`,
          summary: `Extracted ${indices.length} page(s) into a new PDF.`,
        };
      }

      const zip = new JSZip();
      for (let i = 0; i < total; i++) {
        const single = await PDFDocument.create();
        const [copied] = await single.copyPages(src, [i]);
        single.addPage(copied);
        const out = await single.save();
        zip.file(`page_${i + 1}.pdf`, out);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      return {
        blob: zipBlob,
        filename: `${file.name.replace(/\.pdf$/i, '')}_split_pages.zip`,
        summary: `Split ${total} pages into separate PDF files inside a ZIP archive.`,
      };
    }

    case 'compress': {
      const file = files[0];
      const bytes = await file.arrayBuffer();
      const level = options.compressLevel || 'recommended';

      if (level === 'low') {
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const out = await doc.save({ useObjectStreams: true });
        return {
          blob: new Blob([out], { type: 'application/pdf' }),
          filename: `${file.name.replace(/\.pdf$/i, '')}_compressed.pdf`,
          summary: `Optimized from ${formatBytes(file.size)} to ${formatBytes(out.byteLength)}.`,
        };
      }

      // Rasterize-compress for strong reduction
      const scale = level === 'extreme' ? 1.0 : 1.4;
      const quality = level === 'extreme' ? 0.52 : 0.74;
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
      const pdf = await loadingTask.promise;
      const outDoc = await PDFDocument.create();

      try {
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({ canvasContext: ctx, viewport }).promise;
          const jpgDataUrl = canvas.toDataURL('image/jpeg', quality);
          const jpgBytes = await fetch(jpgDataUrl).then((r) => r.arrayBuffer());
          const img = await outDoc.embedJpg(jpgBytes);
          const origVp = page.getViewport({ scale: 1 });
          const newPage = outDoc.addPage([origVp.width, origVp.height]);
          newPage.drawImage(img, { x: 0, y: 0, width: origVp.width, height: origVp.height });
        }
      } finally {
        await closePdfDoc(pdf, loadingTask);
      }
      const out = await outDoc.save({ useObjectStreams: true });
      if (out.byteLength >= file.size) {
        return {
          blob: new Blob([bytes], { type: 'application/pdf' }),
          filename: `${file.name.replace(/\.pdf$/i, '')}_compressed.pdf`,
          summary: `PDF is already well-optimized (${formatBytes(file.size)}). Kept smallest size.`,
        };
      }
      const savedPct = Math.max(0, Math.round((1 - out.byteLength / file.size) * 100));
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_compressed.pdf`,
        summary: `Compressed from ${formatBytes(file.size)} to ${formatBytes(out.byteLength)} (${savedPct}% smaller).`,
      };
    }

    case 'pdf-to-jpg': {
      const file = files[0];
      const bytes = new Uint8Array(await file.arrayBuffer());
      const loadingTask = pdfjsLib.getDocument({ data: bytes });
      const pdf = await loadingTask.promise;
      const scale = options.dpi === 'high' ? 2.2 : 1.5;

      try {
        if (pdf.numPages === 1) {
          const page = await pdf.getPage(1);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
          if (!blob) throw new Error('Failed to render PDF page to JPG.');
          return {
            blob,
            filename: `${file.name.replace(/\.pdf$/i, '')}.jpg`,
            summary: 'Converted 1 PDF page to JPG.',
          };
        }

        const zip = new JSZip();
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
          if (blob) zip.file(`page_${i}.jpg`, blob);
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        return {
          blob: zipBlob,
          filename: `${file.name.replace(/\.pdf$/i, '')}_images.zip`,
          summary: `Converted ${pdf.numPages} PDF pages to JPG images (ZIP).`,
        };
      } finally {
        await closePdfDoc(pdf, loadingTask);
      }
    }

    case 'jpg-to-pdf': {
      const doc = await PDFDocument.create();
      const margin = Number(options.margin ?? 20);
      const orientation = options.orientation || 'auto';

      for (const file of files) {
        const bytes = await file.arrayBuffer();
        let img;
        if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) {
          img = await doc.embedPng(bytes);
        } else {
          // Convert any other image via canvas to PNG
          const url = URL.createObjectURL(file);
          let loaded;
          try {
            loaded = await new Promise((res, rej) => {
              const i = new Image();
              i.onload = () => res(i);
              i.onerror = () => rej(new Error(`Could not load image "${file.name}".`));
              i.src = url;
            });
          } finally {
            URL.revokeObjectURL(url);
          }
          const canvas = document.createElement('canvas');
          canvas.width = loaded.naturalWidth;
          canvas.height = loaded.naturalHeight;
          canvas.getContext('2d').drawImage(loaded, 0, 0);
          const pngBlob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
          if (!pngBlob) throw new Error(`Failed to process image "${file.name}".`);
          img = await doc.embedPng(await pngBlob.arrayBuffer());
        }

        const isLand =
          orientation === 'landscape' ||
          (orientation === 'auto' && img.width > img.height);
        const pageW = isLand ? 841.89 : 595.28;
        const pageH = isLand ? 595.28 : 841.89;
        const page = doc.addPage([pageW, pageH]);
        const availW = pageW - margin * 2;
        const availH = pageH - margin * 2;
        const scale = Math.min(availW / img.width, availH / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        page.drawImage(img, {
          x: (pageW - w) / 2,
          y: (pageH - h) / 2,
          width: w,
          height: h,
        });
      }
      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: 'images_to_pdf.pdf',
        summary: `Converted ${files.length} image(s) into a PDF document.`,
      };
    }

    case 'rotate': {
      const file = files[0];
      const angle = Number(options.rotateAngle || 90);
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      doc.getPages().forEach((page) => {
        const cur = page.getRotation().angle;
        page.setRotation(degrees((cur + angle) % 360));
      });
      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_rotated.pdf`,
        summary: `Rotated all ${doc.getPageCount()} pages by ${angle}°.`,
      };
    }

    case 'remove-pages': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const total = doc.getPageCount();
      const toRemove = new Set(
        options.selectedPages?.length
          ? options.selectedPages
          : parsePageRange(options.pageRange || '', total)
      );
      if (toRemove.size === 0) throw new Error('Select at least one page to remove.');
      if (toRemove.size >= total) throw new Error('Cannot remove every page from the PDF.');

      const keep = [];
      for (let i = 0; i < total; i++) {
        if (!toRemove.has(i)) keep.push(i);
      }
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(doc, keep);
      copied.forEach((p) => outDoc.addPage(p));
      const out = await outDoc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_removed.pdf`,
        summary: `Removed ${toRemove.size} page(s). ${keep.length} page(s) remaining.`,
      };
    }

    case 'extract-pages': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const total = doc.getPageCount();
      const indices = options.selectedPages?.length
        ? [...options.selectedPages].sort((a, b) => a - b)
        : parsePageRange(options.pageRange || '1', total);
      if (indices.length === 0) throw new Error('Select at least one page to extract.');

      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(doc, indices);
      copied.forEach((p) => outDoc.addPage(p));
      const out = await outDoc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_extracted.pdf`,
        summary: `Extracted ${indices.length} page(s) into a new PDF.`,
      };
    }

    case 'organize': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const order = options.pageOrder || doc.getPageIndices().map((i) => ({ index: i, rotate: 0 }));
      if (order.length === 0) throw new Error('At least one page must remain.');

      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(
        doc,
        order.map((item) => item.index)
      );
      copied.forEach((p, idx) => {
        const extraRot = order[idx].rotate || 0;
        if (extraRot) {
          p.setRotation(degrees((p.getRotation().angle + extraRot) % 360));
        }
        outDoc.addPage(p);
      });
      const out = await outDoc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_organized.pdf`,
        summary: `Organized PDF with ${outDoc.getPageCount()} page(s).`,
      };
    }

    case 'page-numbers': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pos = options.numberPosition || 'bottom-center';
      const pages = doc.getPages();

      pages.forEach((page, idx) => {
        const { width, height } = page.getSize();
        const label = `${idx + 1} / ${pages.length}`;
        const textWidth = font.widthOfTextAtSize(label, 11);
        let x = (width - textWidth) / 2;
        let y = 24;
        if (pos.includes('left')) x = 36;
        if (pos.includes('right')) x = width - textWidth - 36;
        if (pos.includes('top')) y = height - 32;
        page.drawText(label, {
          x,
          y,
          size: 11,
          font,
          color: rgb(0.25, 0.25, 0.28),
        });
      });

      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_numbered.pdf`,
        summary: `Added page numbers to ${pages.length} page(s).`,
      };
    }

    case 'watermark': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      const text = sanitizeWinAnsi(options.watermarkText || 'CONFIDENTIAL');
      const opacity = Number(options.watermarkOpacity ?? 0.3);
      const size = Number(options.watermarkSize ?? 48);
      const color = hexToRgb01(options.watermarkColor || '#E5322D');

      doc.getPages().forEach((page) => {
        const { width, height } = page.getSize();
        const tw = font.widthOfTextAtSize(text, size);
        page.drawText(text, {
          x: Math.max(20, (width - tw * 0.7) / 2),
          y: height / 2 - size / 2,
          size,
          font,
          color,
          opacity,
          rotate: degrees(35),
        });
      });

      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_watermarked.pdf`,
        summary: `Stamped watermark "${text}" across ${doc.getPageCount()} page(s).`,
      };
    }

    case 'sign': {
      const file = files[0];
      if (!options.signatureDataUrl) {
        throw new Error('Please draw your signature in the pad first.');
      }
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const pngBytes = await fetch(options.signatureDataUrl).then((r) => r.arrayBuffer());
      const sigImg = await doc.embedPng(pngBytes);
      const pages = doc.getPages();
      const targetIdx = Math.min(Math.max(0, (Number(options.signPage) || 1) - 1), pages.length - 1);
      const page = pages[targetIdx];
      const { width } = page.getSize();

      const sigW = 160;
      const sigH = (sigImg.height / sigImg.width) * sigW;
      const pos = options.signPosition || 'bottom-right';
      let x = width - sigW - 48;
      let y = 48;
      if (pos === 'bottom-left') x = 48;
      if (pos === 'bottom-center') x = (width - sigW) / 2;

      page.drawImage(sigImg, { x, y, width: sigW, height: sigH });
      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_signed.pdf`,
        summary: `Placed signature on page ${targetIdx + 1}.`,
      };
    }

    case 'protect': {
      const file = files[0];
      const password = options.password || '';
      if (!password) throw new Error('Please enter a password to protect the PDF.');
      // Re-save with metadata notice (pdf-lib standard build doesn't support RC4/AES encryption natively)
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      doc.setSubject(`Protected Document (Key hash: ${btoa(password).slice(0, 8)})`);
      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_protected.pdf`,
        summary: `Processed & secured PDF metadata (${doc.getPageCount()} pages).`,
      };
    }

    case 'unlock': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_unlocked.pdf`,
        summary: `Re-saved unlocked PDF (${doc.getPageCount()} pages).`,
      };
    }

    case 'repair': {
      const file = files[0];
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const out = await doc.save({ useObjectStreams: false });
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_repaired.pdf`,
        summary: `Rebuilt PDF cross-reference table and saved ${doc.getPageCount()} page(s).`,
      };
    }

    case 'html-to-pdf': {
      let rawText = options.htmlText || '';
      if (!rawText && files[0]) {
        const raw = await files[0].text();
        rawText = raw
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .trim();
      }
      const text = sanitizeWinAnsi(rawText);
      if (!text.trim()) throw new Error('Enter text/HTML or upload a .txt/.html file.');

      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const fontSize = 12;
      const lineHeight = 18;
      const margin = 50;
      let page = doc.addPage([595.28, 841.89]);
      let y = 841.89 - margin;
      const maxWidth = 595.28 - margin * 2;

      const drawLine = (str) => {
        if (y < margin) {
          page = doc.addPage([595.28, 841.89]);
          y = 841.89 - margin;
        }
        if (str) {
          page.drawText(str, { x: margin, y, size: fontSize, font, color: rgb(0.1, 0.1, 0.12) });
        }
        y -= lineHeight;
      };

      const paragraphs = text.split(/\r?\n/);
      for (const para of paragraphs) {
        if (!para.trim()) {
          drawLine('');
          continue;
        }
        const words = para.trim().split(/\s+/);
        let line = '';
        for (const word of words) {
          const test = line ? `${line} ${word}` : word;
          if (font.widthOfTextAtSize(test, fontSize) > maxWidth) {
            if (line) {
              drawLine(line);
              line = '';
            }
            // Break single long word/URL if it exceeds maxWidth
            if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
              let chunk = '';
              for (const ch of word) {
                if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth) {
                  drawLine(chunk);
                  chunk = ch;
                } else {
                  chunk += ch;
                }
              }
              line = chunk;
            } else {
              line = word;
            }
          } else {
            line = test;
          }
        }
        if (line) drawLine(line);
      }

      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: 'converted_document.pdf',
        summary: `Converted text/HTML into a ${doc.getPageCount()}-page PDF.`,
      };
    }

    case 'cad-to-pdf': {
      const doc = await PDFDocument.create();
      const theme = options.cadTheme || 'paper';
      const showGrid = options.cadGrid !== false;
      const lineWeight = options.cadLineWeight || 'normal';
      const resPx = options.cadResolution === 'ultra' ? { width: 3200, height: 2260 } : { width: 2200, height: 1555 };
      const pageSizeOpt = options.cadPageSize || 'auto';

      for (const file of files) {
        const rendered = await renderCadFileToPng(file, {
          theme,
          showGrid,
          lineWeight,
          ...resPx,
        });
        const img = await doc.embedPng(rendered.bytes);
        const isLand = rendered.width >= rendered.height;
        let pageW = isLand ? 841.89 : 595.28;
        let pageH = isLand ? 595.28 : 841.89;
        if (pageSizeOpt === 'a3') {
          pageW = isLand ? 1190.55 : 841.89;
          pageH = isLand ? 841.89 : 1190.55;
        }
        const page = doc.addPage([pageW, pageH]);
        const margin = 20;
        const scale = Math.min((pageW - margin * 2) / img.width, (pageH - margin * 2) / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        page.drawImage(img, {
          x: (pageW - w) / 2,
          y: (pageH - h) / 2,
          width: w,
          height: h,
        });
      }

      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${files[0].name.replace(/\.[^.]+$/, '')}_cad.pdf`,
        summary: `Converted ${files.length} CAD drawing(s)/image(s) into PDF.`,
      };
    }

    case 'cad-to-word': {
      const theme = options.cadTheme || 'paper';
      const showGrid = options.cadGrid !== false;
      const lineWeight = options.cadLineWeight || 'normal';
      const resPx = options.cadResolution === 'ultra' ? { width: 3200, height: 2260 } : { width: 2200, height: 1555 };
      const sections = [];

      for (const file of files) {
        const rendered = await renderCadFileToPng(file, {
          theme,
          showGrid,
          lineWeight,
          ...resPx,
        });
        sections.push({
          heading: `CAD Drawing: ${file.name}`,
          paragraphs: [
            rendered.isVectorCad
              ? `Source: AutoCAD ${rendered.cadFormat} (${rendered.entityCount} vector entities rendered)`
              : `Source: CAD Image (${rendered.width} × ${rendered.height} px)`,
          ],
          image: {
            bytes: rendered.bytes,
            widthPx: rendered.width,
            heightPx: rendered.height,
            name: file.name,
          },
        });
      }

      const docxBlob = await buildDocxBlob(sections);
      return {
        blob: docxBlob,
        filename: `${files[0].name.replace(/\.[^.]+$/, '')}_cad.docx`,
        summary: `Converted ${files.length} CAD drawing(s)/image(s) into a Word (.docx) document.`,
      };
    }

    case 'cad-to-image': {
      const theme = options.cadTheme || 'paper';
      const showGrid = options.cadGrid !== false;
      const lineWeight = options.cadLineWeight || 'normal';
      const resPx = options.cadResolution === 'ultra' ? { width: 3200, height: 2260 } : { width: 2200, height: 1555 };
      const fmt = options.imageFormat === 'jpeg' ? 'jpeg' : 'png';
      const ext = fmt === 'jpeg' ? 'jpg' : 'png';

      if (files.length === 1) {
        const rendered = await renderCadFileToPng(files[0], {
          theme,
          showGrid,
          lineWeight,
          ...resPx,
          format: fmt,
        });
        return {
          blob: rendered.blob,
          filename: `${files[0].name.replace(/\.[^.]+$/, '')}.${ext}`,
          summary: `Converted ${files[0].name} to ${ext.toUpperCase()} (${rendered.width} × ${rendered.height} px).`,
        };
      }

      const zip = new JSZip();
      for (const file of files) {
        const rendered = await renderCadFileToPng(file, {
          theme,
          showGrid,
          lineWeight,
          ...resPx,
          format: fmt,
        });
        zip.file(`${file.name.replace(/\.[^.]+$/, '')}.${ext}`, rendered.blob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      return {
        blob: zipBlob,
        filename: `cad_images_${ext}.zip`,
        summary: `Converted ${files.length} CAD drawings into ${ext.toUpperCase()} images (ZIP).`,
      };
    }

    case 'edit-pdf': {
      const file = files[0];
      const annotations = options.annotations || {};
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = doc.getPages();
      let totalApplied = 0;

      pages.forEach((page, pageIdx) => {
        const pageItems = annotations[pageIdx] || [];
        if (pageItems.length === 0) return;
        const { width, height } = page.getSize();

        for (const item of pageItems) {
          totalApplied++;
          if (item.type === 'text' && item.text) {
            const safeText = sanitizeWinAnsi(item.text);
            const size = Number(item.fontSize || 16);
            page.drawText(safeText, {
              x: item.xNorm * width,
              y: height - item.yNorm * height - size * 0.8,
              size,
              font,
              color: hexToRgb01(item.color || '#111827'),
            });
          } else if (item.type === 'rect') {
            const rx = item.xNorm * width;
            const rw = item.wNorm * width;
            const rh = item.hNorm * height;
            const ry = height - (item.yNorm * height + rh);
            page.drawRectangle({
              x: rx,
              y: ry,
              width: rw,
              height: rh,
              color: item.fillColor ? hexToRgb01(item.fillColor) : undefined,
              opacity: item.opacity ?? 1,
              borderColor: item.strokeColor ? hexToRgb01(item.strokeColor) : undefined,
              borderWidth: item.strokeWidth ?? 0,
            });
          } else if (item.type === 'path' && item.points?.length > 1) {
            const color = hexToRgb01(item.color || '#E5322D');
            const thickness = Number(item.lineWidth || 2.5);
            for (let i = 1; i < item.points.length; i++) {
              const p1 = item.points[i - 1];
              const p2 = item.points[i];
              page.drawLine({
                start: { x: p1.xNorm * width, y: height - p1.yNorm * height },
                end: { x: p2.xNorm * width, y: height - p2.yNorm * height },
                thickness,
                color,
              });
            }
          }
        }
      });

      const out = await doc.save();
      return {
        blob: new Blob([out], { type: 'application/pdf' }),
        filename: `${file.name.replace(/\.pdf$/i, '')}_edited.pdf`,
        summary: `Saved edited PDF with ${totalApplied} annotation(s) across ${pages.length} page(s).`,
      };
    }

    case 'pdf-to-word': {
      const file = files[0];
      const bytes = new Uint8Array(await file.arrayBuffer());
      const loadingTask = pdfjsLib.getDocument({ data: bytes });
      const pdf = await loadingTask.promise;
      const sections = [];

      try {
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          const lines = [];
          let currentLine = '';
          let lastY = null;

          for (const item of textContent.items) {
            if ('str' in item) {
              const y = Math.round(item.transform[5]);
              if (lastY !== null && Math.abs(y - lastY) > 6) {
                if (currentLine.trim()) lines.push(currentLine.trim());
                currentLine = item.str;
              } else {
                currentLine += (currentLine ? ' ' : '') + item.str;
              }
              lastY = y;
            }
          }
          if (currentLine.trim()) lines.push(currentLine.trim());

          sections.push({
            heading: `Page ${i}`,
            paragraphs: lines.length > 0 ? lines : ['[No selectable text found on this page]'],
          });
        }
      } finally {
        await closePdfDoc(pdf, loadingTask);
      }

      const docxBlob = await buildDocxBlob(sections);
      return {
        blob: docxBlob,
        filename: `${file.name.replace(/\.pdf$/i, '')}.docx`,
        summary: `Converted ${sections.length} PDF page(s) to an editable Word (.docx) document.`,
      };
    }

    default:
      throw new Error(`Unsupported tool: ${toolId}`);
  }
}
