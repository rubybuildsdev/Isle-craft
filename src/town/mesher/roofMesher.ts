import { buildFootprint, offsetPoint, type OutlinePoint } from '../dualGrid';
import {
    PALETTE, SLATE_IRON, STONE, TRIM_WHITE, levelTop, voxelKey,
    type Vec2,
} from '../types';
import { aoPaint, has, hash01, lerp2, tone, type MeshContext, type V3 } from './buckets';
import { isTerrace } from './buildingMesher';

const OVERHANG = 0.14;
const EAVE_DROP = 0.05;
const FASCIA = 0.045;
const RIDGE_H = 0.66;
const COPPER = '#7fb5a8';
const BELL_GOLD = '#c4a46c';
const LANTERN_GLOW = '#f7e6a8';
const GLASS = '#5d7188';

function regularPolygon(c: Vec2, r: number, sides: number, phase = 0): Vec2[] {
    const pts: Vec2[] = [];
    for (let i = 0; i < sides; i++) {
        const a = phase + (Math.PI * 2 * i) / sides;
        // CCW seen from +Y means angle decreases in (cos, sin) because +Z is down.
        pts.push({ x: c.x + Math.cos(-a) * r, z: c.z + Math.sin(-a) * r });
    }
    return pts;
}

function addCone(
    ctx: MeshContext, base: readonly Vec2[], y0: number, apex: V3,
    paint: ReturnType<typeof aoPaint>, bucket: 'roof' | 'plain' = 'roof',
): void {
    const target = ctx.buckets[bucket];
    for (let i = 0; i < base.length; i++) {
        const a = base[i];
        const b = base[(i + 1) % base.length];
        target.face([[a.x, y0, a.z], [b.x, y0, b.z], apex], paint);
    }
}

/** Copper spire, belfry, or lighthouse for tall isolated towers. */
function addLandmark(
    ctx: MeshContext, cellId: number, level: number, outline: readonly OutlinePoint[], roofHex: string,
): void {
    const { grid, buckets } = ctx;
    const { roof, plain, stone } = buckets;
    const cell = grid.cells[cellId];
    const y0 = levelTop(level);
    const minEdge = Math.min(...cell.edgeLengths);
    const r = Math.min(0.42, minEdge * 0.34);
    const trim = tone(TRIM_WHITE);
    const iron = tone(SLATE_IRON);
    const pick = hash01(cellId, level, 91);

    plain.ring(outline, y0 - 0.02, y0 + 0.03, 0, 0.06, trim);

    if (pick < 0.34) {
        // Copper spire
        const base = regularPolygon(cell.center, r * 1.15, 8, Math.PI / 8);
        const spireH = 1.45;
        plain.prism(base, y0, y0 + 0.08, trim);
        addCone(ctx, base, y0 + 0.08, [cell.center.x, y0 + 0.08 + spireH, cell.center.z], aoPaint(tone(COPPER), y0, 0.5, 0.16), 'plain');
        plain.box(cell.center, { x: 0, z: 1 }, y0 + 0.08 + spireH - 0.02, 0.03, 0.24, 0.03, iron);
        plain.box(cell.center, { x: 0, z: 1 }, y0 + 0.08 + spireH + 0.1, 0.07, 0.07, 0.07, tone(BELL_GOLD));
        return;
    }

    if (pick < 0.67) {
        // Open belfry with suspended bell
        const h = 0.56;
        const posts = regularPolygon(cell.center, r * 0.78, 4, Math.PI / 4);
        for (const p of posts) {
            stone.box(p, { x: 0, z: 1 }, y0, 0.09, h, 0.09, aoPaint(tone(STONE), y0, 0.25, 0.18));
        }
        const deck = regularPolygon(cell.center, r * 1.08, 4, Math.PI / 4);
        plain.prism(deck, y0 + h, y0 + h + 0.06, trim);
        plain.box(cell.center, { x: 0, z: 1 }, y0 + h - 0.22, 0.025, 0.22, 0.025, iron);
        const bellBase = regularPolygon(cell.center, 0.11, 6);
        addCone(ctx, bellBase, y0 + h - 0.3, [cell.center.x, y0 + h - 0.12, cell.center.z], aoPaint(tone(BELL_GOLD), y0 + h - 0.3, 0.18, 0.14), 'plain');
        const eave = regularPolygon(cell.center, r * 1.28, 4, Math.PI / 4);
        roof.cap(eave, y0 + h + 0.06, trim, true);
        addCone(ctx, eave, y0 + h + 0.06, [cell.center.x, y0 + h + 0.72, cell.center.z], aoPaint(tone(roofHex), y0 + h, 0.45, 0.16));
        return;
    }

    // Lighthouse lantern room + gallery rail
    const gallery = regularPolygon(cell.center, r * 1.22, 8, Math.PI / 8);
    stone.prism(gallery, y0, y0 + 0.06, tone(STONE));
    const railOuter = regularPolygon(cell.center, r * 1.18, 8, Math.PI / 8);
    for (let i = 0; i < railOuter.length; i++) {
        const a = railOuter[i], b = railOuter[(i + 1) % railOuter.length];
        const mid = lerp2(a, b, 0.5);
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const n: Vec2 = { x: -(b.z - a.z) / (len || 1), z: (b.x - a.x) / (len || 1) };
        plain.box(mid, n, y0 + 0.2, len, 0.024, 0.024, iron);
        plain.box(a, n, y0 + 0.06, 0.024, 0.16, 0.024, iron);
    }
    const lanternR = r * 0.78;
    const drum = regularPolygon(cell.center, lanternR, 8, Math.PI / 8);
    plain.prism(drum, y0 + 0.06, y0 + 0.22, trim);
    plain.prism(regularPolygon(cell.center, lanternR * 0.94, 8, Math.PI / 8), y0 + 0.22, y0 + 0.58, tone(LANTERN_GLOW));
    for (const p of drum) {
        plain.box(p, { x: 0, z: 1 }, y0 + 0.22, 0.028, 0.36, 0.028, tone(GLASS));
    }
    const capBase = regularPolygon(cell.center, lanternR * 1.16, 8, Math.PI / 8);
    plain.prism(capBase, y0 + 0.58, y0 + 0.63, trim);
    addCone(ctx, capBase, y0 + 0.63, [cell.center.x, y0 + 1.02, cell.center.z], aoPaint(tone(roofHex), y0 + 0.63, 0.35, 0.15));
    plain.box(cell.center, { x: 0, z: 1 }, y0 + 1.0, 0.025, 0.16, 0.025, iron);
}

