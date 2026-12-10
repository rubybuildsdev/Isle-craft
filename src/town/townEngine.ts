import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { TownAudio } from './audio';
import { CameraRig } from './camera';
import { buildDualTopology, buildFootprint, type DualVertex } from './dualGrid';
import { ParticleFx, type BurstKind } from './fx';
import { createGrid } from './grid';
import { createBuckets, has, type MaterialKey, type MeshContext } from './mesher/buckets';
import { meshBuildingCell } from './mesher/buildingMesher';
import { MAX_LAWN_CELLS, meshFoundationCell } from './mesher/foundationMesher';
import { meshRoofCell } from './mesher/roofMesher';
import { Ocean } from './ocean';
import { createMaterials, shadowUniforms } from './textures';
import {
  CHUNKS_PER_SIDE, MAX_LEVEL, PALETTE, STORY_HEIGHT, WATER_LEVEL,
  keyCell, keyLevel, levelBottom, levelTop, voxelKey,
  type Grid, type Town,
} from './types';

const MATERIAL_KEYS: readonly MaterialKey[] = ['plaster', 'roof', 'stone', 'plain'];
const HISTORY_LIMIT = 256;
const CLICK_PIXELS = 6;
const CLICK_MS = 450;
const FLOOD_CAP = MAX_LAWN_CELLS * 4;
const UP = new THREE.Vector3(0, 1, 0);

interface Voxel { cell: number; level: number }
interface Change { key: number; before: number | undefined; after: number | undefined }
interface Pick { water: boolean; point: THREE.Vector3; normal: THREE.Vector3 }
type Mode = 'build' | 'paint' | 'delete';

interface Look {
  horizon: THREE.Color; water: THREE.Color; hemiSky: THREE.Color; hemiGround: THREE.Color;
  sun: THREE.Color; tint: THREE.Color; hemiI: number; sunI: number;
}

const look = (
  h: string, w: string, hs: string, hg: string, s: string, tint: string, hemiI: number, sunI: number,
): Look => ({
  horizon: new THREE.Color(h), water: new THREE.Color(w), hemiSky: new THREE.Color(hs),
  hemiGround: new THREE.Color(hg), sun: new THREE.Color(s), tint: new THREE.Color(tint), hemiI, sunI,
});

/** Dawn, midday, dusk. */
const LOOKS: readonly Look[] = [
  look('#f3d3c6', '#a4bec6', '#d4d8f4', '#ecd0bf', '#ffc79c', '#a794dc', 1.55, 1.7),
  look('#dde9ee', '#94cbcb', '#e6eeff', '#f3e8d8', '#fff0dc', '#9c9ae6', 1.7, 2.0),
  look('#efc8bc', '#86a3b8', '#bdb8ea', '#dcbab2', '#ff9f72', '#8f80d2', 1.5, 1.6),
];

function blend(a: Look, b: Look, t: number, out: Look): void {
  for (const k of ['horizon', 'water', 'hemiSky', 'hemiGround', 'sun', 'tint'] as const) {
    out[k].copy(a[k]).lerp(b[k], t);
  }
  out.hemiI = a.hemiI + (b.hemiI - a.hemiI) * t;
  out.sunI = a.sunI + (b.sunI - a.sunI) * t;
}

/** Shared spring-wobble uniforms: vertical stretch around the last edited voxel. */
const wobble = {
  uWobbleC: { value: new THREE.Vector2() },
  uWobbleBase: { value: 0 },
  uWobbleK: { value: 0 },
};

function applyWobble(material: THREE.MeshLambertMaterial): void {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, wobble);
    shader.vertexShader = `uniform vec2 uWobbleC;\nuniform float uWobbleBase;\nuniform float uWobbleK;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vec2 wd = position.xz - uWobbleC;
        float wf = exp(-dot(wd, wd) * 0.45);
        float wh = min(max(position.y - uWobbleBase, 0.0), 2.0);
        transformed.y += wh * uWobbleK * wf;
        transformed.xz = uWobbleC + wd * (1.0 - 0.4 * uWobbleK * wf);`);
  };
}

function isSoftwareGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

const levelFromY = (y: number): number =>
  y < levelTop(0) ? 0 : Math.min(MAX_LEVEL, 1 + Math.floor((y - levelTop(0)) / STORY_HEIGHT));

export class TownEngine {
  readonly grid: Grid = createGrid();
  readonly town: Town = new Map();
  readonly audio = new TownAudio();
  /** Fired after every edit, undo, redo and clear (not after setTown). */
  onChange: ((town: Town) => void) | null = null;

