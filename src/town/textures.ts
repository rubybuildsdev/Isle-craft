import * as THREE from 'three';
import { createRng } from './grid';

const SIZE = 256;
/** Meshers write UVs in world units; one texture tile covers 1 / UV_SCALE units. */
const UV_SCALE = 0.5;

/** Shared by every material, so time of day can retint all shadows at once. */
export const shadowUniforms = {
  uShadowTint: { value: new THREE.Color('#9c9ae6') },
  uShadowLift: { value: 0.55 },
};

export function applyShadowLift(material: THREE.MeshLambertMaterial): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shadowUniforms);
    shader.fragmentShader = `uniform vec3 uShadowTint;\nuniform float uShadowLift;\n${shader.fragmentShader}`
      .replace('#include <opaque_fragment>', /* glsl */ `
        float sunLit = dot(reflectedLight.directDiffuse, vec3(0.333))
          / max(dot(diffuseColor.rgb, vec3(0.333)), 0.001);
        float shade = 1.0 - smoothstep(0.08, 0.45, sunLit);
        outgoingLight += uShadowTint * (diffuseColor.rgb * 0.5 + 0.1) * shade * uShadowLift;
        #include <opaque_fragment>`);
  };
}

type Paint = (ctx: CanvasRenderingContext2D, rng: () => number) => void;

const gray = (v: number, warm = 0, alpha = 1): string =>
  `rgba(${v + warm},${v},${v - warm},${alpha})`;

/** Draws a shape at all wrapped offsets so the tile stays seamless. */
function wrapped(draw: (dx: number, dy: number) => void): void {
  for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) draw(dx, dy);
}

function blotches(
  ctx: CanvasRenderingContext2D, rng: () => number, count: number, size: number, alpha: number,
): void {
  for (let i = 0; i < count; i++) {
    const x = rng() * SIZE, y = rng() * SIZE, r = size * (0.4 + rng());
    ctx.fillStyle = gray(rng() < 0.5 ? 205 : 255, 2, alpha);
    wrapped((dx, dy) => {
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

const plaster: Paint = (ctx, rng) => {
  ctx.fillStyle = gray(244, 1);
  ctx.fillRect(0, 0, SIZE, SIZE);
  blotches(ctx, rng, 70, 22, 0.07);
  blotches(ctx, rng, 900, 1.4, 0.18);
};

const roof: Paint = (ctx, rng) => {
  const tile = SIZE / 8;
  ctx.fillStyle = gray(232, 2);
  ctx.fillRect(0, 0, SIZE, SIZE);
  // Bottom row first so each upper row overlaps the one below it.
  for (let row = 7; row >= 0; row--) {
    const tones = Array.from({ length: 8 }, () => 232 + Math.floor(rng() * 20));
    for (let col = 0; col < 8; col++) {
      const x = col * tile + (row % 2) * (tile / 2), y = row * tile;
      wrapped((dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(x + dx + tile, y + dy);
        ctx.arc(x + dx + tile / 2, y + dy + tile * 0.75, tile / 2, 0, Math.PI);
        ctx.closePath();
        ctx.fillStyle = gray(tones[col], 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(120,90,100,0.2)';
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }
  }
};

/** No vertical gradient here: moss belongs in vertex colours, so tall pillars never stripe. */
const stone: Paint = (ctx, rng) => {
  const height = SIZE / 6;
  ctx.fillStyle = gray(222, 2);
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let row = 0; row < 6; row++) {
    let x = rng() * 40;
    const end = x + SIZE;
    while (x < end - 1) {
      let w = 38 + rng() * 34;
      if (end - x - w < 30) w = end - x;
      const left = x;
      ctx.fillStyle = gray(236 + Math.floor(rng() * 18), 2);
      wrapped((dx, dy) => {
        ctx.beginPath();
        ctx.roundRect(left + dx + 2, row * height + dy + 2, w - 4, height - 4, 9);
        ctx.fill();
      });
      x += w;
    }
  }
  blotches(ctx, rng, 500, 1.8, 0.14);
};

function canvasTexture(paint: Paint, seed: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  paint(canvas.getContext('2d')!, createRng(seed));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(UV_SCALE, UV_SCALE);
  texture.anisotropy = 4;
  return texture;
}

export type MaterialKind = 'plaster' | 'roof' | 'stone' | 'plain';
export type Materials = Record<MaterialKind, THREE.MeshLambertMaterial>;

/** All materials take their hue from vertex colours; textures are near-white. */
export function createMaterials(): Materials {
  const make = (map: THREE.Texture | null): THREE.MeshLambertMaterial => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, map });
    applyShadowLift(material);
    return material;
  };
  return {
    plaster: make(canvasTexture(plaster, 11)),
    roof: make(canvasTexture(roof, 23)),
    stone: make(canvasTexture(stone, 37)),
    plain: make(null),
  };
}
