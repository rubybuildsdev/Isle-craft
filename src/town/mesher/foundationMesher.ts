import { buildFootprint } from '../dualGrid';
import { LAWN, SLATE_IRON, STONE, TRIM_WHITE, WATER_LEVEL, levelTop } from '../types';
import {
  aoPaint, facades, has, hash01, lerp2, tone,
  type Facade, type MeshContext, type Paint,
} from './buckets';

/** Courtyards larger than this stay cobbled. Also bounds how far an edit can spread. */
export const MAX_LAWN_CELLS = 6;
const SEABED = WATER_LEVEL - 0.45;

/** Open cells fully walled in by buildings (no water, no open exit). */
function isCourtyard({ grid, town }: MeshContext, start: number): boolean {
  if (has(town, start, 1)) return false;
  const seen = new Set<number>([start]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const n of grid.cells[queue[i]].neighbors) {
      if (!has(town, n, 0)) return false;
      if (has(town, n, 1) || seen.has(n)) continue;
      seen.add(n);
      if (seen.size > MAX_LAWN_CELLS) return false;
      queue.push(n);
    }
  }
  return true;
}

const seawallPaint: Paint = (y) => {
  const c = tone(STONE).clone();
  if (y < 0.18) c.lerp(tone('#87997a'), Math.min(1, (0.18 - y) / 0.2)); // moss
  if (y < WATER_LEVEL) c.multiplyScalar(0.65);
  return c;
};

function addPier(ctx: MeshContext, f: Facade): void {
  const { plain } = ctx.buckets;
  const wood = tone('#a88a6d');
  const out = (d: number) => ({ x: f.mid.x + f.n.x * d, z: f.mid.z + f.n.z * d });
  const w = Math.min(0.34, f.length * 0.6);
  for (let i = 0; i < 4; i++) plain.box(out(0.09 + i * 0.13), f.n, 0.15, w, 0.05, 0.11, wood);
  for (const s of [-1, 1]) {
    const c = out(0.47);
    const post = { x: c.x + f.n.z * s * w * 0.45, z: c.z - f.n.x * s * w * 0.45 };
    plain.box(post, f.n, SEABED, 0.055, 0.7, 0.055, tone('#80674f'));
  }
}

function addLadder(ctx: MeshContext, f: Facade): void {
  const { plain } = ctx.buckets;
  const iron = tone(SLATE_IRON);
  const c = { x: f.mid.x + f.n.x * 0.035, z: f.mid.z + f.n.z * 0.035 };
  for (const s of [-0.08, 0.08]) {
    plain.box({ x: c.x + f.n.z * s, z: c.z - f.n.x * s }, f.n, -0.1, 0.025, 0.7, 0.025, iron);
  }
  for (let i = 0; i < 4; i++) plain.box(c, f.n, 0.05 + i * 0.13, 0.16, 0.022, 0.022, iron);
}

export function meshFoundationCell(ctx: MeshContext, cellId: number): void {
  const { grid, dual, town, buckets } = ctx;
  if (!has(town, cellId, 0)) return;
  const { stone, plain } = buckets;
  const top = levelTop(0);
  const outline = buildFootprint(grid, dual, cellId, (c) => has(town, c, 0));
  const light = tone('#ddd6c9');

  stone.walls(outline, [SEABED, WATER_LEVEL, 0.18, top], seawallPaint);
  stone.ring(outline, top - 0.08, top + 0.012, 0, 0.045, light);

  if (isCourtyard(ctx, cellId)) {
    plain.cap(outline, top + 0.004, tone(LAWN));
    if (hash01(cellId, 0, 3) < 0.55) {
      const { center, verts } = grid.cells[cellId];
      const p = lerp2(center, grid.vertices[verts[Math.floor(hash01(cellId, 0, 4) * 4)]], 0.45);
      const n = { x: 0, z: 1 };
      plain.box(p, n, top, 0.17, 0.12, 0.17, aoPaint(tone('#87ad74'), top, 0.12));
      plain.box(p, n, top + 0.12, 0.1, 0.07, 0.1, tone('#9cc083'));
    }
  } else {
    stone.cap(outline, top, tone(STONE));
  }
  if (has(town, cellId, 1)) return;

  // Sparse waterfront props: at most one kind per edge.
  const railed = (edge: number) => hash01(cellId, 0, 10 + edge) < 0.3;
  const rail = tone(SLATE_IRON);
  stone.ring(outline, top, top + 0.025, -0.055, -0.025, light, (p) => railed(p.edge));
  plain.ring(outline, top + 0.17, top + 0.195, -0.052, -0.028, rail, (p) => railed(p.edge));
  for (const f of facades(outline)) {
    if (railed(f.edge)) {
      for (const t of [0.04, 0.5, 0.96]) {
        const p = lerp2(f.a, f.b, t);
        plain.box({ x: p.x - f.n.x * 0.04, z: p.z - f.n.z * 0.04 }, f.n, top, 0.025, 0.18, 0.025, tone(TRIM_WHITE));
      }
      continue;
    }
    const r = hash01(cellId, 0, 20 + f.edge);
    if (f.length < 0.35) continue;
    if (r < 0.05) addPier(ctx, f);
    else if (r < 0.1) addLadder(ctx, f);
  }
}
