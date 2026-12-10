import type { CornerKind, Grid, GridCell, Quad, Vec2 } from './types';

/** Corner cut as a fraction of the shorter adjacent edge (must stay < 0.5). */
export const CORNER_ROUNDING = 0.38;
export const CORNER_SEGMENTS = 6;
const INNER_ANGLE = (200 * Math.PI) / 180;

export type Filled = (cell: number) => boolean;

export interface DualVertex {
  readonly id: number;
  /** Incident cells, counter-clockwise seen from +Y. */
  readonly cells: readonly number[];
  /** cells[k] spans spokes[k] -> spokes[k+1] (vertex ids); closed fans wrap. */
  readonly spokes: readonly number[];
  /** Interior angle of cells[k] at this vertex, radians. */
  readonly angles: readonly number[];
  readonly closed: boolean;
}

export interface CornerInfo {
  readonly kind: CornerKind;
  /** Miter offset: vertex + offset * d lies d outside both exposed edges. */
  readonly offset: Vec2;
}

export interface OutlinePoint {
  x: number;
  z: number;
  /** Outward offset direction (scale by the wanted overhang). */
  ox: number;
  oz: number;
  /** Cell edge of the segment from this point to the next. */
  edge: number;
  /** True if that segment borders an empty cell or the grid rim. */
  exposed: boolean;
  /** True if that segment is part of a rounded corner. */
  curve: boolean;
}

export function buildDualTopology(grid: Grid): DualVertex[] {
  return grid.vertices.map((p, id) => {
    const incident = grid.vertexCells[id].map((c) => grid.cells[c]);
    const index = (c: GridCell) => c.verts.indexOf(id);
    // A rim fan starts at the cell whose outgoing edge has no neighbour.
    const start = incident.find((c) => c.neighbors[index(c)] === -1);
    let cell: GridCell | undefined = start ?? incident[0];
    const cells: number[] = [];
    const spokes: number[] = [];
    const angles: number[] = [];
    while (cell && !cells.includes(cell.id)) {
      const i = index(cell);
      const next = grid.vertices[cell.verts[(i + 1) % 4]];
      const prev = grid.vertices[cell.verts[(i + 3) % 4]];
      const ax = next.x - p.x, az = next.z - p.z;
      const bx = prev.x - p.x, bz = prev.z - p.z;
      const angle = Math.atan2(bx * az - ax * bz, ax * bx + az * bz);
      cells.push(cell.id);
      spokes.push(cell.verts[(i + 1) % 4]);
      angles.push(angle < 0 ? angle + Math.PI * 2 : angle);
      const across: number = cell.neighbors[(i + 3) % 4];
      if (across === -1) {
        spokes.push(cell.verts[(i + 3) % 4]);
        break;
      }
      cell = grid.cells[across];
    }
    return { id, cells, spokes, angles, closed: !start };
  });
}

/** (0,0)=p0, (1,0)=p1, (1,1)=p2, (0,1)=p3. */
export function mapQuadBilinear(q: Quad<Vec2>, u: number, v: number): Vec2 {
  const ax = q[0].x + (q[1].x - q[0].x) * u, az = q[0].z + (q[1].z - q[0].z) * u;
  const bx = q[3].x + (q[2].x - q[3].x) * u, bz = q[3].z + (q[2].z - q[3].z) * u;
  return { x: ax + (bx - ax) * v, z: az + (bz - az) * v };
}

export const cellCorners = (grid: Grid, cell: number): Quad<Vec2> =>
  grid.cells[cell].verts.map((v) => grid.vertices[v]) as Quad<Vec2>;

/**
 * Corner state of a filled cell at one of its vertices. Only the edge-connected
 * run of filled cells counts; 'outer' means this cell is alone in its run.
 */
export function classifyCorner(
  grid: Grid, dual: readonly DualVertex[], vertex: number, cell: number, filled: Filled,
): CornerInfo {
  const { cells, angles, closed } = dual[vertex];
  const n = cells.length;
  const wrap = (k: number) => ((k % n) + n) % n;
  const has = (k: number) => (closed || (k >= 0 && k < n)) && filled(cells[wrap(k)]);
  let first = cells.indexOf(cell);
  let last = first;
  let length = 1;
  while (length < n && has(first - 1)) { first--; length++; }
  while (length < n && has(last + 1)) { last++; length++; }
  if (closed && length === n) return { kind: 'interior', offset: { x: 0, z: 0 } };

  let angle = 0;
  for (let k = first; k <= last; k++) angle += angles[wrap(k)];
  const a = grid.cells[cells[wrap(first)]];
  const b = grid.cells[cells[wrap(last)]];
  const n1 = a.edgeNormals[a.verts.indexOf(vertex)];
  const n2 = b.edgeNormals[(b.verts.indexOf(vertex) + 3) % 4];
  const k = 1 / Math.max(0.3, 1 + n1.x * n2.x + n1.z * n2.z);
  return {
    kind: length === 1 ? 'outer' : angle > INNER_ANGLE ? 'inner' : 'straight',
    offset: { x: (n1.x + n2.x) * k, z: (n1.z + n2.z) * k },
  };
}

/**
 * CCW footprint of a filled cell. Only 'outer' corners are rounded, where both
 * adjacent edges are exposed, so shared edges stay exactly flush.
 */
export function buildFootprint(
  grid: Grid, dual: readonly DualVertex[], cellId: number, filled: Filled,
  rounding = CORNER_ROUNDING, segments = CORNER_SEGMENTS,
): OutlinePoint[] {
  const cell = grid.cells[cellId];
  const out: OutlinePoint[] = [];
  const exposed = cell.neighbors.map((c) => c === -1 || !filled(c));
  for (let i = 0; i < 4; i++) {
    const vertex = cell.verts[i];
    const incoming = (i + 3) % 4;
    const p = grid.vertices[vertex];
    const { kind, offset } = classifyCorner(grid, dual, vertex, cellId, filled);
    if (kind !== 'outer' || rounding <= 0) {
      out.push({ x: p.x, z: p.z, ox: offset.x, oz: offset.z, edge: i, exposed: exposed[i], curve: false });
      continue;
    }
    const prev = grid.vertices[cell.verts[incoming]];
    const next = grid.vertices[cell.verts[(i + 1) % 4]];
    const inLength = cell.edgeLengths[incoming];
    const outLength = cell.edgeLengths[i];
    const d = rounding * Math.min(inLength, outLength);
    const ax = p.x + ((prev.x - p.x) * d) / inLength, az = p.z + ((prev.z - p.z) * d) / inLength;
    const bx = p.x + ((next.x - p.x) * d) / outLength, bz = p.z + ((next.z - p.z) * d) / outLength;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments, m = 1 - t;
      const tx = m * (p.x - ax) + t * (bx - p.x);
      const tz = m * (p.z - az) + t * (bz - p.z);
      const length = Math.hypot(tx, tz) || 1;
      out.push({
        x: m * m * ax + 2 * m * t * p.x + t * t * bx,
        z: m * m * az + 2 * m * t * p.z + t * t * bz,
        ox: -tz / length,
        oz: tx / length,
        edge: s < segments / 2 ? incoming : i,
        exposed: true,
        curve: s < segments,
      });
    }
  }
  return out;
}

export const offsetPoint = (p: OutlinePoint, d: number): Vec2 => ({ x: p.x + p.ox * d, z: p.z + p.oz * d });
