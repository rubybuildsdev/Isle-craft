import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WATER_LEVEL } from './types';

const MIN_HEIGHT = WATER_LEVEL + 0.14;
const MAX_POLAR = 1.56;
const MIN_DISTANCE = 4;
const ZOOM_EASE = 12;

/** Right-drag orbits, middle-drag pans, wheel zooms. Left button is left to the builder. */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
  readonly controls: OrbitControls;
  private goal: number | null = null;
  private readonly offset = new THREE.Vector3();
  private readonly maxDistance: number;
  private readonly panLimit: number;

  constructor(private readonly element: HTMLElement, radius: number) {
    this.maxDistance = radius * 4;
    this.panLimit = radius;
    this.camera.position.set(radius * 1.2, radius * 1.15, radius * 1.6);

    this.controls = new OrbitControls(this.camera, element);
    this.controls.target.set(0, 1, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = MIN_DISTANCE;
    this.controls.maxDistance = this.maxDistance;
    this.controls.maxPolarAngle = MAX_POLAR;
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    // Capture phase: replaces OrbitControls' stepped wheel zoom; pinch stays native.
    element.addEventListener('wheel', this.onWheel, { capture: true, passive: false });
    this.controls.update();
  }

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
    const from = this.goal ?? this.camera.position.distanceTo(this.controls.target);
    this.goal = THREE.MathUtils.clamp(from * Math.exp(pixels * 0.0012), MIN_DISTANCE, this.maxDistance);
  };

  update(dt: number): void {
    const { target } = this.controls;
    if (this.goal !== null) {
      this.offset.subVectors(this.camera.position, target);
      const distance = THREE.MathUtils.damp(this.offset.length(), this.goal, ZOOM_EASE, dt);
      this.camera.position.copy(target).add(this.offset.setLength(distance));
      if (Math.abs(distance - this.goal) < 0.01) this.goal = null;
    }
    this.controls.update(dt);

    const drift = Math.hypot(target.x, target.z);
    if (drift > this.panLimit) {
      const pull = this.panLimit / drift - 1;
      this.offset.set(target.x * pull, 0, target.z * pull);
      target.add(this.offset);
      this.camera.position.add(this.offset);
    }
    if (this.camera.position.y < MIN_HEIGHT) {
      this.camera.position.y = MIN_HEIGHT;
      this.camera.lookAt(target);
    }
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.element.removeEventListener('wheel', this.onWheel, { capture: true });
    this.controls.dispose();
  }
}
