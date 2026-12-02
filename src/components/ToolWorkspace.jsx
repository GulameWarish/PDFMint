import React, { useState, useRef, useEffect } from 'react';
import {
  Upload,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  RotateCw,
  Download,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Sparkles,
  PenTool,
} from 'lucide-react';
import ToolIcon from './ToolIcon';
import PdfEditorCanvas from './PdfEditorCanvas';
import {
  formatBytes,
  getPdfInfo,
  getPdfAllThumbnails,
  processTool,
} from '../utils/pdfProcessor';
import { renderCadFileToPng } from '../utils/cadProcessor';

function createSampleDxfFile() {
  const dxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    // Outer building walls
    '0', 'LWPOLYLINE', '8', 'WALLS', '62', '7', '70', '1',
    '10', '0', '20', '0',
    '10', '120', '20', '0',
    '10', '120', '20', '80',
    '10', '0', '20', '80',
    // Inner partition wall
    '0', 'LINE', '8', 'WALLS', '62', '7', '10', '60', '20', '0', '11', '60', '21', '50',
    '0', 'LINE', '8', 'WALLS', '62', '7', '10', '0', '20', '50', '11', '120', '21', '50',
    // Circular conference table
    '0', 'CIRCLE', '8', 'FURNITURE', '62', '4', '10', '30', '20', '25', '40', '12',
    // Door swing arc
    '0', 'ARC', '8', 'DOORS', '62', '1', '10', '60', '20', '50', '40', '15', '50', '0', '51', '90',
    // Labels
    '0', 'TEXT', '8', 'TEXT', '62', '5', '10', '14', '20', '62', '40', '4', '1', 'STUDIO FLOOR PLAN - CAD',
    '0', 'TEXT', '8', 'TEXT', '62', '3', '10', '14', '20', '8', '40', '3', '1', 'MEETING ROOM',
    '0', 'TEXT', '8', 'TEXT', '62', '3', '10', '74', '20', '24', '40', '3', '1', 'WORK AREA',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  return new File([dxf], 'sample_floor_plan.dxf', { type: 'application/dxf' });
}

