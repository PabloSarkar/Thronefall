// Balance data, map layout, and content definitions for Nightward.
import type { BuildingKind, EnemyKind, Plot } from "./types";

export const WORLD_W = 1600;
export const WORLD_H = 1000;
export const KEEP = { x: WORLD_W / 2, y: WORLD_H / 2 };
export const MAX_NIGHT = 10;

export const HERO_COLORS = ["#4fd1ff", "#ffd54f", "#ff7e9d", "#9d7bff"];

export interface BuildingDef {
  kind: BuildingKind;
  name: string;
  desc: string;
  cost: number;
  hp: number;
  range?: number;
  damage?: number;
  fireRate?: number; // shots per second
  splash?: number;
  slow?: number;
  projSpeed?: number;
  income?: number; // gold per night (house)
  icon: string;
  plot: "tower" | "wall";
  // per-level multipliers applied as (1 + (level-1)*step)
  upgradeCostMul: number; // cost to upgrade = cost * upgradeCostMul * level
  maxLevel: number;
}

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  archer: {
    kind: "archer", name: "Archer Tower", desc: "Fast single-target arrows. Reliable all-rounder.",
    cost: 50, hp: 120, range: 230, damage: 14, fireRate: 1.8, projSpeed: 620,
    icon: "🏹", plot: "tower", upgradeCostMul: 0.9, maxLevel: 3,
  },
  cannon: {
    kind: "cannon", name: "Cannon", desc: "Slow, heavy splash damage. Wrecks crowds.",
    cost: 90, hp: 160, range: 250, damage: 40, fireRate: 0.55, splash: 70, projSpeed: 420,
    icon: "💣", plot: "tower", upgradeCostMul: 1.0, maxLevel: 3,
  },
  frost: {
    kind: "frost", name: "Frost Spire", desc: "Chilling bolts that slow foes to a crawl.",
    cost: 75, hp: 110, range: 210, damage: 7, fireRate: 1.2, slow: 0.55, projSpeed: 540,
    icon: "❄️", plot: "tower", upgradeCostMul: 0.9, maxLevel: 3,
  },
  barracks: {
    kind: "barracks", name: "Barracks", desc: "Rallies soldiers that intercept the horde.",
    cost: 110, hp: 200, range: 180, icon: "⚔️", plot: "tower", upgradeCostMul: 1.0, maxLevel: 3,
  },
  house: {
    kind: "house", name: "Homestead", desc: "Settlers pay tribute. +gold each night you survive.",
    cost: 60, hp: 90, income: 22, icon: "🏠", plot: "tower", upgradeCostMul: 0.8, maxLevel: 3,
  },
  wall: {
    kind: "wall", name: "Rampart", desc: "Sturdy barricade. Funnels and stalls the enemy.",
    cost: 25, hp: 320, icon: "🧱", plot: "wall", upgradeCostMul: 0.7, maxLevel: 3,
  },
};

export const BUILD_ORDER: BuildingKind[] = ["archer", "cannon", "frost", "barracks", "house", "wall"];

export interface EnemyDef {
  kind: EnemyKind;
  hp: number;
  speed: number;
  damage: number;
  attackRate: number; // attacks per second
  reward: number;
  radius: number;
  range: number; // attack range
  color: string;
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  grunt: { kind: "grunt", hp: 38, speed: 52, damage: 8, attackRate: 1, reward: 4, radius: 13, range: 26, color: "#e0563b" },
  runner: { kind: "runner", hp: 20, speed: 104, damage: 5, attackRate: 1.4, reward: 5, radius: 10, range: 24, color: "#f2a93b" },
  brute: { kind: "brute", hp: 160, speed: 34, damage: 26, attackRate: 0.6, reward: 12, radius: 20, range: 32, color: "#8a3bd1" },
  archer: { kind: "archer", hp: 34, speed: 46, damage: 10, attackRate: 0.8, reward: 8, radius: 12, range: 200, color: "#d13b7a" },
  boss: { kind: "boss", hp: 1400, speed: 28, damage: 70, attackRate: 0.6, reward: 120, radius: 36, range: 46, color: "#ff2d55" },
};

// Hero stats
export const HERO = {
  maxHp: 120,
  speed: 240,
  radius: 14,
  range: 150,
  damage: 16,
  fireRate: 2.6,
  projSpeed: 720,
  dashSpeed: 720,
  dashTime: 0.18,
  dashCd: 3.0,
  reviveTime: 8,
};

export const KEEP_BASE = { hp: 1000, range: 200, damage: 18, fireRate: 1.2, projSpeed: 600 };

// --- Wave generation ------------------------------------------------------
export interface WaveEntry { kind: EnemyKind; count: number; }

export function waveForNight(night: number): WaveEntry[] {
  const n = night;
  const out: WaveEntry[] = [];
  const grunts = 6 + Math.floor(n * 2.4);
  out.push({ kind: "grunt", count: grunts });
  if (n >= 2) out.push({ kind: "runner", count: 3 + Math.floor(n * 1.5) });
  if (n >= 3) out.push({ kind: "brute", count: Math.floor((n - 1) * 0.9) });
  if (n >= 4) out.push({ kind: "archer", count: 2 + Math.floor(n * 0.8) });
  if (n % 5 === 0) out.push({ kind: "boss", count: Math.floor(n / 5) });
  return out;
}

// Per-night enemy stat scaling so late nights stay threatening.
export function nightScale(night: number) {
  return {
    hp: 1 + (night - 1) * 0.16,
    damage: 1 + (night - 1) * 0.11,
  };
}

export function nightReward(night: number) {
  return 70 + night * 18;
}

// --- Map: plots laid out around the keep ---------------------------------
export function buildPlots(): Plot[] {
  const plots: Plot[] = [];
  let id = 0;
  const cx = KEEP.x;
  const cy = KEEP.y;

  // Inner ring of tower plots (8)
  const innerR = 150;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    plots.push({ id: id++, x: cx + Math.cos(a) * innerR, y: cy + Math.sin(a) * innerR, type: "tower", building: null });
  }
  // Wall ring (12) at mid radius — funnels enemies
  const wallR = 250;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    plots.push({ id: id++, x: cx + Math.cos(a) * wallR, y: cy + Math.sin(a) * wallR, type: "wall", building: null });
  }
  // Outer ring of tower plots (10)
  const outerR = 360;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 10;
    plots.push({ id: id++, x: cx + Math.cos(a) * outerR, y: cy + Math.sin(a) * outerR, type: "tower", building: null });
  }
  // A few far-flung economy-friendly plots
  const farR = 470;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    plots.push({ id: id++, x: cx + Math.cos(a) * farR, y: cy + Math.sin(a) * farR, type: "tower", building: null });
  }
  return plots;
}

// Enemy spawn points around the map edge.
export function spawnPoints(): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const margin = 40;
  const cols = [margin, WORLD_W - margin];
  const rows = [margin, WORLD_H - margin];
  // corners + edge midpoints
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const r = Math.max(WORLD_W, WORLD_H);
    let x = KEEP.x + Math.cos(a) * r;
    let y = KEEP.y + Math.sin(a) * r;
    x = Math.max(margin, Math.min(WORLD_W - margin, x));
    y = Math.max(margin, Math.min(WORLD_H - margin, y));
    pts.push({ x, y });
  }
  void cols; void rows;
  return pts;
}
