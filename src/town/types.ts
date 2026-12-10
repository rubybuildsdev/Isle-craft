export const WATER_LEVEL = 0;
export const FOUNDATION_HEIGHT = 0.52;
export const STORY_HEIGHT = 0.96;
export const MAX_LEVEL = 9;

/** Changing any grid constant breaks existing saves and share links. */
export const GRID_SEED = 20261210;
export const GRID_RINGS = 8;
export const GRID_SPACING = 2.1;
export const CHUNKS_PER_SIDE = 3;
export const LEVEL_STRIDE = 16;

export const SLATE_IRON = '#4d5866';
export const TRIM_WHITE = '#fbf4e8';
export const STONE = '#c9c1b4';
export const LAWN = '#a8c686';

export interface PalettePreset {
  readonly name: string;
  readonly wall: string;
  readonly roof: string;
}

export const PALETTE: readonly PalettePreset[] = [
  { name: 'Brick Rose', wall: '#d9796b', roof: '#b85c50' },
  { name: 'Coral', wall: '#ee9a82', roof: '#c76a55' },
  { name: 'Apricot', wall: '#f2b37e', roof: '#c97b52' },
  { name: 'Marigold', wall: '#f1c76a', roof: '#c7824f' },
  { name: 'Butter', wall: '#f5de97', roof: '#cf7f62' },
  { name: 'Pistachio', wall: '#c3d490', roof: '#a9705a' },
  { name: 'Sage', wall: '#93bf9a', roof: '#b9705c' },
  { name: 'Seafoam', wall: '#8fcbc0', roof: '#c4705f' },
  { name: 'Harbor Blue', wall: '#85b4d1', roof: '#5f7f9f' },
  { name: 'Periwinkle', wall: '#a3abd8', roof: '#6d6f9c' },
  { name: 'Lilac', wall: '#c4a6cc', roof: '#86688f' },
  { name: 'Blush', wall: '#eeb4bc', roof: '#bd6a72' },
  { name: 'Sea Salt', wall: '#f4eee2', roof: '#cc7560' },
  { name: 'Driftwood', wall: '#bfae9c', roof: '#76675f' },
];

export interface Vec2 {
  x: number;
  z: number;
}

export type Quad<T> = [T, T, T, T];

export type CornerKind = 'outer' | 'straight' | 'inner' | 'interior';

export interface GridCell {
  readonly id: number;
  /** Vertex ids, counter-clockwise seen from +Y. Edge i runs verts[i] -> verts[(i+1)%4]. */
  readonly verts: Quad<number>;
  readonly center: Vec2;
  /** Cell across edge i, or -1 at the grid boundary. */
  readonly neighbors: Quad<number>;
  /** Outward unit normals. */
  readonly edgeNormals: Quad<Vec2>;
  readonly edgeMidpoints: Quad<Vec2>;
  readonly edgeLengths: Quad<number>;
  readonly chunk: number;
}

export interface Grid {
  readonly vertices: readonly Vec2[];
  readonly cells: readonly GridCell[];
  /** Incident cell ids per vertex (unsorted). */
  readonly vertexCells: readonly (readonly number[])[];
  readonly boundaryVertex: readonly boolean[];
  readonly radius: number;
  /** Cell containing the point, or -1. */
  findCell(x: number, z: number): number;
}

/** key = cell * LEVEL_STRIDE + level */
export type VoxelKey = number;
/** Voxel -> palette index. */
export type Town = Map<VoxelKey, number>;

export const voxelKey = (cell: number, level: number): VoxelKey => cell * LEVEL_STRIDE + level;
export const keyCell = (key: VoxelKey): number => Math.floor(key / LEVEL_STRIDE);
export const keyLevel = (key: VoxelKey): number => key % LEVEL_STRIDE;

export const levelBottom = (level: number): number =>
  level === 0 ? WATER_LEVEL : WATER_LEVEL + FOUNDATION_HEIGHT + (level - 1) * STORY_HEIGHT;
export const levelTop = (level: number): number =>
  WATER_LEVEL + FOUNDATION_HEIGHT + level * STORY_HEIGHT;