  private readonly dual: readonly DualVertex[] = buildDualTopology(this.grid);
  private readonly ocean = new Ocean(this.grid);
  private readonly fx = new ParticleFx();
  private readonly materials = createMaterials();
  private readonly scene = new THREE.Scene();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly rig: CameraRig;
  private readonly software: boolean;
  private readonly hemi = new THREE.HemisphereLight();
  private readonly sun = new THREE.DirectionalLight();
  private readonly bounce = new THREE.DirectionalLight();
  private readonly current = LOOKS[1] === undefined ? LOOKS[0] : look('#fff', '#fff', '#fff', '#fff', '#fff', '#fff', 1, 1);
  private readonly chunkCells: number[][] = Array.from({ length: CHUNKS_PER_SIDE ** 2 }, () => []);
  private readonly chunkMeshes: Record<MaterialKey, THREE.Mesh>[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly clock = new THREE.Clock();
  private readonly observer: ResizeObserver;
  private readonly dirty = new Set<number>();
  private readonly undoStack: Change[][] = [];
  private readonly redoStack: Change[][] = [];

  private composer: EffectComposer | null = null;
  private pickables: THREE.Mesh[] = [];
  private shoreDirty = true;
  private paletteIndex = 0;
  private time = 0;
  private wobbleAt = -10;
  private wobbleAmp = 0;
  private avgMs = 16;
  private frames = 0;
  private down: { x: number; y: number; t: number; button: number } | null = null;
  private hoverAt: { x: number; y: number } | null = null;
  private hoverPending = false;

  constructor(private readonly host: HTMLElement, initial?: Town) {
    const { grid } = this;
    const radius = grid.radius;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.software = isSoftwareGL(this.renderer.getContext());
    this.rig = new CameraRig(this.renderer.domElement, radius);

    this.scene.background = new THREE.Color();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(this.software ? 1024 : 2048);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -radius * 1.15;
    cam.right = cam.top = radius * 1.15;
    cam.near = 1;
    cam.far = radius * 6;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;

    Object.values(this.materials).forEach(applyWobble);
    const group = new THREE.Group();
    for (const cell of grid.cells) this.chunkCells[cell.chunk].push(cell.id);
    for (let c = 0; c < this.chunkCells.length; c++) {
      const meshes = {} as Record<MaterialKey, THREE.Mesh>;
      for (const key of MATERIAL_KEYS) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.materials[key]);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.visible = false;
        group.add(mesh);
        meshes[key] = mesh;
      }
      this.chunkMeshes.push(meshes);
    }
    this.scene.add(this.ocean.group, group, this.fx.mesh, this.hemi, this.sun, this.sun.target, this.bounce);

    if (initial) for (const [k, v] of initial) this.town.set(k, v);
    this.markAll();
    this.setSun(0.4);

