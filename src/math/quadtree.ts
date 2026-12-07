/**
 * Barnes-Hut 2D Quadtree for O(N log N) N-body gravitational force evaluation.
 *
 * Uses a flat-ish node pool or lightweight objects with strict depth cap
 * to prevent infinite subdivision when two bodies overlap closely.
 */

export interface QuadBody {
  x: number;
  y: number;
  mass: number;
}

export interface QuadNode {
  cx: number; // bounding box center X
  cy: number; // bounding box center Y
  half: number; // half width/height of square region
  mass: number; // total mass in subtree
  comX: number; // center of mass X
  comY: number; // center of mass Y
  bodyIndex: number; // >= 0 if leaf with single body, -1 if empty or internal
  isInternal: boolean;
  children: (QuadNode | null)[];
}

const MAX_DEPTH = 28;

export class BarnesHutTree {
  public root: QuadNode | null = null;
  private bodiesX: Float32Array = new Float32Array(0);
  private bodiesY: Float32Array = new Float32Array(0);
  private bodiesMass: Float32Array = new Float32Array(0);

  /**
   * Build the Barnes-Hut quadtree from SoA body arrays.
   */
  public build(
    x: Float32Array,
    y: Float32Array,
    mass: Float32Array,
    count: number,
  ): void {
    this.bodiesX = x;
    this.bodiesY = y;
    this.bodiesMass = mass;

    if (count === 0) {
      this.root = null;
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < count; i++) {
      const bx = x[i];
      const by = y[i];
      if (bx < minX) minX = bx;
      if (bx > maxX) maxX = bx;
      if (by < minY) minY = by;
      if (by > maxY) maxY = by;
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const half = Math.max(maxX - minX, maxY - minY, 1) * 0.5 + 1;

    this.root = this.createNode(cx, cy, half);

    for (let i = 0; i < count; i++) {
      this.insert(this.root, i, 0);
    }
  }

  private createNode(cx: number, cy: number, half: number): QuadNode {
    return {
      cx,
      cy,
      half,
      mass: 0,
      comX: 0,
      comY: 0,
      bodyIndex: -1,
      isInternal: false,
      children: [null, null, null, null],
    };
  }

  private quadrantOf(node: QuadNode, x: number, y: number): number {
    const east = x >= node.cx ? 1 : 0;
    const south = y >= node.cy ? 2 : 0;
    return east | south; // 0: NW, 1: NE, 2: SW, 3: SE
  }

  private getOrCreateChild(node: QuadNode, q: number): QuadNode {
    let child = node.children[q];
    if (!child) {
      const quarter = node.half * 0.5;
      const offsetX = q & 1 ? quarter : -quarter;
      const offsetY = q & 2 ? quarter : -quarter;
      child = this.createNode(node.cx + offsetX, node.cy + offsetY, quarter);
      node.children[q] = child;
    }
    return child;
  }

  private insert(node: QuadNode, idx: number, depth: number): void {
    const bx = this.bodiesX[idx];
    const by = this.bodiesY[idx];
    const bm = this.bodiesMass[idx];

    if (node.mass === 0 && !node.isInternal) {
      // Empty leaf -> store single body
      node.bodyIndex = idx;
      node.mass = bm;
      node.comX = bx;
      node.comY = by;
      return;
    }

    // Update aggregate center of mass
    const totalMass = node.mass + bm;
    node.comX = (node.comX * node.mass + bx * bm) / totalMass;
    node.comY = (node.comY * node.mass + by * bm) / totalMass;
    node.mass = totalMass;

    if (depth >= MAX_DEPTH) {
      // Max depth guard: aggregate mass into this leaf to prevent stack overflow
      node.bodyIndex = -1;
      return;
    }

    if (!node.isInternal) {
      // Convert leaf into internal node and push existing body down
      const prevIdx = node.bodyIndex;
      node.bodyIndex = -1;
      node.isInternal = true;
      if (prevIdx >= 0) {
        const pq = this.quadrantOf(node, this.bodiesX[prevIdx], this.bodiesY[prevIdx]);
        this.insert(this.getOrCreateChild(node, pq), prevIdx, depth + 1);
      }
    }

    const q = this.quadrantOf(node, bx, by);
    this.insert(this.getOrCreateChild(node, q), idx, depth + 1);
  }

  /**
   * Compute gravitational acceleration (ax, ay) on body `idx` using Barnes-Hut criterion s / d < theta.
   */
  public computeForce(
    idx: number,
    G: number,
    theta: number,
    softeningSq: number,
    out: { ax: number; ay: number },
  ): void {
    out.ax = 0;
    out.ay = 0;
    if (!this.root) return;

    const px = this.bodiesX[idx];
    const py = this.bodiesY[idx];
    const thetaSq = theta * theta;

    this.accumulateForce(this.root, idx, px, py, G, thetaSq, softeningSq, out);
  }

  private accumulateForce(
    node: QuadNode,
    idx: number,
    px: number,
    py: number,
    G: number,
    thetaSq: number,
    softeningSq: number,
    out: { ax: number; ay: number },
  ): void {
    if (node.mass === 0) return;
    if (!node.isInternal && node.bodyIndex === idx) return;

    const dx = node.comX - px;
    const dy = node.comY - py;
    const distSq = dx * dx + dy * dy;

    const width = node.half * 2;
    if (!node.isInternal || width * width < thetaSq * distSq) {
      const invDist = 1 / Math.sqrt(distSq + softeningSq);
      const invDist3 = invDist * invDist * invDist;
      const factor = G * node.mass * invDist3;
      out.ax += dx * factor;
      out.ay += dy * factor;
      return;
    }

    for (let q = 0; q < 4; q++) {
      const child = node.children[q];
      if (child) {
        this.accumulateForce(child, idx, px, py, G, thetaSq, softeningSq, out);
      }
    }
  }

  /**
   * Iterate over all quadtree cells (for visual debug rendering).
   */
  public forEachNode(cb: (node: QuadNode, depth: number) => void, maxDepth = 9): void {
    if (!this.root) return;
    const walk = (node: QuadNode, depth: number): void => {
      cb(node, depth);
      if (depth >= maxDepth || !node.isInternal) return;
      for (let q = 0; q < 4; q++) {
        const c = node.children[q];
        if (c) walk(c, depth + 1);
      }
    };
    walk(this.root, 0);
  }
}
