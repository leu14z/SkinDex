import { parseBMD, createDemoBMD } from './bmd-parser.js';
import { PaintEngine } from './canvas-paint.js';
import { Viewport3D } from './viewport-3d.js';
import {
  readLooseFiles,
  scanArchiveCatalog,
  loadCatalogEntry,
  loadBuiltInCatalog,
  fetchBuiltInEntry,
  exportSkinZip
} from './package-io.js';

const DEFAULT_SWATCHES = [
  '#2ee84c', '#188832', '#e04f3d', '#f59e0b',
  '#3b82f6', '#8b5cf6', '#ec4899', '#e2e8f0',
  '#94a3b8', '#475569', '#1e293b', '#0f172a',
  '#fde047', '#38bdf8', '#f43f5e', '#ffffff'
];

const el = (id) => document.getElementById(id);

const paint = new PaintEngine(el('canvas2d'), el('overlay2d'), el('canvas2dHost'));
const viewport = new Viewport3D(el('viewport3d'), paint);

const state = {
  mode: 'texture',
  swatches: [...DEFAULT_SWATCHES],
  activeCatalogZip: null,
  activeBmdBuffer: null,
  catalogItems: [],
  selectedCatalogId: null,
  slots: {
    bmd: 'demo_creature.bmd',
    texture: 'demo (64x64)',
    emissive: 'demo (64x64)',
    sprite: 'demo (32x32)'
  }
};

function setColor(hex) {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : paint.color;
  paint.color = clean;
  el('colorPicker').value = clean;
  el('hexInput').value = clean.toUpperCase();
  renderSwatches();
}

function renderSwatches() {
  const row = el('swatchRow');
  row.innerHTML = '';
  for (const hex of state.swatches.slice(0, 16)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch' + (hex.toLowerCase() === paint.color.toLowerCase() ? ' active' : '');
    btn.style.backgroundColor = hex;
    btn.title = hex.toUpperCase();
    btn.addEventListener('click', () => setColor(hex));
    row.appendChild(btn);
  }
}

function renderSlots() {
  const ul = el('slotList');
  ul.innerHTML = '';
  const rows = [
    ['Modelo .bmd', state.slots.bmd],
    ['Textura', state.slots.texture],
    ['Emissive', state.slots.emissive],
    ['Sprite', state.slots.sprite]
  ];
  for (const [label, val] of rows) {
    const li = document.createElement('li');
    li.className = 'slot-item';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'slot-name';
    nameSpan.textContent = label;
    const valSpan = document.createElement('span');
    valSpan.className = 'slot-val';
    valSpan.title = val;
    valSpan.textContent = val;
    li.append(nameSpan, valSpan);
    ul.appendChild(li);
  }
}

function updateMetadata() {
  const tex = paint.surfaces.texture;
  const spr = paint.surfaces.sprite;
  el('lblTexSize').textContent = `${tex.width} x ${tex.height}`;
  el('lblSprSize').textContent = `${spr.width} x ${spr.height}`;

  const stats = viewport.mesh?.geometry?.userData?.stats;
  if (stats) {
    el('lblMeshInfo').textContent = `${stats.triCount} tris / ${stats.boneCount} bones`;
  } else {
    el('lblMeshInfo').textContent = '-';
  }

  updateJsonPreview();
  renderSlots();
}

function updateJsonPreview() {
  const slug = (el('paletteNameInput').value || 'custom').trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'custom';
  const doc = {
    name: slug,
    texture: `${slug}_texture.png`,
    emissive: `${slug}_emissive.png`,
    sprite: `${slug}_sprite.png`
  };
  el('jsonPreview').textContent = JSON.stringify(doc, null, 2);
}

function setTool(tool) {
  paint.setTool(tool);
  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
  el('rowTolerance').style.display = tool === 'bucket' ? '' : 'none';
}