    const rect = { w: Math.max(1, host.clientWidth), h: Math.max(1, host.clientHeight) };
    this.renderer.setSize(rect.w, rect.h);
    this.rig.resize(rect.w, rect.h);
    this.setupAO(rect.w, rect.h);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('contextmenu', this.onContext);
    this.renderer.setAnimationLoop(this.frame);
  }

  // ---- public API -------------------------------------------------------

  get palette(): number { return this.paletteIndex; }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  setPalette(index: number): void {
    this.paletteIndex = Math.max(0, Math.min(PALETTE.length - 1, Math.floor(index)));
  }

  /** t in 0..1: dawn -> midday -> dusk. */
  setSun(t: number): void {
    const s = Math.max(0, Math.min(1, t));
    const [a, b, k] = s < 0.5 ? [LOOKS[0], LOOKS[1], s * 2] : [LOOKS[1], LOOKS[2], (s - 0.5) * 2];
    blend(a, b, k, this.current);
    const c = this.current;
    const elevation = 0.2 + 0.85 * Math.sin(Math.PI * s);
    const azimuth = -2.2 + s * 2.4;
    const dx = Math.cos(elevation) * Math.sin(azimuth);
    const dz = Math.cos(elevation) * Math.cos(azimuth);
    const reach = this.grid.radius;
    this.sun.position.set(dx * reach * 2.2, Math.sin(elevation) * reach * 2.2, dz * reach * 2.2);
    this.sun.color.copy(c.sun);
    this.sun.intensity = c.sunI;
    this.bounce.position.set(-dx * reach, reach * 0.5, -dz * reach);
    this.bounce.color.copy(c.hemiSky);
    this.bounce.intensity = 0.35;
    this.hemi.color.copy(c.hemiSky);
    this.hemi.groundColor.copy(c.hemiGround);
    this.hemi.intensity = c.hemiI;
    shadowUniforms.uShadowTint.value.copy(c.tint);
    (this.scene.background as THREE.Color).copy(c.horizon);
    this.ocean.setColors(c.water, c.horizon);
  }

  setGridVisible(visible: boolean): void { this.ocean.setGridVisible(visible); }

  undo(): boolean { return this.step(this.undoStack, this.redoStack, true); }
  redo(): boolean { return this.step(this.redoStack, this.undoStack, false); }

  /** Replaces the town (load / import / share link). Clears history, no onChange. */
  setTown(town: Town): void {
    this.town.clear();
    for (const [k, v] of town) this.town.set(k, v);
    this.undoStack.length = this.redoStack.length = 0;
    this.markAll();
  }

  clear(): void {
    const changes: Change[] = [];
    for (const [key, before] of this.town) changes.push({ key, before, after: undefined });
    if (changes.length === 0) return;
    this.write(changes, false);
    this.pushHistory(changes);
    this.onChange?.(this.town);
  }

  screenshot(): string {
    this.render(0);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose(): void {
    const el = this.renderer.domElement;
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerleave', this.onLeave);
    el.removeEventListener('contextmenu', this.onContext);
    for (const meshes of this.chunkMeshes) for (const m of Object.values(meshes)) m.geometry.dispose();
    Object.values(this.materials).forEach((m) => m.dispose());
    this.rig.dispose();
    this.ocean.dispose();
    this.fx.dispose();
    this.audio.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    el.remove();
  }

  // ---- rendering --------------------------------------------------------

  private setupAO(w: number, h: number): void {
    if (this.software) return; // software WebGL: skip SSAO, plain render
    try {
      const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
      const composer = new EffectComposer(this.renderer, target);
      composer.setPixelRatio(this.renderer.getPixelRatio());
      composer.addPass(new RenderPass(this.scene, this.rig.camera));
      const ao = new GTAOPass(this.scene, this.rig.camera, w, h);
      ao.updateGtaoMaterial({
        radius: 0.6, distanceExponent: 1, thickness: 1, scale: 1.1, samples: 16,
        distanceFallOff: 1, screenSpaceRadius: false,
      });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 16 });
      ao.blendIntensity = 0.85;
      composer.addPass(ao);
      composer.addPass(new OutputPass());
      this.composer = composer;
    } catch {
      this.composer = null;
    }
  }

  private readonly resize = (): void => {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.rig.resize(w, h);
    this.composer?.setSize(w, h);
  };

  private render(dt: number): void {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.rig.camera);
  }

  private readonly frame = (): void => {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.time = this.clock.elapsedTime;
    this.rig.update(dt);
    this.updateHover();
    this.flush();

    const s = this.time - this.wobbleAt;
    wobble.uWobbleK.value = s < 1.2 ? this.wobbleAmp * Math.exp(-7 * s) * Math.sin(26 * s) : 0;
    this.ocean.update(this.time);
    this.fx.update(dt);
    this.render(dt);

    // Drop AO if the GPU cannot keep up.
    this.avgMs = this.avgMs * 0.95 + dt * 1000 * 0.05;
    if (this.composer && ++this.frames > 120 && this.avgMs > 50) {
      this.composer.dispose();
      this.composer = null;
    }
  };

  // ---- meshing ----------------------------------------------------------

  private markAll(): void {
    for (let c = 0; c < this.chunkCells.length; c++) this.dirty.add(c);
    this.shoreDirty = true;
  }

  /** Dirty chunks within 2 rings (+ shared vertices); level 0/1 edits can also flip courtyards. */
  private touch(cell: number, level: number): void {
    const { cells, vertexCells } = this.grid;
    const seen = new Set<number>([cell]);
    let frontier = [cell];
    for (let d = 0; d < 2; d++) {
      const next: number[] = [];
      for (const c of frontier) {
        const around = [...cells[c].neighbors, ...cells[c].verts.flatMap((v) => vertexCells[v])];
        for (const n of around) {
          if (n >= 0 && !seen.has(n)) { seen.add(n); next.push(n); }
        }
      }
      frontier = next;
    }
    if (level <= 1) {
      const open = (c: number) => has(this.town, c, 0) && !has(this.town, c, 1);
      for (const start of [cell, ...cells[cell].neighbors]) {
        if (start < 0 || !open(start)) continue;
        const queue = [start];
        const flooded = new Set<number>(queue);
        for (let i = 0; i < queue.length && flooded.size < FLOOD_CAP; i++) {
          for (const n of cells[queue[i]].neighbors) {
            if (n >= 0 && !flooded.has(n) && open(n)) { flooded.add(n); queue.push(n); }
          }
        }
        flooded.forEach((c) => seen.add(c));
      }
    }
    seen.forEach((c) => this.dirty.add(cells[c].chunk));
    if (level === 0) this.shoreDirty = true;
  }

  private flush(): void {
    if (this.dirty.size > 0) {
      const byCell = new Map<number, number[]>();
      for (const key of this.town.keys()) {
        const c = keyCell(key);
        const list = byCell.get(c);
        if (list) list.push(keyLevel(key));
        else byCell.set(c, [keyLevel(key)]);
      }
      this.dirty.forEach((ci) => this.rebuildChunk(ci, byCell));
      this.dirty.clear();
      this.pickables = this.chunkMeshes.flatMap((m) => Object.values(m)).filter((m) => m.visible);
    }
    if (this.shoreDirty) {
      this.shoreDirty = false;
      this.updateShore();
    }
  }

  private rebuildChunk(index: number, byCell: Map<number, number[]>): void {
    const buckets = createBuckets();
    const ctx: MeshContext = { grid: this.grid, dual: this.dual, town: this.town, buckets };
    for (const c of this.chunkCells[index]) {
      for (const level of byCell.get(c) ?? []) {
        if (level === 0) meshFoundationCell(ctx, c);
        else {
          meshBuildingCell(ctx, c, level);
          meshRoofCell(ctx, c, level);
        }
      }
    }
    for (const key of MATERIAL_KEYS) {
      const mesh = this.chunkMeshes[index][key];
      const geometry = buckets[key].build();
      mesh.geometry.dispose();
      mesh.geometry = geometry ?? new THREE.BufferGeometry();
      mesh.visible = geometry !== null;
    }
  }

  private updateShore(): void {
    const segments: number[] = [];
    const filled = (c: number) => has(this.town, c, 0);
    for (const cell of this.grid.cells) {
      if (!filled(cell.id)) continue;
      const outline = buildFootprint(this.grid, this.dual, cell.id, filled);
      outline.forEach((p, i) => {
        if (!p.exposed) return;
        const q = outline[(i + 1) % outline.length];
        segments.push(p.x, p.z, q.x, q.z);
      });
    }
    this.ocean.setShore(segments);
  }

  // ---- editing ----------------------------------------------------------

  private write(changes: readonly Change[], reverse: boolean): void {
    for (const c of changes) {
      const value = reverse ? c.before : c.after;
      if (value === undefined) this.town.delete(c.key);
      else this.town.set(c.key, value);
      this.touch(keyCell(c.key), keyLevel(c.key));
    }
  }

  private pushHistory(changes: Change[]): void {
    this.undoStack.push(changes);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  private step(from: Change[][], to: Change[][], reverse: boolean): boolean {
    const changes = from.pop();
    if (!changes) return false;
    this.write(changes, reverse);
    to.push(changes);
    this.onChange?.(this.town);
    return true;
  }

  private commit(v: Voxel, after: number | undefined, kind: BurstKind): void {
    const key = voxelKey(v.cell, v.level);
    const before = this.town.get(key);
    if (before === after) return;
    const changes: Change[] = [{ key, before, after }];
    this.write(changes, false);
    this.pushHistory(changes);

    const { center } = this.grid.cells[v.cell];
    const y = (levelBottom(v.level) + levelTop(v.level)) / 2;
    const hex = PALETTE[(after ?? before ?? 0) % PALETTE.length].wall;
    this.fx.burst(center.x, y, center.z, hex, kind);
    if (kind !== 'paint') {
      wobble.uWobbleC.value.set(center.x, center.z);
      wobble.uWobbleBase.value = levelBottom(v.level);
      this.wobbleAt = this.time;
      this.wobbleAmp = kind === 'place' ? 0.09 : -0.05;
    }
    if (kind === 'place') this.audio.playPlace(v.level);
    else if (kind === 'remove') this.audio.playRemove(v.level);
    else this.audio.playPaint();
    this.onChange?.(this.town);
  }

  private act(mode: Mode, x: number, y: number): void {
    const pick = this.pick(x, y);
    if (!pick) return;
    const { hit, build } = this.resolve(pick);
    if (mode === 'delete') {
      if (hit) this.commit(hit, undefined, 'remove');
    } else if (mode === 'build' && build) {
      this.commit(build, this.paletteIndex, 'place');
    } else if (hit) {
      this.commit(hit, this.paletteIndex, 'paint');
    }
  }

  // ---- picking ----------------------------------------------------------

  private topLevel(cell: number): number {
    if (cell < 0) return -1;
    for (let l = MAX_LEVEL; l >= 0; l--) if (has(this.town, cell, l)) return l;
    return -1;
  }

  /** Nearest existing level at or below `level`, or -1. */
  private levelNear(cell: number, level: number): number {
    for (let l = Math.min(level, MAX_LEVEL); l >= 0; l--) if (has(this.town, cell, l)) return l;
    return -1;
  }

  private pick(clientX: number, clientY: number): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.rig.camera);
    const { ray } = this.raycaster;
    const water = ray.direction.y < -1e-5 ? (WATER_LEVEL - ray.origin.y) / ray.direction.y : Infinity;
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    if (hit?.face && hit.distance < water) {
      return { water: false, point: hit.point, normal: hit.face.normal };
    }
    return water === Infinity || water < 0
      ? null
      : { water: true, point: ray.at(water, new THREE.Vector3()), normal: UP };
  }

  /** `hit` = existing voxel under the cursor; `build` = voxel a click would add. */
  private resolve(p: Pick): { hit: Voxel | null; build: Voxel | null } {
    const { grid, town } = this;
    const { point: pt, normal: n } = p;
    const none = { hit: null, build: null };
    if (p.water) {
      const cell = grid.findCell(pt.x, pt.z);
      return cell < 0 || has(town, cell, 0) ? none : { hit: null, build: { cell, level: 0 } };
    }
    const inset = 0.08;
    if (n.y > 0.6) {
      const cell = grid.findCell(pt.x, pt.z);
      const top = this.topLevel(cell);
      if (top < 0) return none;
      return { hit: { cell, level: top }, build: top < MAX_LEVEL ? { cell, level: top + 1 } : null };
    }
    if (n.y < -0.6) {
      const cell = grid.findCell(pt.x, pt.z);
      const level = cell < 0 ? -1 : this.levelNear(cell, levelFromY(pt.y + 0.03));
      return { hit: level < 0 ? null : { cell, level }, build: null };
    }
    const inner = grid.findCell(pt.x - n.x * inset, pt.z - n.z * inset);
    const outer = grid.findCell(pt.x + n.x * inset, pt.z + n.z * inset);
    const wanted = levelFromY(pt.y);
    const level = inner < 0 ? -1 : this.levelNear(inner, wanted);
    return {
      hit: level < 0 ? null : { cell: inner, level },
      build: outer >= 0 && !has(town, outer, wanted) ? { cell: outer, level: wanted } : null,
    };
  }

  private updateHover(): void {
    if (!this.hoverPending) return;
    this.hoverPending = false;
    const at = this.hoverAt;
    const pick = at ? this.pick(at.x, at.y) : null;
    const { hit, build } = pick ? this.resolve(pick) : { hit: null, build: null };
    const target = build ?? hit;
    this.ocean.setHover(target ? this.grid.cells[target.cell].center : null);
  }

  // ---- input ------------------------------------------------------------

  private readonly onContext = (e: Event): void => e.preventDefault();

  private readonly onDown = (e: PointerEvent): void => {
    this.audio.unlock();
    this.down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button };
  };

  private readonly onUp = (e: PointerEvent): void => {
    const d = this.down;
    this.down = null;
    if (!d || d.button !== e.button) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_PIXELS) return;
    if (performance.now() - d.t > CLICK_MS) return;
    if (e.button === 2 || (e.button === 0 && e.altKey)) this.act('delete', e.clientX, e.clientY);
    else if (e.button === 0) this.act(e.shiftKey ? 'paint' : 'build', e.clientX, e.clientY);
  };

  private readonly onMove = (e: PointerEvent): void => {
    this.hoverAt = e.buttons === 0 ? { x: e.clientX, y: e.clientY } : null;
    this.hoverPending = true;
  };

  private readonly onLeave = (): void => {
    this.hoverAt = null;
    this.hoverPending = true;
  };
}
