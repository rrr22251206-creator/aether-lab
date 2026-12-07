import type {
  Palette,
  ParamSpec,
  PointerState,
  PresetSpec,
  SimulationEngine,
  SimulationStats,
  ToolSpec,
} from '../types';
import { PALETTES, buildPaletteLUT } from '../ui/palettes';

/**
 * 2D Shallow-Water Wave Equation PDE Solver:
 *   ∂²u/∂t² = c² (∂²u/∂x² + ∂²u/∂y²) - γ ∂u/∂t
 *
 * Uses a 9-point isotropic Laplacian stencil with solid reflective boundaries
 * and real-time surface-normal specular shading + caustic color mapping.
 */
export class WaveEngine implements SimulationEngine {
  public readonly mode = 'wave' as const;
  public readonly badge = '2D Wave PDE';
  public readonly hint =
    '左键点击或滑动激起涟漪；切换「反射壁」或按住右键绘制障碍挡板，实时体验双缝干涉、衍射与椭圆聚焦！';

  public readonly presets: PresetSpec[] = [
    { id: 'double-slit', name: '双缝干涉', description: '经典杨氏双缝波动衍射与明暗干涉条纹' },
    { id: 'dual-oscillators', name: '相干波源', description: '双同步振子激发清晰双曲线干涉图样' },
    { id: 'raindrops', name: '雨落微澜', description: '静谧水面随机雨滴交织涟漪' },
    { id: 'ripple-chamber', name: '椭圆聚波', description: '椭圆反射腔将焦点波能精准汇聚到另一焦点' },
  ];

  public readonly tools: ToolSpec[] = [
    { id: 'ripple', label: '激发波纹' },
    { id: 'wall', label: '反射壁' },
    { id: 'erase', label: '擦除壁' },
  ];

  public nx = 220;
  public ny = 136;

  private curr!: Float32Array;
  private prev!: Float32Array;
  private next!: Float32Array;
  private solid!: Uint8Array;

  private offscreen: HTMLCanvasElement | null = null;
  private offCtx: CanvasRenderingContext2D | null = null;
  private imageData: ImageData | null = null;
  private lut: Uint8Array = buildPaletteLUT(PALETTES.plasma);

  private canvasWidth = 1280;
  private canvasHeight = 720;
  private activeTool = 'ripple';
  private activePreset = 'double-slit';

  private time = 0;
  private rainCooldown = 0;
  private lastEnergy = 0;

  private params = {
    waveSpeed: 0.44,
    damping: 0.994,
    frequency: 11,
    amplitude: 2.2,
    brushRadius: 4,
  };

  constructor(nx = 220, ny = 136) {
    this.allocateGrid(nx, ny);
    this.applyPreset('double-slit');
  }

  private allocateGrid(nx: number, ny: number): void {
    this.nx = Math.max(48, nx | 0);
    this.ny = Math.max(48, ny | 0);
    const size = this.nx * this.ny;
    this.curr = new Float32Array(size);
    this.prev = new Float32Array(size);
    this.next = new Float32Array(size);
    this.solid = new Uint8Array(size);

    this.offscreen = null;
    this.offCtx = null;
    this.imageData = null;
  }

  public resize(width: number, height: number): void {
    this.canvasWidth = Math.max(1, width);
    this.canvasHeight = Math.max(1, height);

    const aspect = this.canvasWidth / this.canvasHeight;
    const longEdge = 232;
    const targetNx = aspect >= 1 ? longEdge : Math.max(96, Math.round(longEdge * aspect));
    const targetNy = aspect >= 1 ? Math.max(96, Math.round(longEdge / aspect)) : longEdge;

    if (Math.abs(targetNx - this.nx) > 14 || Math.abs(targetNy - this.ny) > 14) {
      this.allocateGrid(targetNx, targetNy);
      this.applyPreset(this.activePreset);
    }
  }