function setMobilePanel(panel) {
  const valid = ['3d', '2d', 'tools', 'catalog'].includes(panel) ? panel : '3d';
  if (valid === '3d' && state.mode === 'sprite') {
    setMode('texture');
  }
  document.body.dataset.mpanel = valid;
  document.querySelectorAll('.m-tab[data-mpanel]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mpanel === valid);
  });
  requestAnimationFrame(() => {
    if (valid === '3d') viewport.resize();
    if (valid === '2d') paint.fitToHost();
  });
}

function setMode(mode) {
  state.mode = mode === 'sprite' ? 'sprite' : 'texture';
  document.querySelectorAll('.seg-btn[data-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.mode);
  });

  const isSprite = state.mode === 'sprite';
  el('pane3d').style.display = isSprite ? 'none' : '';
  el('splitter').style.display = isSprite ? 'none' : '';
  el('secTextureLayers').style.display = isSprite ? 'none' : '';
  el('btnUvOverlay').style.display = isSprite ? 'none' : '';
  el('title2d').textContent = isSprite ? 'Editor de Sprite 2D' : 'Textura 2D (UV)';

  const tab2d = document.querySelector('.m-tab[data-mpanel="2d"]');
  if (tab2d) tab2d.textContent = isSprite ? 'Sprite' : '2D / UV';
  if (isSprite && document.body.dataset.mpanel === '3d') {
    setMobilePanel('2d');
  }

  paint.setMode(state.mode);
  requestAnimationFrame(() => {
    if (!isSprite) viewport.resize();
    paint.fitToHost();
  });
}

function setLayer(layer) {
  paint.setLayer(layer);
  document.querySelectorAll('.seg-btn[data-layer]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.layer === paint.layer);
  });
}

function applyLoadedAssetBundle(bundle, fallbackSlug = 'modelo') {
  let scale = bundle.pqcData?.scale || 1;
  if (bundle.bmdBuffer) {
    try {
      const geo = parseBMD(bundle.bmdBuffer);
      viewport.setGeometry(geo, scale);
      paint.setUvGeometry(geo);
      state.activeBmdBuffer = bundle.bmdBuffer;
      state.slots.bmd = bundle.bmdName || `${fallbackSlug}.bmd`;
    } catch (err) {
      alert(`Erro ao ler .bmd: ${err.message}`);
    }
  }

  let animIdle = null;
  let animWalk = null;
  if (bundle.animIdleBuffer) {
    try {
      animIdle = parseBMD(bundle.animIdleBuffer).userData.skin?.skel || null;
    } catch {
      animIdle = null;
    }
  }
  if (bundle.animWalkBuffer) {
    try {
      animWalk = parseBMD(bundle.animWalkBuffer).userData.skin?.skel || null;
    } catch {
      animWalk = null;
    }
  }
  viewport.setAnimations({ idle: animIdle, walk: animWalk });

  if (bundle.textureImg) {
    try {
      paint.loadImageIntoSurface('texture', bundle.textureImg);
      state.slots.texture = bundle.textureName || 'texture.png';
      if (!bundle.emissiveImg) {
        paint.clearEmissive(true);
        state.slots.emissive = 'vazio';
      }
    } catch (err) {
      alert(err.message);
    }
  }
  if (bundle.emissiveImg) {
    try {
      paint.loadImageIntoSurface('emissive', bundle.emissiveImg);
      state.slots.emissive = bundle.emissiveName || 'emissive.png';
    } catch (err) {
      alert(err.message);
    }
  }
  if (bundle.spriteImg) {
    try {
      paint.loadImageIntoSurface('sprite', bundle.spriteImg);
      state.slots.sprite = bundle.spriteName || 'sprite.png';
    } catch (err) {
      alert(err.message);
    }
  }

  viewport.syncSurface('texture');
  viewport.syncSurface('emissive');
  updateMetadata();
}

