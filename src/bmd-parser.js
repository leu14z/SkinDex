import * as THREE from 'three';

function readUtf16Z(view, bytes, start) {
  let pos = start;
  const chars = [];
  while (pos + 1 < bytes.length) {
    const lo = bytes[pos];
    const hi = bytes[pos + 1];
    if (lo === 0 && hi === 0) {
      pos += 2;
      break;
    }
    chars.push(String.fromCharCode(lo | (hi << 8)));
    pos += 2;
  }
  return { text: chars.join(''), next: pos };
}

export function parseSkeletonBlock(view, bytes) {
  if (bytes.length < 8) return null;
  let pos = 3;
  const nb = view.getUint16(1, false);
  if (nb === 0 || nb > 512) return null;

  const parents = new Int32Array(nb);
  const names = new Array(nb);
  for (let i = 0; i < nb; i++) {
    if (pos + 6 > bytes.length) return null;
    const bid = view.getUint16(pos, false);
    const pid = view.getInt16(pos + 2, false);
    pos += 4;
    const nameRes = readUtf16Z(view, bytes, pos);
    pos = nameRes.next;
    if (bid < nb) {
      parents[bid] = pid;
      names[bid] = nameRes.text;
    }
  }

  if (pos + 2 > bytes.length) return null;
  const nFrames = view.getUint16(pos, false);
  pos += 2;
  if (nFrames > 4096) return null;

  const frames = [];
  let cur = new Array(nb);
  for (let i = 0; i < nb; i++) {
    cur[i] = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
  }

  for (let fi = 0; fi < nFrames; fi++) {
    if (pos + 2 > bytes.length) break;
    const cnt = view.getUint16(pos, false);
    pos += 2;
    const fp = cur.map(b => ({ pos: b.pos.clone(), quat: b.quat.clone() }));
    for (let k = 0; k < cnt; k++) {
      if (pos + 26 > bytes.length) break;
      const bid = view.getUint16(pos, false);
      const tx = view.getFloat32(pos + 2, false);
      const ty = view.getFloat32(pos + 6, false);
      const tz = view.getFloat32(pos + 10, false);
      const rx = view.getFloat32(pos + 14, false);
      const ry = view.getFloat32(pos + 18, false);
      const rz = view.getFloat32(pos + 22, false);
      pos += 26;
      if (bid < nb) {
        fp[bid] = {
          pos: new THREE.Vector3(tx, ty, tz),
          quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'ZYX'))
        };
      }
    }
    cur = fp;
    frames.push(fp);
  }

  return { nb, parents, names, frames };
}

