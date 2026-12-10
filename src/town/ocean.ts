import * as THREE from 'three';
import { TRIM_WHITE, WATER_LEVEL, type Grid, type Vec2 } from './types';

const SHORE_SIZE = 256;
const SHORE_RANGE = 1.2;

const vertexShader = /* glsl */ `
varying vec2 vPos;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vPos = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const waterShader = /* glsl */ `
uniform vec3 uWater, uDeep, uHorizon, uFoam;
uniform sampler2D uShore;
uniform float uTime, uRadius, uExtent;
varying vec2 vPos;
void main() {
  float wave = sin(vPos.x * 0.9 + uTime * 0.6) * sin(vPos.y * 0.7 - uTime * 0.45);
  vec3 color = uWater * (1.0 + 0.025 * wave);
  vec2 uv = vPos / (2.0 * uExtent) + 0.5;
  float near = texture2D(uShore, uv).r;
  float d = (1.0 - near) * ${SHORE_RANGE.toFixed(2)};
  color = mix(color, uDeep, 0.4 * smoothstep(0.75, 0.0, d));
  float ring = 0.24 + 0.06 * sin(uTime * 1.3 + wave * 2.0);
  float ripple = (1.0 - smoothstep(0.012, 0.045, abs(d - ring))) * step(0.001, near);
  color = mix(color, uFoam, 0.38 * ripple);
  color = mix(color, uHorizon, smoothstep(uRadius * 1.2, uRadius * 4.5, length(vPos)));
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const gridShader = /* glsl */ `
uniform vec3 uLine, uGlow;
uniform vec2 uHover;
uniform float uHoverOn, uRadius;
varying vec2 vPos;
void main() {
  float glow = uHoverOn * smoothstep(3.6, 0.3, distance(vPos, uHover));
  float fade = 1.0 - smoothstep(uRadius * 0.75, uRadius * 1.04, length(vPos));
  gl_FragColor = vec4(mix(uLine, uGlow, glow), mix(0.15, 0.7, glow) * fade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Ocean {
  readonly group = new THREE.Group();
  private readonly extent: number;
  private readonly shore = new Uint8Array(SHORE_SIZE * SHORE_SIZE);
  private readonly texture = new THREE.DataTexture(this.shore, SHORE_SIZE, SHORE_SIZE, THREE.RedFormat);
  private readonly water: THREE.ShaderMaterial;
  private readonly lines: THREE.ShaderMaterial;
  private readonly overlay: THREE.LineSegments;

  constructor(grid: Grid) {
    this.extent = grid.radius + 3;
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;

    this.water = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader: waterShader,
      uniforms: {
        uWater: { value: new THREE.Color('#94cbcb') },
        uDeep: { value: new THREE.Color('#4f8490') },
        uHorizon: { value: new THREE.Color('#dde9ee') },
        uFoam: { value: new THREE.Color(TRIM_WHITE) },
        uShore: { value: this.texture },
        uTime: { value: 0 },
        uRadius: { value: grid.radius },
        uExtent: { value: this.extent },
      },
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2), this.water);
    plane.position.y = WATER_LEVEL;

    const positions: number[] = [];
    const seen = new Set<string>();
    for (const cell of grid.cells) {
      for (let i = 0; i < 4; i++) {
        const a = cell.verts[i], b = cell.verts[(i + 1) % 4];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const v of [a, b]) positions.push(grid.vertices[v].x, WATER_LEVEL + 0.012, grid.vertices[v].z);
      }
    }
    this.lines = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader: gridShader,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uLine: { value: new THREE.Color('#2f5d66') },
        uGlow: { value: new THREE.Color(TRIM_WHITE) },
        uHover: { value: new THREE.Vector2() },
        uHoverOn: { value: 0 },
        uRadius: { value: grid.radius },
      },
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.overlay = new THREE.LineSegments(geometry, this.lines);
    this.group.add(plane, this.overlay);
  }

  update(time: number): void {
    this.water.uniforms.uTime.value = time;
  }

  setHover(point: Vec2 | null): void {
    this.lines.uniforms.uHoverOn.value = point ? 1 : 0;
    if (point) (this.lines.uniforms.uHover.value as THREE.Vector2).set(point.x, point.z);
  }

  setGridVisible(visible: boolean): void {
    this.overlay.visible = visible;
  }

  setColors(water: THREE.Color, horizon: THREE.Color): void {
    (this.water.uniforms.uWater.value as THREE.Color).copy(water);
    (this.water.uniforms.uHorizon.value as THREE.Color).copy(horizon);
  }

  /** Exposed level-0 outline segments, flat [ax, az, bx, bz, ...]. */
  setShore(segments: readonly number[]): void {
    this.shore.fill(0);
    const texel = (2 * this.extent) / SHORE_SIZE;
    const clamp = (v: number) => Math.min(SHORE_SIZE - 1, Math.max(0, v));
    const toTexel = (w: number) => clamp(Math.floor((w + this.extent) / texel));
    for (let s = 0; s < segments.length; s += 4) {
      const [ax, az, bx, bz] = [segments[s], segments[s + 1], segments[s + 2], segments[s + 3]];
      const dx = bx - ax, dz = bz - az;
      const lengthSq = dx * dx + dz * dz || 1;
      for (let j = toTexel(Math.min(az, bz) - SHORE_RANGE); j <= toTexel(Math.max(az, bz) + SHORE_RANGE); j++) {
        const z = (j + 0.5) * texel - this.extent;
        for (let i = toTexel(Math.min(ax, bx) - SHORE_RANGE); i <= toTexel(Math.max(ax, bx) + SHORE_RANGE); i++) {
          const x = (i + 0.5) * texel - this.extent;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSq));
          const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
          const value = Math.round(255 * Math.max(0, 1 - d / SHORE_RANGE));
          const o = j * SHORE_SIZE + i;
          if (value > this.shore[o]) this.shore[o] = value;
        }
      }
    }
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
    });
    this.water.dispose();
    this.lines.dispose();
    this.texture.dispose();
  }
}