  public getParams(): ParamSpec[] {
    return [
      {
        key: 'waveSpeed',
        label: '波速系数 c',
        min: 0.15,
        max: 0.49,
        step: 0.01,
        value: this.params.waveSpeed,
        format: (v) => v.toFixed(2),
      },
      {
        key: 'damping',
        label: '能量留存 Damping',
        min: 0.96,
        max: 0.999,
        step: 0.001,
        value: this.params.damping,
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: 'frequency',
        label: '波源频率 Freq',
        min: 3,
        max: 24,
        step: 1,
        value: this.params.frequency,
        format: (v) => `${v} Hz`,
      },
      {
        key: 'amplitude',
        label: '波源振幅 Amp',
        min: 0.6,
        max: 4.0,
        step: 0.2,
        value: this.params.amplitude,
        format: (v) => v.toFixed(1),
      },
      {
        key: 'brushRadius',
        label: '画笔尺寸 Size',
        min: 2,
        max: 10,
        step: 1,
        value: this.params.brushRadius,
      },
    ];
  }

  public setParam(key: string, value: number): void {
    if (key in this.params) {
      (this.params as Record<string, number>)[key] = value;
    }
  }

  public setPalette(palette: Palette): void {
    this.lut = buildPaletteLUT(palette);
  }

  public setTool(toolId: string): void {
    this.activeTool = toolId;
  }

  public getTool(): string {
    return this.activeTool;
  }

  public clear(): void {
    this.curr.fill(0);
    this.prev.fill(0);
    this.next.fill(0);
    this.solid.fill(0);
    this.time = 0;
  }

  public reset(): void {
    this.applyPreset(this.activePreset);
  }

  public applyPreset(presetId: string): void {
    this.activePreset = presetId;
    this.clear();

    const nx = this.nx;
    const ny = this.ny;

    if (presetId === 'double-slit') {
      const wallX = Math.floor(nx * 0.4);
      const slitGap = Math.max(4, Math.floor(ny * 0.06));
      const slitOffset = Math.floor(ny * 0.14);
      const midY = Math.floor(ny * 0.5);

      for (let j = 2; j < ny - 2; j++) {
        const inSlit1 = Math.abs(j - (midY - slitOffset)) <= slitGap * 0.5;
        const inSlit2 = Math.abs(j - (midY + slitOffset)) <= slitGap * 0.5;
        if (!inSlit1 && !inSlit2) {
          for (let dx = -1; dx <= 1; dx++) {
            this.solid[j * nx + wallX + dx] = 1;
          }
        }
      }
      // Pre-warm wave field so interference pattern is already blooming on frame 1
      for (let k = 0; k < 45; k++) {
        this.step(1 / 60);
      }
    } else if (presetId === 'dual-oscillators') {
      for (let k = 0; k < 40; k++) {
        this.step(1 / 60);
      }
    } else if (presetId === 'ripple-chamber') {
      // Elliptical reflecting mirror
      const cx = nx * 0.5;
      const cy = ny * 0.5;
      const a = nx * 0.42;
      const b = ny * 0.4;
      for (let j = 2; j < ny - 2; j++) {
        for (let i = 2; i < nx - 2; i++) {
          const val = ((i - cx) * (i - cx)) / (a * a) + ((j - cy) * (j - cy)) / (b * b);
          if (val >= 0.94 && val <= 1.08) {
            this.solid[j * nx + i] = 1;
          }
        }
      }
      // Seed a pulse at the left focus
      const focalOffset = Math.sqrt(Math.max(1, a * a - b * b));
      this.dropImpulse((cx - focalOffset) / nx, 0.5, 4.5, 4);
    } else if (presetId === 'raindrops') {
      this.dropImpulse(0.35, 0.45, 3.2, 4);
      this.dropImpulse(0.66, 0.55, 3.2, 4);
    }
  }

