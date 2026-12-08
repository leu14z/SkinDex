import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { applySkinFrame, resetBindPose } from './bmd-parser.js';

export class Viewport3D {
  constructor(containerEl, paintEngine) {
    this.container = containerEl;
    this.paint = paintEngine;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x111317);

    const w = Math.max(1, containerEl.clientWidth);
    const h = Math.max(1, containerEl.clientHeight);
    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.05, 1200);
    this.camera.position.set(14, 10, 22);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    containerEl.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    this.ambLight = new THREE.AmbientLight(0xffffff, 1.35);
    this.dirMain = new THREE.DirectionalLight(0xffffff, 1.15);
    this.dirMain.position.set(35, 55, 45);
    this.dirFill = new THREE.DirectionalLight(0xb8c8e8, 0.55);
    this.dirFill.position.set(-35, -18, -35);
    this.scene.add(this.ambLight, this.dirMain, this.dirFill);

    this.grid = new THREE.GridHelper(32, 16, 0x2c323d, 0x1d2129);
    this.grid.position.y = -4;
    this.scene.add(this.grid);

    this.emissiveComposite = document.createElement('canvas');
    this._syncEmissiveComposite();

    this.mapTex = this._makeCanvasTexture(this.paint.surfaces.texture);
    this.mapTexSize = {
      w: this.paint.surfaces.texture.width,
      h: this.paint.surfaces.texture.height
    };
    this.emissiveTex = this._makeCanvasTexture(this.emissiveComposite);

    this.material = new THREE.MeshStandardMaterial({
      map: this.mapTex,
      emissiveMap: this.emissiveTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 1.0,
      roughness: 0.72,
      metalness: 0.05,
      side: THREE.DoubleSide,
      alphaTest: 0.05
    });

    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    this.wireMat = new THREE.MeshBasicMaterial({
      color: 0x6ea8ff,
      wireframe: true,
      transparent: true,
      opacity: 0.25,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    this.wireMesh = new THREE.Mesh(this.mesh.geometry, this.wireMat);
    this.wireMesh.visible = false;
    this.wireMesh.frustumCulled = false;
    this.mesh.add(this.wireMesh);

    this.paintMode = true;
    this.showEmissive = true;
    this.nightMode = false;

    this.anims = { idle: null, walk: null };
    this.animMode = 'idle';
    this.animTime = 0;
    this.lastFrameTs = performance.now();

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.isPainting = false;
    this.lastHitUv = null;

    this.onHoverUv = null;

    this._applyMouseBindings();
    this._bindEvents();
    this._tick();
  }

  _makeCanvasTexture(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = true;
    tex.generateMipmaps = false;
    return tex;
  }

  _syncEmissiveComposite() {
    const src = this.paint.surfaces.emissive;
    if (this.emissiveComposite.width !== src.width || this.emissiveComposite.height !== src.height) {
      this.emissiveComposite.width = src.width;
      this.emissiveComposite.height = src.height;
    }
    const ctx = this.emissiveComposite.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, src.width, src.height);
    ctx.drawImage(src, 0, 0);
  }

  syncSurface(key) {
    if (key === 'texture') {
      const src = this.paint.surfaces.texture;
      if (this.mapTex.image !== src || this.mapTexSize.w !== src.width || this.mapTexSize.h !== src.height) {
        this.mapTex.dispose();
        this.mapTex = this._makeCanvasTexture(src);
        this.mapTexSize = { w: src.width, h: src.height };
        this.material.map = this.mapTex;
        this.material.needsUpdate = true;
      }
      this.mapTex.needsUpdate = true;
    } else if (key === 'emissive') {
      const prevW = this.emissiveComposite.width;
      const prevH = this.emissiveComposite.height;
      this._syncEmissiveComposite();
      if (prevW !== this.emissiveComposite.width || prevH !== this.emissiveComposite.height) {
        this.emissiveTex.dispose();
        this.emissiveTex = this._makeCanvasTexture(this.emissiveComposite);
        this.material.emissiveMap = this.emissiveTex;
        this.material.needsUpdate = true;
      }
      this.emissiveTex.needsUpdate = true;
    }
  }

  setGeometry(geometry, scale = 1) {
    if (this.mesh.geometry) {
      this.mesh.geometry.dispose();
    }
    this.mesh.geometry = geometry;
    this.wireMesh.geometry = geometry;
    this.mesh.scale.setScalar(scale > 0 ? scale : 1);
    this.animTime = 0;
    this.frameCamera();
  }

  setAnimations(anims) {
    this.anims = {
      idle: anims?.idle || null,
      walk: anims?.walk || null
    };
    this.animTime = 0;
    if (this.animMode === 'off') {
      resetBindPose(this.mesh.geometry);
    }
  }

  setAnimMode(mode) {
    this.animMode = mode;
    this.animTime = 0;
    if (mode === 'off') {
      resetBindPose(this.mesh.geometry);
    }
  }

  setPaintMode(enabled) {
    this.paintMode = Boolean(enabled);
    this._applyMouseBindings();
  }

  setWireframe(enabled) {
    this.wireMesh.visible = Boolean(enabled);
  }

  setEmissivePreview(enabled) {
    this.showEmissive = Boolean(enabled);
    this.material.emissive.setHex(this.showEmissive ? 0xffffff : 0x000000);
    this.material.emissiveIntensity = this.nightMode ? 1.45 : 1.0;
    this.material.needsUpdate = true;
  }

  setNightMode(enabled) {
    this.nightMode = Boolean(enabled);
    this.scene.background.setHex(this.nightMode ? 0x07090d : 0x111317);
    this.ambLight.intensity = this.nightMode ? 0.35 : 1.35;
    this.dirMain.intensity = this.nightMode ? 0.42 : 1.15;
    this.dirFill.intensity = this.nightMode ? 0.25 : 0.55;
    this.material.emissiveIntensity = this.nightMode ? 1.45 : 1.0;
  }

  frameCamera() {
    this.mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.mesh);
    if (box.isEmpty()) return;

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 2);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = (maxDim * 0.65) / Math.tan(fov * 0.5);

    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.38, center.z + dist * 1.15);
    this.camera.near = Math.max(0.01, maxDim * 0.005);
    this.camera.far = Math.max(400, dist * 25);
    this.camera.updateProjectionMatrix();
    this.controls.update();

    this.grid.position.y = box.min.y;
    const gridScale = Math.max(1, maxDim / 18);
    this.grid.scale.setScalar(gridScale);
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _applyMouseBindings() {
    if (this.paintMode) {
      this.controls.mouseButtons = {
        LEFT: null,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE
      };
      this.controls.touches = {
        ONE: null,
        TWO: THREE.TOUCH.DOLLY_PAN
      };
      this.renderer.domElement.style.cursor = 'crosshair';
    } else {
      this.controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN
      };
      this.controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN
      };
      this.renderer.domElement.style.cursor = 'grab';
    }
  }

  _raycastHit(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.mesh, false);
    return hits.length > 0 ? hits[0] : null;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e) => {
      if (!this.paintMode || e.button !== 0 || e.altKey) return;
      const hit = this._raycastHit(e.clientX, e.clientY);
      if (!hit || !hit.uv) return;

      this.isPainting = true;
      try { dom.setPointerCapture?.(e.pointerId); } catch {}
      this.lastHitUv = hit.uv.clone();
      this.paint.paintUVAt(hit.uv, null, true);
    });

    dom.addEventListener('pointermove', (e) => {
      const hit = this._raycastHit(e.clientX, e.clientY);
      if (hit?.uv) {
        this.onHoverUv?.(hit.uv.x, hit.uv.y);
      } else {
        this.onHoverUv?.(null, null);
      }

      if (!this.isPainting || !hit || !hit.uv) return;
      this.paint.paintUVAt(hit.uv, this.lastHitUv, false);
      this.lastHitUv = hit.uv.clone();
    });

    const stopPaint = (e) => {
      if (!this.isPainting) return;
      this.isPainting = false;
      this.lastHitUv = null;
      this.paint.endExternalStroke();
      try {
        if (dom.hasPointerCapture?.(e.pointerId)) {
          dom.releasePointerCapture(e.pointerId);
        }
      } catch {}
    };

    dom.addEventListener('pointerup', stopPaint);
    dom.addEventListener('pointercancel', stopPaint);
    dom.addEventListener('mouseleave', () => this.onHoverUv?.(null, null));
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _getCurrentAnim() {
    if (this.animMode === 'off') return null;
    if (this.animMode === 'walk') return this.anims.walk || this.anims.idle || this.mesh.geometry?.userData?.skin?.skel || null;
    return this.anims.idle || this.anims.walk || this.mesh.geometry?.userData?.skin?.skel || null;
  }

  _tick() {
    requestAnimationFrame(() => this._tick());

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameTs) / 1000);
    this.lastFrameTs = now;

    const anim = this._getCurrentAnim();
    if (this.animMode !== 'off' && anim && anim.frames && anim.frames.length > 1) {
      this.animTime += dt * 18;
      applySkinFrame(this.mesh.geometry, anim, this.animTime);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