export default function ToolWorkspace({ tool, initialFile, onConsumeInitialFile, onEditPdf, onBack }) {
  const [files, setFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  // Tool options
  const [splitMode, setSplitMode] = useState('all');
  const [pageRange, setPageRange] = useState('1-2');
  const [compressLevel, setCompressLevel] = useState('recommended');
  const [dpi, setDpi] = useState('standard');
  const [orientation, setOrientation] = useState('auto');
  const [margin, setMargin] = useState(20);
  const [rotateAngle, setRotateAngle] = useState(90);
  const [numberPosition, setNumberPosition] = useState('bottom-center');
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.3);
  const [watermarkSize, setWatermarkSize] = useState(48);
  const [watermarkColor, setWatermarkColor] = useState('#E5322D');
  const [password, setPassword] = useState('');
  const [htmlText, setHtmlText] = useState('');
  const [cadTheme, setCadTheme] = useState('paper');
  const [cadGrid, setCadGrid] = useState(true);
  const [cadLineWeight, setCadLineWeight] = useState('normal');
  const [cadResolution, setCadResolution] = useState('standard');
  const [cadPageSize, setCadPageSize] = useState('auto');
  const [imageFormat, setImageFormat] = useState('png');
  const [annotations, setAnnotations] = useState({});

  // Page thumbnails for remove / extract / organize
  const [pageThumbs, setPageThumbs] = useState([]);
  const [selectedPages, setSelectedPages] = useState([]);
  const [pageOrder, setPageOrder] = useState([]);
  const [loadingThumbs, setLoadingThumbs] = useState(false);

  // Signature pad
  const sigCanvasRef = useRef(null);
  const isDrawingRef = useRef(false);
  const [signPage, setSignPage] = useState(1);
  const [signPosition, setSignPosition] = useState('bottom-right');
  const [hasSignature, setHasSignature] = useState(false);

  const fileInputRef = useRef(null);
  const objectUrlsRef = useRef(new Set());

  const revokeAllObjectUrls = () => {
    objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    objectUrlsRef.current.clear();
  };

  useEffect(() => {
    return () => {
      revokeAllObjectUrls();
    };
  }, []);

  useEffect(() => {
    revokeAllObjectUrls();
    setFiles([]);
    setResult(null);
    setError('');
    setPageThumbs([]);
    setSelectedPages([]);
    setPageOrder([]);
    setHasSignature(false);
    setAnnotations({});
  }, [tool.id]);

  useEffect(() => {
    if (initialFile) {
      loadFiles([initialFile]);
      onConsumeInitialFile?.();
    }
  }, [initialFile]);

  // Re-render DXF/DWG previews when CAD theme/grid changes
  useEffect(() => {
    if (['cad-to-pdf', 'cad-to-word', 'cad-to-image'].includes(tool.id) && files.length > 0) {
      let cancelled = false;
      (async () => {
        const updated = await Promise.all(
          files.map(async (item) => {
            const lower = item.file.name.toLowerCase();
            if (lower.endsWith('.dxf') || lower.endsWith('.dwg')) {
              const rendered = await renderCadFileToPng(item.file, {
                theme: cadTheme,
                showGrid: cadGrid,
                lineWeight: cadLineWeight,
                width: 800,
                height: 565,
              });
              return { ...item, thumbnail: rendered.dataUrl, cadStats: rendered.entityCount };
            }
            return item;
          })
        );
        if (!cancelled) setFiles(updated);
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [cadTheme, cadGrid, cadLineWeight]);

  const isFileAccepted = (file) => {
    const ext = `.${file.name.split('.').pop().toLowerCase()}`;
    const rules = (tool.accept || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (rules.length === 0) return { ok: true };
    const mime = (file.type || '').toLowerCase();
    const matched = rules.some((rule) => {
      if (rule.startsWith('.')) return ext === rule;
      if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1));
      return mime === rule;
    });
    if (!matched) {
      return {
        ok: false,
        reason: `"${file.name}" is not a supported file type for ${tool.title}.`,
      };
    }
    return { ok: true };
  };

  const loadFiles = async (incomingList) => {
    const arr = Array.from(incomingList || []);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (arr.length === 0) return;

    const validFiles = [];
    for (const f of arr) {
      const check = isFileAccepted(f);
      if (!check.ok) {
        setError(check.reason);
        return;
      }
      validFiles.push(f);
    }

    setError('');
    if (result?.url) {
      URL.revokeObjectURL(result.url);
      objectUrlsRef.current.delete(result.url);
    }
    setResult(null);

    const enriched = await Promise.all(
      validFiles.map(async (file) => {
        const id = `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`;
        const lower = file.name.toLowerCase();
        let thumbnail = null;
        let numPages = null;
        let cadStats = null;

        try {
          if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
            const info = await getPdfInfo(file);
            thumbnail = info.thumbnail;
            numPages = info.numPages;
          } else if (lower.endsWith('.dxf') || lower.endsWith('.dwg')) {
            const rendered = await renderCadFileToPng(file, {
              theme: cadTheme,
              showGrid: cadGrid,
              lineWeight: cadLineWeight,
              width: 800,
              height: 565,
            });
            thumbnail = rendered.dataUrl;
            cadStats = rendered.entityCount;
          } else if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(lower)) {
            thumbnail = URL.createObjectURL(file);
            objectUrlsRef.current.add(thumbnail);
          }
        } catch {
          // Fallback to generic card if preview fails
        }

        return { id, file, thumbnail, numPages, cadStats };
      })
    );

    const nextFiles = tool.multiple ? [...files, ...enriched] : [enriched[0]];
    setFiles(nextFiles);

    if (['remove-pages', 'extract-pages', 'organize'].includes(tool.id) && nextFiles[0]) {
      setLoadingThumbs(true);
      try {
        const { thumbs } = await getPdfAllThumbnails(nextFiles[0].file);
        setPageThumbs(thumbs);
        setSelectedPages([]);
        setPageOrder(thumbs.map((t) => ({ index: t.index, rotate: 0, thumbnail: t.thumbnail })));
      } catch {
        setError('Could not load page previews for this PDF.');
      } finally {
        setLoadingThumbs(false);
      }
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    loadFiles(e.dataTransfer.files);
  };

  const moveFile = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= files.length) return;
    const copy = [...files];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setFiles(copy);
  };

  const removeFile = (id) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.thumbnail?.startsWith('blob:')) {
        URL.revokeObjectURL(target.thumbnail);
        objectUrlsRef.current.delete(target.thumbnail);
      }
      return prev.filter((f) => f.id !== id);
    });
  };

  const toggleSelectPage = (index) => {
    setSelectedPages((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  };

  const moveOrganizePage = (pos, dir) => {
    const target = pos + dir;
    if (target < 0 || target >= pageOrder.length) return;
    const copy = [...pageOrder];
    [copy[pos], copy[target]] = [copy[target], copy[pos]];
    setPageOrder(copy);
  };

  const rotateOrganizePage = (pos) => {
    setPageOrder((prev) =>
      prev.map((item, idx) => (idx === pos ? { ...item, rotate: (item.rotate + 90) % 360 } : item))
    );
  };

  const deleteOrganizePage = (pos) => {
    if (pageOrder.length <= 1) return;
    setPageOrder((prev) => prev.filter((_, idx) => idx !== pos));
  };

  // Signature pad handlers
  const getCanvasCoords = (e) => {
    const canvas = sigCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const startDraw = (e) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    isDrawingRef.current = true;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasCoords(e);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const draw = (e) => {
    if (!isDrawingRef.current) return;
    const canvas = sigCanvasRef.current;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasSignature(true);
  };

  const stopDraw = () => {
    isDrawingRef.current = false;
  };

  const clearSignature = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  const handleProcess = async () => {
    setError('');
    setProcessing(true);
    try {
      const signatureDataUrl =
        tool.id === 'sign' && hasSignature && sigCanvasRef.current
          ? sigCanvasRef.current.toDataURL('image/png')
          : null;

      const res = await processTool(
        tool.id,
        files.map((f) => f.file),
        {
          splitMode,
          pageRange,
          compressLevel,
          dpi,
          orientation,
          margin,
          rotateAngle,
          numberPosition,
          watermarkText,
          watermarkOpacity,
          watermarkSize,
          watermarkColor,
          password,
          htmlText,
          cadTheme,
          cadGrid,
          cadLineWeight,
          cadResolution,
          cadPageSize,
          imageFormat,
          annotations,
          selectedPages,
          pageOrder,
          signatureDataUrl,
          signPage,
          signPosition,
        }
      );
      const url = URL.createObjectURL(res.blob);
      objectUrlsRef.current.add(url);
      setResult({ ...res, url });
    } catch (err) {
      setError(err?.message || 'Something went wrong while processing your file.');
    } finally {
      setProcessing(false);
    }
  };

  const showUploadScreen = files.length === 0 && !tool.allowEmptyFileInput && !result;

  return (
    <div className="workspace-page">
      <div className="workspace-topbar">
        <button type="button" className="back-btn" onClick={onBack}>
          <ArrowLeft size={16} /> All PDF tools
        </button>
        <div className="workspace-title-pill">
          <ToolIcon toolId={tool.id} color={tool.color} bg={tool.bg} size={18} boxSize={32} />
          <span>{tool.title}</span>
        </div>
      </div>

      {result ? (
        <div className="result-card">
          <div className="result-icon">
            <CheckCircle2 size={48} color="#4CA752" />
          </div>
          <h2>Your file is ready!</h2>
          <p className="result-summary">{result.summary}</p>
          <div className="result-actions">
            <a href={result.url} download={result.filename} className="btn-primary-lg">
              <Download size={20} /> Download {result.filename.split('.').pop().toUpperCase()}
            </a>
            {result.filename.toLowerCase().endsWith('.pdf') && tool.id !== 'edit-pdf' && onEditPdf && (
              <button
                type="button"
                className="btn-edit-result"
                onClick={() => {
                  const pdfFile = new File([result.blob], result.filename, { type: 'application/pdf' });
                  onEditPdf(pdfFile);
                }}
              >
                <PenTool size={16} /> Edit this PDF directly →
              </button>
            )}
            <button
              type="button"
              className="btn-secondary-lg"
              onClick={() => {
                revokeAllObjectUrls();
                setResult(null);
                setFiles([]);
                setHasSignature(false);
                setAnnotations({});
              }}
            >
              Process another file
            </button>
          </div>
        </div>
      ) : showUploadScreen ? (
        <div
          className={`upload-stage ${dragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <h1 className="upload-title">{tool.title}</h1>
          <p className="upload-subtitle">{tool.description}</p>

          <input
            ref={fileInputRef}
            type="file"
            accept={tool.accept}
            multiple={tool.multiple}
            hidden
            onChange={(e) => loadFiles(e.target.files)}
          />

          <button
            type="button"
            className="btn-select-files"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={22} />
            {tool.id.startsWith('cad')
              ? 'Select CAD (.dwg, .dxf) or Image files'
              : tool.id === 'jpg-to-pdf'
              ? 'Select JPG / PNG images'
              : 'Select PDF files'}
          </button>

          <p className="upload-drop-hint">or drop files here</p>

          {tool.id.startsWith('cad') && (
            <button
              type="button"
              className="btn-sample-cad"
              onClick={() => loadFiles([createSampleDxfFile()])}
            >
              <Sparkles size={16} /> Try with Sample CAD Floor Plan (.dxf)
            </button>
          )}

          {error && (
            <div className="error-banner" style={{ marginTop: 18, maxWidth: 480 }}>
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="editor-layout">
          <div
            className="editor-canvas"
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
          >
            {tool.id === 'html-to-pdf' ? (
              <div className="html-editor-box">
                <div className="html-editor-header">
                  <strong>Enter Text or HTML content</strong>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Upload .txt / .html
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={tool.accept}
                    hidden
                    onChange={(e) => loadFiles(e.target.files)}
                  />
                </div>
                <textarea
                  className="html-textarea"
                  placeholder="Paste or type your document text here..."
                  value={htmlText}
                  onChange={(e) => setHtmlText(e.target.value)}
                />
                {files[0] && (
                  <p className="loaded-file-note">Loaded file: {files[0].file.name}</p>
                )}
              </div>
            ) : tool.id === 'edit-pdf' && files[0] ? (
              <PdfEditorCanvas
                file={files[0].file}
                annotations={annotations}
                setAnnotations={setAnnotations}
              />
            ) : ['remove-pages', 'extract-pages'].includes(tool.id) ? (
              <div>
                <div className="canvas-toolbar">
                  <span>
                    Click pages to {tool.id === 'remove-pages' ? 'remove' : 'extract'} ({selectedPages.length} selected)
                  </span>
                </div>
                {loadingThumbs ? (
                  <div className="loading-box"><Loader2 className="spin" /> Loading pages...</div>
                ) : (
                  <div className="page-thumb-grid">
                    {pageThumbs.map((p) => {
                      const active = selectedPages.includes(p.index);
                      return (
                        <button
                          key={p.index}
                          type="button"
                          className={`page-thumb-card ${active ? 'selected' : ''}`}
                          onClick={() => toggleSelectPage(p.index)}
                        >
                          {p.thumbnail ? (
                            <img src={p.thumbnail} alt={`Page ${p.pageNumber}`} />
                          ) : (
                            <div className="thumb-placeholder">Page {p.pageNumber}</div>
                          )}
                          <span>Page {p.pageNumber}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : tool.id === 'organize' ? (
              <div>
                <div className="canvas-toolbar">
                  <span>Reorder, rotate, or delete individual pages</span>
                </div>
                {loadingThumbs ? (
                  <div className="loading-box"><Loader2 className="spin" /> Loading pages...</div>
                ) : (
                  <div className="page-thumb-grid">
                    {pageOrder.map((item, pos) => (
                      <div key={`${item.index}-${pos}`} className="page-thumb-card organize">
                        {item.thumbnail ? (
                          <img
                            src={item.thumbnail}
                            alt={`Page ${item.index + 1}`}
                            style={{ transform: `rotate(${item.rotate}deg)` }}
                          />
                        ) : (
                          <div className="thumb-placeholder">Page {item.index + 1}</div>
                        )}
                        <span>Page {item.index + 1}</span>
                        <div className="organize-actions">
                          <button type="button" onClick={() => moveOrganizePage(pos, -1)} title="Move Left">←</button>
                          <button type="button" onClick={() => rotateOrganizePage(pos)} title="Rotate 90°">
                            <RotateCw size={13} />
                          </button>
                          <button type="button" onClick={() => deleteOrganizePage(pos)} title="Delete">
                            <Trash2 size={13} />
                          </button>
                          <button type="button" onClick={() => moveOrganizePage(pos, 1)} title="Move Right">→</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="file-cards-grid">
                {files.map((item, idx) => (
                  <div key={item.id} className="file-preview-card">
                    <div className="file-thumb-wrap">
                      {item.thumbnail ? (
                        <img src={item.thumbnail} alt={item.file.name} />
                      ) : (
                        <ToolIcon toolId={tool.id} color={tool.color} bg={tool.bg} size={36} boxSize={72} />
                      )}
                    </div>
                    <div className="file-meta">
                      <div className="file-name" title={item.file.name}>{item.file.name}</div>
                      <div className="file-sub">
                        {formatBytes(item.file.size)}
                        {item.numPages ? ` • ${item.numPages} page${item.numPages > 1 ? 's' : ''}` : ''}
                        {item.cadStats ? ` • ${item.cadStats.toLocaleString()} entities` : ''}
                      </div>
                    </div>
                    <div className="file-card-actions">
                      {tool.multiple && files.length > 1 && (
                        <>
                          <button type="button" onClick={() => moveFile(idx, -1)} disabled={idx === 0} title="Move up">
                            <ArrowUp size={14} />
                          </button>
                          <button type="button" onClick={() => moveFile(idx, 1)} disabled={idx === files.length - 1} title="Move down">
                            <ArrowDown size={14} />
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => removeFile(item.id)} title="Remove">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}

                {tool.multiple && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={tool.accept}
                      multiple
                      hidden
                      onChange={(e) => loadFiles(e.target.files)}
                    />
                    <button
                      type="button"
                      className="add-more-card"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Plus size={28} />
                      <span>Add more files</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <aside className="editor-sidebar">
            <h2 className="sidebar-title">{tool.title}</h2>

            <div className="sidebar-options">
              {tool.id === 'merge' && (
                <p className="sidebar-info">
                  Drag or use the arrow buttons on each card to arrange PDFs in the exact order you want.
                </p>
              )}

              {tool.id === 'split' && (
                <div className="option-group">
                  <label className="option-label">Split Mode</label>
                  <div className="radio-stack">
                    <label className="radio-card">
                      <input
                        type="radio"
                        checked={splitMode === 'all'}
                        onChange={() => setSplitMode('all')}
                      />
                      <span>Extract all pages (ZIP)</span>
                    </label>
                    <label className="radio-card">
                      <input
                        type="radio"
                        checked={splitMode === 'range'}
                        onChange={() => setSplitMode('range')}
                      />
                      <span>Select page range (PDF)</span>
                    </label>
                  </div>
                  {splitMode === 'range' && (
                    <input
                      type="text"
                      className="text-input"
                      value={pageRange}
                      onChange={(e) => setPageRange(e.target.value)}
                      placeholder="e.g. 1-3, 5"
                    />
                  )}
                </div>
              )}

              {tool.id === 'compress' && (
                <div className="option-group">
                  <label className="option-label">Compression Level</label>
                  <div className="radio-stack">
                    {[
                      { id: 'extreme', label: 'Extreme Compression', desc: 'Smallest size, lower DPI' },
                      { id: 'recommended', label: 'Recommended', desc: 'Good quality & strong reduction' },
                      { id: 'low', label: 'Less Compression', desc: 'Lossless stream optimization' },
                    ].map((lvl) => (
                      <label key={lvl.id} className="radio-card">
                        <input
                          type="radio"
                          checked={compressLevel === lvl.id}
                          onChange={() => setCompressLevel(lvl.id)}
                        />
                        <div>
                          <div>{lvl.label}</div>
                          <small>{lvl.desc}</small>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {tool.id === 'pdf-to-jpg' && (
                <div className="option-group">
                  <label className="option-label">Image Quality</label>
                  <select className="text-input" value={dpi} onChange={(e) => setDpi(e.target.value)}>
                    <option value="standard">Standard (150 DPI)</option>
                    <option value="high">High Resolution (220 DPI)</option>
                  </select>
                </div>
              )}

              {tool.id === 'jpg-to-pdf' && (
                <>
                  <div className="option-group">
                    <label className="option-label">Page Orientation</label>
                    <select
                      className="text-input"
                      value={orientation}
                      onChange={(e) => setOrientation(e.target.value)}
                    >
                      <option value="auto">Auto (Match Image)</option>
                      <option value="portrait">Portrait (A4)</option>
                      <option value="landscape">Landscape (A4)</option>
                    </select>
                  </div>
                  <div className="option-group">
                    <label className="option-label">Margin (pt)</label>
                    <select
                      className="text-input"
                      value={margin}
                      onChange={(e) => setMargin(Number(e.target.value))}
                    >
                      <option value={0}>No margin</option>
                      <option value={20}>Small margin</option>
                      <option value={48}>Large margin</option>
                    </select>
                  </div>
                </>
              )}

              {tool.id === 'rotate' && (
                <div className="option-group">
                  <label className="option-label">Rotation Angle</label>
                  <select
                    className="text-input"
                    value={rotateAngle}
                    onChange={(e) => setRotateAngle(Number(e.target.value))}
                  >
                    <option value={90}>90° Clockwise</option>
                    <option value={180}>180° Flip</option>
                    <option value={270}>90° Counter-clockwise</option>
                  </select>
                </div>
              )}

              {tool.id === 'page-numbers' && (
                <div className="option-group">
                  <label className="option-label">Position</label>
                  <select
                    className="text-input"
                    value={numberPosition}
                    onChange={(e) => setNumberPosition(e.target.value)}
                  >
                    <option value="bottom-center">Bottom Center</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="top-center">Top Center</option>
                    <option value="top-right">Top Right</option>
                  </select>
                </div>
              )}

              {tool.id === 'watermark' && (
                <>
                  <div className="option-group">
                    <label className="option-label">Watermark Text</label>
                    <input
                      type="text"
                      className="text-input"
                      value={watermarkText}
                      onChange={(e) => setWatermarkText(e.target.value)}
                    />
                  </div>
                  <div className="option-group">
                    <label className="option-label">Opacity ({Math.round(watermarkOpacity * 100)}%)</label>
                    <input
                      type="range"
                      min="0.1"
                      max="0.9"
                      step="0.05"
                      value={watermarkOpacity}
                      onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                    />
                  </div>
                  <div className="option-group">
                    <label className="option-label">Font Size & Color</label>
                    <div className="inline-row">
                      <input
                        type="number"
                        className="text-input"
                        min={16}
                        max={96}
                        value={watermarkSize}
                        onChange={(e) => setWatermarkSize(Number(e.target.value))}
                      />
                      <input
                        type="color"
                        className="color-input"
                        value={watermarkColor}
                        onChange={(e) => setWatermarkColor(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              {tool.id === 'sign' && (
                <>
                  <div className="option-group">
                    <div className="inline-between">
                      <label className="option-label">Draw Signature</label>
                      <button type="button" className="link-btn" onClick={clearSignature}>
                        Clear
                      </button>
                    </div>
                    <canvas
                      ref={sigCanvasRef}
                      width={280}
                      height={120}
                      className="sig-pad"
                      onMouseDown={startDraw}
                      onMouseMove={draw}
                      onMouseUp={stopDraw}
                      onMouseLeave={stopDraw}
                      onTouchStart={startDraw}
                      onTouchMove={draw}
                      onTouchEnd={stopDraw}
                    />
                  </div>
                  <div className="option-group">
                    <label className="option-label">Page Number & Position</label>
                    <div className="inline-row">
                      <input
                        type="number"
                        className="text-input"
                        min={1}
                        value={signPage}
                        onChange={(e) => setSignPage(Number(e.target.value))}
                        style={{ width: 70 }}
                      />
                      <select
                        className="text-input"
                        value={signPosition}
                        onChange={(e) => setSignPosition(e.target.value)}
                      >
                        <option value="bottom-right">Bottom Right</option>
                        <option value="bottom-center">Bottom Center</option>
                        <option value="bottom-left">Bottom Left</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              {tool.id === 'protect' && (
                <div className="option-group">
                  <label className="option-label">Set Password</label>
                  <input
                    type="password"
                    className="text-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                  />
                </div>
              )}

              {tool.id.startsWith('cad') && (
                <>
                  <div className="option-group">
                    <label className="option-label">CAD Render Style (DWG / DXF)</label>
                    <select
                      className="text-input"
                      value={cadTheme}
                      onChange={(e) => setCadTheme(e.target.value)}
                    >
                      <option value="paper">Paper White (Black Ink)</option>
                      <option value="blueprint">Blueprint Blue (White Lines)</option>
                      <option value="dark">AutoCAD Dark (Cyan Lines)</option>
                    </select>
                  </div>
                  <div className="inline-row">
                    <div className="option-group" style={{ flex: 1 }}>
                      <label className="option-label">Line Weight</label>
                      <select
                        className="text-input"
                        value={cadLineWeight}
                        onChange={(e) => setCadLineWeight(e.target.value)}
                      >
                        <option value="thin">Thin (Architectural)</option>
                        <option value="normal">Normal</option>
                        <option value="bold">Bold</option>
                      </select>
                    </div>
                    <div className="option-group" style={{ flex: 1 }}>
                      <label className="option-label">Resolution</label>
                      <select
                        className="text-input"
                        value={cadResolution}
                        onChange={(e) => setCadResolution(e.target.value)}
                      >
                        <option value="standard">HD (2200px)</option>
                        <option value="ultra">Ultra-HD (3200px)</option>
                      </select>
                    </div>
                  </div>
                  {tool.id === 'cad-to-pdf' && (
                    <div className="option-group">
                      <label className="option-label">PDF Sheet Size</label>
                      <select
                        className="text-input"
                        value={cadPageSize}
                        onChange={(e) => setCadPageSize(e.target.value)}
                      >
                        <option value="auto">A4 (Auto Orientation)</option>
                        <option value="a3">A3 Architectural Sheet</option>
                      </select>
                    </div>
                  )}
                  {tool.id === 'cad-to-image' && (
                    <div className="option-group">
                      <label className="option-label">Output Image Format</label>
                      <select
                        className="text-input"
                        value={imageFormat}
                        onChange={(e) => setImageFormat(e.target.value)}
                      >
                        <option value="png">PNG (Lossless)</option>
                        <option value="jpeg">JPG (Compact)</option>
                      </select>
                    </div>
                  )}
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={cadGrid}
                      onChange={(e) => setCadGrid(e.target.checked)}
                    />
                    <span>Include CAD Grid Lines</span>
                  </label>
                  <p className="sidebar-info">
                    Supports binary AutoCAD <strong>.DWG</strong>, <strong>.DXF</strong> vector drawings, and CAD images (<strong>PNG, JPG, SVG</strong>).
                  </p>
                </>
              )}

              {tool.id === 'edit-pdf' && (
                <p className="sidebar-info">
                  Use the toolbar above the page to <strong>Add Text</strong>, <strong>Draw</strong>, <strong>Highlight</strong>, or <strong>White-out</strong> areas directly on your PDF, then click <strong>Edit PDF →</strong> to save.
                </p>
              )}

              {tool.id === 'pdf-to-word' && (
                <p className="sidebar-info">
                  Extracts text from every PDF page and generates an editable <strong>.docx</strong> Word document.
                </p>
              )}

              {error && (
                <div className="error-banner">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn-process"
              disabled={processing}
              onClick={handleProcess}
            >
              {processing ? (
                <>
                  <Loader2 size={18} className="spin" /> Processing...
                </>
              ) : (
                `${tool.title} →`
              )}
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
