import { SpatialHashGrid } from '../math/spatialHash';
import type {
  Palette,
  ParamSpec,
  PointerState,
  PresetSpec,
  SimulationEngine,
  SimulationStats,
  ToolSpec,
} from '../types';
import { PALETTES } from '../ui/palettes';

const MAX_PARTICLES = 2400;
export const SPECIES_COUNT = 6;

/**
 * Artificial Chemistry / Particle Life Simulator.
 *
 * Uses a zero-allocation Spatial Hash Grid for O(N) neighborhood lookup
 * across a 6x6 asymmetric attraction/repulsion matrix, producing emergent
 * self-organizing clusters, gliders, and cellular membranes.
 */
export class ParticleLifeEngine implements SimulationEngine {
  public readonly mode = 'life' as const;
  public readonly badge = 'Spatial Hash O(N)';
  public readonly hint =
    '左键拖拽吸引/搅动粒子群；右侧「作用力矩阵」可点击任意格子实时改写物种间的爱恨法则，观察涌现生命形态！';

  public readonly presets: PresetSpec[] = [
    { id: 'symbiosis', name: '共生细胞', description: '异种相互追逐形成滑翔机与细胞膜' },
    { id: 'predator-prey', name: '循环捕食', description: '6 物种环形生态链形成旋转生态涡' },
    { id: 'mitosis', name: '结晶分裂', description: '高内聚核心包裹外层光环结构' },
    { id: 'chaos-soup', name: '随机演化', description: '随机化非对称作用矩阵探索涌现秩序' },
  ];

  public readonly tools: ToolSpec[] = [
    { id: 'attract', label: '引力漩涡' },
    { id: 'repel', label: '斥力冲击' },
    { id: 'spawn', label: '播撒粒子' },
  ];

  public count = 0;
  public readonly x = new Float32Array(MAX_PARTICLES);
  public readonly y = new Float32Array(MAX_PARTICLES);
  public readonly vx = new Float32Array(MAX_PARTICLES);
  public readonly vy = new Float32Array(MAX_PARTICLES);
  public readonly species = new Uint8Array(MAX_PARTICLES);

  // 6x6 interaction matrix in [-1, 1]
  public readonly matrix = new Float32Array(SPECIES_COUNT * SPECIES_COUNT);

  public readonly grid = new SpatialHashGrid();

  private width = 1280;
  private height = 720;
  private palette: Palette = PALETTES.plasma;
  private activeTool = 'attract';
  private activePreset = 'symbiosis';
  private pointer: PointerState | null = null;
  private lastEnergy = 0;

  private params = {
    particleCount: 1400,
    radius: 78,
    forceStrength: 220,
    friction: 0.88,
    beta: 0.3,
    wrapEdges: 1,
  };

  constructor(width = 1280, height = 720) {
    this.width = width;
    this.height = height;
    this.applyPreset('symbiosis');
  }

