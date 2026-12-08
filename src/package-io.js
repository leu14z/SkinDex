import { parsePQC } from './bmd-parser.js';

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Falha ao decodificar imagem PNG'));
    };
    img.src = url;
  });
}

async function maybeGunzip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream === 'function') {
    const stream = new Blob([arrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  }
  return arrayBuffer;
}

export function classifyLooseFileName(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pqc')) return 'pqc';
  if (lower.endsWith('.bmd') || lower.endsWith('.bmd.gz')) {
    const clean = lower.replace(/\.gz$/, '');
    if (/(^|[_\-/\\])idle\.bmd$/.test(clean)) return 'animIdle';
    if (/(^|[_\-/\\])walk\.bmd$/.test(clean)) return 'animWalk';
    return 'bmd';
  }
  if (lower.endsWith('.png')) {
    if (/emissive|glow/.test(lower)) return 'emissive';
    if (/sprite|icon/.test(lower)) return 'sprite';
    return 'texture';
  }
  return 'unknown';
}

export async function readLooseFiles(fileList, defaultPngSlot = 'texture') {
  const out = {
    bmdBuffer: null,
    bmdName: null,
    animIdleBuffer: null,
    animWalkBuffer: null,
    pqcData: null,
    textureImg: null,
    textureName: null,
    emissiveImg: null,
    emissiveName: null,
    spriteImg: null,
    spriteName: null
  };

  const list = Array.from(fileList);
  const hasBmd = list.some(f => f.name.toLowerCase().endsWith('.bmd'));

  for (const file of list) {
    let kind = classifyLooseFileName(file.name);
    if (
      kind === 'texture' &&
      !hasBmd &&
      list.length === 1 &&
      !/texture|skin|diffuse/.test(file.name.toLowerCase())
    ) {
      kind = defaultPngSlot;
    }

    if (kind === 'bmd') {
      out.bmdBuffer = await maybeGunzip(await file.arrayBuffer());
      out.bmdName = file.name.replace(/\.gz$/i, '');
    } else if (kind === 'animIdle') {
      out.animIdleBuffer = await maybeGunzip(await file.arrayBuffer());
    } else if (kind === 'animWalk') {
      out.animWalkBuffer = await maybeGunzip(await file.arrayBuffer());
    } else if (kind === 'pqc') {
      out.pqcData = parsePQC(await file.text());
    } else if (kind === 'texture') {
      out.textureImg = await loadImageFromBlob(file);
      out.textureName = file.name;
    } else if (kind === 'emissive') {
      out.emissiveImg = await loadImageFromBlob(file);
      out.emissiveName = file.name;
    } else if (kind === 'sprite') {
      out.spriteImg = await loadImageFromBlob(file);
      out.spriteName = file.name;
    }
  }

  return out;
}

function normalizeSlash(path) {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function pickBestTexture(paths) {
  if (!paths || paths.length === 0) return null;
  const nonShiny = paths.filter(p => !/shiny|emissive|mask/i.test(p));
  const normal = nonShiny.find(p => /default|normal/i.test(p)) || nonShiny[0];
  return normal || paths[0];
}

export async function scanArchiveCatalog(file) {
  if (!window.JSZip) {
    throw new Error('JSZip indisponivel no navegador');
  }

  const zip = await window.JSZip.loadAsync(file);
  const totalFiles = Object.keys(zip.files).length;
  if (totalFiles > 40000) {
    throw new Error('Arquivo compactado excede o limite de entradas suportado.');
  }
  const entriesMap = new Map();

  function ensureSpecies(id, label) {
    if (!entriesMap.has(id)) {
      entriesMap.set(id, {
        id,
        label,
        pqcPath: null,
        bmdPaths: [],
        animIdlePath: null,
        animWalkPath: null,
        texturePaths: [],
        emissivePaths: [],
        spritePaths: []
      });
    }
    return entriesMap.get(id);
  }

  zip.forEach((rawPath, zipEntry) => {
    if (zipEntry.dir) return;
    const p = normalizeSlash(rawPath);
    const lower = p.toLowerCase();

    const unifiedMatch = lower.match(/^assets\/[^/]+\/textures\/pokemon\/([^/]+)\/all\/([^/]+)\/none\/([^/]+)$/);
    if (unifiedMatch) {
      const sp = unifiedMatch[1];
      const form = unifiedMatch[2];
      const fname = unifiedMatch[3];
      const id = `${sp}_${form}`;
      const label = form === 'base' || form === 'normal' ? sp.replace('_', ' ') : `${sp.replace('_', ' ')} (${form})`;
      const item = ensureSpecies(id, label);
      if (fname === 'model.pqc') item.pqcPath = p;
      else if (fname === 'idle.bmd') item.animIdlePath = p;
      else if (fname === 'walk.bmd') item.animWalkPath = p;
      else if (fname.endsWith('.bmd') && !/^(swim|fly|fly2|sleep|attack|faint)\.bmd$/.test(fname)) item.bmdPaths.push(p);
      else if (fname === 'sprite.png') item.spritePaths.push(p);
      else if (/emissive|glow/.test(fname)) item.emissivePaths.push(p);
      else if (fname.endsWith('.png')) item.texturePaths.push(p);
      return;
    }

    const modelMatch = lower.match(/^assets\/[^/]+\/models\/pokemon\/([^/]+)\/(.+)$/);
    if (modelMatch) {
      const slug = modelMatch[1];
      const sub = modelMatch[2];
      const item = ensureSpecies(slug, slug);
      if (sub.endsWith('.pqc') && !sub.includes('/')) {
        item.pqcPath = p;
      } else if (sub.endsWith('idle.bmd')) {
        item.animIdlePath = p;
      } else if (sub.endsWith('walk.bmd')) {
        item.animWalkPath = p;
      } else if (sub.endsWith('.bmd') && !sub.includes('animations/')) {
        item.bmdPaths.push(p);
      }
      return;
    }

    const spriteMatch = lower.match(/^assets\/[^/]+\/textures\/sprites\/pokemon\/(.+)\.png$/);
    if (spriteMatch) {
      const fileStem = spriteMatch[1].split('/').pop();
      const slug = fileStem.replace(/^\d+-/, '').split(/[-_]/)[0];
      if (slug) {
        const item = ensureSpecies(slug, slug);
        item.spritePaths.push(p);
      }
      return;
    }

    const texMatch = lower.match(/^assets\/[^/]+\/textures\/pokemon\/(?:\d+[_-])?([^/]+)\/(.+\.png)$/);
    if (texMatch) {
      const folderSlug = texMatch[1].replace(/^\d+[_-]?/, '').toLowerCase();
      const sub = texMatch[2];
      const item = ensureSpecies(folderSlug, folderSlug);
      if (/emissive|glow/.test(sub)) {
        item.emissivePaths.push(p);
      } else {
        item.texturePaths.push(p);
      }
    }
  });

  // Fallback para pacotes genericos que nao seguem a estrutura padrao do mod
  if (entriesMap.size === 0) {
    const looseGroup = ensureSpecies('pacote-local', file.name.replace(/\.(jar|zip)$/i, ''));
    zip.forEach((rawPath, zipEntry) => {
      if (zipEntry.dir) return;
      const p = normalizeSlash(rawPath);
      const kind = classifyLooseFileName(p);
      if (kind === 'bmd') looseGroup.bmdPaths.push(p);
      else if (kind === 'animIdle') looseGroup.animIdlePath = p;
      else if (kind === 'animWalk') looseGroup.animWalkPath = p;
      else if (kind === 'pqc') looseGroup.pqcPath = p;
      else if (kind === 'texture') looseGroup.texturePaths.push(p);
      else if (kind === 'emissive') looseGroup.emissivePaths.push(p);
      else if (kind === 'sprite') looseGroup.spritePaths.push(p);
    });
  }

  const catalog = Array.from(entriesMap.values())
    .filter(item => item.bmdPaths.length > 0 || item.pqcPath)
    .sort((a, b) => a.label.localeCompare(b.label));

  return { zip, catalog };
}

export async function loadCatalogEntry(zip, entry) {
  let pqcData = null;
  if (entry.pqcPath && zip.file(entry.pqcPath)) {
    pqcData = parsePQC(await zip.file(entry.pqcPath).async('string'));
  }

  let bmdPath = null;
  if (pqcData?.body) {
    const folder = entry.pqcPath.slice(0, entry.pqcPath.lastIndexOf('/') + 1);
    const candidate = normalizeSlash(folder + pqcData.body);
    if (zip.file(candidate)) {
      bmdPath = candidate;
    }
  }
  if (!bmdPath) {
    bmdPath = entry.bmdPaths.find(p => !p.toLowerCase().includes('/animations/')) || entry.bmdPaths[0];
  }

  let idlePath = entry.animIdlePath;
  let walkPath = entry.animWalkPath;
  if (pqcData && entry.pqcPath) {
    const folder = entry.pqcPath.slice(0, entry.pqcPath.lastIndexOf('/') + 1);
    if (pqcData.anims.idle) {
      const c = normalizeSlash(folder + pqcData.anims.idle);
      if (zip.file(c)) idlePath = c;
    }
    if (pqcData.anims.walk) {
      const c = normalizeSlash(folder + pqcData.anims.walk);
      if (zip.file(c)) walkPath = c;
    }
  }

  const texPath = pickBestTexture(entry.texturePaths);
  const emPath = entry.emissivePaths[0] || null;
  const sprPath = entry.spritePaths.find(p => !/shiny/i.test(p)) || entry.spritePaths[0] || null;

  const out = {
    bmdBuffer: bmdPath && zip.file(bmdPath) ? await zip.file(bmdPath).async('arraybuffer') : null,
    bmdName: bmdPath ? bmdPath.split('/').pop() : null,
    animIdleBuffer: idlePath && zip.file(idlePath) ? await zip.file(idlePath).async('arraybuffer') : null,
    animWalkBuffer: walkPath && zip.file(walkPath) ? await zip.file(walkPath).async('arraybuffer') : null,
    pqcData,
    textureImg: null,
    textureName: texPath ? texPath.split('/').pop() : null,
    emissiveImg: null,
    emissiveName: emPath ? emPath.split('/').pop() : null,
    spriteImg: null,
    spriteName: sprPath ? sprPath.split('/').pop() : null
  };

  if (texPath && zip.file(texPath)) {
    out.textureImg = await loadImageFromBlob(await zip.file(texPath).async('blob'));
  }
  if (emPath && zip.file(emPath)) {
    out.emissiveImg = await loadImageFromBlob(await zip.file(emPath).async('blob'));
  }
  if (sprPath && zip.file(sprPath)) {
    out.spriteImg = await loadImageFromBlob(await zip.file(sprPath).async('blob'));
  }

  return out;
}

export async function loadBuiltInCatalog() {
  try {
    const res = await fetch('assets/catalog.json');
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function fetchBuiltInEntry(entry) {
  const [bmdRes, texRes, emRes, sprRes] = await Promise.all([
    entry.bmd ? fetch(entry.bmd) : Promise.resolve(null),
    entry.texture ? fetch(entry.texture) : Promise.resolve(null),
    entry.emissive ? fetch(entry.emissive) : Promise.resolve(null),
    entry.sprite ? fetch(entry.sprite) : Promise.resolve(null)
  ]);

  const out = {
    bmdBuffer: bmdRes && bmdRes.ok ? await maybeGunzip(await bmdRes.arrayBuffer()) : null,
    bmdName: `${entry.id}.bmd`,
    animIdleBuffer: null,
    animWalkBuffer: null,
    pqcData: { scale: entry.scale || 1, anims: {} },
    textureImg: texRes && texRes.ok ? await loadImageFromBlob(await texRes.blob()) : null,
    textureName: 'texture.png',
    emissiveImg: emRes && emRes.ok ? await loadImageFromBlob(await emRes.blob()) : null,
    emissiveName: entry.emissive ? 'emissive.png' : null,
    spriteImg: sprRes && sprRes.ok ? await loadImageFromBlob(await sprRes.blob()) : null,
    spriteName: entry.sprite ? 'sprite.png' : null
  };

  return out;
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

export function surfaceHasContent(canvas) {
  const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 3; i < d.length; i += 4) {
    if (d[i] > 0) return true;
  }
  return false;
}

export async function exportSkinZip({
  paletteName,
  textureCanvas,
  emissiveCanvas,
  spriteCanvas,
  paletteColors
}) {
  if (!window.JSZip) {
    throw new Error('JSZip indisponivel para exportar .zip');
  }

  const slug = (paletteName || 'custom_skin').trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'custom_skin';
  const zip = new window.JSZip();

  zip.file(`${slug}_texture.png`, await canvasToBlob(textureCanvas));

  const includeEmissive = surfaceHasContent(emissiveCanvas);
  if (includeEmissive) {
    zip.file(`${slug}_emissive.png`, await canvasToBlob(emissiveCanvas));
  }

  zip.file(`${slug}_sprite.png`, await canvasToBlob(spriteCanvas));

  const manifest = {
    name: slug,
    texture: `${slug}_texture.png`,
    emissive: includeEmissive ? `${slug}_emissive.png` : null,
    sprite: `${slug}_sprite.png`,
    palette: paletteColors
  };
  zip.file(`${slug}_palette.json`, JSON.stringify(manifest, null, 2));

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
