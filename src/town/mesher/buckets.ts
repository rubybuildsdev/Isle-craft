import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { offsetPoint, type DualVertex, type OutlinePoint } from '../dualGrid';
import { voxelKey, type Grid, type Town, type Vec2 } from '../types';

export type MaterialKey = 'plaster' | 'roof' | 'stone' | 'plain';
export type Buckets = Record<MaterialKey, GeometryBucket>;
export type V3 = readonly [number, number, number];
export type Paint = Color | ((y: number) => Color);

export interface MeshContext {
  readonly grid: Grid;
  readonly dual: readonly DualVertex[];
  readonly town: Town;
  readonly buckets: Buckets;
}

/** Straight, exposed stretch of a footprint, where facade props may sit. */
export interface Facade {
  a: Vec2;
  b: Vec2;
  mid: Vec2;
  n: Vec2;
  length: number;
  edge: number;
}

const tones = new Map<string, Color>();
export function tone(hex: string): Color {
  let c = tones.get(hex);
  if (!c) tones.set(hex, (c = new Color(hex)));
  return c;
}

/** Baked AO: darkest at y0, full color from y0 + height upward. */
export function aoPaint(base: Color, y0: number, height = 0.22, strength = 0.16): Paint {
  return (y) =>
    base.clone().multiplyScalar(1 - strength * Math.max(0, Math.min(1, 1 - (y - y0) / height)));
}

export class GeometryBucket {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly color: number[] = [];

