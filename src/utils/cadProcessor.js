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

function transformPoint(pt, tf) {
  const sx = (pt.x - (tf.bx || 0)) * tf.sx;
  const sy = (pt.y - (tf.by || 0)) * tf.sy;
  const cos = Math.cos(tf.rot);
  const sin = Math.sin(tf.rot);
  return {
    x: sx * cos - sy * sin + tf.tx,
    y: sx * sin + sy * cos + tf.ty,
  };
}

function pickTextPoint(ent) {
  const sp = ent.startPoint || ent.insertionPoint || ent.position;
  const ep = ent.endPoint;
  if (
    ep &&
    Number.isFinite(ep.x) &&
    Number.isFinite(ep.y) &&
    (ent.halign || ent.valign || (sp && sp.x === 0 && sp.y === 0 && (ep.x !== 0 || ep.y !== 0)))
  ) {
    return ep;
  }
  return sp || { x: 0, y: 0 };
}

function mapDwgEntities(rawEntities, blockMap, outList, tf = { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0, bx: 0, by: 0 }, depth = 0) {
  if (!rawEntities || depth > 5) return;

  const scaleAvg = (Math.abs(tf.sx) + Math.abs(tf.sy)) / 2;
  const rotDeg = (tf.rot * 180) / Math.PI;

  for (const ent of rawEntities) {
    if (!ent || !ent.type) continue;
    const colorIndex = ent.colorIndex ?? 7;

    if (ent.type === 'INSERT') {
      const block = blockMap.get(ent.name);
      const ins = ent.insertionPoint || { x: 0, y: 0 };
      const sxRaw = ent.scale?.x ?? ent.xScale ?? 1;
      const syRaw = ent.scale?.y ?? ent.yScale ?? 1;
      const rot = ent.rotation || 0;
      const worldIns = transformPoint(ins, tf);

      if (block && block.entities?.length) {
        const bp = block.basePoint || { x: 0, y: 0 };
        const childTf = {
          tx: worldIns.x,
          ty: worldIns.y,
          sx: tf.sx * (sxRaw || 1),
          sy: tf.sy * (syRaw || 1),
          rot: tf.rot + rot,
          bx: bp.x || 0,
          by: bp.y || 0,
        };
        mapDwgEntities(block.entities, blockMap, outList, childTf, depth + 1);
      }

      if (ent.attribs?.length) {
        mapDwgEntities(ent.attribs, blockMap, outList, tf, depth + 1);
      }
      continue;
    }

    switch (ent.type) {
      case 'LINE': {
        const p1 = transformPoint(ent.startPoint || { x: 0, y: 0 }, tf);
        const p2 = transformPoint(ent.endPoint || { x: 0, y: 0 }, tf);
        outList.push({ type: 'LINE', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, colorIndex });
        break;
      }
      case 'CIRCLE': {
        const c = transformPoint(ent.center || { x: 0, y: 0 }, tf);
        outList.push({
          type: 'CIRCLE',
          x: c.x,
          y: c.y,
          r: (ent.radius ?? 0) * scaleAvg,
          colorIndex,
        });
        break;
      }
      case 'ARC': {
        const c = transformPoint(ent.center || { x: 0, y: 0 }, tf);
        const toDeg = (rad) => ((rad || 0) * 180) / Math.PI;
        outList.push({
          type: 'ARC',
          x: c.x,
          y: c.y,
          r: (ent.radius ?? 0) * scaleAvg,
          startAngle: toDeg(ent.startAngle) + rotDeg,
          endAngle: toDeg(ent.endAngle) + rotDeg,
          colorIndex,
        });
        break;
      }
      case 'LWPOLYLINE':
      case 'POLYLINE':
      case '2D_POLYLINE':
      case '3D_POLYLINE': {
        const pts = (ent.vertices || []).map((v) => transformPoint({ x: v.x ?? 0, y: v.y ?? 0 }, tf));
        if (pts.length > 1) {
          outList.push({
            type: 'LWPOLYLINE',
            points: pts,
            closed: Boolean((ent.flag ?? 0) & 1 || ent.closed),
            colorIndex,
          });
        }
        break;
      }
      case 'SPLINE': {
        const src = ent.fitPoints?.length ? ent.fitPoints : ent.controlPoints || [];
        const pts = src.map((v) => transformPoint({ x: v.x ?? 0, y: v.y ?? 0 }, tf));
        if (pts.length > 1) {
          outList.push({ type: 'SPLINE', points: pts, colorIndex });
        }
        break;
      }
      case 'ELLIPSE': {
        const c = transformPoint(ent.center || { x: 0, y: 0 }, tf);
        const maj = ent.majorAxisEndPoint || { x: 10, y: 0 };
        const cos = Math.cos(tf.rot);
        const sin = Math.sin(tf.rot);
        const mx = maj.x * tf.sx;
        const my = maj.y * tf.sy;
        outList.push({
          type: 'ELLIPSE',
          x: c.x,
          y: c.y,
          x2: mx * cos - my * sin,
          y2: mx * sin + my * cos,
          ratio: ent.axisRatio ?? 0.5,
          colorIndex,
        });
        break;
      }
      case 'SOLID':
      case '3DFACE': {
        const rawPts = [ent.firstCorner, ent.secondCorner, ent.thirdCorner, ent.fourthCorner].filter(Boolean);
        const pts = rawPts.map((p) => transformPoint(p, tf));
        if (pts.length >= 3) {
          outList.push({ type: 'LWPOLYLINE', points: pts, closed: true, colorIndex });
        }
        break;
      }
      case 'TEXT':
      case 'MTEXT':
      case 'ATTRIB': {
        const pt = transformPoint(pickTextPoint(ent), tf);
        const text = ent.text ?? ent.contents ?? '';
        if (text) {
          outList.push({
            type: 'TEXT',
            x: pt.x,
            y: pt.y,
            height: (ent.textHeight ?? ent.height ?? 3) * scaleAvg,
            text,
            colorIndex,
          });
        }
        break;
      }
      case 'POINT': {
        const p = transformPoint(ent.position || { x: 0, y: 0 }, tf);
        outList.push({ type: 'POINT', x: p.x, y: p.y, colorIndex });
        break;
      }
      default: {
        // Handle DIMENSION entities if they carry block geometry or definition points
        if (ent.type.includes('DIMENSION')) {
          if (ent.name && blockMap.has(ent.name)) {
            const block = blockMap.get(ent.name);
            if (block?.entities?.length) {
              mapDwgEntities(block.entities, blockMap, outList, tf, depth + 1);
            }
          } else if (ent.subDefinitionPoint1 && ent.subDefinitionPoint2) {
            const p1 = transformPoint(ent.subDefinitionPoint1, tf);
            const p2 = transformPoint(ent.subDefinitionPoint2, tf);
            outList.push({ type: 'LINE', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, colorIndex });
          }
        }
        break;
      }
    }
  }
}