function loadDemoModel() {
  const buf = createDemoBMD();
  const geo = parseBMD(buf);
  paint.resetDemoSurfaces();
  viewport.setGeometry(geo, 1);
  viewport.setAnimations({ idle: geo.userData.skin?.skel || null, walk: null });
  paint.setUvGeometry(geo);
  viewport.syncSurface('texture');
  viewport.syncSurface('emissive');

  state.activeBmdBuffer = buf;
  state.slots = {
    bmd: 'demo_creature.bmd',
    texture: 'demo (64x64)',
    emissive: 'demo (64x64)',
    sprite: 'demo (32x32)'
  };
  el('paletteNameInput').value = 'custom';
  updateMetadata();
}

async function selectCatalogItem(item) {
  if (!item) return;
  state.selectedCatalogId = item.id;
  el('paletteNameInput').value = item.id;
  renderCatalog(el('searchCatalog').value);

  try {
    const bundle = item.bmd
      ? await fetchBuiltInEntry(item)
      : state.activeCatalogZip
        ? await loadCatalogEntry(state.activeCatalogZip, item)
        : null;
    if (bundle) {
      applyLoadedAssetBundle(bundle, item.id);
    }
  } catch (err) {
    alert(`Erro ao carregar ${item.label}: ${err.message}`);
  }
}

function renderCatalog(filterText = '') {
  const listEl = el('catalogList');
  const q = filterText.trim().toLowerCase();
  const items = q
    ? state.catalogItems.filter(it => it.label.toLowerCase().includes(q) || it.id.includes(q))
    : state.catalogItems;

  el('lblCatalogCount').textContent = String(items.length);
  listEl.innerHTML = '';

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-note';
    empty.textContent = state.catalogItems.length === 0
      ? 'Nenhum catálogo carregado. Abra um Pixelmon-*.jar ou solte um .bmd.'
      : 'Nenhum resultado para o filtro.';
    listEl.appendChild(empty);
    return;
  }

  const maxVisible = 200;
  for (const item of items.slice(0, maxVisible)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-btn' + (item.id === state.selectedCatalogId ? ' active' : '');

    const left = document.createElement('span');
    left.className = 'cat-left';
    if (item.sprite) {
      const img = document.createElement('img');
      img.className = 'cat-icon';
      img.loading = 'lazy';
      img.src = item.sprite;
      img.alt = '';
      left.appendChild(img);
    }
    const nameSpan = document.createElement('span');
    nameSpan.className = 'cat-name';
    nameSpan.textContent = item.label;
    left.appendChild(nameSpan);

    const sub = document.createElement('span');
    sub.className = 'cat-sub';
    sub.textContent = item.bmd
      ? (item.emissive ? 'bmd+em' : 'bmd')
      : `${item.bmdPaths.length} bmd`;

    btn.appendChild(left);
    btn.appendChild(sub);
    btn.addEventListener('click', async () => {
      await selectCatalogItem(item);
      if (window.innerWidth <= 900) {
        setMobilePanel(state.mode === 'sprite' ? '2d' : '3d');
      }
    });
    listEl.appendChild(btn);
  }
}

function enterStudio(opts = {}) {
  el('welcomeScreen').style.display = 'none';
  el('studioApp').style.display = 'flex';
  document.body.classList.add('in-studio');

  const mode = opts.mode || state.mode || 'texture';
  setMode(mode);
  if (opts.layer) setLayer(opts.layer);
  if (typeof opts.night === 'boolean') {
    viewport.setNightMode(opts.night);
    el('btnNight').classList.toggle('active', opts.night);
  }
  setMobilePanel(mode === 'sprite' ? '2d' : '3d');

  requestAnimationFrame(() => {
    viewport.resize();
    viewport.frameCamera();
    paint.resizeToHost();
    paint.fitToHost();
  });
}

function goHome() {
  document.body.classList.remove('in-studio');
  el('studioApp').style.display = 'none';
  el('welcomeScreen').style.display = 'flex';
}

