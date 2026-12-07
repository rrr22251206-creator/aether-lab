export type SimulationMode = 'fluid' | 'gravity' | 'life' | 'wave';

export type PaletteId = 'plasma' | 'abyss' | 'solar' | 'obsidian';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface Palette {
  id: PaletteId;
  name: string;
  accent: string;
  background: string;
  stops: RGB[];
  speciesColors: string[];
}

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  format?: (value: number) => string;
}

export interface PresetSpec {
  id: string;
  name: string;
  description: string;
}

export interface ToolSpec {
  id: string;
  label: string;
}

export interface PointerState {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  downX: number;
  downY: number;
  isDown: boolean;
  button: number; // 0 left, 2 right
}

export interface SimulationStats {
  countLabel: string;
  count: number;
  energy: number; // normalized 0..1 for optional ambient synth
}

export interface SimulationEngine {
  readonly mode: SimulationMode;
  readonly badge: string;
  readonly hint: string;
  readonly presets: PresetSpec[];
  readonly tools: ToolSpec[];

  resize(width: number, height: number): void;
  getParams(): ParamSpec[];
  setParam(key: string, value: number): void;
  setPalette(palette: Palette): void;
  setTool(toolId: string): void;
  getTool(): string;
  applyPreset(presetId: string): void;
  clear(): void;
  reset(): void;

  onPointerDown(pointer: PointerState): void;
  onPointerMove(pointer: PointerState): void;
  onPointerUp(pointer: PointerState): void;

  step(dt: number): void;
  render(ctx: CanvasRenderingContext2D, width: number, height: number, showDebug: boolean): void;
  getStats(): SimulationStats;
}