export function parseBMD(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);

  let skel = null;
  try {
    skel = parseSkeletonBlock(view, bytes);
  } catch {
    skel = null;
  }

  function validVert(vOff) {
    if (vOff + 35 >= bytes.length) return -1;
    const x = view.getFloat32(vOff, false);
    const y = view.getFloat32(vOff + 4, false);
    const z = view.getFloat32(vOff + 8, false);
    const nx = view.getFloat32(vOff + 12, false);
    const ny = view.getFloat32(vOff + 16, false);
    const nz = view.getFloat32(vOff + 20, false);
    const u = view.getFloat32(vOff + 24, false);
    const v = view.getFloat32(vOff + 28, false);
    if (!Number.isFinite(x + y + z + nx + ny + nz + u + v)) return -1;
    if (Math.abs(x) > 500 || Math.abs(y) > 500 || Math.abs(z) > 500) return -1;
    const n2 = nx * nx + ny * ny + nz * nz;
    if (Math.abs(n2 - 1.0) > 0.08) return -1;
    if (u < -0.2 || u > 1.2 || v < -0.2 || v > 1.2) return -1;
    const nb = bytes[vOff + 32];
    if (nb > 12) return -1;
    return vOff + 33 + nb * 6 + 2;
  }

  let triCount = 0;
  let off = -1;
  const scanLim = Math.min(bytes.length - 120, 65000);

  for (let probe = 4; probe < scanLim; probe++) {
    const tc = view.getUint32(probe, false);
    if (tc >= 10 && tc <= 60000) {
      for (const delta of [6, 7, 5, 4, 8]) {
        const v0 = probe + delta;
        const v1 = validVert(v0);
        if (v1 < 0) continue;
        const v2 = validVert(v1);
        if (v2 < 0) continue;
        const t1 = validVert(v2);
        if (t1 < 0) continue;
        const v3 = validVert(t1 + 1);
        if (v3 < 0) continue;
        triCount = tc;
        off = v0 - 1;
        break;
      }
      if (off !== -1) break;
    }
  }

  if (off === -1) {
    throw new Error('Tabela de triangulos nao encontrada no arquivo .bmd');
  }

  const positions = [];
  const rawPos = [];
  const rawNorm = [];
  const normals = [];
  const uvs = [];
  const vertInfs = [];

  for (let t = 0; t < triCount; t++) {
    off += 1;
    for (let k = 0; k < 3; k++) {
      if (off + 32 > bytes.length) break;
      const x = view.getFloat32(off, false);
      const y = view.getFloat32(off + 4, false);
      const z = view.getFloat32(off + 8, false);
      const nx = view.getFloat32(off + 12, false);
      const ny = view.getFloat32(off + 16, false);
      const nz = view.getFloat32(off + 20, false);
      const u = view.getFloat32(off + 24, false);
      const v = view.getFloat32(off + 28, false);
      off += 32;

      const nb = bytes[off];
      const infs = [];
      let p = off + 1;
      for (let j = 0; j < nb; j++) {
        infs.push([view.getUint16(p, false), view.getFloat32(p + 2, false)]);
        p += 6;
      }
      off = p + 2;

      rawPos.push(x, y, z);
      rawNorm.push(nx, ny, nz);
      positions.push(x, z, -y);
      normals.push(nx, nz, -ny);
      uvs.push(u, v);
      vertInfs.push(infs);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingBox();

  const center = new THREE.Vector3();
  geo.boundingBox.getCenter(center);
  geo.translate(-center.x, -center.y, -center.z);

  let invBind = null;
  if (skel && skel.frames.length > 0) {
    const rest = skel.frames[0];
    const world = new Array(skel.nb);
    const localMats = new Array(skel.nb);
    const visiting = new Uint8Array(skel.nb);
    invBind = new Array(skel.nb);
    for (let i = 0; i < skel.nb; i++) {
      localMats[i] = new THREE.Matrix4().compose(rest[i].pos, rest[i].quat, new THREE.Vector3(1, 1, 1));
    }
    const resolveWorld = (idx) => {
      if (world[idx]) return world[idx];
      if (visiting[idx]) return localMats[idx];
      visiting[idx] = 1;
      const pid = skel.parents[idx];
      world[idx] = (pid >= 0 && pid < skel.nb && pid !== idx)
        ? new THREE.Matrix4().multiplyMatrices(resolveWorld(pid), localMats[idx])
        : localMats[idx];
      visiting[idx] = 0;
      return world[idx];
    };
    for (let i = 0; i < skel.nb; i++) {
      invBind[i] = resolveWorld(i).clone().invert();
    }
  }

  geo.userData.skin = {
    skel,
    invBind,
    rawPos: new Float32Array(rawPos),
    rawNorm: new Float32Array(rawNorm),
    bindPos: new Float32Array(geo.attributes.position.array),
    bindNorm: new Float32Array(geo.attributes.normal.array),
    vertInfs,
    center
  };

  geo.userData.stats = {
    triCount: Math.floor(positions.length / 9),
    vertCount: Math.floor(positions.length / 3),
    boneCount: skel ? skel.nb : 0
  };

  return geo;
}

export function resetBindPose(geometry) {
  const skin = geometry?.userData?.skin;
  if (!skin) return;
  geometry.attributes.position.array.set(skin.bindPos);
  geometry.attributes.normal.array.set(skin.bindNorm);
  geometry.attributes.position.needsUpdate = true;
  geometry.attributes.normal.needsUpdate = true;
}

export function applySkinFrame(geometry, anim, tFloat) {
  const skin = geometry?.userData?.skin;
  if (!skin || !skin.invBind || !anim || !anim.frames || anim.frames.length === 0) return;

  const nf = anim.frames.length;
  const f0 = Math.floor(tFloat) % nf;
  const f1 = (f0 + 1) % nf;
  const alpha = tFloat - Math.floor(tFloat);
  const frameA = anim.frames[f0];
  const frameB = anim.frames[f1];
  const nb = Math.min(skin.invBind.length, anim.nb);

  const world = new Array(nb);
  const skinM = new Array(nb);
  const tmpP = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const unitScale = new THREE.Vector3(1, 1, 1);

  const localMats = new Array(nb);
  const visiting = new Uint8Array(nb);
  for (let i = 0; i < nb; i++) {
    tmpP.lerpVectors(frameA[i].pos, frameB[i].pos, alpha);
    tmpQ.slerpQuaternions(frameA[i].quat, frameB[i].quat, alpha);
    localMats[i] = new THREE.Matrix4().compose(tmpP, tmpQ, unitScale);
  }
  const resolveWorld = (idx) => {
    if (world[idx]) return world[idx];
    if (visiting[idx]) return localMats[idx];
    visiting[idx] = 1;
    const pid = anim.parents[idx];
    world[idx] = (pid >= 0 && pid < nb && pid !== idx)
      ? new THREE.Matrix4().multiplyMatrices(resolveWorld(pid), localMats[idx])
      : localMats[idx];
    visiting[idx] = 0;
    return world[idx];
  };
  for (let i = 0; i < nb; i++) {
    skinM[i] = new THREE.Matrix4().multiplyMatrices(resolveWorld(i), skin.invBind[i]);
  }

  const rp = skin.rawPos;
  const rn = skin.rawNorm;
  const outP = geometry.attributes.position.array;
  const outN = geometry.attributes.normal.array;
  const infs = skin.vertInfs;
  const cx = skin.center.x;
  const cy = skin.center.y;
  const cz = skin.center.z;

  for (let vi = 0; vi < infs.length; vi++) {
    const lst = infs[vi];
    if (!lst || lst.length === 0) continue;

    const x = rp[vi * 3];
    const y = rp[vi * 3 + 1];
    const z = rp[vi * 3 + 2];
    const nx = rn[vi * 3];
    const ny = rn[vi * 3 + 1];
    const nz = rn[vi * 3 + 2];

    let ox = 0;
    let oy = 0;
    let oz = 0;
    let onx = 0;
    let ony = 0;
    let onz = 0;

    for (let k = 0; k < lst.length; k++) {
      const bid = lst[k][0];
      const w = lst[k][1];
      if (bid >= nb) continue;
      const e = skinM[bid].elements;
      ox += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
      oy += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
      oz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      onx += w * (e[0] * nx + e[4] * ny + e[8] * nz);
      ony += w * (e[1] * nx + e[5] * ny + e[9] * nz);
      onz += w * (e[2] * nx + e[6] * ny + e[10] * nz);
    }

    outP[vi * 3] = ox - cx;
    outP[vi * 3 + 1] = oz - cy;
    outP[vi * 3 + 2] = -oy - cz;

    const nl = Math.hypot(onx, ony, onz) || 1.0;
    outN[vi * 3] = onx / nl;
    outN[vi * 3 + 1] = onz / nl;
    outN[vi * 3 + 2] = -ony / nl;
  }

  geometry.attributes.position.needsUpdate = true;
  geometry.attributes.normal.needsUpdate = true;
}

export function parsePQC(text) {
  const result = {
    body: null,
    scale: 1,
    anims: {}
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const bodyMatch = line.match(/^\$body\s+(.+)$/i);
    if (bodyMatch) {
      result.body = bodyMatch[1].trim().replace(/^["']|["']$/g, '');
      continue;
    }

    const scaleMatch = line.match(/^\$scale\s+([0-9.]+)/i);
    if (scaleMatch) {
      const val = parseFloat(scaleMatch[1]);
      if (Number.isFinite(val) && val > 0) result.scale = val;
      continue;
    }

    const animMatch = line.match(/^\$anim\s+(\S+)\s+(.+)$/i);
    if (animMatch) {
      const key = animMatch[1].toLowerCase();
      const file = animMatch[2].trim().replace(/^["']|["']$/g, '');
      result.anims[key] = file;
    }
  }

  return result;
}

function addBoxTris(tris, cx, cy, cz, sx, sy, sz, uvRect, boneId) {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const u0 = uvRect[0];
  const v0 = uvRect[1];
  const u1 = uvRect[2];
  const v1 = uvRect[3];

  const corners = [
    [cx - hx, cy - hy, cz - hz],
    [cx + hx, cy - hy, cz - hz],
    [cx + hx, cy + hy, cz - hz],
    [cx - hx, cy + hy, cz - hz],
    [cx - hx, cy - hy, cz + hz],
    [cx + hx, cy - hy, cz + hz],
    [cx + hx, cy + hy, cz + hz],
    [cx - hx, cy + hy, cz + hz]
  ];

  // Quads em coordenadas originais do .bmd (x, y frente/profundidade, z altura)
  const faces = [
    { idx: [0, 3, 2, 1], n: [0, 0, -1], tile: [0, 0] },
    { idx: [4, 5, 6, 7], n: [0, 0, 1], tile: [1, 0] },
    { idx: [0, 1, 5, 4], n: [0, -1, 0], tile: [2, 0] },
    { idx: [2, 3, 7, 6], n: [0, 1, 0], tile: [0, 1] },
    { idx: [1, 2, 6, 5], n: [1, 0, 0], tile: [1, 1] },
    { idx: [3, 0, 4, 7], n: [-1, 0, 0], tile: [2, 1] }
  ];

  const cols = 3;
  const rows = 2;
  const pad = 0.008;
  const du = (u1 - u0) / cols;
  const dv = (v1 - v0) / rows;

  for (const f of faces) {
    const tu0 = u0 + f.tile[0] * du + pad;
    const tu1 = u0 + (f.tile[0] + 1) * du - pad;
    const tv0 = v0 + f.tile[1] * dv + pad;
    const tv1 = v0 + (f.tile[1] + 1) * dv - pad;

    const p0 = corners[f.idx[0]];
    const p1 = corners[f.idx[1]];
    const p2 = corners[f.idx[2]];
    const p3 = corners[f.idx[3]];

    const uv0 = [tu0, tv0];
    const uv1 = [tu1, tv0];
    const uv2 = [tu1, tv1];
    const uv3 = [tu0, tv1];

    tris.push({
      v: [
        { p: p0, n: f.n, uv: uv0, bone: boneId },
        { p: p1, n: f.n, uv: uv1, bone: boneId },
        { p: p2, n: f.n, uv: uv2, bone: boneId }
      ]
    });
    tris.push({
      v: [
        { p: p0, n: f.n, uv: uv0, bone: boneId },
        { p: p2, n: f.n, uv: uv2, bone: boneId },
        { p: p3, n: f.n, uv: uv3, bone: boneId }
      ]
    });
  }
}

export function createDemoBMD() {
  const tris = [];

  // Ilhas de UV separadas no atlas [0..1] para pintar sem sobreposicao
  addBoxTris(tris, 0, 0, 5.2, 6.2, 5.2, 6.4, [0.02, 0.52, 0.48, 0.98], 0);
  addBoxTris(tris, 0, -0.3, 11.4, 7.6, 6.6, 6.2, [0.52, 0.52, 0.98, 0.98], 1);
  addBoxTris(tris, -2.5, -0.2, 15.8, 1.8, 1.8, 3.0, [0.02, 0.26, 0.48, 0.48], 1);
  addBoxTris(tris, 2.5, -0.2, 15.8, 1.8, 1.8, 3.0, [0.02, 0.26, 0.48, 0.48], 1);
  addBoxTris(tris, -1.9, -0.3, 1.1, 2.2, 3.2, 2.2, [0.02, 0.02, 0.48, 0.24], 0);
  addBoxTris(tris, 1.9, -0.3, 1.1, 2.2, 3.2, 2.2, [0.02, 0.02, 0.48, 0.24], 0);
  addBoxTris(tris, -4.3, -0.1, 5.8, 2.0, 2.2, 4.4, [0.52, 0.26, 0.98, 0.48], 0);
  addBoxTris(tris, 4.3, -0.1, 5.8, 2.0, 2.2, 4.4, [0.52, 0.26, 0.98, 0.48], 0);
  addBoxTris(tris, 0, 3.4, 3.4, 1.6, 3.4, 1.8, [0.52, 0.02, 0.98, 0.24], 0);

  const boneNames = ['root', 'head'];
  const parents = [-1, 0];
  const frames = [];
  const totalFrames = 24;

  for (let fi = 0; fi < totalFrames; fi++) {
    const a = (fi / totalFrames) * Math.PI * 2;
    frames.push([
      { tx: 0, ty: 0, tz: Math.sin(a) * 0.25, rx: 0, ry: 0, rz: Math.sin(a) * 0.04 },
      { tx: 0, ty: 0, tz: 0, rx: Math.sin(a) * 0.07, ry: 0, rz: Math.cos(a) * 0.06 }
    ]);
  }

  let byteSize = 3;
  for (const name of boneNames) {
    byteSize += 4 + (name.length + 1) * 2;
  }
  byteSize += 2;
  byteSize += totalFrames * (2 + boneNames.length * 26);
  byteSize += 6;
  for (const tri of tris) {
    byteSize += 1 + tri.v.length * (32 + 1 + 6 + 2);
  }

  const buf = new ArrayBuffer(byteSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let pos = 0;

  bytes[pos++] = 1;
  view.setUint16(pos, boneNames.length, false);
  pos += 2;

  for (let i = 0; i < boneNames.length; i++) {
    view.setUint16(pos, i, false);
    view.setInt16(pos + 2, parents[i], false);
    pos += 4;
    const name = boneNames[i];
    for (let c = 0; c < name.length; c++) {
      bytes[pos++] = name.charCodeAt(c) & 0xff;
      bytes[pos++] = 0;
    }
    bytes[pos++] = 0;
    bytes[pos++] = 0;
  }

  view.setUint16(pos, frames.length, false);
  pos += 2;

  for (const fr of frames) {
    view.setUint16(pos, boneNames.length, false);
    pos += 2;
    for (let bi = 0; bi < boneNames.length; bi++) {
      const b = fr[bi];
      view.setUint16(pos, bi, false);
      view.setFloat32(pos + 2, b.tx, false);
      view.setFloat32(pos + 6, b.ty, false);
      view.setFloat32(pos + 10, b.tz, false);
      view.setFloat32(pos + 14, b.rx, false);
      view.setFloat32(pos + 18, b.ry, false);
      view.setFloat32(pos + 22, b.rz, false);
      pos += 26;
    }
  }

  view.setUint32(pos, tris.length, false);
  pos += 4;
  bytes[pos++] = 0;
  bytes[pos++] = 0;

  for (const tri of tris) {
    bytes[pos++] = 0;
    for (const vert of tri.v) {
      view.setFloat32(pos, vert.p[0], false);
      view.setFloat32(pos + 4, vert.p[1], false);
      view.setFloat32(pos + 8, vert.p[2], false);
      view.setFloat32(pos + 12, vert.n[0], false);
      view.setFloat32(pos + 16, vert.n[1], false);
      view.setFloat32(pos + 20, vert.n[2], false);
      view.setFloat32(pos + 24, vert.uv[0], false);
      view.setFloat32(pos + 28, vert.uv[1], false);
      pos += 32;
      bytes[pos++] = 1;
      view.setUint16(pos, vert.bone, false);
      view.setFloat32(pos + 2, 1.0, false);
      pos += 6;
      bytes[pos++] = 0;
      bytes[pos++] = 0;
    }
  }

  return buf;
}
