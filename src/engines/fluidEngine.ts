import type {
  Palette,
  ParamSpec,
  PointerState,
  PresetSpec,
  SimulationEngine,
  SimulationStats,
  ToolSpec,
} from '../types';
import { PALETTES, samplePalette } from '../ui/palettes';

/**
 * 2D Incompressible Navier-Stokes Fluid Dynamics Engine.
 *
 * Implements Jos Stam's Stable Fluids algorithm with:
 * - Semi-Lagrangian backtraced advection (unconditionally stable)
 * - Gauss-Seidel pressure projection enforcing ∇·u = 0 (incompressibility)
 * - Fedkiw Vorticity Confinement to preserve fine-scale turbulent swirls
 * - Solid obstacle boundary conditions (no-slip / zero flux)
 */
export class FluidEngine implements SimulationEngine {
  public readonly mode = 'fluid' as const;
  public readonly badge = 'Navier-Stokes PDE';
  public readonly hint =
    '左键拖拽注入彩色流体与涡旋动量；切换「障碍墙」或按住右键可绘制实体障碍物观察卡门涡街。';

  public readonly presets: PresetSpec[] = [
    { id: 'vortex-jets', name: '双喷射涡旋', description: '对向彩流碰撞生成湍流涡旋' },
    { id: 'karman-vortex', name: '卡门涡街', description: '风洞流经圆柱障碍物产生交替涡街' },
    { id: 'quad-bloom', name: '四象霓虹', description: '四角旋转喷流在中心交汇' },
    { id: 'clean-tank', name: '静谧画布', description: '清空流场自由手绘流体艺术' },
  ];

  public readonly tools: ToolSpec[] = [
    { id: 'inject', label: '流体画笔' },
    { id: 'wall', label: '障碍墙' },
    { id: 'erase', label: '擦除墙' },
  ];

  public nx = 144;
  public ny = 90;

  private u!: Float32Array;
  private v!: Float32Array;
  private uPrev!: Float32Array;
  private vPrev!: Float32Array;
  private p!: Float32Array;
  private div!: Float32Array;
  private curl!: Float32Array;

  private dyeR!: Float32Array;
  private dyeG!: Float32Array;
  private dyeB!: Float32Array;
  private dyeRPrev!: Float32Array;
  private dyeGPrev!: Float32Array;
  private dyeBPrev!: Float32Array;
  private solid!: Uint8Array;

  private offscreen: HTMLCanvasElement | null = null;
  private offCtx: CanvasRenderingContext2D | null = null;
  private imageData: ImageData | null = null;

  private canvasWidth = 1280;
  private canvasHeight = 720;
  private palette: Palette = PALETTES.plasma;
  private activeTool = 'inject';
  private activePreset = 'vortex-jets';

  private time = 0;
  private lastEnergy = 0;

  private params = {
    vorticity: 28,
    viscosity: 0.00012,
    dyeFade: 0.992,
    brushRadius: 0.036,
    forceScale: 14,
    iterations: 16,
  };

  constructor(nx = 144, ny = 90) {
    this.allocateGrid(nx, ny);
    this.applyPreset('vortex-jets');
  }

  private allocateGrid(nx: number, ny: number): void {
    this.nx = Math.max(32, nx | 0);
    this.ny = Math.max(32, ny | 0);
    const size = this.nx * this.ny;

    this.u = new Float32Array(size);
    this.v = new Float32Array(size);
    this.uPrev = new Float32Array(size);
    this.vPrev = new Float32Array(size);
    this.p = new Float32Array(size);
    this.div = new Float32Array(size);
    this.curl = new Float32Array(size);

    this.dyeR = new Float32Array(size);
    this.dyeG = new Float32Array(size);
    this.dyeB = new Float32Array(size);
    this.dyeRPrev = new Float32Array(size);
    this.dyeGPrev = new Float32Array(size);
    this.dyeBPrev = new Float32Array(size);
    this.solid = new Uint8Array(size);

    this.offscreen = null;
    this.offCtx = null;
    this.imageData = null;
  }