  public resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    const sx = this.width / Math.max(1, oldW);
    const sy = this.height / Math.max(1, oldH);
    for (let i = 0; i < this.count; i++) {
      this.x[i] *= sx;
      this.y[i] *= sy;
    }
    this.grid.configure(this.width, this.height, this.params.radius, MAX_PARTICLES);
  }

  public getParams(): ParamSpec[] {
    return [
      {
        key: 'particleCount',
        label: '粒子数量 Particles',
        min: 300,
        max: 2200,
        step: 100,
        value: this.params.particleCount,
      },
      {
        key: 'radius',
        label: '感知半径 Radius',
        min: 40,
        max: 130,
        step: 4,
        value: this.params.radius,
        format: (v) => `${v}px`,
      },
      {
        key: 'forceStrength',
        label: '作用强度 Force',
        min: 60,
        max: 500,
        step: 10,
        value: this.params.forceStrength,
      },
      {
        key: 'friction',
        label: '阻尼系数 Damping',
        min: 0.7,
        max: 0.98,
        step: 0.01,
        value: this.params.friction,
        format: (v) => v.toFixed(2),
      },
      {
        key: 'beta',
        label: '排斥核比 Core β',
        min: 0.15,
        max: 0.55,
        step: 0.02,
        value: this.params.beta,
        format: (v) => v.toFixed(2),
      },
    ];
  }

  public setParam(key: string, value: number): void {
    if (key in this.params) {
      (this.params as Record<string, number>)[key] = value;
      if (key === 'particleCount') {
        this.spawnParticles(value);
      } else if (key === 'radius') {
        this.grid.configure(this.width, this.height, this.params.radius, MAX_PARTICLES);
      }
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

  public getRule(i: number, j: number): number {
    return this.matrix[i * SPECIES_COUNT + j];
  }

  public setRule(i: number, j: number, value: number): void {
    this.matrix[i * SPECIES_COUNT + j] = Math.max(-1, Math.min(1, value));
  }

  public randomizeMatrix(): void {
    for (let i = 0; i < SPECIES_COUNT; i++) {
      for (let j = 0; j < SPECIES_COUNT; j++) {
        const raw = (Math.random() * 2 - 1) * 0.95;
        this.matrix[i * SPECIES_COUNT + j] = Math.round(raw * 10) / 10;
      }
    }
  }

  public clear(): void {
    this.count = 0;
  }

  public reset(): void {
    this.applyPreset(this.activePreset);
  }

  public applyPreset(presetId: string): void {
    this.activePreset = presetId;
    this.matrix.fill(0);

    if (presetId === 'symbiosis') {
      // Self-cohesion + asymmetric chain attraction forming gliders & membranes
      for (let i = 0; i < SPECIES_COUNT; i++) {
        this.setRule(i, i, 0.55);
        this.setRule(i, (i + 1) % SPECIES_COUNT, 0.85);
        this.setRule(i, (i + 2) % SPECIES_COUNT, -0.45);
        this.setRule(i, (i + SPECIES_COUNT - 1) % SPECIES_COUNT, -0.35);
      }
    } else if (presetId === 'predator-prey') {
      // Cyclic rock-paper-scissors pursuit
      for (let i = 0; i < SPECIES_COUNT; i++) {
        this.setRule(i, i, 0.25);
        this.setRule(i, (i + 1) % SPECIES_COUNT, 0.95);
        this.setRule(i, (i + SPECIES_COUNT - 1) % SPECIES_COUNT, -0.9);
        this.setRule(i, (i + 3) % SPECIES_COUNT, -0.2);
      }
    } else if (presetId === 'mitosis') {
      // Strong cores with repulsive outer shells
      for (let i = 0; i < SPECIES_COUNT; i++) {
        for (let j = 0; j < SPECIES_COUNT; j++) {
          if (i === j) {
            this.setRule(i, j, 0.9);
          } else if (Math.abs(i - j) === 1) {
            this.setRule(i, j, 0.35);
          } else {
            this.setRule(i, j, -0.75);
          }
        }
      }
    } else {
      this.randomizeMatrix();
    }

    this.spawnParticles(this.params.particleCount);
  }

  private spawnParticles(target: number): void {
    this.count = Math.min(MAX_PARTICLES, Math.max(0, Math.floor(target)));
    const pad = 20;
    for (let i = 0; i < this.count; i++) {
      this.x[i] = pad + Math.random() * Math.max(10, this.width - pad * 2);
      this.y[i] = pad + Math.random() * Math.max(10, this.height - pad * 2);
      this.vx[i] = (Math.random() - 0.5) * 16;
      this.vy[i] = (Math.random() - 0.5) * 16;
      this.species[i] = i % SPECIES_COUNT;
    }
    this.grid.configure(this.width, this.height, this.params.radius, MAX_PARTICLES);
  }

  public onPointerDown(pointer: PointerState): void {
    this.pointer = { ...pointer };
    if (this.activeTool === 'spawn') {
      this.spawnBurst(pointer.x, pointer.y);
    }
  }

  public onPointerMove(pointer: PointerState): void {
    this.pointer = { ...pointer };
    if (pointer.isDown && this.activeTool === 'spawn') {
      this.spawnBurst(pointer.x, pointer.y);
    }
  }

  public onPointerUp(pointer: PointerState): void {
    this.pointer = { ...pointer, isDown: false };
  }

  private spawnBurst(px: number, py: number): void {
    const burst = 14;
    const sp = Math.floor(Math.random() * SPECIES_COUNT);
    for (let k = 0; k < burst && this.count < MAX_PARTICLES; k++) {
      const idx = this.count++;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 24;
      this.x[idx] = (px + Math.cos(a) * r + this.width) % this.width;
      this.y[idx] = (py + Math.sin(a) * r + this.height) % this.height;
      this.vx[idx] = Math.cos(a) * 35;
      this.vy[idx] = Math.sin(a) * 35;
      this.species[idx] = (sp + (k % 2)) % SPECIES_COUNT;
    }
  }

  public step(dt: number): void {
    const n = this.count;
    if (n === 0) return;

    const safeDt = Math.min(0.032, Math.max(0.005, dt));
    const rMax = this.params.radius;
    const rMaxSq = rMax * rMax;
    const invRMax = 1 / rMax;
    const beta = this.params.beta;
    const invBeta = 1 / beta;
    const invOneMinusBeta = 1 / Math.max(0.05, 1 - beta);
    const forceScale = this.params.forceStrength;
    const damping = Math.pow(this.params.friction, safeDt * 60);
    const wrap = this.params.wrapEdges > 0.5;
    const w = this.width;
    const h = this.height;
    const halfW = w * 0.5;
    const halfH = h * 0.5;

    // 1. Rebuild Spatial Hash Grid in O(N)
    this.grid.configure(w, h, rMax, MAX_PARTICLES);
    this.grid.clear();
    for (let i = 0; i < n; i++) {
      this.grid.insert(i, this.x[i], this.y[i]);
    }

    // 2. Pairwise interaction via O(N) neighborhood queries
    const xArr = this.x;
    const yArr = this.y;
    const vxArr = this.vx;
    const vyArr = this.vy;
    const spArr = this.species;
    const mat = this.matrix;

    let speedSumSq = 0;

    for (let i = 0; i < n; i++) {
      const xi = xArr[i];
      const yi = yArr[i];
      const rowOffset = spArr[i] * SPECIES_COUNT;
      let fx = 0;
      let fy = 0;

      this.grid.queryNeighbors(xi, yi, rMax, wrap, (j) => {
        if (i === j) return;
        let dx = xArr[j] - xi;
        let dy = yArr[j] - yi;

        if (wrap) {
          if (dx > halfW) dx -= w;
          else if (dx < -halfW) dx += w;
          if (dy > halfH) dy -= h;
          else if (dy < -halfH) dy += h;
        }

        const d2 = dx * dx + dy * dy;
        if (d2 <= 1e-4 || d2 >= rMaxSq) return;

        const d = Math.sqrt(d2);
        const r = d * invRMax; // normalized distance in (0, 1)
        let f: number;
        if (r < beta) {
          // Universal short-range soft-core repulsion
          f = (r * invBeta - 1) * 1.35;
        } else {
          // Asymmetric chemical attraction/repulsion tent kernel
          const attraction = mat[rowOffset + spArr[j]];
          f = attraction * (1 - Math.abs(2 * r - 1 - beta) * invOneMinusBeta);
        }

        const scale = (f / d) * forceScale;
        fx += dx * scale;
        fy += dy * scale;
      });

      // Interactive pointer field
      if (this.pointer && this.pointer.isDown && this.activeTool !== 'spawn') {
        const dx = this.pointer.x - xi;
        const dy = this.pointer.y - yi;
        const d2 = dx * dx + dy * dy;
        const pRad = 180;
        if (d2 > 4 && d2 < pRad * pRad) {
          const d = Math.sqrt(d2);
          const dir = this.activeTool === 'repel' || this.pointer.button === 2 ? -1 : 1;
          const strength = (1 - d / pRad) * 650 * dir;
          fx += (dx / d) * strength;
          fy += (dy / d) * strength;
        }
      }

      vxArr[i] = (vxArr[i] + fx * safeDt) * damping;
      vyArr[i] = (vyArr[i] + fy * safeDt) * damping;
      speedSumSq += vxArr[i] * vxArr[i] + vyArr[i] * vyArr[i];
    }

    // 3. Integrate positions with toroidal wrap
    for (let i = 0; i < n; i++) {
      let nx = xArr[i] + vxArr[i] * safeDt;
      let ny = yArr[i] + vyArr[i] * safeDt;

      if (wrap) {
        if (nx < 0) nx += w;
        else if (nx >= w) nx -= w;
        if (ny < 0) ny += h;
        else if (ny >= h) ny -= h;
      } else {
        if (nx < 6) {
          nx = 6;
          vxArr[i] *= -0.7;
        } else if (nx > w - 6) {
          nx = w - 6;
          vxArr[i] *= -0.7;
        }
        if (ny < 6) {
          ny = 6;
          vyArr[i] *= -0.7;
        } else if (ny > h - 6) {
          ny = h - 6;
          vyArr[i] *= -0.7;
        }
      }

      xArr[i] = nx;
      yArr[i] = ny;
    }

    this.lastEnergy = Math.min(1, Math.sqrt(speedSumSq / n) / 110);
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    showDebug: boolean,
  ): void {
    const bg = this.palette.stops[0];
    ctx.save();

    ctx.fillStyle = showDebug
      ? `rgb(${bg.r}, ${bg.g}, ${bg.b})`
      : `rgba(${bg.r}, ${bg.g}, ${bg.b}, 0.28)`;
    ctx.fillRect(0, 0, width, height);

    if (showDebug) {
      this.renderSpatialGrid(ctx, width, height);
    }

    const colors = this.palette.speciesColors;
    ctx.globalCompositeOperation = 'lighter';

    // Batch draw by species to minimize fillStyle state switches
    for (let s = 0; s < SPECIES_COUNT; s++) {
      ctx.fillStyle = colors[s % colors.length];
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        if (this.species[i] !== s) continue;
        const px = this.x[i];
        const py = this.y[i];
        ctx.moveTo(px + 2.4, py);
        ctx.arc(px, py, 2.4, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // Subtle pointer influence ring
    if (this.pointer && this.pointer.isDown && this.activeTool !== 'spawn') {
      ctx.globalCompositeOperation = 'source-over';
      const isRepel = this.activeTool === 'repel' || this.pointer.button === 2;
      ctx.strokeStyle = isRepel ? 'rgba(244, 63, 94, 0.5)' : 'rgba(34, 211, 238, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 180, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private renderSpatialGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const cs = this.grid.cellSize;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = cs; x < width; x += cs) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = cs; y < height; y += cs) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  }

  public getStats(): SimulationStats {
    return {
      countLabel: 'PARTICLES',
      count: this.count,
      energy: this.lastEnergy,
    };
  }
}
