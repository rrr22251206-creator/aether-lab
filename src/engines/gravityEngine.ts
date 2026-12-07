import { BarnesHutTree } from '../math/quadtree';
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

const MAX_BODIES = 2600;

/**
 * Barnes-Hut O(N log N) N-Body Gravitational Sandbox.
 *
 * Uses Structure-of-Arrays (SoA) typed buffers and Symplectic Velocity Verlet integration
 * to preserve orbital energy and angular momentum over long timescales.
 */
export class GravityEngine implements SimulationEngine {
  public readonly mode = 'gravity' as const;
  public readonly badge = 'Barnes-Hut O(N log N)';
  public readonly hint =
    '左键拖拽发射带初速度的恒星（虚线预览弹射矢量）；切换「黑洞」点击放置超大质量引力奇点；按 D 透视四叉树空间剖分！';

  public readonly presets: PresetSpec[] = [
    { id: 'galaxy-collision', name: '双星系碰撞', description: '两个旋转螺旋星系迎面碰撞形成潮汐尾' },
    { id: 'binary-stars', name: '双恒星系统', description: '双大质量核心与稳定外围星环' },
    { id: 'solar-ring', name: '开普勒星盘', description: '单核心吸积盘与轨道共振演示' },
    { id: 'big-bang', name: '星团坍缩', description: '高温星云在引力下自发凝聚成纤维结构' },
  ];

  public readonly tools: ToolSpec[] = [
    { id: 'slingshot', label: '弹射恒星' },
    { id: 'blackhole', label: '放置黑洞' },
    { id: 'shockwave', label: '引力斥波' },
  ];

  public count = 0;
  public readonly x = new Float32Array(MAX_BODIES);
  public readonly y = new Float32Array(MAX_BODIES);
  public readonly vx = new Float32Array(MAX_BODIES);
  public readonly vy = new Float32Array(MAX_BODIES);
  public readonly ax = new Float32Array(MAX_BODIES);
  public readonly ay = new Float32Array(MAX_BODIES);
  public readonly mass = new Float32Array(MAX_BODIES);
  public readonly colorIdx = new Uint8Array(MAX_BODIES);

  public readonly tree = new BarnesHutTree();

  private width = 1280;
  private height = 720;
  private palette: Palette = PALETTES.plasma;
  private activeTool = 'slingshot';
  private activePreset = 'galaxy-collision';

  private needsFullClear = true;
  private lastEnergy = 0;

  private dragActive = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragCurrX = 0;
  private dragCurrY = 0;

  private params = {
    gravityG: 320,
    theta: 0.72,
    softening: 11,
    trailAlpha: 0.16,
    timeScale: 1.0,
    bodyCount: 1100,
  };

  constructor(width = 1280, height = 720) {
    this.width = width;
    this.height = height;
    this.applyPreset('galaxy-collision');
  }

