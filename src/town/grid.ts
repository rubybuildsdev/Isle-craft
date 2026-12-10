import {
  CHUNKS_PER_SIDE, GRID_RINGS, GRID_SEED, GRID_SPACING,
  type Grid, type GridCell, type Quad, type Vec2,
} from './types';

const RELAX_ITERATIONS = 400;
const SHAPE_STRENGTH = 0.5;
const SMOOTH_STRENGTH = 0.08;
const RIM_STRENGTH = 0.08;
const HASH_SIZE = 2;

/** mulberry32: small deterministic PRNG, also used by the meshers for props. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const edgeKey = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);

/** Positive when the polygon is counter-clockwise seen from +Y. */
export function signedArea(points: readonly Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += b.x * a.z - a.x * b.z;
  }
  return sum / 2;
}

/** Hexagonal lattice of equilateral triangles. */
function seedTriangles(rings: number, spacing: number) {
  const points: Vec2[] = [];
  const ids = new Map<string, number>();
  for (let q = -rings; q <= rings; q++) {
    for (let r = Math.max(-rings, -q - rings); r <= Math.min(rings, -q + rings); r++) {
      ids.set(`${q},${r}`, points.length);
      points.push({ x: spacing * (q + r / 2), z: spacing * (Math.sqrt(3) / 2) * r });
    }
  }
  const triangles: number[][] = [];
  const add = (coords: [number, number][]) => {
    const tri = coords.map(([q, r]) => ids.get(`${q},${r}`));
    if (tri.some((v) => v === undefined)) return;
    const t = tri as number[];
    if (signedArea(t.map((i) => points[i])) < 0) t.reverse();
    triangles.push(t);
  };
  for (let q = -rings - 1; q <= rings; q++) {
    for (let r = -rings - 1; r <= rings; r++) {
      add([[q, r], [q + 1, r], [q, r + 1]]);
      add([[q + 1, r], [q + 1, r + 1], [q, r + 1]]);
    }
  }
  return { points, triangles };
}

/** Randomly fuse neighbouring triangles into rhombi; leftovers stay triangles. */
function mergeTriangles(triangles: number[][], rng: () => number): number[][] {
  const owners = new Map<string, number[]>();
  triangles.forEach((tri, t) => {
    for (let i = 0; i < 3; i++) {
      const key = edgeKey(tri[i], tri[(i + 1) % 3]);
      const list = owners.get(key);
      if (list) list.push(t);
      else owners.set(key, [t]);
    }
  });
  const shared = [...owners.entries()].filter(([, list]) => list.length === 2);
  for (let i = shared.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shared[i], shared[j]] = [shared[j], shared[i]];
  }
  const used = new Set<number>();
  const polygons: number[][] = [];
  for (const [key, [t0, t1]] of shared) {
    if (used.has(t0) || used.has(t1)) continue;
    used.add(t0).add(t1);
    const a = triangles[t0];
    const apex = triangles[t1].find((v) => !a.includes(v))!;
    const quad: number[] = [];
    for (let i = 0; i < 3; i++) {
      quad.push(a[i]);
      if (edgeKey(a[i], a[(i + 1) % 3]) === key) quad.push(apex);
    }
    polygons.push(quad);
  }
  triangles.forEach((tri, t) => {
    if (!used.has(t)) polygons.push(tri);
  });
  return polygons;
}

/** Midpoint subdivision: every n-gon becomes n quads, so the mesh is all quads. */
function subdivide(points: Vec2[], polygons: number[][]): Quad<number>[] {
  const midpoints = new Map<string, number>();
  const midpoint = (a: number, b: number): number => {
    const key = edgeKey(a, b);
    let id = midpoints.get(key);
    if (id === undefined) {
      id = points.length;
      points.push({ x: (points[a].x + points[b].x) / 2, z: (points[a].z + points[b].z) / 2 });
      midpoints.set(key, id);
    }
    return id;
  };
  const quads: Quad<number>[] = [];
  for (const poly of polygons) {
    const n = poly.length;
    const center = points.length;
    points.push({
      x: poly.reduce((s, v) => s + points[v].x, 0) / n,
      z: poly.reduce((s, v) => s + points[v].z, 0) / n,
    });
    for (let i = 0; i < n; i++) {
      const v = poly[i];
      quads.push([v, midpoint(v, poly[(i + 1) % n]), center, midpoint(poly[(i + n - 1) % n], v)]);
    }
  }
  return quads;
}

