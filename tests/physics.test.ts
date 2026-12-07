import { describe, expect, it } from 'vitest';
import { FluidEngine } from '../src/engines/fluidEngine';
import { GravityEngine } from '../src/engines/gravityEngine';
import { ParticleLifeEngine } from '../src/engines/particleLifeEngine';
import { WaveEngine } from '../src/engines/waveEngine';
import { BarnesHutTree } from '../src/math/quadtree';
import { SpatialHashGrid } from '../src/math/spatialHash';

describe('BarnesHutTree (O(N log N) Gravity)', () => {
  it('matches exact brute-force gravitational acceleration when theta = 0', () => {
    const n = 25;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const m = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      x[i] = Math.cos(i * 1.7) * 180 + 300;
      y[i] = Math.sin(i * 2.3) * 140 + 250;
      m[i] = 1 + (i % 5) * 3.5;
    }

    const G = 250;
    const softSq = 100;
    const tree = new BarnesHutTree();
    tree.build(x, y, m, n);

    const out = { ax: 0, ay: 0 };
    for (let i = 0; i < n; i++) {
      tree.computeForce(i, G, 0, softSq, out);

      let bruteAx = 0;
      let bruteAy = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const dx = x[j] - x[i];
        const dy = y[j] - y[i];
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + softSq);
        const factor = G * m[j] * inv * inv * inv;
        bruteAx += dx * factor;
        bruteAy += dy * factor;
      }

      expect(out.ax).toBeCloseTo(bruteAx, 3);
      expect(out.ay).toBeCloseTo(bruteAy, 3);
    }
  });

  it('handles coincident bodies without infinite recursion', () => {
    const x = new Float32Array([100, 100, 100, 200]);
    const y = new Float32Array([100, 100, 100, 200]);
    const m = new Float32Array([10, 10, 10, 5]);

    const tree = new BarnesHutTree();
    expect(() => tree.build(x, y, m, 4)).not.toThrow();

    const out = { ax: 0, ay: 0 };
    tree.computeForce(3, 100, 0.5, 25, out);
    expect(out.ax).toBeLessThan(0);
    expect(out.ay).toBeLessThan(0);
    expect(Number.isFinite(out.ax)).toBe(true);
  });
});

describe('SpatialHashGrid', () => {
  it('finds all neighbors including toroidal wrapped edges', () => {
    const grid = new SpatialHashGrid();
    grid.configure(400, 400, 50, 10);
    grid.clear();

    // Particle 0 near left edge, Particle 1 near right edge (10px apart across torus), Particle 2 far away
    grid.insert(0, 5, 200);
    grid.insert(1, 395, 200);
    grid.insert(2, 200, 200);

    const found: number[] = [];
    grid.queryNeighbors(5, 200, 45, true, (idx) => found.push(idx));

    expect(found).toContain(0);
    expect(found).toContain(1);
    expect(found).not.toContain(2);
  });
});

describe('FluidEngine (2D Navier-Stokes)', () => {
  it('stays numerically stable under continuous vortex jets', () => {
    const fluid = new FluidEngine(64, 48);
    fluid.applyPreset('vortex-jets');

    for (let i = 0; i < 20; i++) {
      fluid.step(1 / 60);
    }

    expect(fluid.hasNaN()).toBe(false);
    expect(fluid.getMeanDivergence()).toBeLessThan(1.0);
    expect(fluid.getStats().count).toBe(64 * 48);
  });

  it('reduces velocity divergence via pressure projection on a clean tank', () => {
    const fluid = new FluidEngine(64, 48);
    fluid.applyPreset('clean-tank');
    fluid.addSplat(0.5, 0.5, 40, 20, 0.08, 0.5);
    const beforeDiv = fluid.getMeanDivergence();

    fluid.step(1 / 60);
    const afterDiv = fluid.getMeanDivergence();

    expect(beforeDiv).toBeGreaterThan(0.05);
    expect(afterDiv).toBeLessThan(beforeDiv * 0.5);
  });
});

describe('GravityEngine (Velocity Verlet)', () => {
  it('conserves linear momentum in an isolated two-body system', () => {
    const gravity = new GravityEngine(800, 600);
    gravity.clear();
    gravity.setParam('theta', 0.01); // exact pair force
    gravity.addBody(300, 300, 0, 25, 40, 0);
    gravity.addBody(500, 300, 0, -25, 40, 1);

    const initial = gravity.getTotalMomentum();
    for (let i = 0; i < 60; i++) {
      gravity.step(1 / 60);
    }
    const after = gravity.getTotalMomentum();

    expect(after.px).toBeCloseTo(initial.px, 2);
    expect(after.py).toBeCloseTo(initial.py, 2);
  });
});

describe('ParticleLifeEngine', () => {
  it('evolves particles cleanly within canvas bounds under toroidal wrap', () => {
    const life = new ParticleLifeEngine(640, 480);
    life.setParam('particleCount', 300);

    for (let i = 0; i < 25; i++) {
      life.step(1 / 60);
    }

    expect(life.count).toBe(300);
    for (let i = 0; i < life.count; i++) {
      expect(Number.isFinite(life.x[i])).toBe(true);
      expect(Number.isFinite(life.y[i])).toBe(true);
      expect(life.x[i]).toBeGreaterThanOrEqual(0);
      expect(life.x[i]).toBeLessThan(640);
      expect(life.y[i]).toBeGreaterThanOrEqual(0);
      expect(life.y[i]).toBeLessThan(480);
    }
  });
});

describe('WaveEngine (2D Wave PDE)', () => {
  it('propagates impulses stably without blowing up', () => {
    const wave = new WaveEngine(80, 60);
    wave.applyPreset('raindrops');
    wave.dropImpulse(0.5, 0.5, 3.0, 4);

    for (let i = 0; i < 40; i++) {
      wave.step(1 / 60);
    }

    const maxAmp = wave.getMaxAmplitude();
    expect(Number.isFinite(maxAmp)).toBe(true);
    expect(maxAmp).toBeGreaterThan(0.01);
    expect(maxAmp).toBeLessThan(20);
  });
});
