const ACI_COLORS = {
  1: '#FF0000',
  2: '#EAB308',
  3: '#22C55E',
  4: '#06B6D4',
  5: '#3B82F6',
  6: '#D946EF',
  7: '#111827',
  8: '#6B7280',
  9: '#9CA3AF',
};

const THEMES = {
  paper: { bg: '#FFFFFF', defaultStroke: '#111827', grid: '#F3F4F6' },
  blueprint: { bg: '#0F3D75', defaultStroke: '#FFFFFF', grid: 'rgba(255,255,255,0.08)' },
  dark: { bg: '#181A20', defaultStroke: '#38BDF8', grid: 'rgba(255,255,255,0.05)' },
};

let libreDwgPromise = null;

async function getLibreDwg() {
  if (!libreDwgPromise) {
    libreDwgPromise = (async () => {
      const { LibreDwg } = await import('@mlightcad/libredwg-web');
      const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
      return await LibreDwg.create(`${base}wasm/`);
    })();
  }
  return libreDwgPromise;
}

/**
 * Lightweight ASCII DXF parser for ENTITIES section.
 */
export function parseDxfEntities(dxfText) {
  const lines = dxfText.split(/\r?\n/);
  const entities = [];

  let i = 0;
  let inEntities = false;
  let current = null;
  let polylineEntity = null;

  while (i + 1 < lines.length) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    i += 2;

    if (code === '0' && val === 'SECTION') continue;
    if (code === '2' && val === 'ENTITIES') {
      inEntities = true;
      continue;
    }
    if (code === '0' && val === 'ENDSEC' && inEntities) {
      if (current) entities.push(current);
      if (polylineEntity) entities.push(polylineEntity);
      break;
    }
    if (!inEntities) continue;

    if (code === '0') {
      if (val === 'VERTEX' && polylineEntity) {
        current = { type: 'VERTEX' };
        continue;
      }
      if (val === 'SEQEND' && polylineEntity) {
        if (current && current.type === 'VERTEX') {
          polylineEntity.points.push({ x: current.x || 0, y: current.y || 0 });
          current = null;
        }
        entities.push(polylineEntity);
        polylineEntity = null;
        continue;
      }
      if (current && current.type === 'VERTEX' && polylineEntity) {
        polylineEntity.points.push({ x: current.x || 0, y: current.y || 0 });
        current = null;
      } else if (current) {
        entities.push(current);
        current = null;
      }

      if (val === 'POLYLINE') {
        polylineEntity = { type: 'LWPOLYLINE', points: [], closed: false, colorIndex: 7 };
      } else if (
        ['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'SPLINE', 'TEXT', 'MTEXT', 'ELLIPSE', 'POINT'].includes(val)
      ) {
        current = { type: val, points: [], colorIndex: 7 };
      }
      continue;
    }

    if (!current && !polylineEntity) continue;
    const target = current || polylineEntity;

    const num = parseFloat(val);
    switch (code) {
      case '8':
        target.layer = val;
        break;
      case '62':
        target.colorIndex = parseInt(val, 10);
        break;
      case '10':
        if (target.type === 'LWPOLYLINE' || target.type === 'SPLINE') {
          target._pendingX = num;
        } else {
          target.x = num;
          target.x1 = num;
        }
        break;
      case '20':
        if (target.type === 'LWPOLYLINE' || target.type === 'SPLINE') {
          target.points.push({ x: target._pendingX || 0, y: num });
        } else {
          target.y = num;
          target.y1 = num;
        }
        break;
      case '11':
        target.x2 = num;
        break;
      case '21':
        target.y2 = num;
        break;
      case '40':
        target.r = num;
        target.height = num;
        break;
      case '41':
        target.ratio = num;
        break;
      case '50':
        target.startAngle = num;
        break;
      case '51':
        target.endAngle = num;
        break;
      case '70':
        if (target.type === 'LWPOLYLINE' && (parseInt(val, 10) & 1) === 1) {
          target.closed = true;
        }
        break;
      case '1':
        target.text = val;
        break;
      default:
        break;
    }
  }

  return entities;
}