  public resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    const dx = (this.width - oldW) * 0.5;
    const dy = (this.height - oldH) * 0.5;
    for (let i = 0; i < this.count; i++) {
      this.x[i] += dx;
      this.y[i] += dy;
    }
    this.needsFullClear = true;
  }

  public getParams(): ParamSpec[] {
    return [
      {
        key: 'gravityG',
        label: '引力常数 G',
        min: 50,
        max: 900,
        step: 10,
        value: this.params.gravityG,
      },
      {
        key: 'theta',
        label: 'Barnes-Hut θ 精度',
        min: 0.25,
        max: 1.4,
        step: 0.05,
        value: this.params.theta,
        format: (v) => v.toFixed(2),
      },
      {
        key: 'softening',
        label: '引力软化 Softening',
        min: 3,
        max: 30,
        step: 1,
        value: this.params.softening,
      },
      {
        key: 'trailAlpha',
        label: '拖尾衰减 Trail Fade',
        min: 0.03,
        max: 0.5,
        step: 0.01,
        value: this.params.trailAlpha,
        format: (v) => `${Math.round(v * 100)}%`,
      },
      {
        key: 'timeScale',
        label: '时间流速 Time Scale',
        min: 0.2,
        max: 2.5,
        step: 0.1,
        value: this.params.timeScale,
        format: (v) => `${v.toFixed(1)}×`,
      },
      {
        key: 'bodyCount',
        label: '星体数量 Bodies',
        min: 200,
        max: 2200,
        step: 100,
        value: this.params.bodyCount,
      },
    ];
  }

  public setParam(key: string, value: number): void {
    if (key in this.params) {
      (this.params as Record<string, number>)[key] = value;
      if (key === 'bodyCount') {
        this.applyPreset(this.activePreset);
      }
    }
  }

  public setPalette(palette: Palette): void {
    this.palette = palette;
    this.needsFullClear = true;
  }

  public setTool(toolId: string): void {
    this.activeTool = toolId;
  }

  public getTool(): string {
    return this.activeTool;
  }

  public clear(): void {
    this.count = 0;
    this.tree.root = null;
    this.needsFullClear = true;
  }

  public reset(): void {
    this.applyPreset(this.activePreset);
  }

  public addBody(
    x: number,
    y: number,
    vx: number,
    vy: number,
    mass: number,
    colorIdx: number,
  ): number {
    if (this.count >= MAX_BODIES) return -1;
    const idx = this.count++;
    this.x[idx] = x;
    this.y[idx] = y;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.ax[idx] = 0;
    this.ay[idx] = 0;
    this.mass[idx] = mass;
    this.colorIdx[idx] = colorIdx % 6;
    return idx;
  }

  public applyPreset(presetId: string): void {
    this.activePreset = presetId;
    this.clear();

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const minDim = Math.min(this.width, this.height);
    const total = Math.min(MAX_BODIES - 100, Math.floor(this.params.bodyCount));
    const G = this.params.gravityG;

    if (presetId === 'galaxy-collision') {
      const half = Math.floor(total / 2);
      const offset = minDim * 0.24;
      this.spawnGalaxy(cx - offset, cy - offset * 0.25, 22, 12, half, minDim * 0.22, 1, 0, G);
      this.spawnGalaxy(cx + offset, cy + offset * 0.25, -22, -12, total - half, minDim * 0.22, -1, 2, G);
    } else if (presetId === 'binary-stars') {
      const coreMass = 110;
      const sep = minDim * 0.1;
      const vOrb = Math.sqrt((G * coreMass) / (4 * sep));
      this.addBody(cx - sep, cy, 0, vOrb, coreMass, 4);
      this.addBody(cx + sep, cy, 0, -vOrb, coreMass, 0);

      for (let i = 0; i < total; i++) {
        const angle = Math.random() * Math.PI * 2;
        const r = minDim * (0.18 + Math.pow(Math.random(), 0.7) * 0.28);
        const speed = Math.sqrt((G * coreMass * 2) / r) * (0.94 + Math.random() * 0.12);
        this.addBody(
          cx + Math.cos(angle) * r,
          cy + Math.sin(angle) * r,
          -Math.sin(angle) * speed,
          Math.cos(angle) * speed,
          0.35 + Math.random() * 0.9,
          i % 6,
        );
      }
    } else if (presetId === 'solar-ring') {
      this.spawnGalaxy(cx, cy, 0, 0, total, minDim * 0.36, 1, 0, G);
    } else if (presetId === 'big-bang') {
      for (let i = 0; i < total; i++) {
        const angle = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * minDim * 0.34;
        const swirl = 14 + r * 0.08;
        this.addBody(
          cx + Math.cos(angle) * r,
          cy + Math.sin(angle) * r,
          -Math.sin(angle) * swirl + (Math.random() - 0.5) * 18,
          Math.cos(angle) * swirl + (Math.random() - 0.5) * 18,
          0.6 + Math.random() * 1.4,
          Math.floor((r / (minDim * 0.34)) * 5) % 6,
        );
      }
    }

    this.recomputeAccelerations();
    this.needsFullClear = true;
  }

  private spawnGalaxy(
    gx: number,
    gy: number,
    vx0: number,
    vy0: number,
    starCount: number,
    radius: number,
    spinDir: number,
    colorBase: number,
    G: number,
  ): void {
    const coreMass = 140;
    this.addBody(gx, gy, vx0, vy0, coreMass, (colorBase + 4) % 6);

    const arms = 3;
    for (let i = 0; i < starCount; i++) {
      const frac = Math.pow(Math.random(), 0.78);
      const r = 14 + frac * radius;
      const armAngle = ((i % arms) / arms) * Math.PI * 2;
      const spiralTwist = (r / radius) * 3.1 * spinDir;
      const scatter = (Math.random() - 0.5) * 0.65;
      const angle = armAngle + spiralTwist + scatter;

      // Approximate enclosed mass for stable circular Keplerian velocity
      const enclosedMass = coreMass + starCount * 0.45 * frac;
      const speed = Math.sqrt((G * enclosedMass) / Math.hypot(r, this.params.softening));

      const px = gx + Math.cos(angle) * r;
      const py = gy + Math.sin(angle) * r;
      const svx = vx0 - Math.sin(angle) * speed * spinDir;
      const svy = vy0 + Math.cos(angle) * speed * spinDir;

      this.addBody(px, py, svx, svy, 0.35 + Math.random() * 0.75, (colorBase + (i % 3)) % 6);
    }
  }

  public onPointerDown(pointer: PointerState): void {
    if (this.activeTool === 'blackhole' || pointer.button === 2) {
      this.addBody(pointer.x, pointer.y, 0, 0, 220, 4);
      this.recomputeAccelerations();
      return;
    }

    if (this.activeTool === 'shockwave') {
      this.applyShockwave(pointer.x, pointer.y);
      return;
    }

    // Slingshot start
    this.dragActive = true;
    this.dragStartX = pointer.x;
    this.dragStartY = pointer.y;
    this.dragCurrX = pointer.x;
    this.dragCurrY = pointer.y;
  }

  public onPointerMove(pointer: PointerState): void {
    if (!pointer.isDown) return;
    if (this.activeTool === 'shockwave') {
      this.applyShockwave(pointer.x, pointer.y);
      return;
    }
    if (this.dragActive) {
      this.dragCurrX = pointer.x;
      this.dragCurrY = pointer.y;
    }
  }

  public onPointerUp(_pointer: PointerState): void {
    if (!this.dragActive) return;
    this.dragActive = false;

    const vx = (this.dragStartX - this.dragCurrX) * 1.4;
    const vy = (this.dragStartY - this.dragCurrY) * 1.4;
    // Launch a bright star cluster + central heavy star
    this.addBody(this.dragStartX, this.dragStartY, vx, vy, 45, 4);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = 10 + Math.random() * 14;
      this.addBody(
        this.dragStartX + Math.cos(a) * r,
        this.dragStartY + Math.sin(a) * r,
        vx - Math.sin(a) * 26,
        vy + Math.cos(a) * 26,
        0.8,
        i % 6,
      );
    }
    this.recomputeAccelerations();
  }

  private applyShockwave(px: number, py: number): void {
    const radius = 190;
    const r2 = radius * radius;
    for (let i = 0; i < this.count; i++) {
      const dx = this.x[i] - px;
      const dy = this.y[i] - py;
      const d2 = dx * dx + dy * dy;
      if (d2 > 1 && d2 < r2) {
        const d = Math.sqrt(d2);
        const impulse = ((1 - d / radius) * 48) / Math.max(1, Math.sqrt(this.mass[i]));
        this.vx[i] += (dx / d) * impulse;
        this.vy[i] += (dy / d) * impulse;
      }
    }
  }

  private recomputeAccelerations(): void {
    const n = this.count;
    if (n === 0) return;

    this.tree.build(this.x, this.y, this.mass, n);
    const G = this.params.gravityG;
    const theta = this.params.theta;
    const softSq = this.params.softening * this.params.softening;
    const out = { ax: 0, ay: 0 };

    for (let i = 0; i < n; i++) {
      this.tree.computeForce(i, G, theta, softSq, out);
      this.ax[i] = out.ax;
      this.ay[i] = out.ay;
    }
  }

  public step(dt: number): void {
    const n = this.count;
    if (n === 0) return;

    const h = Math.min(0.03, Math.max(0.004, dt)) * this.params.timeScale;
    const halfH = 0.5 * h;

    // Velocity Verlet: Step 1 (half-kick + drift)
    for (let i = 0; i < n; i++) {
      this.vx[i] += this.ax[i] * halfH;
      this.vy[i] += this.ay[i] * halfH;
      this.x[i] += this.vx[i] * h;
      this.y[i] += this.vy[i] * h;
    }

    // Velocity Verlet: Step 2 (recompute forces at new positions)
    this.recomputeAccelerations();

    // Velocity Verlet: Step 3 (second half-kick)
    let totalSpeedSq = 0;
    for (let i = 0; i < n; i++) {
      this.vx[i] += this.ax[i] * halfH;
      this.vy[i] += this.ay[i] * halfH;
      totalSpeedSq += this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i];
    }

    this.lastEnergy = Math.min(1, Math.sqrt(totalSpeedSq / n) / 140);
  }

  /**
   * Compute total linear momentum vector (useful for conservation checks in tests).
   */
  public getTotalMomentum(): { px: number; py: number } {
    let px = 0;
    let py = 0;
    for (let i = 0; i < this.count; i++) {
      px += this.mass[i] * this.vx[i];
      py += this.mass[i] * this.vy[i];
    }
    return { px, py };
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    showDebug: boolean,
  ): void {
    const bg = this.palette.stops[0];
    ctx.save();

    if (this.needsFullClear || showDebug) {
      ctx.fillStyle = `rgb(${bg.r}, ${bg.g}, ${bg.b})`;
      ctx.fillRect(0, 0, width, height);
      this.needsFullClear = false;
    } else {
      ctx.fillStyle = `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${this.params.trailAlpha})`;
      ctx.fillRect(0, 0, width, height);
    }

    // Optional Barnes-Hut Quadtree Visualization
    if (showDebug && this.tree.root) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      this.tree.forEachNode((node) => {
        const size = node.half * 2;
        if (size < 6) return;
        ctx.rect(node.cx - node.half, node.cy - node.half, size, size);
      }, 8);
      ctx.stroke();
    }

    // Draw stars with additive luminance
    ctx.globalCompositeOperation = 'lighter';
    const colors = this.palette.speciesColors;

    for (let i = 0; i < this.count; i++) {
      const bx = this.x[i];
      const by = this.y[i];
      if (bx < -40 || bx > width + 40 || by < -40 || by > height + 40) continue;

      const m = this.mass[i];
      const col = colors[this.colorIdx[i] % colors.length];

      if (m >= 25) {
        // Massive core / black hole glow
        const r = Math.min(18, 4 + Math.cbrt(m) * 1.45);
        const grad = ctx.createRadialGradient(bx, by, 1, bx, by, r * 2.6);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.35, col);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(bx, by, r * 2.6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const speed = Math.hypot(this.vx[i], this.vy[i]);
        const r = 1.2 + Math.min(1.6, m * 0.65) + Math.min(0.8, speed * 0.005);
        ctx.fillStyle = col;
        ctx.fillRect(bx - r * 0.5, by - r * 0.5, r, r);
      }
    }

    // Slingshot aim preview line
    ctx.globalCompositeOperation = 'source-over';
    if (this.dragActive) {
      const vx = (this.dragStartX - this.dragCurrX) * 1.4;
      const vy = (this.dragStartY - this.dragCurrY) * 1.4;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(this.dragStartX, this.dragStartY);
      ctx.lineTo(this.dragStartX + vx * 0.7, this.dragStartY + vy * 0.7);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.beginPath();
      ctx.arc(this.dragStartX, this.dragStartY, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  public getStats(): SimulationStats {
    return {
      countLabel: 'BODIES',
      count: this.count,
      energy: this.lastEnergy,
    };
  }
}