function computeRobustDwgViewBox(db) {
  const xs = [];
  const ys = [];
  const push = (p) => {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      xs.push(p.x);
      ys.push(p.y);
    }
  };

  for (const e of db?.entities || []) {
    push(e.startPoint);
    push(e.endPoint);
    push(e.center);
    push(e.insertionPoint);
    push(e.position);
    if (e.vertices) {
      for (const v of e.vertices) push(v);
    }
  }

  if (xs.length < 10) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);

  const rawMinX = xs[0];
  const rawMaxX = xs[xs.length - 1];
  const rawMinY = ys[0];
  const rawMaxY = ys[ys.length - 1];

  const qLow = Math.floor(xs.length * 0.02);
  const qHigh = Math.min(xs.length - 1, Math.ceil(xs.length * 0.98));
  const coreW = Math.max(xs[qHigh] - xs[qLow], 1e-3);
  const coreH = Math.max(ys[qHigh] - ys[qLow], 1e-3);

  const rawW = rawMaxX - rawMinX;
  const rawH = rawMaxY - rawMinY;

  // Use clustered 2%-98% bounds whenever outliers inflate the total span
  const useCluster = rawW > coreW * 2.5 || rawH > coreH * 2.5;
  const minX = useCluster ? xs[qLow] : rawMinX;
  const maxX = useCluster ? xs[qHigh] : rawMaxX;
  const minY = useCluster ? ys[qLow] : rawMinY;
  const maxY = useCluster ? ys[qHigh] : rawMaxY;

  const w = Math.max(maxX - minX, 1);
  const h = Math.max(maxY - minY, 1);
  const padX = w * 0.05;
  const padY = h * 0.05;

  return {
    x: minX - padX,
    y: -(maxY + padY),
    width: w + padX * 2,
    height: h + padY * 2,
  };
}