function addChimney(ctx: MeshContext, cellId: number, level: number, y0: number, yPeak: number): void {
    const { grid, buckets } = ctx;
    const cell = grid.cells[cellId];
    const corner = grid.vertices[cell.verts[Math.floor(hash01(cellId, level, 74) * 4)]];
    const p = lerp2(cell.center, corner, 0.36);
    const n = { x: 0, z: 1 };
    const top = yPeak + 0.14;
    buckets.stone.box(p, n, y0 + 0.12, 0.15, top - (y0 + 0.12), 0.15, aoPaint(tone(TRIM_WHITE), y0 + 0.12, 0.3, 0.14));
    buckets.plain.box(p, n, top, 0.18, 0.035, 0.18, tone(STONE));
    buckets.plain.box(p, n, top + 0.035, 0.08, 0.06, 0.08, tone('#b86858'));
}

export function meshRoofCell(ctx: MeshContext, cellId: number, level: number): void {
    const { grid, dual, town, buckets } = ctx;
    const index = town.get(voxelKey(cellId, level));
    if (level < 1 || index === undefined || has(town, cellId, level + 1)) return;
    if (isTerrace(grid, town, cellId, level)) return;

    const cell = grid.cells[cellId];
    const preset = PALETTE[index % PALETTE.length];
    const filled = (c: number) => has(town, c, level);
    const roofAt = (c: number) =>
        has(town, c, level) && !has(town, c, level + 1) && !isTerrace(grid, town, c, level);

    const outline = buildFootprint(grid, dual, cellId, filled);
    const isolated = cell.neighbors.every((n) => !filled(n));
    if (isolated && level >= 3 && has(town, cellId, level - 1) && (level >= 4 || hash01(cellId, level, 90) < 0.55)) {
        addLandmark(ctx, cellId, level, outline, preset.roof);
        return;
    }

    const y0 = levelTop(level);
    const yEave = y0 - EAVE_DROP;
    const hasRoofNeighbor = cell.neighbors.some((n) => n >= 0 && roofAt(n));
    const yPeak = y0 + (hasRoofNeighbor ? RIDGE_H : RIDGE_H * 1.18);
    const peak: V3 = [cell.center.x, yPeak, cell.center.z];

    const roofPaint = aoPaint(tone(preset.roof), yEave, yPeak - yEave, 0.18);
    const soffitPaint = tone(TRIM_WHITE).clone().multiplyScalar(0.88);
    const fasciaPaint = tone(TRIM_WHITE);

    const interiorHeight = (vertexId: number): number => {
        const dv = dual[vertexId];
        return dv.closed && dv.cells.every(roofAt) ? y0 + RIDGE_H * 0.94 : y0;
    };

    const roofPoint = (p: OutlinePoint): V3 => {
        if (Math.abs(p.ox) > 1e-6 || Math.abs(p.oz) > 1e-6) {
            const e = offsetPoint(p, OVERHANG);
            return [e.x, yEave, e.z];
        }
        return [p.x, interiorHeight(cell.verts[p.edge]), p.z];
    };

    for (let i = 0; i < outline.length; i++) {
        const p = outline[i];
        const q = outline[(i + 1) % outline.length];
        const a = roofPoint(p);
        const b = roofPoint(q);

        if (p.exposed) {
            buckets.roof.face([a, b, peak], roofPaint);
            const ep: Vec2 = { x: a[0], z: a[2] };
            const eq: Vec2 = { x: b[0], z: b[2] };
            buckets.plain.wall(ep, eq, yEave - FASCIA, yEave, fasciaPaint);
            buckets.plain.face(
                [[p.x, y0, p.z], [q.x, y0, q.z], [eq.x, yEave - FASCIA, eq.z], [ep.x, yEave - FASCIA, ep.z]],
                soffitPaint,
            );
            continue;
        }

        const nb = cell.neighbors[p.edge];
        const mid = cell.edgeMidpoints[p.edge];
        if (nb >= 0 && roofAt(nb)) {
            const sameColor = town.get(voxelKey(nb, level)) === index;
            const yMid = y0 + RIDGE_H * (sameColor ? 0.92 : 0.84);
            const m: V3 = [mid.x, yMid, mid.z];
            buckets.roof.face([a, m, peak], roofPaint);
            buckets.roof.face([m, b, peak], roofPaint);
        } else {
            const m: V3 = [mid.x, y0, mid.z];
            buckets.roof.face([a, m, peak], roofPaint);
            buckets.roof.face([m, b, peak], roofPaint);
        }
    }

    if (hash01(cellId, level, 73) < 0.14) {
        addChimney(ctx, cellId, level, y0, yPeak);
    }
}