function mapDwgEntity(ent) {
  if (!ent || !ent.type) return null;
  const colorIndex = ent.colorIndex ?? 7;

  switch (ent.type) {
    case 'LINE':
      return {
        type: 'LINE',
        x1: ent.startPoint?.x ?? 0,
        y1: ent.startPoint?.y ?? 0,
        x2: ent.endPoint?.x ?? 0,
        y2: ent.endPoint?.y ?? 0,
        colorIndex,
      };
    case 'CIRCLE':
      return {
        type: 'CIRCLE',
        x: ent.center?.x ?? 0,
        y: ent.center?.y ?? 0,
        r: ent.radius ?? 0,
        colorIndex,
      };
    case 'ARC': {
      // LibreDWG angles are in radians; convert to degrees for unified renderer
      const toDeg = (rad) => ((rad || 0) * 180) / Math.PI;
      return {
        type: 'ARC',
        x: ent.center?.x ?? 0,
        y: ent.center?.y ?? 0,
        r: ent.radius ?? 0,
        startAngle: toDeg(ent.startAngle),
        endAngle: toDeg(ent.endAngle),
        colorIndex,
      };
    }
    case 'LWPOLYLINE':
    case 'POLYLINE':
    case '2D_POLYLINE':
    case '3D_POLYLINE':
      return {
        type: 'LWPOLYLINE',
        points: (ent.vertices || []).map((v) => ({ x: v.x ?? 0, y: v.y ?? 0 })),
        closed: Boolean((ent.flag ?? 0) & 1 || ent.closed),
        colorIndex,
      };
    case 'SPLINE':
      return {
        type: 'SPLINE',
        points: (ent.fitPoints?.length ? ent.fitPoints : ent.controlPoints || []).map((v) => ({
          x: v.x ?? 0,
          y: v.y ?? 0,
        })),
        colorIndex,
      };
    case 'ELLIPSE':
      return {
        type: 'ELLIPSE',
        x: ent.center?.x ?? 0,
        y: ent.center?.y ?? 0,
        x2: ent.majorAxisEndPoint?.x ?? 10,
        y2: ent.majorAxisEndPoint?.y ?? 0,
        ratio: ent.axisRatio ?? 0.5,
        colorIndex,
      };
    case 'TEXT':
    case 'MTEXT':
      return {
        type: ent.type,
        x: ent.startPoint?.x ?? ent.insertionPoint?.x ?? ent.position?.x ?? 0,
        y: ent.startPoint?.y ?? ent.insertionPoint?.y ?? ent.position?.y ?? 0,
        height: ent.textHeight ?? ent.height ?? 3,
        text: ent.text ?? ent.contents ?? '',
        colorIndex,
      };
    case 'POINT':
      return {
        type: 'POINT',
        x: ent.position?.x ?? 0,
        y: ent.position?.y ?? 0,
        colorIndex,
      };
    default:
      return null;
  }
}

export async function parseDwgEntities(arrayBuffer) {
  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await getLibreDwg();
  const dwg = libredwg.dwg_read_data(arrayBuffer, Dwg_File_Type.DWG);
  if (!dwg) {
    throw new Error('Could not parse this binary .DWG file. It may be corrupted or an unsupported version.');
  }
  try {
    const db = libredwg.convert(dwg);
    const rawEntities = db?.entities || [];
    const mapped = [];
    for (const ent of rawEntities) {
      const m = mapDwgEntity(ent);
      if (m) mapped.push(m);
    }
    return mapped;
  } finally {
    libredwg.dwg_free(dwg);
  }
}

function computeBounds(entities) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const e of entities) {
    if (e.type === 'LINE') {
      expand(e.x1, e.y1);
      expand(e.x2, e.y2);
    } else if (e.type === 'CIRCLE' || e.type === 'ARC') {
      const r = e.r || 0;
      expand((e.x || 0) - r, (e.y || 0) - r);
      expand((e.x || 0) + r, (e.y || 0) + r);
    } else if (e.type === 'LWPOLYLINE' || e.type === 'SPLINE') {
      for (const p of e.points) expand(p.x, p.y);
    } else if (e.type === 'POINT' || e.type === 'TEXT' || e.type === 'MTEXT') {
      expand(e.x, e.y);
    } else if (e.type === 'ELLIPSE') {
      const rx = Math.hypot(e.x2 || 0, e.y2 || 0);
      expand((e.x || 0) - rx, (e.y || 0) - rx);
      expand((e.x || 0) + rx, (e.y || 0) + rx);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  }
  return { minX, minY, maxX, maxY };
}

