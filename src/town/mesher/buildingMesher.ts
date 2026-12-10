import { buildFootprint } from '../dualGrid';
import {
  PALETTE, SLATE_IRON, STONE, TRIM_WHITE, WATER_LEVEL, levelBottom, levelTop, voxelKey,
  type Grid, type Town,
} from '../types';
import {
  aoPaint, facades, has, hash01, lerp2, tone,
  type Facade, type MeshContext,
} from './buckets';

const PILLAR = 0.14;
const ARCH_DEPTH = 0.34;
const GLASS = '#5d7188';

/** Flat walkable top beside a taller neighbour. The roof mesher must skip these. */
export function isTerrace(grid: Grid, town: Town, cell: number, level: number): boolean {
  if (level < 1 || !has(town, cell, level) || has(town, cell, level + 1)) return false;
  return grid.cells[cell].neighbors.some((n) => has(town, n, level + 1)) && hash01(cell, level, 7) < 0.5;
}

/** Stilts under a floating voxel: one per unsupported vertex, drawn by the lowest-id owner. */
function addStilts(ctx: MeshContext, cellId: number, level: number): void {
  const { grid, town, buckets } = ctx;
  const cell = grid.cells[cellId];
  const under = levelBottom(level);
  for (const v of cell.verts) {
    const around = grid.vertexCells[v];
    if (around.some((c) => has(town, c, level - 1))) continue; // rests on a wall
    const floating = around.filter((c) => has(town, c, level));
    if (!grid.boundaryVertex[v] && floating.length === around.length) continue;
    if (Math.min(...floating) !== cellId) continue;
    let base = WATER_LEVEL - 0.35;
    for (let l = level - 2; l >= 0; l--) {
      if (has(town, cellId, l)) { base = levelTop(l); break; }
    }
    // Pulled towards the owner's centre, so it always stands on the owner's column.
    const p = lerp2(grid.vertices[v], cell.center, 0.26);
    const n = cell.edgeNormals[cell.verts.indexOf(v)];
    const paint = aoPaint(tone(STONE), base, 0.4, 0.3);
    buckets.stone.box(p, n, base, PILLAR, under - base, PILLAR, paint);
    buckets.stone.box(p, n, under - 0.09, PILLAR + 0.06, 0.09, PILLAR + 0.06, tone('#ddd6c9'));
  }
}

/** Double-sided vaulted spandrel under each exposed edge, springing from the corners. */
function addArches(ctx: MeshContext, cellId: number, level: number, wall: string): void {
  const { grid, town, buckets } = ctx;
  const cell = grid.cells[cellId];
  const under = levelBottom(level);
  const paint = aoPaint(tone(wall), under - ARCH_DEPTH, ARCH_DEPTH, 0.2);
  const steps = 8;
  const drop = (t: number) => under - 0.04 - (ARCH_DEPTH - 0.04) * (1 - Math.sqrt(Math.sin(Math.PI * t)));
  for (let i = 0; i < 4; i++) {
    if (has(town, cell.neighbors[i], level)) continue;
    const a = lerp2(grid.vertices[cell.verts[i]], cell.center, 0.22);
    const b = lerp2(grid.vertices[cell.verts[(i + 1) % 4]], cell.center, 0.22);
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const p = lerp2(a, b, t0), q = lerp2(a, b, t1);
      buckets.plaster.wall(p, q, drop(t0), under, paint, drop(t1));
      buckets.plaster.wall(q, p, drop(t1), under, paint, drop(t0));
    }
  }
}

function addWindow(ctx: MeshContext, f: Facade, y: number, shutter: string | null): void {
  const { plain } = ctx.buckets;
  const w = Math.min(0.22, f.length * 0.68);
  const y0 = y + 0.33;
  const trim = tone(TRIM_WHITE);
  plain.arch(f.mid, f.n, y0 - 0.025, w + 0.055, 0.265, 0.01, trim);
  plain.arch(f.mid, f.n, y0, w, 0.24, 0.018, tone(GLASS));
  plain.box({ x: f.mid.x + f.n.x * 0.028, z: f.mid.z + f.n.z * 0.028 }, f.n, y0 - 0.045, w + 0.09, 0.035, 0.055, trim);
  plain.box({ x: f.mid.x + f.n.x * 0.022, z: f.mid.z + f.n.z * 0.022 }, f.n, y0, 0.016, 0.24 + w / 2, 0.006, trim);
  if (!shutter || f.length < w + 0.24) return;
  for (const s of [-1, 1]) {
    const o = s * (w / 2 + 0.075);
    const c = { x: f.mid.x + f.n.z * o + f.n.x * 0.016, z: f.mid.z - f.n.x * o + f.n.z * 0.016 };
    plain.box(c, f.n, y0, 0.075, 0.27, 0.025, tone(shutter));
  }
}

