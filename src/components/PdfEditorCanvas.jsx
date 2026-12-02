import React, { useEffect, useRef, useState } from 'react';
import { Type, Pencil, Highlighter, Square, Undo2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { pdfjsLib } from '../utils/pdfWorker';

export default function PdfEditorCanvas({ file, annotations, setAnnotations }) {
  const [numPages, setNumPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [mode, setMode] = useState('text'); // 'text' | 'draw' | 'highlight' | 'whiteout'
  const [color, setColor] = useState('#E5322D');
  const [fontSize, setFontSize] = useState(18);
  const [lineWidth, setLineWidth] = useState(3);
  const [pendingText, setPendingText] = useState(null); // { xNorm, yNorm, value }

  const bgCanvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const interactionRef = useRef({ active: false, points: [], startX: 0, startY: 0, curX: 0, curY: 0 });
  const pdfRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask = null;
    (async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      loadingTask = pdfjsLib.getDocument({ data: bytes });
      const pdf = await loadingTask.promise;
      if (cancelled) {
        loadingTask.destroy?.();
        return;
      }
      pdfRef.current = pdf;
      setNumPages(pdf.numPages);
      setCurrentPage(1);
    })();
    return () => {
      cancelled = true;
      pdfRef.current = null;
      loadingTask?.destroy?.();
    };
  }, [file]);

  // Render PDF background page
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!pdfRef.current) return;
      const page = await pdfRef.current.getPage(currentPage);
      const viewport = page.getViewport({ scale: 1.5 });
      if (cancelled) return;

      const bg = bgCanvasRef.current;
      const ov = overlayCanvasRef.current;
      if (!bg || !ov) return;

      bg.width = viewport.width;
      bg.height = viewport.height;
      ov.width = viewport.width;
      ov.height = viewport.height;

      await page.render({ canvasContext: bg.getContext('2d'), viewport }).promise;
      redrawOverlay();
    })();
    return () => {
      cancelled = true;
    };
  }, [currentPage, numPages]);

  const redrawOverlay = (previewShape = null) => {
    const ov = overlayCanvasRef.current;
    if (!ov) return;
    const ctx = ov.getContext('2d');
    ctx.clearRect(0, 0, ov.width, ov.height);

    const items = annotations[currentPage - 1] || [];
    const drawItem = (item) => {
      if (item.type === 'text') {
        ctx.fillStyle = item.color || '#111827';
        ctx.font = `${(item.fontSize || 18) * 1.5}px Inter, sans-serif`;
        ctx.fillText(item.text, item.xNorm * ov.width, item.yNorm * ov.height);
      } else if (item.type === 'rect') {
        ctx.save();
        ctx.globalAlpha = item.opacity ?? 1;
        if (item.fillColor) {
          ctx.fillStyle = item.fillColor;
          ctx.fillRect(
            item.xNorm * ov.width,
            item.yNorm * ov.height,
            item.wNorm * ov.width,
            item.hNorm * ov.height
          );
        }
        ctx.restore();
      } else if (item.type === 'path' && item.points?.length > 1) {
        ctx.strokeStyle = item.color || '#E5322D';
        ctx.lineWidth = (item.lineWidth || 3) * 1.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(item.points[0].xNorm * ov.width, item.points[0].yNorm * ov.height);
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i].xNorm * ov.width, item.points[i].yNorm * ov.height);
        }
        ctx.stroke();
      }
    };

    items.forEach(drawItem);
    if (previewShape) drawItem(previewShape);
  };

  useEffect(() => {
    redrawOverlay();
  }, [annotations, currentPage]);

  const getNormPos = (e) => {
    const ov = overlayCanvasRef.current;
    const rect = ov.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      xNorm: Math.min(1, Math.max(0, (cx - rect.left) / rect.width)),
      yNorm: Math.min(1, Math.max(0, (cy - rect.top) / rect.height)),
    };
  };

  const addAnnotation = (item) => {
    const pageIdx = currentPage - 1;
    setAnnotations((prev) => ({
      ...prev,
      [pageIdx]: [...(prev[pageIdx] || []), item],
    }));
  };

  const handlePointerDown = (e) => {
    const pos = getNormPos(e);
    if (mode === 'text') {
      setPendingText({ xNorm: pos.xNorm, yNorm: pos.yNorm, value: '' });
      return;
    }
    interactionRef.current = {
      active: true,
      points: [pos],
      startX: pos.xNorm,
      startY: pos.yNorm,
      curX: pos.xNorm,
      curY: pos.yNorm,
    };
  };

  const handlePointerMove = (e) => {
    if (!interactionRef.current.active) return;
    const pos = getNormPos(e);
    interactionRef.current.curX = pos.xNorm;
    interactionRef.current.curY = pos.yNorm;

    if (mode === 'draw') {
      interactionRef.current.points.push(pos);
      redrawOverlay({
        type: 'path',
        points: interactionRef.current.points,
        color,
        lineWidth,
      });
    } else if (mode === 'highlight' || mode === 'whiteout') {
      const { startX, startY, curX, curY } = interactionRef.current;
      redrawOverlay({
        type: 'rect',
        xNorm: Math.min(startX, curX),
        yNorm: Math.min(startY, curY),
        wNorm: Math.abs(curX - startX),
        hNorm: Math.abs(curY - startY),
        fillColor: mode === 'whiteout' ? '#FFFFFF' : '#FACC15',
        opacity: mode === 'whiteout' ? 1 : 0.4,
      });
    }
  };

  const handlePointerUp = () => {
    if (!interactionRef.current.active) return;
    interactionRef.current.active = false;
    const { startX, startY, curX, curY, points } = interactionRef.current;

    if (mode === 'draw' && points.length > 1) {
      addAnnotation({ type: 'path', points, color, lineWidth });
    } else if (mode === 'highlight' || mode === 'whiteout') {
      const wNorm = Math.abs(curX - startX);
      const hNorm = Math.abs(curY - startY);
      if (wNorm > 0.005 && hNorm > 0.005) {
        addAnnotation({
          type: 'rect',
          xNorm: Math.min(startX, curX),
          yNorm: Math.min(startY, curY),
          wNorm,
          hNorm,
          fillColor: mode === 'whiteout' ? '#FFFFFF' : '#FACC15',
          opacity: mode === 'whiteout' ? 1 : 0.4,
        });
      }
    }
  };

  const commitPendingText = () => {
    if (pendingText && pendingText.value.trim()) {
      addAnnotation({
        type: 'text',
        xNorm: pendingText.xNorm,
        yNorm: pendingText.yNorm,
        text: pendingText.value.trim(),
        color,
        fontSize,
      });
    }
    setPendingText(null);
  };

  const undoLast = () => {
    const pageIdx = currentPage - 1;
    setAnnotations((prev) => {
      const list = prev[pageIdx] || [];
      if (list.length === 0) return prev;
      return { ...prev, [pageIdx]: list.slice(0, -1) };
    });
  };

  const clearPage = () => {
    const pageIdx = currentPage - 1;
    setAnnotations((prev) => ({ ...prev, [pageIdx]: [] }));
  };

  return (
    <div className="pdf-editor-wrap">
      <div className="pdf-editor-toolbar">
        <div className="tool-btn-group">
          <button
            type="button"
            className={`ed-btn ${mode === 'text' ? 'active' : ''}`}
            onClick={() => setMode('text')}
          >
            <Type size={15} /> Add Text
          </button>
          <button
            type="button"
            className={`ed-btn ${mode === 'draw' ? 'active' : ''}`}
            onClick={() => setMode('draw')}
          >
            <Pencil size={15} /> Draw
          </button>
          <button
            type="button"
            className={`ed-btn ${mode === 'highlight' ? 'active' : ''}`}
            onClick={() => setMode('highlight')}
          >
            <Highlighter size={15} /> Highlight
          </button>
          <button
            type="button"
            className={`ed-btn ${mode === 'whiteout' ? 'active' : ''}`}
            onClick={() => setMode('whiteout')}
          >
            <Square size={15} /> White-out
          </button>
        </div>

        <div className="tool-btn-group">
          <input
            type="color"
            className="color-input-sm"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            title="Color"
          />
          {mode === 'text' && (
            <select
              className="select-sm"
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
            >
              <option value={12}>12px</option>
              <option value={16}>16px</option>
              <option value={20}>20px</option>
              <option value={28}>28px</option>
            </select>
          )}
          {mode === 'draw' && (
            <select
              className="select-sm"
              value={lineWidth}
              onChange={(e) => setLineWidth(Number(e.target.value))}
            >
              <option value={2}>Thin</option>
              <option value={4}>Medium</option>
              <option value={7}>Thick</option>
            </select>
          )}
          <button type="button" className="ed-btn" onClick={undoLast} title="Undo">
            <Undo2 size={15} />
          </button>
          <button type="button" className="ed-btn" onClick={clearPage} title="Clear Page">
            <Trash2 size={15} />
          </button>
        </div>

        <div className="tool-btn-group">
          <button
            type="button"
            className="ed-btn"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((p) => p - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="page-indicator">
            Page {currentPage} / {numPages}
          </span>
          <button
            type="button"
            className="ed-btn"
            disabled={currentPage >= numPages}
            onClick={() => setCurrentPage((p) => p + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="pdf-stage-scroll">
        <div className="pdf-stage-frame">
          <canvas ref={bgCanvasRef} className="pdf-bg-canvas" />
          <canvas
            ref={overlayCanvasRef}
            className="pdf-overlay-canvas"
            onMouseDown={handlePointerDown}
            onMouseMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onMouseLeave={handlePointerUp}
            onTouchStart={handlePointerDown}
            onTouchMove={handlePointerMove}
            onTouchEnd={handlePointerUp}
          />
          {pendingText && (
            <div
              className="floating-text-input"
              style={{
                left: `${Math.min(pendingText.xNorm * 100, 68)}%`,
                top: `${Math.max(6, Math.min(pendingText.yNorm * 100, 92))}%`,
              }}
            >
              <input
                autoFocus
                type="text"
                placeholder="Type text & press Enter"
                value={pendingText.value}
                onChange={(e) => setPendingText({ ...pendingText, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitPendingText();
                  if (e.key === 'Escape') setPendingText(null);
                }}
              />
              <button type="button" onClick={commitPendingText}>Add</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
