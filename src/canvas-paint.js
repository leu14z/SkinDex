function makeSurface(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function hexToRgba(hex, alpha = 255) {
  const clean = (hex || '#ffffff').replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map(ch => ch + ch).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [
    (n >> 16) & 255,
    (n >> 8) & 255,
    n & 255,
    alpha
  ];
}

function rgbaToHex(r, g, b) {
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

export class PaintEngine {
  constructor(canvasEl, overlayEl, hostEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d', { alpha: false });
    this.overlay = overlayEl;
    this.octx = overlayEl.getContext('2d');
    this.host = hostEl;

    this.surfaces = {
      texture: makeSurface(64, 64),
      emissive: makeSurface(64, 64),
      sprite: makeSurface(32, 32)
    };

    this.history = {
      texture: { stack: [], idx: -1 },
      emissive: { stack: [], idx: -1 },
      sprite: { stack: [], idx: -1 }
    };

    this.mode = 'texture';
    this.layer = 'texture';
    this.tool = 'brush';
    this.color = '#e04f3d';
    this.brushSize = 2;
    this.opacity = 1.0;
    this.tolerance = 14;
    this.mirrorX = false;

    this.showUvOverlay = true;
    this.showPixelGrid = true;
    this.uvSegments = [];

    this.zoom = 6;
    this.panX = 0;
    this.panY = 0;
    this.hoverPx = null;

    this.isDrawing = false;
    this.isPanning = false;
    this.spaceDown = false;
    this.lastPx = null;
    this.lastClient = null;
    this.strokeDirty = false;
    this.strokeWork = null;
    this.pointers = new Map();
    this.pinchLast = null;

    this.onChange = null;
    this.onColorPicked = null;
    this.onHoverPixel = null;
    this.onZoomChanged = null;

    this._bindEvents();
    this.resetDemoSurfaces();
    this.fitToHost();
  }

  getActiveSurfaceKey() {
    if (this.mode === 'sprite') return 'sprite';
    return this.layer === 'emissive' ? 'emissive' : 'texture';
  }

  getSurface(key = this.getActiveSurfaceKey()) {
    return this.surfaces[key];
  }

  setMode(mode) {
    this.mode = mode === 'sprite' ? 'sprite' : 'texture';
    this.fitToHost();
    this.render();
  }

  setLayer(layer) {
    this.layer = layer === 'emissive' ? 'emissive' : 'texture';
    this.render();
  }

  setTool(tool) {
    this.tool = tool;
  }

  setUvGeometry(geometry) {
    const uvAttr = geometry?.attributes?.uv;
    if (!uvAttr) {
      this.uvSegments = [];
      this.render();
      return;
    }

    const segs = [];
    const arr = uvAttr.array;
    for (let i = 0; i + 5 < arr.length; i += 6) {
      const u0 = arr[i];
      const v0 = arr[i + 1];
      const u1 = arr[i + 2];
      const v1 = arr[i + 3];
      const u2 = arr[i + 4];
      const v2 = arr[i + 5];
      segs.push(u0, 1 - v0, u1, 1 - v1);
      segs.push(u1, 1 - v1, u2, 1 - v2);
      segs.push(u2, 1 - v2, u0, 1 - v0);
    }
    this.uvSegments = segs;
    this.render();
  }

  resetDemoSurfaces() {
    this._resizeSurface('texture', 64, 64);
    const tCtx = this.surfaces.texture.getContext('2d');
    tCtx.fillStyle = '#2d3440';
    tCtx.fillRect(0, 0, 64, 64);

    // Regioes alinhadas as ilhas UV do modelo demonstrativo
    tCtx.fillStyle = '#3b6ca8';
    tCtx.fillRect(1, 0, 30, 31);
    tCtx.fillStyle = '#4e84c4';
    tCtx.fillRect(33, 0, 30, 31);
    tCtx.fillStyle = '#1b2029';
    tCtx.fillRect(54, 19, 8, 5);
    tCtx.fillStyle = '#53d8ff';
    tCtx.fillRect(55, 20, 2, 3);
    tCtx.fillRect(59, 20, 2, 3);

    tCtx.fillStyle = '#e8c448';
    tCtx.fillRect(1, 33, 30, 15);
    tCtx.fillStyle = '#33537d';
    tCtx.fillRect(33, 33, 30, 15);
    tCtx.fillStyle = '#252b34';
    tCtx.fillRect(1, 48, 30, 15);
    tCtx.fillStyle = '#e8c448';
    tCtx.fillRect(33, 48, 30, 15);

    this._resizeSurface('emissive', 64, 64);
    const eCtx = this.surfaces.emissive.getContext('2d');
    eCtx.clearRect(0, 0, 64, 64);
    eCtx.fillStyle = '#53d8ff';
    eCtx.fillRect(55, 20, 2, 3);
    eCtx.fillRect(59, 20, 2, 3);

    this._resizeSurface('sprite', 32, 32);
    const sCtx = this.surfaces.sprite.getContext('2d');
    sCtx.clearRect(0, 0, 32, 32);
    sCtx.fillStyle = '#2c5385';
    sCtx.fillRect(9, 12, 14, 14);
    sCtx.fillStyle = '#4e84c4';
    sCtx.fillRect(10, 7, 12, 9);
    sCtx.fillStyle = '#e8c448';
    sCtx.fillRect(10, 3, 3, 5);
    sCtx.fillRect(19, 3, 3, 5);
    sCtx.fillStyle = '#53d8ff';
    sCtx.fillRect(13, 10, 2, 2);
    sCtx.fillRect(17, 10, 2, 2);
    sCtx.fillStyle = '#252b34';
    sCtx.fillRect(10, 26, 4, 3);
    sCtx.fillRect(18, 26, 4, 3);

    this._resetHistory('texture');
    this._resetHistory('emissive');
    this._resetHistory('sprite');
    this.render();
  }

  loadImageIntoSurface(key, img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return;
    if (w > 2048 || h > 2048) {
      throw new Error(`Imagem muito grande (${w}x${h}). Maximo suportado: 2048x2048.`);
    }

    this._resizeSurface(key, w, h);
    const sCtx = this.surfaces[key].getContext('2d');
    sCtx.clearRect(0, 0, w, h);
    sCtx.drawImage(img, 0, 0, w, h);

    if (key === 'texture') {
      const em = this.surfaces.emissive;
      if (em.width !== w || em.height !== h) {
        this._resizeSurface('emissive', w, h);
        this.surfaces.emissive.getContext('2d').clearRect(0, 0, w, h);
        this._resetHistory('emissive');
      }
    }

    this._resetHistory(key);
    this.fitToHost();
    this.render();
    this._emitChange(key);
  }

  clearEmissive(matchTextureSize = true) {
    const w = matchTextureSize ? this.surfaces.texture.width : this.surfaces.emissive.width;
    const h = matchTextureSize ? this.surfaces.texture.height : this.surfaces.emissive.height;
    this._resizeSurface('emissive', w, h);
    this.surfaces.emissive.getContext('2d').clearRect(0, 0, w, h);
    this._resetHistory('emissive');
    this.render();
    this._emitChange('emissive');
  }

  clearActiveLayer() {
    const key = this.getActiveSurfaceKey();
    const s = this.surfaces[key];
    const ctx = s.getContext('2d');
    ctx.clearRect(0, 0, s.width, s.height);
    this.commitHistory(key);
    this.render();
    this._emitChange(key);
  }

  _resizeSurface(key, w, h) {
    const s = this.surfaces[key];
    s.width = w;
    s.height = h;
  }

  _resetHistory(key) {
    const s = this.surfaces[key];
    const snap = s.getContext('2d').getImageData(0, 0, s.width, s.height);
    this.history[key] = { stack: [snap], idx: 0 };
  }

  commitHistory(key = this.getActiveSurfaceKey()) {
    const s = this.surfaces[key];
    const h = this.history[key];
    const snap = s.getContext('2d').getImageData(0, 0, s.width, s.height);
    if (h.idx < h.stack.length - 1) {
      h.stack = h.stack.slice(0, h.idx + 1);
    }
    h.stack.push(snap);
    const maxSteps = s.width * s.height > 512 * 512 ? 14 : 40;
    while (h.stack.length > maxSteps) {
      h.stack.shift();
    }
    h.idx = h.stack.length - 1;
  }

  undo() {
    const key = this.getActiveSurfaceKey();
    const h = this.history[key];
    if (h.idx <= 0) return false;
    h.idx -= 1;
    const snap = h.stack[h.idx];
    const s = this.surfaces[key];
    if (s.width !== snap.width || s.height !== snap.height) {
      this._resizeSurface(key, snap.width, snap.height);
    }
    s.getContext('2d').putImageData(snap, 0, 0);
    this.render();
    this._emitChange(key);
    return true;
  }

  redo() {
    const key = this.getActiveSurfaceKey();
    const h = this.history[key];
    if (h.idx >= h.stack.length - 1) return false;
    h.idx += 1;
    const snap = h.stack[h.idx];
    const s = this.surfaces[key];
    if (s.width !== snap.width || s.height !== snap.height) {
      this._resizeSurface(key, snap.width, snap.height);
    }
    s.getContext('2d').putImageData(snap, 0, 0);
    this.render();
    this._emitChange(key);
    return true;
  }

  fitToHost() {
    const rect = this.host.getBoundingClientRect();
    const s = this.getSurface();
    if (!rect.width || !rect.height) return;
    const availW = Math.max(40, rect.width - 36);
    const availH = Math.max(40, rect.height - 36);
    const rawZoom = Math.min(availW / s.width, availH / s.height);
    this.zoom = Math.max(0.5, Math.min(32, rawZoom));
    this.panX = 0;
    this.panY = 0;
    this.onZoomChanged?.(this.zoom);
    this.render();
  }

  resizeToHost() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.overlay.width = w;
      this.overlay.height = h;
    }
    this.render();
  }

  _getDrawBounds() {
    const s = this.getSurface();
    const dw = s.width * this.zoom;
    const dh = s.height * this.zoom;
    const dx = Math.floor((this.canvas.width - dw) * 0.5 + this.panX);
    const dy = Math.floor((this.canvas.height - dh) * 0.5 + this.panY);
    return { dx, dy, dw, dh, sw: s.width, sh: s.height };
  }

  render() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.overlay.width = w;
      this.overlay.height = h;
    }

    const ctx = this.ctx;
    ctx.fillStyle = '#0e1013';
    ctx.fillRect(0, 0, w, h);

    const s = this.getSurface();
    const { dx, dy, dw, dh } = this._getDrawBounds();

    const checker = Math.max(6, Math.min(16, Math.round(this.zoom >= 4 ? this.zoom : 8)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.clip();
    for (let cy = dy; cy < dy + dh; cy += checker) {
      const row = Math.floor((cy - dy) / checker);
      for (let cx = dx; cx < dx + dw; cx += checker) {
        const col = Math.floor((cx - dx) / checker);
        ctx.fillStyle = (row + col) % 2 === 0 ? '#1b1f26' : '#14171c';
        ctx.fillRect(cx, cy, checker, checker);
      }
    }

    if (this.mode === 'texture' && this.layer === 'emissive') {
      ctx.globalAlpha = 0.28;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.surfaces.texture, dx, dy, dw, dh);
      ctx.globalAlpha = 1;
    }

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(s, dx, dy, dw, dh);
    ctx.restore();

    ctx.strokeStyle = '#363d49';
    ctx.lineWidth = 1;
    ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);

    this._renderOverlay(dx, dy, dw, dh, s.width, s.height);
  }

  _renderOverlay(dx, dy, dw, dh, sw, sh) {
    const octx = this.octx;
    octx.clearRect(0, 0, this.overlay.width, this.overlay.height);

    if (this.showPixelGrid && this.zoom >= 4) {
      octx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      octx.lineWidth = 1;
      octx.beginPath();
      for (let ix = 1; ix < sw; ix++) {
        const x = Math.round(dx + (ix / sw) * dw) + 0.5;
        octx.moveTo(x, dy);
        octx.lineTo(x, dy + dh);
      }
      for (let iy = 1; iy < sh; iy++) {
        const y = Math.round(dy + (iy / sh) * dh) + 0.5;
        octx.moveTo(dx, y);
        octx.lineTo(dx + dw, y);
      }
      octx.stroke();
    }

    if (this.mode === 'texture' && this.showUvOverlay && this.uvSegments.length > 0) {
      octx.strokeStyle = 'rgba(92, 168, 255, 0.55)';
      octx.lineWidth = 1;
      octx.beginPath();
      const segs = this.uvSegments;
      for (let i = 0; i < segs.length; i += 4) {
        octx.moveTo(dx + segs[i] * dw, dy + segs[i + 1] * dh);
        octx.lineTo(dx + segs[i + 2] * dw, dy + segs[i + 3] * dh);
      }
      octx.stroke();
    }

    if (this.hoverPx && this.tool !== 'picker' && this.tool !== 'bucket') {
      const { x, y } = this.hoverPx;
      if (x >= 0 && y >= 0 && x < sw && y < sh) {
        const half = Math.floor(this.brushSize / 2);
        const rx = dx + (x - half) * this.zoom;
        const ry = dy + (y - half) * this.zoom;
        const rw = this.brushSize * this.zoom;
        octx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
        octx.lineWidth = 1;
        octx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rw - 1);

        if (this.mirrorX) {
          const mx = sw - 1 - x;
          const mrx = dx + (mx - half) * this.zoom;
          octx.strokeStyle = 'rgba(79, 140, 255, 0.8)';
          octx.strokeRect(mrx + 0.5, ry + 0.5, rw - 1, rw - 1);
        }
      }
    }
  }

  _beginWorkBuffer(key) {
    const s = this.surfaces[key];
    const ctx = s.getContext('2d');
    const imgData = ctx.getImageData(0, 0, s.width, s.height);
    this.strokeWork = {
      key,
      imgData,
      ctx,
      w: s.width,
      h: s.height
    };
  }

  _flushWorkBuffer() {
    if (!this.strokeWork) return;
    this.strokeWork.ctx.putImageData(this.strokeWork.imgData, 0, 0);
  }

  _stampPixel(px, py) {
    const work = this.strokeWork;
    if (!work) return;
    const { imgData, w, h } = work;
    const data = imgData.data;

    const rSize = Math.max(1, this.brushSize);
    const half = Math.floor(rSize / 2);
    const radius = rSize / 2;
    const [cr, cg, cb] = hexToRgba(this.color);
    const alphaF = this.opacity;
    const isEraser = this.tool === 'eraser';

    const drawAt = (cx, cy) => {
      for (let dy = 0; dy < rSize; dy++) {
        for (let dx = 0; dx < rSize; dx++) {
          const tx = cx - half + dx;
          const ty = cy - half + dy;
          if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;

          if (rSize >= 4) {
            const ox = dx + 0.5 - radius;
            const oy = dy + 0.5 - radius;
            if (ox * ox + oy * oy > radius * radius) continue;
          }

          const idx = (ty * w + tx) * 4;
          if (isEraser) {
            data[idx + 3] = Math.round(data[idx + 3] * (1 - alphaF));
            if (data[idx + 3] === 0) {
              data[idx] = 0;
              data[idx + 1] = 0;
              data[idx + 2] = 0;
            }
          } else {
            const dstA = data[idx + 3] / 255;
            const outA = alphaF + dstA * (1 - alphaF);
            if (outA <= 0) continue;
            data[idx] = Math.round((cr * alphaF + data[idx] * dstA * (1 - alphaF)) / outA);
            data[idx + 1] = Math.round((cg * alphaF + data[idx + 1] * dstA * (1 - alphaF)) / outA);
            data[idx + 2] = Math.round((cb * alphaF + data[idx + 2] * dstA * (1 - alphaF)) / outA);
            data[idx + 3] = Math.round(outA * 255);
          }
        }
      }
    };

    drawAt(px, py);
    if (this.mirrorX) {
      drawAt(w - 1 - px, py);
    }
  }

  _drawLinePx(x0, y0, x1, y1) {
    let cx = x0;
    let cy = y0;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      this._stampPixel(cx, cy);
      if (cx === x1 && cy === y1) break;
      const e2 = err * 2;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
    }
  }

  _floodFill(key, startX, startY) {
    const s = this.surfaces[key];
    const ctx = s.getContext('2d');
    const w = s.width;
    const h = s.height;
    if (startX < 0 || startY < 0 || startX >= w || startY >= h) return;

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const fill = hexToRgba(this.color, Math.round(this.opacity * 255));
    const tol = this.tolerance;

    const fillFrom = (sx, sy) => {
      const sIdx = (sy * w + sx) * 4;
      const sr = data[sIdx];
      const sg = data[sIdx + 1];
      const sb = data[sIdx + 2];
      const sa = data[sIdx + 3];

      if (
        Math.abs(sr - fill[0]) <= 1 &&
        Math.abs(sg - fill[1]) <= 1 &&
        Math.abs(sb - fill[2]) <= 1 &&
        Math.abs(sa - fill[3]) <= 1
      ) {
        return;
      }

      const visited = new Uint8Array(w * h);
      const stack = [sx, sy];
      while (stack.length > 0) {
        const y = stack.pop();
        const x = stack.pop();
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const p = y * w + x;
        if (visited[p]) continue;
        const idx = p * 4;
        const dist = Math.max(
          Math.abs(data[idx] - sr),
          Math.abs(data[idx + 1] - sg),
          Math.abs(data[idx + 2] - sb),
          Math.abs(data[idx + 3] - sa)
        );
        if (dist > tol) continue;
        visited[p] = 1;
        data[idx] = fill[0];
        data[idx + 1] = fill[1];
        data[idx + 2] = fill[2];
        data[idx + 3] = fill[3];
        stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
      }
    };

    fillFrom(startX, startY);
    if (this.mirrorX) {
      fillFrom(w - 1 - startX, startY);
    }

    ctx.putImageData(imgData, 0, 0);
    this.commitHistory(key);
    this.render();
    this._emitChange(key);
  }

  pickPixel(key, x, y) {
    const s = this.surfaces[key];
    if (x < 0 || y < 0 || x >= s.width || y >= s.height) return null;
    const d = s.getContext('2d').getImageData(x, y, 1, 1).data;
    if (d[3] === 0 && key === 'emissive') {
      return this.pickPixel('texture', x, y);
    }
    const hex = rgbaToHex(d[0], d[1], d[2]);
    this.color = hex;
    this.onColorPicked?.(hex);
    return hex;
  }

  paintUVAt(uv, prevUv = null, isStart = false) {
    const key = this.layer === 'emissive' ? 'emissive' : 'texture';
    const s = this.surfaces[key];
    const px = Math.min(s.width - 1, Math.max(0, Math.floor(uv.x * s.width)));
    const py = Math.min(s.height - 1, Math.max(0, Math.floor((1 - uv.y) * s.height)));

    if (this.tool === 'picker') {
      this.pickPixel(key, px, py);
      return;
    }

    if (this.tool === 'bucket') {
      if (isStart) this._floodFill(key, px, py);
      return;
    }

    if (isStart || !this.strokeWork || this.strokeWork.key !== key) {
      this._beginWorkBuffer(key);
    }

    if (prevUv && Math.hypot(uv.x - prevUv.x, uv.y - prevUv.y) < 0.25) {
      const ppx = Math.min(s.width - 1, Math.max(0, Math.floor(prevUv.x * s.width)));
      const ppy = Math.min(s.height - 1, Math.max(0, Math.floor((1 - prevUv.y) * s.height)));
      this._drawLinePx(ppx, ppy, px, py);
    } else {
      this._stampPixel(px, py);
    }

    this._flushWorkBuffer();
    this.strokeDirty = true;
    this.render();
    this._emitChange(key);
  }

  endExternalStroke() {
    if (this.strokeDirty && this.strokeWork) {
      this.commitHistory(this.strokeWork.key);
    }
    this.strokeWork = null;
    this.strokeDirty = false;
  }

  extractPaletteColors(limit = 10) {
    const buckets = new Map();
    const scanSurface = (surface) => {
      const data = surface.getContext('2d').getImageData(0, 0, surface.width, surface.height).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 40) continue;
        const r = Math.min(255, Math.round(data[i] / 8) * 8);
        const g = Math.min(255, Math.round(data[i + 1] / 8) * 8);
        const b = Math.min(255, Math.round(data[i + 2] / 8) * 8);
        const key = (r << 16) | (g << 8) | b;
        buckets.set(key, (buckets.get(key) || 0) + 1);
      }
    };

    scanSurface(this.surfaces.texture);
    scanSurface(this.surfaces.emissive);

    const sorted = Array.from(buckets.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit);

    return sorted.map(([rgb]) => rgbaToHex((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255));
  }

  _clientToPx(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const { dx, dy } = this._getDrawBounds();
    const x = Math.floor((lx - dx) / this.zoom);
    const y = Math.floor((ly - dy) / this.zoom);
    return { x, y };
  }

  _emitChange(key) {
    this.onChange?.(key, this.surfaces[key]);
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
        this.spaceDown = true;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
      }
    });

    this.host.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const oldZoom = this.zoom;
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      const nextZoom = Math.max(0.5, Math.min(32, oldZoom * factor));
      if (nextZoom === oldZoom) return;

      const cx = this.canvas.width * 0.5;
      const cy = this.canvas.height * 0.5;
      const relX = mx - (cx + this.panX);
      const relY = my - (cy + this.panY);
      const ratio = nextZoom / oldZoom;

      this.zoom = nextZoom;
      this.panX = mx - cx - relX * ratio;
      this.panY = my - cy - relY * ratio;
      this.onZoomChanged?.(this.zoom);
      this.render();
    }, { passive: false });

    const twoFingerStats = () => {
      const pts = Array.from(this.pointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      return {
        dist: Math.max(8, Math.hypot(dx, dy)),
        midX: (pts[0].x + pts[1].x) * 0.5,
        midY: (pts[0].y + pts[1].y) * 0.5
      };
    };

    this.host.addEventListener('pointerdown', (e) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { this.host.setPointerCapture?.(e.pointerId); } catch {}

      if (this.pointers.size === 2) {
        this.isDrawing = false;
        this.isPanning = false;
        this.lastPx = null;
        this.strokeWork = null;
        this.strokeDirty = false;
        this.pinchLast = twoFingerStats();
        this.render();
        return;
      }

      if (this.pointers.size > 2) return;

      if (e.button === 1 || (e.button === 0 && this.spaceDown) || e.button === 2) {
        this.isPanning = true;
        this.lastClient = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const key = this.getActiveSurfaceKey();
      const px = this._clientToPx(e.clientX, e.clientY);
      const s = this.surfaces[key];
      if (px.x < 0 || px.y < 0 || px.x >= s.width || px.y >= s.height) return;

      if (this.tool === 'picker') {
        this.pickPixel(key, px.x, px.y);
        return;
      }

      if (this.tool === 'bucket') {
        this._floodFill(key, px.x, px.y);
        return;
      }

      this.isDrawing = true;
      this.lastPx = px;
      this.strokeDirty = true;
      this._beginWorkBuffer(key);
      this._stampPixel(px.x, px.y);
      this._flushWorkBuffer();
      this.render();
      this._emitChange(key);
    });

    this.host.addEventListener('pointermove', (e) => {
      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.pointers.size === 2 && this.pinchLast) {
        const cur = twoFingerStats();
        const rect = this.canvas.getBoundingClientRect();
        const mx = cur.midX - rect.left;
        const my = cur.midY - rect.top;

        this.panX += cur.midX - this.pinchLast.midX;
        this.panY += cur.midY - this.pinchLast.midY;

        const oldZoom = this.zoom;
        const nextZoom = Math.max(0.5, Math.min(32, oldZoom * (cur.dist / this.pinchLast.dist)));
        if (nextZoom !== oldZoom) {
          const cx = this.canvas.width * 0.5;
          const cy = this.canvas.height * 0.5;
          const relX = mx - (cx + this.panX);
          const relY = my - (cy + this.panY);
          const ratio = nextZoom / oldZoom;
          this.zoom = nextZoom;
          this.panX = mx - cx - relX * ratio;
          this.panY = my - cy - relY * ratio;
          this.onZoomChanged?.(this.zoom);
        }

        this.pinchLast = cur;
        this.render();
        return;
      }

      if (this.isPanning && this.lastClient) {
        this.panX += e.clientX - this.lastClient.x;
        this.panY += e.clientY - this.lastClient.y;
        this.lastClient = { x: e.clientX, y: e.clientY };
        this.render();
        return;
      }

      const px = this._clientToPx(e.clientX, e.clientY);
      const key = this.getActiveSurfaceKey();
      const s = this.surfaces[key];

      if (e.pointerType === 'mouse' && (e.target === this.canvas || e.target === this.overlay || e.target === this.host)) {
        this.hoverPx = px;
        if (px.x >= 0 && px.y >= 0 && px.x < s.width && px.y < s.height) {
          this.onHoverPixel?.(px.x, px.y);
        } else {
          this.onHoverPixel?.(null, null);
        }
      }

      if (this.isDrawing && this.lastPx) {
        this._drawLinePx(this.lastPx.x, this.lastPx.y, px.x, px.y);
        this.lastPx = px;
        this._flushWorkBuffer();
        this.render();
        this._emitChange(key);
      } else if (e.pointerType === 'mouse') {
        this.render();
      }
    });

    const endPointer = (e) => {
      this.pointers.delete(e.pointerId);
      try {
        if (this.host.hasPointerCapture?.(e.pointerId)) {
          this.host.releasePointerCapture(e.pointerId);
        }
      } catch {}
      if (this.pointers.size < 2) {
        this.pinchLast = null;
      }
      if (this.isPanning) {
        this.isPanning = false;
        this.lastClient = null;
      }
      if (this.isDrawing) {
        this.isDrawing = false;
        this.lastPx = null;
        this.endExternalStroke();
      }
    };

    this.host.addEventListener('pointerup', endPointer);
    this.host.addEventListener('pointercancel', endPointer);

    this.host.addEventListener('mouseleave', () => {
      if (!this.isDrawing) {
        this.hoverPx = null;
        this.onHoverPixel?.(null, null);
        this.render();
      }
    });

    this.host.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
