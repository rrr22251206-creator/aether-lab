/**
 * Zero-allocation 2D Spatial Hash Grid using intrusive flat Int32Array linked lists.
 *
 * Ideal for Particle Life / Boids / SPH where thousands of particles query neighbors
 * within a fixed interaction radius every frame without triggering garbage collection.
 */
export class SpatialHashGrid {
  public cols = 1;
  public rows = 1;
  public cellSize = 64;
  public width = 64;
  public height = 64;

  private head: Int32Array = new Int32Array(1);
  private next: Int32Array = new Int32Array(0);

  public configure(width: number, height: number, cellSize: number, capacity: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.cellSize = Math.max(4, cellSize);
    this.cols = Math.max(1, Math.ceil(this.width / this.cellSize));
    this.rows = Math.max(1, Math.ceil(this.height / this.cellSize));

    const totalCells = this.cols * this.rows;
    if (this.head.length < totalCells) {
      this.head = new Int32Array(totalCells);
    }
    if (this.next.length < capacity) {
      this.next = new Int32Array(capacity);
    }
  }

  public clear(): void {
    this.head.fill(-1, 0, this.cols * this.rows);
  }

  public insert(index: number, x: number, y: number): void {
    let cx = Math.floor(x / this.cellSize);
    let cy = Math.floor(y / this.cellSize);
    if (cx < 0) cx = 0;
    else if (cx >= this.cols) cx = this.cols - 1;
    if (cy < 0) cy = 0;
    else if (cy >= this.rows) cy = this.rows - 1;

    const cell = cy * this.cols + cx;
    this.next[index] = this.head[cell];
    this.head[cell] = index;
  }

  /**
   * Visit every particle index in the 3x3 (or radius-covered) neighborhood around (x, y).
   * Supports toroidal wrapping when `wrap` is true.
   */
  public queryNeighbors(
    x: number,
    y: number,
    radius: number,
    wrap: boolean,
    visitor: (neighborIndex: number) => void,
  ): void {
    const span = Math.ceil(radius / this.cellSize);
    const baseCx = Math.floor(x / this.cellSize);
    const baseCy = Math.floor(y / this.cellSize);

    const cols = this.cols;
    const rows = this.rows;

    if (wrap) {
      const rSpanX = Math.min(span, Math.floor((cols - 1) / 2));
      const rSpanY = Math.min(span, Math.floor((rows - 1) / 2));
      // When grid is very small (<= 2 cells), visit all cells once
      if (cols <= 2 * rSpanX + 1 && rows <= 2 * rSpanY + 1) {
        for (let cell = 0; cell < cols * rows; cell++) {
          let idx = this.head[cell];
          while (idx !== -1) {
            visitor(idx);
            idx = this.next[idx];
          }
        }
        return;
      }

      for (let dy = -rSpanY; dy <= rSpanY; dy++) {
        let cy = (baseCy + dy) % rows;
        if (cy < 0) cy += rows;
        const rowOffset = cy * cols;
        for (let dx = -rSpanX; dx <= rSpanX; dx++) {
          let cx = (baseCx + dx) % cols;
          if (cx < 0) cx += cols;
          let idx = this.head[rowOffset + cx];
          while (idx !== -1) {
            visitor(idx);
            idx = this.next[idx];
          }
        }
      }
      return;
    }

    const minCx = Math.max(0, baseCx - span);
    const maxCx = Math.min(cols - 1, baseCx + span);
    const minCy = Math.max(0, baseCy - span);
    const maxCy = Math.min(rows - 1, baseCy + span);

    for (let cy = minCy; cy <= maxCy; cy++) {
      const rowOffset = cy * cols;
      for (let cx = minCx; cx <= maxCx; cx++) {
        let idx = this.head[rowOffset + cx];
        while (idx !== -1) {
          visitor(idx);
          idx = this.next[idx];
        }
      }
    }
  }
}