function addDoor(ctx: MeshContext, f: Facade, y: number, color: string): void {
  const { plain } = ctx.buckets;
  const w = Math.min(0.28, f.length * 0.8);
  plain.arch(f.mid, f.n, y, w + 0.07, 0.43, 0.012, tone(TRIM_WHITE));
  plain.arch(f.mid, f.n, y, w, 0.42, 0.021, tone(color));
  const knob = {
    x: f.mid.x + f.n.z * w * 0.26 + f.n.x * 0.03,
    z: f.mid.z - f.n.x * w * 0.26 + f.n.z * 0.03,
  };
  plain.box(knob, f.n, y + 0.25, 0.025, 0.025, 0.02, tone(SLATE_IRON));
}

/** Solid steps from a ground-floor door down into the water. */
function addStairs(ctx: MeshContext, f: Facade): void {
  const bottom = WATER_LEVEL - 0.15;
  for (let i = 0; i < 4; i++) {
    const d = 0.08 + i * 0.12;
    const c = { x: f.mid.x + f.n.x * d, z: f.mid.z + f.n.z * d };
    const height = levelTop(0) - i * 0.12 - bottom;
    ctx.buckets.stone.box(c, f.n, bottom, Math.min(0.34, f.length), height, 0.13, aoPaint(tone(STONE), 0, 0.3));
  }
}

export function meshBuildingCell(ctx: MeshContext, cellId: number, level: number): void {
  const { grid, dual, town, buckets } = ctx;
  const index = town.get(voxelKey(cellId, level));
  if (level < 1 || index === undefined) return;
  const { plaster, plain, stone } = buckets;
  const preset = PALETTE[index % PALETTE.length];
  const cell = grid.cells[cellId];
  const y0 = levelBottom(level), y1 = levelTop(level);
  const outline = buildFootprint(grid, dual, cellId, (c) => has(town, c, level));
  const floating = !has(town, cellId, level - 1);
  const trim = tone(TRIM_WHITE);

  plaster.walls(outline, [y0, y0 + 0.22, y1 - 0.16, y1], aoPaint(tone(preset.wall), y0));
  // Always closed top and bottom: rounded corners may differ between storeys.
  plain.cap(outline, y1, trim);
  plaster.cap(outline, y0, tone(preset.wall).clone().multiplyScalar(0.82), true);
  plain.ring(outline, y1 - 0.065, y1, 0, 0.032, trim);

  if (floating) {
    plain.ring(outline, y0, y0 + 0.05, 0, 0.025, trim);
    addStilts(ctx, cellId, level);
    addArches(ctx, cellId, level, preset.wall);
  }

  if (isTerrace(grid, town, cellId, level)) {
    stone.cap(outline, y1 + 0.004, tone(STONE));
    plain.ring(outline, y1 + 0.17, y1 + 0.2, -0.04, -0.012, trim);
    for (const f of facades(outline)) {
      for (const t of [0.05, 0.5, 0.95]) {
        const p = lerp2(f.a, f.b, t);
        plain.box({ x: p.x - f.n.x * 0.026, z: p.z - f.n.z * 0.026 }, f.n, y1, 0.025, 0.18, 0.025, trim);
      }
    }
  }

  const doored = new Set<number>();
  for (const f of facades(outline)) {
    if (f.length < 0.2) continue;
    const next = cell.neighbors[f.edge];
    const r = hash01(cellId, level, 30 + f.edge);
    const toTerrace = isTerrace(grid, town, next, level - 1);
    const toPlaza = level === 1 && !floating && has(town, next, 0) && r < 0.3;
    const toWater = level === 1 && !floating && !has(town, next, 0) && r < 0.08;
    if (!doored.has(f.edge) && (toTerrace || toPlaza || toWater)) {
      doored.add(f.edge);
      addDoor(ctx, f, y0, preset.roof);
      if (toWater) addStairs(ctx, f);
    } else if (hash01(cellId, level, 40 + f.edge) < 0.72) {
      addWindow(ctx, f, y0, hash01(cellId, level, 50 + f.edge) < 0.35 ? preset.roof : null);
    }
  }
}
