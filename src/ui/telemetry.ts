/**
 * Lightweight real-time telemetry chart plotting frame-time (ms) sparkline.
 */
export class TelemetrySparkline {
  private readonly samples = new Float32Array(60);
  private cursor = 0;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly width: number;
  private readonly height: number;

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d');
    this.width = canvas.width;
    this.height = canvas.height;
  }

  public push(stepMs: number, accent: string): void {
    this.samples[this.cursor] = stepMs;
    this.cursor = (this.cursor + 1) % this.samples.length;
    this.draw(accent);
  }

  private draw(accent: string): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    const n = this.samples.length;

    ctx.clearRect(0, 0, w, h);

    // 16.6ms (60fps) reference line
    const maxMs = 20;
    const refY = h - (16.6 / maxMs) * (h - 4) - 2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(0, refY);
    ctx.lineTo(w, refY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Sparkline curve
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const idx = (this.cursor + i) % n;
      const val = Math.min(maxMs, this.samples[idx]);
      const x = (i / (n - 1)) * w;
      const y = h - (val / maxMs) * (h - 4) - 2;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Subtle gradient fill under line
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, `${accent}3d`);
    grad.addColorStop(1, `${accent}00`);
    ctx.fillStyle = grad;
    ctx.fill();
  }
}