  public resize(width: number, height: number): void {
    this.canvasWidth = Math.max(1, width);
    this.canvasHeight = Math.max(1, height);

    const aspect = this.canvasWidth / this.canvasHeight;
    const baseLong = 156;
    const targetNx = aspect >= 1 ? baseLong : Math.max(64, Math.round(baseLong * aspect));
    const targetNy = aspect >= 1 ? Math.max(64, Math.round(baseLong / aspect)) : baseLong;

    if (Math.abs(targetNx - this.nx) > 10 || Math.abs(targetNy - this.ny) > 10) {
      this.allocateGrid(targetNx, targetNy);
      this.applyPreset(this.activePreset);
    }
  }

  public getParams(): ParamSpec[] {
    return [
      {
        key: 'vorticity',
        label: '涡度增强 Vorticity',
        min: 0,
        max: 60,
        step: 1,
        value: this.params.vorticity,
      },
      {
        key: 'viscosity',
        label: '粘滞系数 Viscosity',
        min: 0,
        max: 0.002,
        step: 0.00005,
        value: this.params.viscosity,
        format: (v) => v.toFixed(5),
      },
      {
        key: 'dyeFade',
        label: '染料留存 Persistence',
        min: 0.96,
        max: 0.999,
        step: 0.001,
        value: this.params.dyeFade,
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: 'forceScale',
        label: '推力强度 Impulse',
        min: 4,
        max: 30,
        step: 1,
        value: this.params.forceScale,
      },
      {
        key: 'brushRadius',
        label: '画笔半径 Radius',
        min: 0.015,
        max: 0.08,
        step: 0.005,
        value: this.params.brushRadius,
        format: (v) => `${Math.round(v * 1000)}px`,
      },
      {
        key: 'iterations',
        label: '压力求解迭代 Solver',
        min: 6,
        max: 30,
        step: 2,
        value: this.params.iterations,
      },
    ];
  }

  public setParam(key: string, value: number): void {
    if (key in this.params) {
      (this.params as Record<string, number>)[key] = value;
    }
  }

  public setPalette(palette: Palette): void {
    this.palette = palette;
  }

  public setTool(toolId: string): void {
    this.activeTool = toolId;
  }

  public getTool(): string {
    return this.activeTool;
  }

  public clear(): void {
    this.u.fill(0);
    this.v.fill(0);
    this.uPrev.fill(0);
    this.vPrev.fill(0);
    this.p.fill(0);
    this.div.fill(0);
    this.curl.fill(0);
    this.dyeR.fill(0);
    this.dyeG.fill(0);
    this.dyeB.fill(0);
    this.solid.fill(0);
    this.time = 0;
  }

  public reset(): void {
    this.applyPreset(this.activePreset);
  }

  public applyPreset(presetId: string): void {
    this.activePreset = presetId;
    this.clear();

    if (presetId === 'karman-vortex') {
      // Circular cylinder obstacle at x = 26%, y = 50%
      const cx = Math.floor(this.nx * 0.26);
      const cy = Math.floor(this.ny * 0.5);
      const radius = Math.max(4, Math.floor(Math.min(this.nx, this.ny) * 0.085));
      this.paintSolidDisk(cx, cy, radius, 1);
      // Seed initial rightward laminar momentum
      for (let j = 1; j < this.ny - 1; j++) {
        for (let i = 1; i < this.nx - 1; i++) {
          const idx = j * this.nx + i;
          if (!this.solid[idx]) {
            this.u[idx] = 22;
          }
        }
      }
    } else if (presetId === 'vortex-jets') {
      // Seed an immediate aesthetic splash so frame 1 is vibrant
      this.addSplat(0.28, 0.5, 42, 4, 0.055, 0.28);
      this.addSplat(0.72, 0.5, -42, -4, 0.055, 0.78);
    } else if (presetId === 'quad-bloom') {
      this.addSplat(0.22, 0.24, 34, 26, 0.05, 0.22);
      this.addSplat(0.78, 0.24, -34, 26, 0.05, 0.48);
      this.addSplat(0.78, 0.76, -34, -26, 0.05, 0.72);
      this.addSplat(0.22, 0.76, 34, -26, 0.05, 0.9);
    }
  }

