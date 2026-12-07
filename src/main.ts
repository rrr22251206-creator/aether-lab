import './styles/main.css';
import { AmbientSynth } from './audio/ambientSynth';
import { FluidEngine } from './engines/fluidEngine';
import { GravityEngine } from './engines/gravityEngine';
import { ParticleLifeEngine, SPECIES_COUNT } from './engines/particleLifeEngine';
import { WaveEngine } from './engines/waveEngine';
import type { Palette, PaletteId, PointerState, SimulationEngine, SimulationMode } from './types';
import { PALETTES, PALETTE_LIST } from './ui/palettes';
import { TelemetrySparkline } from './ui/telemetry';

class AetherLabApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly engines: Record<SimulationMode, SimulationEngine>;
  private readonly synth = new AmbientSynth();
  private readonly sparkline: TelemetrySparkline;

  private activeMode: SimulationMode = 'fluid';
  private activePalette: Palette = PALETTES.plasma;
  private activePresetByMode: Record<SimulationMode, string> = {
    fluid: 'vortex-jets',
    gravity: 'galaxy-collision',
    life: 'symbiosis',
    wave: 'double-slit',
  };

  private running = true;
  private showDebug = false;
  private hudHidden = false;
  private panelOpen = true;

  private width = window.innerWidth;
  private height = window.innerHeight;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);

  private pointer: PointerState = {
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    downX: 0,
    downY: 0,
    isDown: false,
    button: 0,
  };

  private lastFrameTime = performance.now();
  private fpsAccum = 0;
  private fpsFrames = 0;
  private stepMsEma = 0;
  private toastTimer = 0;

  // DOM References
  private readonly appRoot = document.getElementById('app')!;
  private readonly controlPanel = document.getElementById('control-panel')!;
  private readonly presetGrid = document.getElementById('preset-grid')!;
  private readonly paletteRow = document.getElementById('palette-row')!;
  private readonly toolToggle = document.getElementById('tool-toggle')!;
  private readonly slidersContainer = document.getElementById('sliders-container')!;
  private readonly matrixSection = document.getElementById('matrix-section')!;
  private readonly matrixGrid = document.getElementById('matrix-grid')!;
  private readonly engineBadge = document.getElementById('engine-badge')!;
  private readonly modeHint = document.getElementById('mode-hint')!;
  private readonly statFps = document.getElementById('stat-fps')!;
  private readonly statStep = document.getElementById('stat-step')!;
  private readonly statCountLabel = document.getElementById('stat-count-label')!;
  private readonly statCount = document.getElementById('stat-count')!;
  private readonly toastEl = document.getElementById('toast')!;
  private readonly btnPlay = document.getElementById('btn-play')!;
  private readonly btnDebug = document.getElementById('btn-debug')!;
  private readonly btnAudio = document.getElementById('btn-audio')!;
  private readonly btnPanelToggle = document.getElementById('btn-panel-toggle')!;

  constructor() {
    this.canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Failed to acquire 2D Canvas rendering context.');
    }
    this.ctx = ctx;
    this.sparkline = new TelemetrySparkline(
      document.getElementById('telemetry-sparkline') as HTMLCanvasElement,
    );

    this.engines = {
      fluid: new FluidEngine(),
      gravity: new GravityEngine(this.width, this.height),
      life: new ParticleLifeEngine(this.width, this.height),
      wave: new WaveEngine(),
    };

    this.setupCanvasSize();
    this.bindControls();
    this.bindPointerEvents();
    this.bindKeyboardShortcuts();

    this.applyPalette(this.activePalette.id);
    this.switchMode('fluid');

    requestAnimationFrame(this.loop);
  }

  private get engine(): SimulationEngine {
    return this.engines[this.activeMode];
  }

  private setupCanvasSize(): void {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    for (const eng of Object.values(this.engines)) {
      eng.resize(this.width, this.height);
    }
  }

  private bindControls(): void {
    window.addEventListener('resize', () => this.setupCanvasSize());

    // Mode tabs
    const modeButtons = document.querySelectorAll<HTMLButtonElement>('.mode-btn');
    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as SimulationMode;
        if (mode) this.switchMode(mode);
      });
    });

    // Quick action buttons
    this.btnPlay.addEventListener('click', () => this.toggleRunning());
    document.getElementById('btn-reset')?.addEventListener('click', () => {
      this.engine.reset();
      if (this.activeMode === 'life') this.renderMatrixEditor();
      this.showToast('场景已重置');
    });
    document.getElementById('btn-clear')?.addEventListener('click', () => {
      this.engine.clear();
      this.showToast('画布已清空');
    });
    this.btnDebug.addEventListener('click', () => this.toggleDebug());
    this.btnAudio.addEventListener('click', () => this.toggleAudio());
    document.getElementById('btn-snapshot')?.addEventListener('click', () => this.saveSnapshot());
    this.btnPanelToggle.addEventListener('click', () => this.togglePanel());

    document.getElementById('btn-randomize-matrix')?.addEventListener('click', () => {
      const life = this.engines.life as ParticleLifeEngine;
      life.randomizeMatrix();
      this.renderMatrixEditor();
      this.showToast('已生成全新物种作用法则');
    });

    // Build palette swatches once
    this.paletteRow.innerHTML = '';
    for (const pal of PALETTE_LIST) {
      const btn = document.createElement('button');
      btn.className = 'palette-btn';
      btn.dataset.palette = pal.id;
      const gradStops = pal.stops
        .slice(1)
        .map((c) => `rgb(${c.r},${c.g},${c.b})`)
        .join(', ');
      btn.innerHTML = `<span class="palette-swatch" style="background: linear-gradient(90deg, ${gradStops});"></span><span>${pal.name}</span>`;
      btn.addEventListener('click', () => this.applyPalette(pal.id));
      this.paletteRow.appendChild(btn);
    }
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      this.pointer = {
        x,
        y,
        prevX: x,
        prevY: y,
        downX: x,
        downY: y,
        isDown: true,
        button: e.button,
      };
      this.engine.onPointerDown(this.pointer);
      this.synth.triggerChime(x / this.width, y / this.height);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      this.pointer.prevX = this.pointer.x;
      this.pointer.prevY = this.pointer.y;
      this.pointer.x = x;
      this.pointer.y = y;
      this.engine.onPointerMove(this.pointer);

      if (this.pointer.isDown) {
        this.synth.triggerChime(x / this.width, y / this.height);
      }
    });

    const release = (e: PointerEvent) => {
      if (!this.pointer.isDown) return;
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
      this.pointer.isDown = false;
      this.engine.onPointerUp(this.pointer);
    };

    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
  }

  private bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      switch (e.key.toLowerCase()) {
        case ' ':
          e.preventDefault();
          this.toggleRunning();
          break;
        case '1':
          this.switchMode('fluid');
          break;
        case '2':
          this.switchMode('gravity');
          break;
        case '3':
          this.switchMode('life');
          break;
        case '4':
          this.switchMode('wave');
          break;
        case 'r':
          this.engine.reset();
          if (this.activeMode === 'life') this.renderMatrixEditor();
          this.showToast('场景已重置');
          break;
        case 'c':
          this.engine.clear();
          this.showToast('画布已清空');
          break;
        case 'd':
          this.toggleDebug();
          break;
        case 'm':
          this.toggleAudio();
          break;
        case 'h':
          this.hudHidden = !this.hudHidden;
          this.appRoot.classList.toggle('hud-hidden', this.hudHidden);
          this.showToast(this.hudHidden ? '已隐藏界面（按 H 恢复）' : '已显示控制界面');
          break;
        case 's':
          if (!e.ctrlKey && !e.metaKey) {
            this.saveSnapshot();
          }
          break;
      }
    });
  }

  private switchMode(mode: SimulationMode): void {
    this.activeMode = mode;

    // Update topbar tabs
    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
      const isActive = btn.dataset.mode === mode;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });

    const eng = this.engine;
    this.engineBadge.textContent = eng.badge;
    this.modeHint.textContent = eng.hint;

    this.renderPresets();
    this.renderTools();
    this.renderSliders();

    // Show 6x6 interaction matrix only in Particle Life mode
    const isLife = mode === 'life';
    this.matrixSection.classList.toggle('hidden', !isLife);
    if (isLife) {
      this.renderMatrixEditor();
    }

    // Clear canvas cleanly for fresh mode visuals
    this.ctx.fillStyle = this.activePalette.background;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  private applyPalette(id: PaletteId): void {
    this.activePalette = PALETTES[id];
    document.documentElement.style.setProperty('--accent', this.activePalette.accent);
    document.documentElement.style.setProperty(
      '--accent-soft',
      `${this.activePalette.accent}29`,
    );

    for (const eng of Object.values(this.engines)) {
      eng.setPalette(this.activePalette);
    }

    document.querySelectorAll<HTMLButtonElement>('.palette-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.palette === id);
    });

    if (this.activeMode === 'life') {
      this.renderMatrixEditor();
    }
  }

  private renderPresets(): void {
    const eng = this.engine;
    const currentPreset = this.activePresetByMode[this.activeMode];
    this.presetGrid.innerHTML = '';

    for (const preset of eng.presets) {
      const btn = document.createElement('button');
      btn.className = `preset-btn${preset.id === currentPreset ? ' active' : ''}`;
      btn.innerHTML = `<span class="preset-name">${preset.name}</span><span class="preset-desc">${preset.description}</span>`;
      btn.addEventListener('click', () => {
        this.activePresetByMode[this.activeMode] = preset.id;
        eng.applyPreset(preset.id);
        this.renderPresets();
        if (this.activeMode === 'life') this.renderMatrixEditor();
        this.showToast(`已切换预设：${preset.name}`);
      });
      this.presetGrid.appendChild(btn);
    }
  }

  private renderTools(): void {
    const eng = this.engine;
    const currentTool = eng.getTool();
    this.toolToggle.innerHTML = '';

    for (const tool of eng.tools) {
      const btn = document.createElement('button');
      btn.className = `tool-btn${tool.id === currentTool ? ' active' : ''}`;
      btn.textContent = tool.label;
      btn.addEventListener('click', () => {
        eng.setTool(tool.id);
        this.renderTools();
      });
      this.toolToggle.appendChild(btn);
    }
  }

  private renderSliders(): void {
    const eng = this.engine;
    this.slidersContainer.innerHTML = '';

    for (const param of eng.getParams()) {
      const row = document.createElement('div');
      row.className = 'slider-row';

      const formatVal = (v: number) =>
        param.format ? param.format(v) : `${v}${param.unit ?? ''}`;

      const meta = document.createElement('div');
      meta.className = 'slider-meta';

      const label = document.createElement('span');
      label.className = 'slider-label';
      label.textContent = param.label;

      const valueSpan = document.createElement('span');
      valueSpan.className = 'slider-value';
      valueSpan.textContent = formatVal(param.value);

      meta.append(label, valueSpan);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(param.min);
      input.max = String(param.max);
      input.step = String(param.step);
      input.value = String(param.value);
      input.setAttribute('aria-label', param.label);

      input.addEventListener('input', () => {
        const num = Number(input.value);
        eng.setParam(param.key, num);
        valueSpan.textContent = formatVal(num);
      });

      row.append(meta, input);
      this.slidersContainer.appendChild(row);
    }
  }

  private renderMatrixEditor(): void {
    const life = this.engines.life as ParticleLifeEngine;
    const colors = this.activePalette.speciesColors;
    this.matrixGrid.innerHTML = '';

    // Top-left empty corner
    this.matrixGrid.appendChild(document.createElement('div'));
    for (let j = 0; j < SPECIES_COUNT; j++) {
      const dot = document.createElement('div');
      dot.className = 'matrix-dot';
      dot.style.background = colors[j % colors.length];
      this.matrixGrid.appendChild(dot);
    }

    const steps = [-0.9, -0.5, 0, 0.5, 0.9];

    for (let i = 0; i < SPECIES_COUNT; i++) {
      const rowDot = document.createElement('div');
      rowDot.className = 'matrix-dot';
      rowDot.style.background = colors[i % colors.length];
      this.matrixGrid.appendChild(rowDot);

      for (let j = 0; j < SPECIES_COUNT; j++) {
        const val = life.getRule(i, j);
        const cell = document.createElement('button');
        cell.className = 'matrix-cell';
        this.styleMatrixCell(cell, val);

        cell.addEventListener('click', () => {
          const cur = life.getRule(i, j);
          const next = steps.find((s) => s > cur + 0.05) ?? steps[0];
          life.setRule(i, j, next);
          this.styleMatrixCell(cell, next);
        });
        this.matrixGrid.appendChild(cell);
      }
    }
  }

  private styleMatrixCell(cell: HTMLButtonElement, val: number): void {
    const rounded = Math.round(val * 10) / 10;
    cell.textContent = rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
    if (rounded > 0.05) {
      const alpha = 0.25 + Math.min(1, rounded) * 0.65;
      cell.style.background = `rgba(34, 211, 238, ${alpha.toFixed(2)})`;
    } else if (rounded < -0.05) {
      const alpha = 0.25 + Math.min(1, Math.abs(rounded)) * 0.65;
      cell.style.background = `rgba(244, 63, 94, ${alpha.toFixed(2)})`;
    } else {
      cell.style.background = 'rgba(148, 163, 184, 0.14)';
    }
  }

  private toggleRunning(): void {
    this.running = !this.running;
    this.btnPlay.innerHTML = this.running
      ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
      : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    this.btnPlay.classList.toggle('active', !this.running);
    this.showToast(this.running ? '模拟继续运行' : '模拟已暂停');
  }

  private toggleDebug(): void {
    this.showDebug = !this.showDebug;
    this.btnDebug.classList.toggle('active', this.showDebug);
    this.showToast(this.showDebug ? '已开启底层算法结构透视' : '已关闭算法结构透视');
  }

  private toggleAudio(): void {
    const enabled = this.synth.toggle();
    this.btnAudio.classList.toggle('active', enabled);
    this.btnAudio.innerHTML = enabled
      ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
      : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    this.showToast(enabled ? '已开启交互合成音' : '已静音');
  }

  private togglePanel(): void {
    this.panelOpen = !this.panelOpen;
    this.controlPanel.classList.toggle('collapsed', !this.panelOpen);
    this.btnPanelToggle.classList.toggle('active', this.panelOpen);
  }

  private saveSnapshot(): void {
    const link = document.createElement('a');
    link.download = `aetherlab-${this.activeMode}-${Date.now()}.png`;
    link.href = this.canvas.toDataURL('image/png');
    link.click();
    this.showToast('已导出高清 PNG 快照');
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 2100);
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    const eng = this.engine;
    const t0 = performance.now();
    if (this.running) {
      eng.step(dt);
    }
    const stepMs = performance.now() - t0;
    this.stepMsEma = this.stepMsEma === 0 ? stepMs : this.stepMsEma * 0.88 + stepMs * 0.12;

    eng.render(this.ctx, this.width, this.height, this.showDebug);

    const stats = eng.getStats();
    this.synth.updateEnergy(stats.energy);

    // Telemetry refresh (~6 times/sec for calm readable digits)
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.18) {
      const fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.statFps.textContent = String(fps);
      this.statStep.textContent = `${this.stepMsEma.toFixed(1)}ms`;
      this.statCountLabel.textContent = stats.countLabel;
      this.statCount.textContent = stats.count.toLocaleString();
      this.sparkline.push(this.stepMsEma, this.activePalette.accent);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    requestAnimationFrame(this.loop);
  };
}

new AetherLabApp();