export async function renderDwgToSvg(arrayBuffer, { lineWeight = 'normal' } = {}) {
  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await getLibreDwg();
  const dwg = libredwg.dwg_read_data(arrayBuffer, Dwg_File_Type.DWG);
  if (!dwg) {
    throw new Error('Could not parse this binary .DWG file. It may be corrupted or an unsupported version.');
  }
  try {
    const db = libredwg.convert(dwg);
    let svg = libredwg.dwg_to_svg(db);
    const robustVb = computeRobustDwgViewBox(db);
    const weightFactor = lineWeight === 'thin' ? 0.0004 : lineWeight === 'bold' ? 0.0014 : 0.0007;
    if (robustVb && svg) {
      svg = svg.replace(
        /viewBox="[^"]+"/,
        `viewBox="${robustVb.x} ${robustVb.y} ${robustVb.width} ${robustVb.height}"`
      );
      const strokeW = Math.max(robustVb.width, robustVb.height) * weightFactor;
      svg = svg.replace(/stroke-width="0\.1%"/, `stroke-width="${strokeW}"`);
    }
    const entityCount = db?.entities?.length || 0;
    return { svg, db, entityCount };
  } finally {
    libredwg.dwg_free(dwg);
  }
}

async function svgStringToCanvas(svgString, { width = 2400, height = 1700, theme = 'paper', showGrid = true } = {}) {
  const palette = THEMES[theme] || THEMES.paper;

  // Parse viewBox to preserve aspect ratio and set explicit pixel dimensions
  const vbMatch = svgString.match(/viewBox="([^"]+)"/);
  let targetW = width;
  let targetH = height;
  if (vbMatch) {
    const parts = vbMatch[1].trim().split(/\s+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      const ratio = parts[2] / parts[3];
      if (ratio >= width / height) {
        targetW = width;
        targetH = Math.max(400, Math.round(width / ratio));
      } else {
        targetH = height;
        targetW = Math.max(400, Math.round(height * ratio));
      }
    }
  }

  // Strip control chars, escape unescaped XML ampersands, and adapt stroke colors
  let adaptedSvg = svgString
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;')
    .replace(/width="100%"\s+height="100%"/, `width="${targetW}" height="${targetH}"`);

  if (theme === 'paper') {
    adaptedSvg = adaptedSvg
      .replace(/stroke="#ffffff"/gi, 'stroke="#111827"')
      .replace(/stroke="#fff"/gi, 'stroke="#111827"')
      .replace(/fill="#ffffff"/gi, 'fill="#111827"');
  } else {
    adaptedSvg = adaptedSvg
      .replace(/stroke="#000000"/gi, `stroke="${palette.defaultStroke}"`)
      .replace(/stroke="#000"/gi, `stroke="${palette.defaultStroke}"`)
      .replace(/fill="#000000"/gi, `fill="${palette.defaultStroke}"`);
  }

  const svgBlob = new Blob([adaptedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to rasterize DWG SVG output.'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, targetW, targetH);

    if (showGrid) {
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      const step = 40;
      for (let gx = 0; gx < targetW; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, targetH);
        ctx.stroke();
      }
      for (let gy = 0; gy < targetH; gy += step) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(targetW, gy);
        ctx.stroke();
      }
    }

    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function computeBounds(entities) {
  const xs = [];
  const ys = [];

  const pushPt = (x, y) => {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs.push(x);
      ys.push(y);
    }
  };

  for (const e of entities) {
    if (e.type === 'LINE') {
      pushPt(e.x1, e.y1);
      pushPt(e.x2, e.y2);
    } else if (e.type === 'CIRCLE' || e.type === 'ARC') {
      const r = e.r || 0;
      pushPt((e.x || 0) - r, (e.y || 0) - r);
      pushPt((e.x || 0) + r, (e.y || 0) + r);
    } else if (e.type === 'LWPOLYLINE' || e.type === 'SPLINE') {
      for (const p of e.points) pushPt(p.x, p.y);
    } else if (e.type === 'POINT' || e.type === 'TEXT' || e.type === 'MTEXT') {
      pushPt(e.x, e.y);
    } else if (e.type === 'ELLIPSE') {
      const rx = Math.hypot(e.x2 || 0, e.y2 || 0);
      pushPt((e.x || 0) - rx, (e.y || 0) - rx);
      pushPt((e.x || 0) + rx, (e.y || 0) + rx);
    }
  }

  if (xs.length === 0) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  }

  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);

  const rawMinX = xs[0];
  const rawMaxX = xs[xs.length - 1];
  const rawMinY = ys[0];
  const rawMaxY = ys[ys.length - 1];

  // Filter out stray (0,0) or far-away outlier entities if >20 points exist
  if (xs.length >= 20) {
    const qLow = Math.floor(xs.length * 0.03);
    const qHigh = Math.min(xs.length - 1, Math.ceil(xs.length * 0.97));
    const coreW = xs[qHigh] - xs[qLow];
    const coreH = ys[qHigh] - ys[qLow];
    const rawW = rawMaxX - rawMinX;
    const rawH = rawMaxY - rawMinY;

    if ((coreW > 0 && rawW > coreW * 3) || (coreH > 0 && rawH > coreH * 3)) {
      const padX = coreW * 0.08;
      const padY = coreH * 0.08;
      return {
        minX: xs[qLow] - padX,
        maxX: xs[qHigh] + padX,
        minY: ys[qLow] - padY,
        maxY: ys[qHigh] + padY,
      };
    }
  }

  return { minX: rawMinX, minY: rawMinY, maxX: rawMaxX, maxY: rawMaxY };
}

