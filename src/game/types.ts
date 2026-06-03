// Core shared types for the Nightward simulation.

export type Vec = { x: number; y: number };

export type Phase = "lobby" | "day" | "night" | "victory" | "defeat";

export type BuildingKind =
  | "archer"
  | "cannon"
  | "frost"
  | "barracks"
  | "house"
  | "wall";

export type EnemyKind = "grunt" | "runner" | "brute" | "archer" | "boss";

export interface Plot {
  id: number;
  x: number;
  y: number;
  /** "tower" plots take combat/economy buildings, "wall" plots take walls. */
  type: "tower" | "wall";
  building: Building | null;
}

export interface Building {
  id: number;
  kind: BuildingKind;
  plotId: number;
  x: number;
  y: number;
  level: number;
  hp: number;
  maxHp: number;
  cooldown: number; // attack cooldown remaining (s)
  // barracks soldier bookkeeping
  soldierIds?: number[];
}

export interface Hero {
  id: number;
  playerId: string;
  name: string;
  color: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  facing: number; // radians
  attackCd: number;
  abilityCd: number;
  dashTime: number; // >0 while dashing
  downed: boolean;
  reviveTimer: number;
  kills: number;
}

export interface Soldier {
  id: number;
  ownerBuildingId: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  targetId: number;
  attackCd: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  speed: number;
  slow: number; // 0..1 slow factor remaining
  slowTimer: number;
  attackCd: number;
  targetId: number; // building/keep/hero id it is attacking, -1 = none
  reward: number;
  flash: number; // hit flash timer
}

export interface Projectile {
  id: number;
  x: number;
  y: number;
  tx: number; // target point
  ty: number;
  vx: number;
  vy: number;
  speed: number;
  damage: number;
  splash: number; // aoe radius, 0 = single
  slow: number; // applied slow on hit
  fromHero: boolean;
  hostile: boolean; // true = enemy projectile that hurts the player side
  kind: "arrow" | "cannon" | "frost" | "heroshot" | "enemy";
  life: number;
  color: number;
}

export interface Keep {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  level: number;
}

export interface PlayerInput {
  move: Vec; // normalized-ish movement vector
  aim: Vec; // world aim point
  attack: boolean;
  ability: boolean;
}

export interface GameSnapshot {
  phase: Phase;
  night: number;
  maxNight: number;
  gold: number;
  time: number; // phase timer
  waveRemaining: number; // enemies left to kill/spawn
  keep: Keep;
  heroes: Hero[];
  enemies: Enemy[];
  soldiers: Soldier[];
  projectiles: Projectile[];
  plots: { id: number; x: number; y: number; type: "tower" | "wall"; building: Building | null }[];
  events: GameEvent[]; // transient one-shot events for client fx/audio
  worldW: number;
  worldH: number;
}

export interface GameEvent {
  type: "hit" | "explosion" | "build" | "death" | "keepHit" | "phase" | "ability" | "gold" | "levelup";
  x?: number;
  y?: number;
  v?: number; // value (damage, gold...)
  k?: string; // kind
}