function drawWelcomeGraphics() {
  const hero = el('welcomeStageCanvas');
  if (hero) {
    const ctx = hero.getContext('2d');
    const w = hero.width;
    const h = hero.height;
    ctx.imageSmoothingEnabled = false;

    ctx.fillStyle = '#141619';
    ctx.fillRect(0, 0, w, h);

    // Barra superior do preview
    ctx.fillStyle = '#1b1e23';
    ctx.fillRect(0, 0, w, 20);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(w - 58, 4, 50, 12);
    ctx.fillStyle = '#262b33';
    ctx.fillRect(8, 5, 72, 10);

    // Rail esquerda de ferramentas
    ctx.fillStyle = '#1b1e23';
    ctx.fillRect(0, 21, 22, h - 21);
    ctx.fillStyle = '#1d3557';
    ctx.fillRect(3, 26, 16, 16);
    for (let i = 1; i < 6; i++) {
      ctx.fillStyle = '#282d37';
      ctx.fillRect(4, 27 + i * 20, 14, 14);
    }

    // Painel central 3D simulado
    ctx.fillStyle = '#111317';
    ctx.fillRect(23, 21, 208, h - 21);
    ctx.strokeStyle = '#1d222b';
    ctx.beginPath();
    for (let gx = 40; gx < 220; gx += 22) {
      ctx.moveTo(gx, 160);
      ctx.lineTo(gx - 18, h - 10);
    }
    for (let gy = 175; gy < h; gy += 16) {
      ctx.moveTo(30, gy);
      ctx.lineTo(222, gy);
    }
    ctx.stroke();

    // Personagem pixelado/3D no viewport
    ctx.drawImage(paint.surfaces.sprite, 74, 48, 110, 110);

    // Painel direito UV 2D
    ctx.fillStyle = '#1b1e23';
    ctx.fillRect(232, 21, w - 232, h - 21);
    ctx.fillStyle = '#121417';
    ctx.fillRect(240, 30, 128, 128);
    ctx.drawImage(paint.surfaces.texture, 244, 34, 120, 120);
    ctx.strokeStyle = 'rgba(92, 168, 255, 0.55)';
    ctx.strokeRect(246, 36, 56, 56);
    ctx.strokeRect(306, 36, 56, 56);
    ctx.strokeRect(246, 96, 56, 26);
    ctx.strokeRect(306, 96, 56, 26);

    // Paleta lateral
    const sw = ['#2ee84c', '#e04f3d', '#f59e0b', '#3b82f6', '#8b5cf6', '#53d8ff', '#fde047', '#ffffff'];
    for (let i = 0; i < sw.length; i++) {
      ctx.fillStyle = sw[i];
      ctx.fillRect(378 + (i % 2) * 34, 34 + Math.floor(i / 2) * 20, 30, 14);
    }
    ctx.fillStyle = '#252a33';
    ctx.fillRect(378, 130, 64, 8);
    ctx.fillRect(378, 144, 52, 8);
  }

  document.querySelectorAll('.tile-thumb').forEach((canvas) => {
    const tctx = canvas.getContext('2d');
    const kind = canvas.dataset.thumb;
    tctx.imageSmoothingEnabled = false;
    tctx.fillStyle = '#14171c';
    tctx.fillRect(0, 0, 96, 96);

    if (kind === 'demo3d') {
      tctx.drawImage(paint.surfaces.sprite, 8, 8, 80, 80);
    } else if (kind === 'sprite') {
      for (let y = 0; y < 96; y += 12) {
        for (let x = 0; x < 96; x += 12) {
          tctx.fillStyle = ((x + y) / 12) % 2 === 0 ? '#1d2128' : '#16191f';
          tctx.fillRect(x, y, 12, 12);
        }
      }
      tctx.drawImage(paint.surfaces.sprite, 12, 12, 72, 72);
    } else if (kind === 'emissive') {
      tctx.fillStyle = '#090b10';
      tctx.fillRect(0, 0, 96, 96);
      tctx.fillStyle = '#182232';
      tctx.fillRect(18, 26, 60, 44);
      tctx.fillStyle = '#53d8ff';
      tctx.fillRect(28, 40, 14, 14);
      tctx.fillRect(54, 40, 14, 14);
    } else if (kind === 'uv') {
      tctx.drawImage(paint.surfaces.texture, 8, 8, 80, 80);
      tctx.strokeStyle = 'rgba(92, 168, 255, 0.75)';
      tctx.lineWidth = 2;
      tctx.strokeRect(10, 10, 36, 36);
      tctx.strokeRect(50, 10, 36, 36);
      tctx.strokeRect(10, 50, 36, 18);
      tctx.strokeRect(50, 50, 36, 18);
    } else if (kind === 'archive') {
      tctx.fillStyle = '#232832';
      tctx.fillRect(18, 18, 60, 60);
      tctx.strokeStyle = '#3b82f6';
      tctx.lineWidth = 2;
      tctx.strokeRect(18, 18, 60, 60);
      tctx.fillStyle = '#f0c42a';
      tctx.fillRect(42, 22, 12, 52);
      tctx.fillStyle = '#141619';
      for (let py = 26; py < 70; py += 10) {
        tctx.fillRect(44, py, 8, 4);
      }
    }
  });
}