export function renderEntitiesToCanvas(
  entities,
  { width = 2400, height = 1700, theme = 'paper', showGrid = true } = {}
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

  const padding = 50;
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
    ctx.lineWidth = Math.max(1.0, Math.min(2.0, width / 900));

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
      const px = tx(e.x || 0);
      const py = ty(e.y || 0);
      if (px < -200 || px > width + 200 || py < -200 || py > height + 200) continue;
      const fontSize = Math.max(9, Math.min(28, (e.height || 3) * scale));
      ctx.font = `${fontSize}px Inter, sans-serif`;
      const cleanText = e.text.replace(/\\P/g, ' ').replace(/\{[^}]*;|}/g, '');
      ctx.fillText(cleanText, px, py);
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
    const { svg, db, entityCount } = await renderDwgToSvg(buffer, options);
    const hasValidViewBox = svg && !svg.includes('viewBox="0 0 0 0"');
    let canvas;
    let finalCount = entityCount;

    if (hasValidViewBox) {
      try {
        canvas = await svgStringToCanvas(svg, options);
      } catch {
        canvas = null;
      }
    }
    if (!canvas) {
      const blockMap = new Map();
      for (const b of db?.tables?.BLOCK_RECORD?.entries || []) {
        if (b?.name) blockMap.set(b.name, b);
      }
      const entities = [];
      mapDwgEntities(db?.entities || [], blockMap, entities);
      const rendered = renderEntitiesToCanvas(entities, options);
      canvas = rendered.canvas;
      finalCount = rendered.entityCount;
    }

    const blob = await new Promise((res) => canvas.toBlob(res, mimeType, 0.94));
    if (!blob) throw new Error('Failed to render DWG drawing to image.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      blob,
      bytes,
      width: canvas.width,
      height: canvas.height,
      dataUrl: canvas.toDataURL(mimeType, 0.94),
      entityCount: finalCount,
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