/** Procrustes square matching + Laplacian smoothing; the rim is softly drawn to a circle. */
function relax(points: Vec2[], quads: Quad<number>[], boundary: boolean[], radius: number): void {
  const n = points.length;
  const side = Math.sqrt((Math.PI * radius * radius) / quads.length);
  const half = side / Math.SQRT2;
  // Clockwise in the (x, z) math plane equals counter-clockwise seen from +Y.
  const template: Vec2[] = [
    { x: half, z: 0 }, { x: 0, z: -half }, { x: -half, z: 0 }, { x: 0, z: half },
  ];
  const adjacency: Set<number>[] = points.map(() => new Set<number>());
  for (const q of quads) {
    for (let i = 0; i < 4; i++) {
      adjacency[q[i]].add(q[(i + 1) % 4]);
      adjacency[q[(i + 1) % 4]].add(q[i]);
    }
  }
  const fx = new Float64Array(n);
  const fz = new Float64Array(n);
  const count = new Float64Array(n);
  const pinToRim = () => {
    points.forEach((p, i) => {
      if (!boundary[i]) return;
      const s = 1 + (radius / Math.hypot(p.x, p.z) - 1) * RIM_STRENGTH;
      p.x *= s;
      p.z *= s;
    });
  };

  for (let iteration = 0; iteration < RELAX_ITERATIONS; iteration++) {
    fx.fill(0);
    fz.fill(0);
    count.fill(0);
    for (const q of quads) {
      const cx = (points[q[0]].x + points[q[1]].x + points[q[2]].x + points[q[3]].x) / 4;
      const cz = (points[q[0]].z + points[q[1]].z + points[q[2]].z + points[q[3]].z) / 4;
      let dot = 0;
      let cross = 0;
      for (let i = 0; i < 4; i++) {
        const px = points[q[i]].x - cx;
        const pz = points[q[i]].z - cz;
        dot += template[i].x * px + template[i].z * pz;
        cross += template[i].x * pz - template[i].z * px;
      }
      const length = Math.hypot(dot, cross) || 1;
      const cos = dot / length;
      const sin = cross / length;
      for (let i = 0; i < 4; i++) {
        const v = q[i];
        const t = template[i];
        fx[v] += cx + t.x * cos - t.z * sin - points[v].x;
        fz[v] += cz + t.x * sin + t.z * cos - points[v].z;
        count[v]++;
      }
    }
    for (let v = 0; v < n; v++) {
      points[v].x += (fx[v] / count[v]) * SHAPE_STRENGTH;
      points[v].z += (fz[v] / count[v]) * SHAPE_STRENGTH;
    }
    for (let v = 0; v < n; v++) {
      if (boundary[v]) continue;
      let sx = 0;
      let sz = 0;
      for (const u of adjacency[v]) {
        sx += points[u].x;
        sz += points[u].z;
      }
      points[v].x += (sx / adjacency[v].size - points[v].x) * SMOOTH_STRENGTH;
      points[v].z += (sz / adjacency[v].size - points[v].z) * SMOOTH_STRENGTH;
    }
    pinToRim();
  }
}

function pointInPolygon(x: number, z: number, points: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function createGrid(
  seed = GRID_SEED, rings = GRID_RINGS, spacing = GRID_SPACING,
): Grid {
  const { points, triangles } = seedTriangles(rings, spacing);
  const quads = subdivide(points, mergeTriangles(triangles, createRng(seed)));

  const edges = new Map<string, number[]>();
  quads.forEach((q, c) => {
    for (let i = 0; i < 4; i++) {
      const key = edgeKey(q[i], q[(i + 1) % 4]);
      const list = edges.get(key);
      if (list) list.push(c);
      else edges.set(key, [c]);
    }
  });
  const boundaryVertex: boolean[] = points.map(() => false);
  for (const [key, list] of edges) {
    if (list.length !== 1) continue;
    for (const v of key.split('_')) boundaryVertex[Number(v)] = true;
  }

  // Circle with the same area as the seed hexagon.
  const radius = rings * spacing * Math.sqrt((3 * Math.sqrt(3)) / (2 * Math.PI));
  relax(points, quads, boundaryVertex, radius);

  const chunkAxis = (v: number): number =>
    Math.min(CHUNKS_PER_SIDE - 1,
      Math.max(0, Math.floor(((v + radius) / (2 * radius)) * CHUNKS_PER_SIDE)));
  const vertexCells: number[][] = points.map(() => []);
  const hash = new Map<string, number[]>();

  const cells: GridCell[] = quads.map((verts, id) => {
    const corners = verts.map((v) => points[v]);
    const center = {
      x: corners.reduce((s, p) => s + p.x, 0) / 4,
      z: corners.reduce((s, p) => s + p.z, 0) / 4,
    };
    const neighbors = [-1, -1, -1, -1] as Quad<number>;
    const edgeNormals: Vec2[] = [];
    const edgeMidpoints: Vec2[] = [];
    const edgeLengths: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      neighbors[i] = edges.get(edgeKey(verts[i], verts[(i + 1) % 4]))!.find((c) => c !== id) ?? -1;
      edgeNormals.push({ x: -(b.z - a.z) / length, z: (b.x - a.x) / length });
      edgeMidpoints.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
      edgeLengths.push(length);
      vertexCells[verts[i]].push(id);
    }
    const xs = corners.map((p) => Math.floor(p.x / HASH_SIZE));
    const zs = corners.map((p) => Math.floor(p.z / HASH_SIZE));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
        const key = `${x},${z}`;
        const list = hash.get(key);
        if (list) list.push(id);
        else hash.set(key, [id]);
      }
    }
    return {
      id, verts, center, neighbors,
      edgeNormals: edgeNormals as Quad<Vec2>,
      edgeMidpoints: edgeMidpoints as Quad<Vec2>,
      edgeLengths: edgeLengths as Quad<number>,
      chunk: chunkAxis(center.z) * CHUNKS_PER_SIDE + chunkAxis(center.x),
    };
  });

  const findCell = (x: number, z: number): number => {
    const list = hash.get(`${Math.floor(x / HASH_SIZE)},${Math.floor(z / HASH_SIZE)}`) ?? [];
    return list.find((c) => pointInPolygon(x, z, cells[c].verts.map((v) => points[v]))) ?? -1;
  };

  return { vertices: points, cells, vertexCells, boundaryVertex, radius, findCell };
}