async function handleFileDropOrInput(files) {
  const list = Array.from(files || []);
  if (list.length === 0) return;

  const defaultPngSlot = state.mode === 'sprite'
    ? 'sprite'
    : (paint.layer === 'emissive' ? 'emissive' : 'texture');

  if (el('welcomeScreen').style.display !== 'none') {
    enterStudio({ mode: 'texture' });
  }

  const archive = list.find(f => /\.(jar|zip)$/i.test(f.name));
  if (archive) {
    try {
      const { zip, catalog } = await scanArchiveCatalog(archive);
      state.activeCatalogZip = zip;
      state.catalogItems = catalog;
      state.selectedCatalogId = catalog[0]?.id || null;
      renderCatalog(el('searchCatalog').value);
      if (catalog[0]) {
        el('paletteNameInput').value = catalog[0].id;
        const bundle = await loadCatalogEntry(zip, catalog[0]);
        applyLoadedAssetBundle(bundle, catalog[0].id);
      }
    } catch (err) {
      alert(`Falha ao ler arquivo compactado: ${err.message}`);
    }
    return;
  }

  const bundle = await readLooseFiles(list, defaultPngSlot);
  applyLoadedAssetBundle(bundle, 'custom');
}

function bindEvents() {
  paint.onChange = (key) => {
    viewport.syncSurface(key);
    updateMetadata();
  };

  paint.onColorPicked = (hex) => {
    setColor(hex);
  };

  paint.onHoverPixel = (px, py) => {
    el('hudPx').textContent = px === null ? 'PX: -' : `PX: ${px}, ${py}`;
  };

  paint.onZoomChanged = (zoom) => {
    el('lblZoom2d').textContent = `${Math.round(zoom * 100)}%`;
  };

  viewport.onHoverUv = (u, v) => {
    if (u === null) {
      el('hudUv').textContent = 'UV: -';
    } else {
      el('hudUv').textContent = `UV: ${u.toFixed(3)}, ${v.toFixed(3)}`;
    }
  };

  document.querySelectorAll('.m-tab[data-mpanel]').forEach((btn) => {
    btn.addEventListener('click', () => setMobilePanel(btn.dataset.mpanel));
  });

  document.querySelectorAll('.seg-btn[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  document.querySelectorAll('.seg-btn[data-layer]').forEach((btn) => {
    btn.addEventListener('click', () => setLayer(btn.dataset.layer));
  });

  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  el('btnMirror').addEventListener('click', () => {
    paint.mirrorX = !paint.mirrorX;
    el('btnMirror').classList.toggle('active', paint.mirrorX);
    paint.render();
  });

  el('btnUndo').addEventListener('click', () => paint.undo());
  el('btnRedo').addEventListener('click', () => paint.redo());

  el('colorPicker').addEventListener('input', (e) => setColor(e.target.value));
  el('hexInput').addEventListener('change', (e) => setColor(e.target.value));

  el('rngSize').addEventListener('input', (e) => {
    paint.brushSize = parseInt(e.target.value, 10) || 1;
    el('lblSize').textContent = `${paint.brushSize} px`;
    paint.render();
  });

  el('rngOpacity').addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10) || 100;
    paint.opacity = val / 100;
    el('lblOpacity').textContent = `${val}%`;
  });

  el('rngTol').addEventListener('input', (e) => {
    paint.tolerance = parseInt(e.target.value, 10) || 0;
    el('lblTol').textContent = String(paint.tolerance);
  });

  el('btnClearLayer').addEventListener('click', () => paint.clearActiveLayer());
  el('btnExtractPalette').addEventListener('click', () => {
    const extracted = paint.extractPaletteColors(16);
    if (extracted.length > 0) {
      state.swatches = extracted;
      setColor(extracted[0]);
    }
  });

  el('paletteNameInput').addEventListener('input', updateJsonPreview);
  el('btnCopyJson').addEventListener('click', async () => {
    await navigator.clipboard?.writeText(el('jsonPreview').textContent);
    const btn = el('btnCopyJson');
    const prev = btn.textContent;
    btn.textContent = 'Copiado';
    setTimeout(() => { btn.textContent = prev; }, 1100);
  });

  el('btnPaint3dMode').addEventListener('click', () => {
    const next = !viewport.paintMode;
    viewport.setPaintMode(next);
    el('btnPaint3dMode').classList.toggle('active', next);
    el('hudHint').textContent = next
      ? 'Clique esq.: pintar no 3D · Clique dir.: girar · Scroll: zoom'
      : 'Clique esq.: girar · Clique dir.: mover · Scroll: zoom';
  });

  el('btnWire3d').addEventListener('click', () => {
    const next = !viewport.wireMesh.visible;
    viewport.setWireframe(next);
    el('btnWire3d').classList.toggle('active', next);
  });

  el('btnEmissivePreview').addEventListener('click', () => {
    const next = !viewport.showEmissive;
    viewport.setEmissivePreview(next);
    el('btnEmissivePreview').classList.toggle('active', next);
  });

  el('btnNight').addEventListener('click', () => {
    const next = !viewport.nightMode;
    viewport.setNightMode(next);
    el('btnNight').classList.toggle('active', next);
  });

  el('selAnim').addEventListener('change', (e) => {
    viewport.setAnimMode(e.target.value);
  });

  el('btnResetCam').addEventListener('click', () => viewport.frameCamera());

  el('btnUvOverlay').addEventListener('click', () => {
    paint.showUvOverlay = !paint.showUvOverlay;
    el('btnUvOverlay').classList.toggle('active', paint.showUvOverlay);
    paint.render();
  });

  el('btnPixelGrid').addEventListener('click', () => {
    paint.showPixelGrid = !paint.showPixelGrid;
    el('btnPixelGrid').classList.toggle('active', paint.showPixelGrid);
    paint.render();
  });

  el('btnZoomReset2d').addEventListener('click', () => paint.fitToHost());

  el('inputLooseFiles').addEventListener('change', (e) => {
    handleFileDropOrInput(e.target.files);
    e.target.value = '';
  });

  el('inputArchive').addEventListener('change', (e) => {
    handleFileDropOrInput(e.target.files);
    e.target.value = '';
  });

  el('inputWelcomeFiles').addEventListener('change', (e) => {
    handleFileDropOrInput(e.target.files);
    e.target.value = '';
  });

  el('btnNavCreate').addEventListener('click', () => enterStudio({ mode: 'texture' }));
  el('btnNavSprite').addEventListener('click', () => enterStudio({ mode: 'sprite' }));
  el('btnHeroCreate').addEventListener('click', () => enterStudio({ mode: 'texture' }));
  el('btnHeroSprite').addEventListener('click', () => enterStudio({ mode: 'sprite' }));
  el('btnGoHome').addEventListener('click', goHome);

  el('tileDemo3d').addEventListener('click', () => enterStudio({ mode: 'texture', layer: 'texture', night: false }));
  el('tileSprite2d').addEventListener('click', () => enterStudio({ mode: 'sprite' }));
  el('tileEmissive').addEventListener('click', () => enterStudio({ mode: 'texture', layer: 'emissive', night: true }));

  el('btnLoadDemo').addEventListener('click', loadDemoModel);

  el('btnDownloadBmd').addEventListener('click', () => {
    if (!state.activeBmdBuffer) return;
    const blob = new Blob([state.activeBmdBuffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = state.slots.bmd || 'model.bmd';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  el('btnExportZip').addEventListener('click', async () => {
    await exportSkinZip({
      paletteName: el('paletteNameInput').value,
      textureCanvas: paint.surfaces.texture,
      emissiveCanvas: paint.surfaces.emissive,
      spriteCanvas: paint.surfaces.sprite,
      paletteColors: state.swatches
    });
  });

  el('searchCatalog').addEventListener('input', (e) => renderCatalog(e.target.value));

  const dz = el('dropzone');
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('drag');
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) dz.classList.remove('drag');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drag');
    if (e.dataTransfer?.files?.length) {
      handleFileDropOrInput(e.dataTransfer.files);
    }
  });

  // Divisor arrastavel entre viewport 3D e canvas 2D
  const splitter = el('splitter');
  let resizing = false;
  splitter.addEventListener('mousedown', (e) => {
    e.preventDefault();
    resizing = true;
  });
  window.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const stage = el('pane3d').parentElement;
    const rect = stage.getBoundingClientRect();
    const minW = 240;
    const leftW = Math.max(minW, Math.min(rect.width - minW - 4, e.clientX - rect.left));
    el('pane3d').style.flex = `0 0 ${leftW}px`;
    el('pane2d').style.flex = '1 1 0';
    viewport.resize();
    paint.resizeToHost();
  });
  window.addEventListener('mouseup', () => {
    resizing = false;
  });

  window.addEventListener('resize', () => {
    viewport.resize();
    paint.resizeToHost();
  });

  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) paint.redo();
      else paint.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      paint.redo();
      return;
    }

    const key = e.key.toLowerCase();
    if (key === 'b') setTool('brush');
    else if (key === 'e') setTool('eraser');
    else if (key === 'g') setTool('bucket');
    else if (key === 'i') setTool('picker');
    else if (key === 'm') el('btnMirror').click();
  });
}

async function init() {
  paint.brushSize = parseInt(el('rngSize').value, 10) || 3;
  paint.opacity = (parseInt(el('rngOpacity').value, 10) || 100) / 100;
  paint.tolerance = parseInt(el('rngTol').value, 10) || 18;
  paint.showPixelGrid = false;
  paint.showUvOverlay = true;
  viewport.setAnimMode(el('selAnim').value || 'off');

  bindEvents();
  setColor(el('colorPicker').value);
  setTool('brush');
  setLayer('texture');
  loadDemoModel();
  renderCatalog('');
  drawWelcomeGraphics();

  if (new URLSearchParams(window.location.search).get('studio') === '1') {
    enterStudio({ mode: 'texture' });
  }

  const builtIn = await loadBuiltInCatalog();
  if (builtIn.length > 0 && !state.activeCatalogZip) {
    state.catalogItems = builtIn;
    renderCatalog(el('searchCatalog').value);
    const starter = builtIn.find(it => it.id === '025_pikachu_base') || builtIn[0];
    if (starter && state.slots.bmd === 'demo_creature.bmd') {
      await selectCatalogItem(starter);
      drawWelcomeGraphics();
    }
  }
}

init();