  private paintSolidDisk(cx: number, cy: number, radius: number, val: number): void {
    const r2 = radius * radius;
    const x0 = Math.max(2, cx - radius);
    const x1 = Math.min(this.nx - 3, cx + radius);
    const y0 = Math.max(2, cy - radius);
    const y1 = Math.min(this.ny - 3, cy + radius);
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const dx = i - cx;
        const dy = j - cy;
        if (dx * dx + dy * dy <= r2) {
          const idx = j * this.nx + i;
          this.solid[idx] = val;
          if (val) {
            this.u[idx] = 0;
            this.v[idx] = 0;
            this.dyeR[idx] = 0;
            this.dyeG[idx] = 0;
            this.dyeB[idx] = 0;
          }
        }
      }
    }
  }

  /**
   * Inject velocity impulse and palette-sampled dye at normalized coordinates (nxPos, nyPos) in [0, 1].
   */
  public addSplat(
    normX: number,
    normY: number,
    fx: number,
    fy: number,
    radiusNorm: number,
    huePos: number,
  ): void {
    const gx = normX * this.nx;
    const gy = normY * this.ny;
    const rad = Math.max(2, radiusNorm * Math.min(this.nx, this.ny));
    const radSq = rad * rad;

    const col = samplePalette(this.palette, 0.25 + 0.7 * ((huePos % 1 + 1) % 1));
    const cr = (col.r / 255) * 1.45;
    const cg = (col.g / 255) * 1.45;
    const cb = (col.b / 255) * 1.45;

    const x0 = Math.max(1, Math.floor(gx - rad * 1.8));
    const x1 = Math.min(this.nx - 2, Math.ceil(gx + rad * 1.8));
    const y0 = Math.max(1, Math.floor(gy - rad * 1.8));
    const y1 = Math.min(this.ny - 2, Math.ceil(gy + rad * 1.8));

    for (let j = y0; j <= y1; j++) {
      const row = j * this.nx;
      const dy = j - gy;
      for (let i = x0; i <= x1; i++) {
        const idx = row + i;
        if (this.solid[idx]) continue;
        const dx = i - gx;
        const d2 = dx * dx + dy * dy;
        const w = Math.exp(-d2 / radSq);
        if (w < 0.01) continue;

        this.u[idx] += fx * w;
        this.v[idx] += fy * w;
        this.dyeR[idx] = Math.min(2.6, this.dyeR[idx] + cr * w * 0.68);
        this.dyeG[idx] = Math.min(2.6, this.dyeG[idx] + cg * w * 0.68);
        this.dyeB[idx] = Math.min(2.6, this.dyeB[idx] + cb * w * 0.68);
      }
    }
  }

  public onPointerDown(pointer: PointerState): void {
    this.handlePointer(pointer, true);
  }

  public onPointerMove(pointer: PointerState): void {
    if (!pointer.isDown) return;
    this.handlePointer(pointer, false);
  }

  public onPointerUp(_pointer: PointerState): void {
    // No-op
  }

  private handlePointer(pointer: PointerState, isInitial: boolean): void {
    const nxPos = pointer.x / this.canvasWidth;
    const nyPos = pointer.y / this.canvasHeight;
    const useWall = this.activeTool === 'wall' || pointer.button === 2;
    const useErase = this.activeTool === 'erase';

    if (useWall || useErase) {
      const cx = Math.floor(nxPos * this.nx);
      const cy = Math.floor(nyPos * this.ny);
      const r = Math.max(2, Math.round(this.params.brushRadius * Math.min(this.nx, this.ny) * 0.9));
      this.paintSolidDisk(cx, cy, r, useErase ? 0 : 1);
      return;
    }

    const dx = isInitial ? (Math.cos(this.time * 4) * 6) : (pointer.x - pointer.prevX);
    const dy = isInitial ? (Math.sin(this.time * 4) * 6) : (pointer.y - pointer.prevY);
    const scale = this.params.forceScale * 0.28;
    const fx = Math.max(-140, Math.min(140, dx * scale));
    const fy = Math.max(-140, Math.min(140, dy * scale));
    const hue = (this.time * 0.18) % 1;
    this.addSplat(nxPos, nyPos, fx, fy, this.params.brushRadius, hue);
  }

  private emitPresetSources(): void {
    if (this.activePreset === 'vortex-jets') {
      const wobble = Math.sin(this.time * 1.9) * 0.08;
      const sway = Math.cos(this.time * 1.4) * 6;
      this.addSplat(0.14, 0.5 + wobble, 26, sway, 0.028, (this.time * 0.14) % 1);
      this.addSplat(0.86, 0.5 - wobble, -26, -sway, 0.028, (this.time * 0.14 + 0.5) % 1);
    } else if (this.activePreset === 'karman-vortex') {
      // Continuous wind tunnel inflow along left edge
      const nx = this.nx;
      const ny = this.ny;
      for (let j = 2; j < ny - 2; j++) {
        const idx1 = j * nx + 1;
        const idx2 = j * nx + 2;
        if (!this.solid[idx1]) {
          this.u[idx1] = 32;
          this.v[idx1] = 0;
        }
        if (!this.solid[idx2]) {
          this.u[idx2] = 32;
          this.v[idx2] = Math.sin(this.time * 4 + j * 0.15) * 0.4;
        }
      }
      // Colored smoke ribbons upstream of cylinder
      const ribbonCount = 3;
      for (let k = 0; k < ribbonCount; k++) {
        const ry = 0.36 + k * 0.14;
        const col = samplePalette(this.palette, 0.35 + k * 0.26);
        const gy = Math.floor(ry * ny);
        for (let dj = -1; dj <= 1; dj++) {
          const j = Math.max(2, Math.min(ny - 3, gy + dj));
          const idx = j * nx + 3;
          if (!this.solid[idx]) {
            this.dyeR[idx] = Math.min(2.2, this.dyeR[idx] + (col.r / 255) * 0.45);
            this.dyeG[idx] = Math.min(2.2, this.dyeG[idx] + (col.g / 255) * 0.45);
            this.dyeB[idx] = Math.min(2.2, this.dyeB[idx] + (col.b / 255) * 0.45);
          }
        }
      }
    } else if (this.activePreset === 'quad-bloom') {
      const s = 0.025;
      const a = this.time * 1.1;
      const spd = 22;
      this.addSplat(0.18, 0.22, Math.cos(0.65 + Math.sin(a) * 0.35) * spd, Math.sin(0.65 + Math.sin(a) * 0.35) * spd, s, (this.time * 0.12) % 1);
      this.addSplat(0.82, 0.22, -Math.cos(0.65 - Math.sin(a) * 0.35) * spd, Math.sin(0.65 - Math.sin(a) * 0.35) * spd, s, (this.time * 0.12 + 0.25) % 1);
      this.addSplat(0.82, 0.78, -Math.cos(0.65 + Math.sin(a) * 0.35) * spd, -Math.sin(0.65 + Math.sin(a) * 0.35) * spd, s, (this.time * 0.12 + 0.5) % 1);
      this.addSplat(0.18, 0.78, Math.cos(0.65 - Math.sin(a) * 0.35) * spd, -Math.sin(0.65 - Math.sin(a) * 0.35) * spd, s, (this.time * 0.12 + 0.75) % 1);
    }
  }

  public step(dt: number): void {
    const safeDt = Math.min(0.033, Math.max(0.004, dt));
    this.time += safeDt;

    this.emitPresetSources();

    // 1. Vorticity confinement (curl amplification)
    if (this.params.vorticity > 0) {
      this.applyVorticityConfinement(safeDt, this.params.vorticity);
    }

    // 2. Velocity diffusion (optional viscosity)
    if (this.params.viscosity > 0) {
      this.uPrev.set(this.u);
      this.vPrev.set(this.v);
      this.diffuse(1, this.u, this.uPrev, this.params.viscosity, safeDt, 6);
      this.diffuse(2, this.v, this.vPrev, this.params.viscosity, safeDt, 6);
    }

    // 3. Projection (enforce divergence-free velocity field)
    this.project(this.u, this.v, this.p, this.div, this.params.iterations);

    // 4. Velocity self-advection
    this.uPrev.set(this.u);
    this.vPrev.set(this.v);
    this.advect(1, this.u, this.uPrev, this.uPrev, this.vPrev, safeDt);
    this.advect(2, this.v, this.vPrev, this.uPrev, this.vPrev, safeDt);

    // 5. Re-project for incompressibility
    this.project(this.u, this.v, this.p, this.div, this.params.iterations);

    // 6. Advect RGB dye scalars and apply fade
    this.dyeRPrev.set(this.dyeR);
    this.dyeGPrev.set(this.dyeG);
    this.dyeBPrev.set(this.dyeB);
    this.advect(0, this.dyeR, this.dyeRPrev, this.u, this.v, safeDt);
    this.advect(0, this.dyeG, this.dyeGPrev, this.u, this.v, safeDt);
    this.advect(0, this.dyeB, this.dyeBPrev, this.u, this.v, safeDt);

    const fade = this.params.dyeFade;
    const size = this.nx * this.ny;
    let kinetic = 0;
    for (let i = 0; i < size; i++) {
      this.dyeR[i] *= fade;
      this.dyeG[i] *= fade;
      this.dyeB[i] *= fade;
      if (this.solid[i]) {
        this.u[i] = 0;
        this.v[i] = 0;
      } else {
        kinetic += this.u[i] * this.u[i] + this.v[i] * this.v[i];
      }
    }
    this.lastEnergy = Math.min(1, Math.sqrt(kinetic / Math.max(1, size)) / 18);
  }

  private applyVorticityConfinement(dt: number, strength: number): void {
    const nx = this.nx;
    const ny = this.ny;
    const u = this.u;
    const v = this.v;
    const curl = this.curl;
    const solid = this.solid;

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        if (solid[idx]) {
          curl[idx] = 0;
          continue;
        }
        const dvdx = (v[idx + 1] - v[idx - 1]) * 0.5;
        const dudy = (u[idx + nx] - u[idx - nx]) * 0.5;
        curl[idx] = dvdx - dudy;
      }
    }

    for (let j = 2; j < ny - 2; j++) {
      const row = j * nx;
      for (let i = 2; i < nx - 2; i++) {
        const idx = row + i;
        if (solid[idx]) continue;
        const dwDx = (Math.abs(curl[idx + 1]) - Math.abs(curl[idx - 1])) * 0.5;
        const dwDy = (Math.abs(curl[idx + nx]) - Math.abs(curl[idx - nx])) * 0.5;
        const len = Math.hypot(dwDx, dwDy) + 1e-5;
        const nxVec = dwDx / len;
        const nyVec = dwDy / len;
        const w = curl[idx];
        // Force = eps * (N x omega)
        u[idx] += dt * strength * (nyVec * w);
        v[idx] -= dt * strength * (nxVec * w);
      }
    }
  }

  private diffuse(
    b: number,
    x: Float32Array,
    x0: Float32Array,
    diff: number,
    dt: number,
    iters: number,
  ): void {
    const nx = this.nx;
    const ny = this.ny;
    const a = dt * diff * nx * ny;
    const denom = 1 + 4 * a;
    const solid = this.solid;

    for (let k = 0; k < iters; k++) {
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        for (let i = 1; i < nx - 1; i++) {
          const idx = row + i;
          if (solid[idx]) continue;
          x[idx] =
            (x0[idx] + a * (x[idx - 1] + x[idx + 1] + x[idx - nx] + x[idx + nx])) / denom;
        }
      }
      this.setBounds(b, x);
    }
  }

  private advect(
    b: number,
    d: Float32Array,
    d0: Float32Array,
    u: Float32Array,
    v: Float32Array,
    dt: number,
  ): void {
    const nx = this.nx;
    const ny = this.ny;
    const dtX = dt * (nx - 2) * 0.085;
    const dtY = dt * (ny - 2) * 0.085;
    const maxX = nx - 1.5;
    const maxY = ny - 1.5;
    const solid = this.solid;

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        if (solid[idx]) {
          d[idx] = 0;
          continue;
        }
        let x = i - dtX * u[idx];
        let y = j - dtY * v[idx];

        if (x < 0.5) x = 0.5;
        else if (x > maxX) x = maxX;
        if (y < 0.5) y = 0.5;
        else if (y > maxY) y = maxY;

        const i0 = x | 0;
        const i1 = i0 + 1;
        const j0 = y | 0;
        const j1 = j0 + 1;

        const s1 = x - i0;
        const s0 = 1 - s1;
        const t1 = y - j0;
        const t0 = 1 - t1;

        const row0 = j0 * nx;
        const row1 = j1 * nx;
        d[idx] =
          s0 * (t0 * d0[row0 + i0] + t1 * d0[row1 + i0]) +
          s1 * (t0 * d0[row0 + i1] + t1 * d0[row1 + i1]);
      }
    }
    this.setBounds(b, d);
  }

  private project(
    u: Float32Array,
    v: Float32Array,
    p: Float32Array,
    div: Float32Array,
    iters: number,
  ): void {
    const nx = this.nx;
    const ny = this.ny;
    const solid = this.solid;

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        if (solid[idx]) {
          div[idx] = 0;
          p[idx] = 0;
          continue;
        }
        div[idx] = -0.5 * (u[idx + 1] - u[idx - 1] + v[idx + nx] - v[idx - nx]);
        p[idx] = 0;
      }
    }
    this.setBounds(0, div);
    this.setBounds(0, p);

    // Successive Over-Relaxation (SOR, omega = 1.45) accelerates Poisson pressure convergence
    const omega = 1.45;
    for (let k = 0; k < iters; k++) {
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        for (let i = 1; i < nx - 1; i++) {
          const idx = row + i;
          if (solid[idx]) continue;
          const pL = solid[idx - 1] ? p[idx] : p[idx - 1];
          const pR = solid[idx + 1] ? p[idx] : p[idx + 1];
          const pB = solid[idx - nx] ? p[idx] : p[idx - nx];
          const pT = solid[idx + nx] ? p[idx] : p[idx + nx];
          const gs = (div[idx] + pL + pR + pB + pT) * 0.25;
          p[idx] += omega * (gs - p[idx]);
        }
      }
      this.setBounds(0, p);
    }

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        if (solid[idx]) {
          u[idx] = 0;
          v[idx] = 0;
          continue;
        }
        const pL = solid[idx - 1] ? p[idx] : p[idx - 1];
        const pR = solid[idx + 1] ? p[idx] : p[idx + 1];
        const pB = solid[idx - nx] ? p[idx] : p[idx - nx];
        const pT = solid[idx + nx] ? p[idx] : p[idx + nx];
        u[idx] -= 0.5 * (pR - pL);
        v[idx] -= 0.5 * (pT - pB);
      }
    }
    this.setBounds(1, u);
    this.setBounds(2, v);
  }

  private setBounds(b: number, x: Float32Array): void {
    const nx = this.nx;
    const ny = this.ny;
    const openRight = this.activePreset === 'karman-vortex';

    for (let i = 1; i < nx - 1; i++) {
      x[i] = b === 2 ? -x[nx + i] : x[nx + i];
      x[(ny - 1) * nx + i] = b === 2 ? -x[(ny - 2) * nx + i] : x[(ny - 2) * nx + i];
    }
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      x[row] = b === 1 ? -x[row + 1] : x[row + 1];
      // Outflow boundary on right edge for wind tunnel preset
      x[row + nx - 1] = openRight
        ? x[row + nx - 2]
        : b === 1
          ? -x[row + nx - 2]
          : x[row + nx - 2];
    }

    x[0] = 0.5 * (x[1] + x[nx]);
    x[nx - 1] = 0.5 * (x[nx - 2] + x[2 * nx - 1]);
    x[(ny - 1) * nx] = 0.5 * (x[(ny - 2) * nx] + x[(ny - 1) * nx + 1]);
    x[ny * nx - 1] = 0.5 * (x[ny * nx - 2] + x[(ny - 1) * nx - 1]);
  }

  /**
   * Compute mean absolute divergence across non-solid interior cells (for diagnostics & unit tests).
   */
  public getMeanDivergence(): number {
    const nx = this.nx;
    const ny = this.ny;
    let sum = 0;
    let count = 0;
    for (let j = 2; j < ny - 2; j++) {
      const row = j * nx;
      for (let i = 2; i < nx - 2; i++) {
        const idx = row + i;
        if (this.solid[idx]) continue;
        const d = Math.abs(
          0.5 * (this.u[idx + 1] - this.u[idx - 1] + this.v[idx + nx] - this.v[idx - nx]),
        );
        sum += d;
        count++;
      }
    }
    return count > 0 ? sum / count : 0;
  }

  public hasNaN(): boolean {
    for (let i = 0; i < this.u.length; i++) {
      if (Number.isNaN(this.u[i]) || Number.isNaN(this.v[i]) || Number.isNaN(this.dyeR[i])) {
        return true;
      }
    }
    return false;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    showDebug: boolean,
  ): void {
    if (!this.offscreen || this.offscreen.width !== this.nx || this.offscreen.height !== this.ny) {
      this.offscreen = document.createElement('canvas');
      this.offscreen.width = this.nx;
      this.offscreen.height = this.ny;
      this.offCtx = this.offscreen.getContext('2d');
      this.imageData = this.offCtx ? this.offCtx.createImageData(this.nx, this.ny) : null;
    }

    if (!this.offCtx || !this.imageData) return;

    const data = this.imageData.data;
    const bg = this.palette.stops[0];
    const size = this.nx * this.ny;

    for (let i = 0; i < size; i++) {
      const p = i << 2;
      if (this.solid[i]) {
        data[p] = 36;
        data[p + 1] = 48;
        data[p + 2] = 68;
        data[p + 3] = 255;
        continue;
      }

      // Subtle velocity kinetic sheen blended with rich RGB dye
      const spd = Math.hypot(this.u[i], this.v[i]) * 0.015;
      const r = this.dyeR[i] + spd * 0.14;
      const g = this.dyeG[i] + spd * 0.2;
      const b = this.dyeB[i] + spd * 0.34;

      // Filmic tone-mapping curve for luminous highlights without harsh clipping
      const tr = 1 - Math.exp(-r * 1.45);
      const tg = 1 - Math.exp(-g * 1.45);
      const tb = 1 - Math.exp(-b * 1.45);

      data[p] = Math.min(255, (bg.r + tr * (255 - bg.r)) | 0);
      data[p + 1] = Math.min(255, (bg.g + tg * (255 - bg.g)) | 0);
      data[p + 2] = Math.min(255, (bg.b + tb * (255 - bg.b)) | 0);
      data[p + 3] = 255;
    }

    this.offCtx.putImageData(this.imageData, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.offscreen, 0, 0, width, height);

    if (showDebug) {
      this.renderVelocityVectors(ctx, width, height);
    }
    ctx.restore();
  }

  private renderVelocityVectors(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const stride = Math.max(4, Math.floor(this.nx / 34));
    const cellW = width / this.nx;
    const cellH = height / this.ny;

    ctx.strokeStyle = 'rgba(103, 232, 249, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (let j = stride; j < this.ny - stride; j += stride) {
      for (let i = stride; i < this.nx - stride; i += stride) {
        const idx = j * this.nx + i;
        if (this.solid[idx]) continue;
        const ux = this.u[idx];
        const vy = this.v[idx];
        const mag = Math.hypot(ux, vy);
        if (mag < 0.2) continue;

        const px = (i + 0.5) * cellW;
        const py = (j + 0.5) * cellH;
        const len = Math.min(cellW * stride * 0.9, mag * 0.85);
        const ex = px + (ux / mag) * len;
        const ey = py + (vy / mag) * len;

        ctx.moveTo(px, py);
        ctx.lineTo(ex, ey);
      }
    }
    ctx.stroke();
  }

  public getStats(): SimulationStats {
    return {
      countLabel: 'GRID CELLS',
      count: this.nx * this.ny,
      energy: this.lastEnergy,
    };
  }
}
