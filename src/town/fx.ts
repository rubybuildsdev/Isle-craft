import * as THREE from 'three';
import { TRIM_WHITE } from './types';

export type BurstKind = 'place' | 'remove' | 'paint';

interface Particle {
    active: boolean;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    rx: number;
    ry: number;
    vr: number;
    age: number;
    life: number;
    size: number;
    color: THREE.Color;
}

const MAX_PARTICLES = 140;
const GRAVITY = -6.8;

/** Lightweight instanced micro-particles for build/paint/delete pops. */
export class ParticleFx {
    readonly mesh: THREE.InstancedMesh;
    private readonly particles: Particle[];
    private readonly dummy = new THREE.Object3D();
    private readonly tmpColor = new THREE.Color();
    private cursor = 0;

    constructor() {
        const geometry = new THREE.OctahedronGeometry(0.055, 0);
        const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
        this.mesh = new THREE.InstancedMesh(geometry, material, MAX_PARTICLES);
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.mesh.castShadow = false;
        this.mesh.receiveShadow = false;

        const white = new THREE.Color(TRIM_WHITE);
        this.particles = Array.from({ length: MAX_PARTICLES }, (_, i) => {
            this.mesh.setColorAt(i, white);
            return {
                active: false,
                x: 0, y: 0, z: 0,
                vx: 0, vy: 0, vz: 0,
                rx: 0, ry: 0, vr: 0,
                age: 0, life: 0.35, size: 1,
                color: white.clone(),
            };
        });
        this.mesh.count = 0;
    }

    burst(x: number, y: number, z: number, hexColor: string, kind: BurstKind = 'place'): void {
        const count = kind === 'paint' ? 7 : 11;
        const base = this.tmpColor.set(hexColor);
        const white = new THREE.Color(TRIM_WHITE);

        for (let i = 0; i < count; i++) {
            const p = this.particles[this.cursor];
            this.cursor = (this.cursor + 1) % MAX_PARTICLES;

            const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
            const spread = (kind === 'remove' ? 1.5 : 1.15) * (0.55 + Math.random() * 0.75);
            p.active = true;
            p.x = x + Math.cos(angle) * 0.14;
            p.y = y + (Math.random() - 0.3) * 0.16;
            p.z = z + Math.sin(angle) * 0.14;
            p.vx = Math.cos(angle) * spread;
            p.vy = (kind === 'remove' ? 1.1 : 1.85) + Math.random() * 1.1;
            p.vz = Math.sin(angle) * spread;
            p.rx = Math.random() * Math.PI;
            p.ry = Math.random() * Math.PI;
            p.vr = (Math.random() - 0.5) * 10;
            p.age = 0;
            p.life = 0.28 + Math.random() * 0.18;
            p.size = (kind === 'paint' ? 0.72 : 0.85) + Math.random() * 0.45;
            p.color.copy(i % 3 === 0 ? white : base).lerp(white, 0.22);
        }
    }

    update(dt: number): void {
        const step = Math.min(dt, 0.05);
        let visible = 0;
        for (const p of this.particles) {
            if (!p.active) continue;
            p.age += step;
            if (p.age >= p.life) {
                p.active = false;
                continue;
            }
            p.vy += GRAVITY * step;
            p.x += p.vx * step;
            p.y += p.vy * step;
            p.z += p.vz * step;
            p.rx += p.vr * step;
            p.ry += p.vr * 0.7 * step;

            const t = p.age / p.life;
            const scale = p.size * (1 - t * t) * Math.min(1, t * 8);
            this.dummy.position.set(p.x, p.y, p.z);
            this.dummy.rotation.set(p.rx, p.ry, 0);
            this.dummy.scale.setScalar(Math.max(0.001, scale));
            this.dummy.updateMatrix();
            this.mesh.setMatrixAt(visible, this.dummy.matrix);
            this.mesh.setColorAt(visible, p.color);
            visible++;
        }
        this.mesh.count = visible;
        if (visible > 0) {
            this.mesh.instanceMatrix.needsUpdate = true;
            if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
        }
    }

    dispose(): void {
        this.mesh.geometry.dispose();
        (this.mesh.material as THREE.Material).dispose();
    }
}