  /** Convex polygon, counter-clockwise seen from its front. UVs are world units. */
  face(points: readonly V3[], paint: Paint, normals?: readonly V3[], maxV = Infinity): void {
    for (let i = 1; i < points.length - 1; i++) {
      const ids = [0, i, i + 1];
      const [a, b, c] = ids.map((k) => points[k]);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz);
      if (length < 1e-9) continue;
      nx /= length;
      ny /= length;
      nz /= length;
      const flat = Math.abs(ny) > 0.7;
      for (const k of ids) {
        const p = points[k];
        const n = normals?.[k];
        const col = typeof paint === 'function' ? paint(p[1]) : paint;
        this.position.push(p[0], p[1], p[2]);
        this.normal.push(n ? n[0] : nx, n ? n[1] : ny, n ? n[2] : nz);
        this.uv.push(flat ? p[0] : p[0] * nz - p[2] * nx, flat ? p[2] : Math.min(p[1], maxV));
        this.color.push(col.r, col.g, col.b);
      }
    }
  }

  /** Vertical strip a -> b facing outward of a CCW footprint. */
  wall(
    a: Vec2, b: Vec2, y0: number, y1: number, paint: Paint,
    y0b = y0, na?: Vec2, nb?: Vec2, maxV?: number,
  ): void {
    const normals: V3[] | undefined = na && nb
      ? [[na.x, 0, na.z], [nb.x, 0, nb.z], [nb.x, 0, nb.z], [na.x, 0, na.z]]
      : undefined;
    this.face([[a.x, y0, a.z], [b.x, y0b, b.z], [b.x, y1, b.z], [a.x, y1, a.z]], paint, normals, maxV);
  }

  /** Horizontal polygon; points CCW seen from +Y. */
  cap(points: readonly Vec2[], y: number, paint: Paint, down = false): void {
    const pts = points.map((p): V3 => [p.x, y, p.z]);
    if (down) pts.reverse();
    this.face(pts, paint);
  }

  prism(points: readonly Vec2[], y0: number, y1: number, paint: Paint, maxV?: number): void {
    points.forEach((a, i) => {
      this.wall(a, points[(i + 1) % points.length], y0, y1, paint, y0, undefined, undefined, maxV);
    });
    this.cap(points, y1, paint);
    this.cap(points, y0, paint, true);
  }

  /** Box centred on c: w along the facade, d along its outward normal n. */
  box(c: Vec2, n: Vec2, y0: number, w: number, h: number, d: number, paint: Paint): void {
    const at = (s: number, o: number): Vec2 => ({
      x: c.x + n.z * s * w * 0.5 + n.x * o * d * 0.5,
      z: c.z - n.x * s * w * 0.5 + n.z * o * d * 0.5,
    });
    this.prism([at(-1, 1), at(1, 1), at(1, -1), at(-1, -1)], y0, y0 + h, paint);
  }

  /** Flat arched panel: rectangle of height h topped by a half disc of diameter w. */
  arch(c: Vec2, n: Vec2, y0: number, w: number, h: number, lift: number, paint: Paint): void {
    const r = w / 2;
    const at = (s: number, y: number): V3 => [c.x + n.x * lift + n.z * s, y, c.z + n.z * lift - n.x * s];
    const pts: V3[] = [at(-r, y0), at(r, y0)];
    for (let i = 0; i <= 8; i++) {
      const t = (Math.PI * i) / 8;
      pts.push(at(Math.cos(t) * r, y0 + h + Math.sin(t) * r));
    }
    this.face(pts, paint);
  }

  /** Horizontal moulding between outward offsets d0 < d1 along exposed segments. */
  ring(
    outline: readonly OutlinePoint[], y0: number, y1: number, d0: number, d1: number,
    paint: Paint, keep: (p: OutlinePoint) => boolean = () => true,
  ): void {
    outline.forEach((p, i) => {
      if (!p.exposed || !keep(p)) return;
      const q = outline[(i + 1) % outline.length];
      const a = offsetPoint(p, d0), b = offsetPoint(q, d0);
      const A = offsetPoint(p, d1), B = offsetPoint(q, d1);
      this.wall(A, B, y0, y1, paint);
      if (d0 !== 0) this.wall(b, a, y0, y1, paint);
      this.cap([A, B, b, a], y1, paint);
      this.cap([A, B, b, a], y0, paint, true);
    });
  }

  /** Exposed walls split at each height in `levels`, smooth-shaded on curves. */
  walls(outline: readonly OutlinePoint[], levels: readonly number[], paint: Paint): void {
    outline.forEach((p, i) => {
      if (!p.exposed) return;
      const q = outline[(i + 1) % outline.length];
      const unit = (o: OutlinePoint): Vec2 => {
        const l = Math.hypot(o.ox, o.oz) || 1;
        return { x: o.ox / l, z: o.oz / l };
      };
      for (let k = 0; k < levels.length - 1; k++) {
        this.wall(p, q, levels[k], levels[k + 1], paint, levels[k],
          p.curve ? unit(p) : undefined, p.curve ? unit(q) : undefined);
      }
    });
  }

  build(): BufferGeometry | null {
    if (this.position.length === 0) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.color, 3));
    g.computeBoundingSphere();
    return g;
  }
}

export const createBuckets = (): Buckets => ({
  plaster: new GeometryBucket(),
  roof: new GeometryBucket(),
  stone: new GeometryBucket(),
  plain: new GeometryBucket(),
});

export const has = (town: Town, cell: number, level: number): boolean =>
  cell >= 0 && level >= 0 && town.has(voxelKey(cell, level));

/** Deterministic 0..1 noise so props stay put across rebuilds. */
export function hash01(cell: number, level: number, salt: number): number {
  let h = Math.imul(cell + 1, 374761393) ^ Math.imul(level + 11, 668265263) ^ Math.imul(salt + 7, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function facades(outline: readonly OutlinePoint[]): Facade[] {
  const out: Facade[] = [];
  outline.forEach((a, i) => {
    if (!a.exposed || a.curve) return;
    const b = outline[(i + 1) % outline.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 0.05) return;
    out.push({
      a, b, length, edge: a.edge,
      mid: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
      n: { x: -(b.z - a.z) / length, z: (b.x - a.x) / length },
    });
  });
  return out;
}

export const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 =>
  ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