export function renderEntitiesToCanvas(
  entities,
  { width = 1600, height = 1130, theme = 'paper', showGrid = true } = {}
) {
  const bounds = computeBounds(entities);
  const palette = THEMES[theme] || THEMES.paper;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  if (showGrid) {
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    const step = 40;
    for (let gx = 0; gx < width; gx += step) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let gy = 0; gy < height; gy += step) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }
  }

  const padding = 60;
  const dw = Math.max(bounds.maxX - bounds.minX, 1e-3);
  const dh = Math.max(bounds.maxY - bounds.minY, 1e-3);
  const scale = Math.min((width - padding * 2) / dw, (height - padding * 2) / dh);

  const offsetX = (width - dw * scale) / 2 - bounds.minX * scale;
  const offsetY = (height - dh * scale) / 2 + bounds.maxY * scale;

  const tx = (x) => x * scale + offsetX;
  const ty = (y) => -y * scale + offsetY;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const e of entities) {
    let stroke = ACI_COLORS[e.colorIndex] || palette.defaultStroke;
    if (theme !== 'paper' && e.colorIndex === 7) {
      stroke = palette.defaultStroke;
    }
    ctx.strokeStyle = stroke;
    ctx.fillStyle = stroke;
    ctx.lineWidth = Math.max(1.2, Math.min(2.4, width / 750));

    if (e.type === 'LINE') {
      ctx.beginPath();
      ctx.moveTo(tx(e.x1 || 0), ty(e.y1 || 0));
      ctx.lineTo(tx(e.x2 || 0), ty(e.y2 || 0));
      ctx.stroke();
    } else if (e.type === 'CIRCLE') {
      ctx.beginPath();
      ctx.arc(tx(e.x || 0), ty(e.y || 0), Math.max((e.r || 0) * scale, 0.5), 0, Math.PI * 2);
      ctx.stroke();
    } else if (e.type === 'ARC') {
      const start = (-(e.endAngle || 0) * Math.PI) / 180;
      const end = (-(e.startAngle || 0) * Math.PI) / 180;
      ctx.beginPath();
      ctx.arc(tx(e.x || 0), ty(e.y || 0), Math.max((e.r || 0) * scale, 0.5), start, end);
      ctx.stroke();
    } else if ((e.type === 'LWPOLYLINE' || e.type === 'SPLINE') && e.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(tx(e.points[0].x), ty(e.points[0].y));
      for (let idx = 1; idx < e.points.length; idx++) {
        ctx.lineTo(tx(e.points[idx].x), ty(e.points[idx].y));
      }
      if (e.closed) ctx.closePath();
      ctx.stroke();
    } else if ((e.type === 'TEXT' || e.type === 'MTEXT') && e.text) {
      const fontSize = Math.max(10, Math.min(36, (e.height || 3) * scale));
      ctx.font = `${fontSize}px Inter, sans-serif`;
      const cleanText = e.text.replace(/\\P/g, ' ').replace(/\{[^}]*;|}/g, '');
      ctx.fillText(cleanText, tx(e.x || 0), ty(e.y || 0));
    } else if (e.type === 'ELLIPSE') {
      const rx = Math.hypot(e.x2 || 0, e.y2 || 0) * scale;
      const ry = rx * (e.ratio || 0.5);
      const rot = -Math.atan2(e.y2 || 0, e.x2 || 0);
      ctx.beginPath();
      ctx.ellipse(tx(e.x || 0), ty(e.y || 0), Math.max(rx, 1), Math.max(ry, 1), rot, 0, Math.PI * 2);
      ctx.stroke();
    } else if (e.type === 'POINT') {
      ctx.beginPath();
      ctx.arc(tx(e.x || 0), ty(e.y || 0), 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return { canvas, entityCount: entities.length };
}

export async function renderCadFileToPng(file, options = {}) {
  const ext = file.name.split('.').pop().toLowerCase();
  const mimeType = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';

  if (ext === 'dwg') {
    const buffer = await file.arrayBuffer();
    const entities = await parseDwgEntities(buffer);
    const { canvas, entityCount } = renderEntitiesToCanvas(entities, options);
    const blob = await new Promise((res) => canvas.toBlob(res, mimeType, 0.94));
    if (!blob) throw new Error('Failed to render DWG drawing to image.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      blob,
      bytes,
      width: canvas.width,
      height: canvas.height,
      dataUrl: canvas.toDataURL(mimeType, 0.94),
      entityCount,
      isVectorCad: true,
      cadFormat: 'DWG',
    };
  }

  if (ext === 'dxf') {
    const text = await file.text();
    const entities = parseDxfEntities(text);
    const { canvas, entityCount } = renderEntitiesToCanvas(entities, options);
    const blob = await new Promise((res) => canvas.toBlob(res, mimeType, 0.94));
    if (!blob) throw new Error('Failed to render DXF drawing to image.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      blob,
      bytes,
      width: canvas.width,
      height: canvas.height,
      dataUrl: canvas.toDataURL(mimeType, 0.94),
      entityCount,
      isVectorCad: true,
      cadFormat: 'DXF',
    };
  }

  // Image / SVG CAD file
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new Error(`Could not load "${file.name}" as a CAD image.`));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 1200;
    canvas.height = img.naturalHeight || 900;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, mimeType, 0.94));
    if (!blob) throw new Error(`Failed to encode "${file.name}".`);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      blob,
      bytes,
      width: canvas.width,
      height: canvas.height,
      dataUrl: canvas.toDataURL(mimeType, 0.94),
      isVectorCad: false,
      cadFormat: ext.toUpperCase(),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