  public dropImpulse(normX: number, normY: number, strength: number, radius: number): void {
    const gx = Math.floor(normX * this.nx);
    const gy = Math.floor(normY * this.ny);
    const r2 = radius * radius;
    const x0 = Math.max(2, gx - radius);
    const x1 = Math.min(this.nx - 3, gx + radius);
    const y0 = Math.max(2, gy - radius);
    const y1 = Math.min(this.ny - 3, gy + radius);

    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const idx = j * this.nx + i;
        if (this.solid[idx]) continue;
        const dx = i - gx;
        const dy = j - gy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          const w = Math.cos((Math.sqrt(d2) / Math.max(1, radius)) * Math.PI * 0.5);
          this.curr[idx] += strength * w;
        }
      }
    }
  }

  private paintWall(normX: number, normY: number, val: number): void {
    const gx = Math.floor(normX * this.nx);
    const gy = Math.floor(normY * this.ny);
    const r = Math.max(2, Math.round(this.params.brushRadius));
    const r2 = r * r;
    const x0 = Math.max(2, gx - r);
    const x1 = Math.min(this.nx - 3, gx + r);
    const y0 = Math.max(2, gy - r);
    const y1 = Math.min(this.ny - 3, gy + r);
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const dx = i - gx;
        const dy = j - gy;
        if (dx * dx + dy * dy <= r2) {
          const idx = j * this.nx + i;
          this.solid[idx] = val;
          if (val) {
            this.curr[idx] = 0;
            this.prev[idx] = 0;
          }
        }
      }
    }
  }

  public onPointerDown(pointer: PointerState): void {
    this.handlePointer(pointer);
  }

  public onPointerMove(pointer: PointerState): void {
    if (!pointer.isDown) return;
    this.handlePointer(pointer);
  }

  public onPointerUp(_pointer: PointerState): void {
    // No-op
  }

  private handlePointer(pointer: PointerState): void {
    const nxPos = pointer.x / this.canvasWidth;
    const nyPos = pointer.y / this.canvasHeight;

    if (this.activeTool === 'wall' || pointer.button === 2) {
      this.paintWall(nxPos, nyPos, 1);
    } else if (this.activeTool === 'erase') {
      this.paintWall(nxPos, nyPos, 0);
    } else {
      this.dropImpulse(nxPos, nyPos, this.params.amplitude * 1.15, this.params.brushRadius);
    }
  }

  public step(dt: number): void {
    const safeDt = Math.min(0.033, Math.max(0.005, dt));
    this.time += safeDt;

    const nx = this.nx;
    const ny = this.ny;

    // Emit preset wave sources
    const osc = Math.sin(this.time * this.params.frequency) * this.params.amplitude;
    if (this.activePreset === 'double-slit') {
      // Planar/cylindrical source on left side of barrier
      const sx = Math.floor(nx * 0.16);
      const yMin = Math.floor(ny * 0.2);
      const yMax = Math.floor(ny * 0.8);
      for (let j = yMin; j <= yMax; j++) {
        const idx = j * nx + sx;
        if (!this.solid[idx]) {
          this.curr[idx] = osc;
        }
      }
    } else if (this.activePreset === 'dual-oscillators') {
      const x1 = Math.floor(nx * 0.38);
      const x2 = Math.floor(nx * 0.62);
      const cy = Math.floor(ny * 0.5);
      this.curr[cy * nx + x1] = osc * 1.5;
      this.curr[cy * nx + x2] = osc * 1.5;
    } else if (this.activePreset === 'ripple-chamber') {
      const cx = nx * 0.5;
      const cy = ny * 0.5;
      const a = nx * 0.42;
      const b = ny * 0.4;
      const f = Math.sqrt(Math.max(1, a * a - b * b));
      const fx = Math.floor(cx - f);
      const fy = Math.floor(cy);
      this.curr[fy * nx + fx] = osc * 1.6;
    } else if (this.activePreset === 'raindrops') {
      this.rainCooldown -= safeDt;
      if (this.rainCooldown <= 0) {
        this.rainCooldown = 0.24 + Math.random() * 0.34;
        this.dropImpulse(
          0.12 + Math.random() * 0.76,
          0.14 + Math.random() * 0.72,
          this.params.amplitude * (0.8 + Math.random() * 0.7),
          3,
        );
      }
    }

    // 2D Finite-Difference Wave Equation Update (2 substeps for crisp propagation)
    const c2 = this.params.waveSpeed * this.params.waveSpeed;
    const damp = this.params.damping;
    const solid = this.solid;

    for (let sub = 0; sub < 2; sub++) {
      const curr = this.curr;
      const prev = this.prev;
      const next = this.next;

      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        for (let i = 1; i < nx - 1; i++) {
          const idx = row + i;
          if (solid[idx]) {
            next[idx] = 0;
            continue;
          }

          // 9-point isotropic Laplacian for circularly symmetric ripples (eliminates square grid bias!)
          const center = curr[idx];
          const ortho =
            curr[idx - 1] + curr[idx + 1] + curr[idx - nx] + curr[idx + nx];
          const diag =
            curr[idx - nx - 1] +
            curr[idx - nx + 1] +
            curr[idx + nx - 1] +
            curr[idx + nx + 1];
          const laplacian = 0.2 * ortho + 0.05 * diag - center;

          next[idx] = (2 * center - prev[idx] + 4 * c2 * laplacian) * damp;
        }
      }

      // Soft absorbing boundary sponge around outer 2 cells
      for (let i = 0; i < nx; i++) {
        next[i] *= 0.85;
        next[(ny - 1) * nx + i] *= 0.85;
      }
      for (let j = 0; j < ny; j++) {
        next[j * nx] *= 0.85;
        next[j * nx + nx - 1] *= 0.85;
      }

      // Rotate buffers without allocation
      const tmp = this.prev;
      this.prev = this.curr;
      this.curr = this.next;
      this.next = tmp;
    }

    // Compute RMS wave amplitude for telemetry & ambient audio
    let energySum = 0;
    const len = this.curr.length;
    for (let i = 0; i < len; i += 4) {
      energySum += this.curr[i] * this.curr[i];
    }
    this.lastEnergy = Math.min(1, Math.sqrt(energySum / (len * 0.25)) * 1.4);
  }

  public getMaxAmplitude(): number {
    let maxVal = 0;
    for (let i = 0; i < this.curr.length; i++) {
      const a = Math.abs(this.curr[i]);
      if (a > maxVal) maxVal = a;
    }
    return maxVal;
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
    const nx = this.nx;
    const ny = this.ny;
    const curr = this.curr;
    const solid = this.solid;
    const lut = this.lut;

    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        const p = idx << 2;

        if (solid[idx]) {
          data[p] = 52;
          data[p + 1] = 68;
          data[p + 2] = 94;
          data[p + 3] = 255;
          continue;
        }

        const h = curr[idx];
        // Compute surface gradient for specular caustic highlight
        const gx = i > 0 && i < nx - 1 ? curr[idx + 1] - curr[idx - 1] : 0;
        const gy = j > 0 && j < ny - 1 ? curr[idx + nx] - curr[idx - nx] : 0;
        const spec = Math.max(0, gx * -0.55 + gy * -0.55);

        // Map signed wave amplitude into palette LUT with crisp zero-crossing contours in debug mode
        const norm = Math.min(1, Math.abs(h) * 0.72 + spec * 0.35);
        const lutIdx = Math.min(255, (norm * 255) | 0) * 3;

        let r = lut[lutIdx];
        let g = lut[lutIdx + 1];
        let b = lut[lutIdx + 2];

        // Subtle crest vs trough tinting
        if (h > 0) {
          r = Math.min(255, r + ((spec * 110) | 0));
          g = Math.min(255, g + ((spec * 125) | 0));
          b = Math.min(255, b + ((spec * 140) | 0));
        } else {
          r = (r * 0.72) | 0;
          g = (g * 0.82) | 0;
        }

        if (showDebug && Math.abs(h) < 0.045 && (Math.abs(gx) + Math.abs(gy)) > 0.06) {
          // Highlight nodal lines (zero-crossing wavefronts)
          r = 103;
          g = 232;
          b = 249;
        }

        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        data[p + 3] = 255;
      }
    }

    this.offCtx.putImageData(this.imageData, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.offscreen, 0, 0, width, height);
    ctx.restore();
  }

  public getStats(): SimulationStats {
    return {
      countLabel: 'WAVE NODES',
      count: this.nx * this.ny,
      energy: this.lastEnergy,
    };
  }
}
