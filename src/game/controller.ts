// Game controller: bridges the authoritative engine, networking, and the React
// render loop. Works in three modes:
//   - "solo":   local engine, no networking.
//   - "host":   local engine + broadcasts snapshots, applies remote inputs/cmds.
//   - "client": no engine; renders received snapshots, predicts own hero, sends input.

import { GameEngine } from "./engine";
import { NetClient } from "./net";
import type { GameSnapshot, GameEvent, PlayerInput, BuildingKind, HeroClass } from "./types";
import { HERO_CLASSES } from "./content";

export type Mode = "solo" | "host" | "client";
export interface MemberInfo { id: string; name: string; color: number; cls?: HeroClass; }

const EMPTY_SNAP: GameSnapshot = {
  phase: "day", night: 1, maxNight: 10, endless: false, gold: 0, score: 0, time: 0, intro: 0,
  waveRemaining: 0, totalKills: 0,
  keep: { x: 800, y: 500, hp: 1000, maxHp: 1000, level: 1, flash: 0 },
  heroes: [], enemies: [], soldiers: [], projectiles: [], portals: [], plots: [], events: [],
  worldW: 1600, worldH: 1000,
};

export class GameController {
  mode: Mode;
  engine: GameEngine | null = null;
  net: NetClient | null = null;
  localPlayerId: string;
  private snap: GameSnapshot = EMPTY_SNAP;
  private pendingEvents: GameEvent[] = [];
  private input: PlayerInput = { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, attack: false, ability: false };
  private broadcastAcc = 0;
  private netEvents: GameEvent[] = [];
  private inputAcc = 0;

  constructor(mode: Mode, opts: { net?: NetClient; localPlayerId: string; seed?: number; members?: MemberInfo[] }) {
    this.mode = mode;
    this.net = opts.net || null;
    this.localPlayerId = opts.localPlayerId;

    if (mode === "solo" || mode === "host") {
      this.engine = new GameEngine(opts.seed ?? 12345);
      const me = opts.members?.find((m) => m.id === this.localPlayerId);
      this.engine.addPlayer(this.localPlayerId, me?.name || "You", me?.color ?? 0, me?.cls || "knight");
      if (mode === "host" && opts.members) {
        for (const m of opts.members) if (m.id !== this.localPlayerId) this.engine.addPlayer(m.id, m.name, m.color, m.cls || "knight");
      }
      this.snap = this.engine.snapshot();
    }

    if (this.net) {
      const prev = (this.net as any).h;
      (this.net as any).h = {
        ...prev,
        onMsg: (from: string, data: any) => { this.onNetMsg(from, data); prev.onMsg?.(from, data); },
        onPeerJoin: (m: any) => { if (this.engine && this.mode === "host") this.engine.addPlayer(m.id, m.name, m.color, m.cls || "knight"); prev.onPeerJoin?.(m); },
        onPeerLeave: (id: string) => { if (this.engine && this.mode === "host") this.engine.removePlayer(id); prev.onPeerLeave?.(id); },
      };
    }
  }

  private onNetMsg(from: string, data: any) {
    if (!data) return;
    if (this.mode === "host" && this.engine) {
      if (data.k === "input") this.engine.setInput(from, data.input);
      else if (data.k === "cmd") this.applyCmd(from, data);
    } else if (this.mode === "client") {
      if (data.k === "state") {
        this.snap = data.s;
        this.pendingEvents.push(...(data.s.events || []));
      }
    }
  }

  private applyCmd(playerId: string, data: any) {
    const e = this.engine!;
    switch (data.cmd) {
      case "build": e.build(playerId, data.plotId, data.kind); break;
      case "upgrade": e.upgrade(playerId, data.plotId); break;
      case "sell": e.sell(playerId, data.plotId); break;
      case "keep": e.upgradeKeep(); break;
      case "begin": e.beginNight(); break;
      case "endless": e.continueEndless(); break;
    }
  }

  // ---- public API for React --------------------------------------------
  setLocalInput(input: PlayerInput) { this.input = input; }

  command(cmd: string, args: { plotId?: number; kind?: BuildingKind } = {}) {
    if (this.mode === "client") {
      this.net?.send({ k: "cmd", cmd, ...args });
    } else if (this.engine) {
      this.applyCmd(this.localPlayerId, { cmd, plotId: args.plotId, kind: args.kind });
    }
  }

  getSnapshot(): GameSnapshot { return this.snap; }
  get localHero() { return this.snap.heroes.find((x) => x.playerId === this.localPlayerId) || null; }
  get localHeroId(): number | null { const h = this.localHero; return h ? h.id : null; }

  takeEvents(): GameEvent[] {
    if (this.mode === "client") {
      const ev = this.pendingEvents; this.pendingEvents = []; return ev;
    }
    return this.snap.events || [];
  }

  update(dt: number) {
    if (this.engine) {
      this.engine.setInput(this.localPlayerId, this.input);
      this.engine.step(dt);
      this.snap = this.engine.snapshot();
      if (this.mode === "host") {
        this.netEvents.push(...this.snap.events);
        this.broadcastAcc += dt;
        if (this.broadcastAcc >= 0.05) {
          this.broadcastAcc = 0;
          this.net?.send({ k: "state", s: { ...this.snap, events: this.netEvents } });
          this.netEvents = [];
        }
      }
    } else if (this.mode === "client") {
      this.inputAcc += dt;
      if (this.inputAcc >= 0.04) {
        this.inputAcc = 0;
        this.net?.send({ k: "input", input: this.input });
      }
      const h = this.snap.heroes.find((x) => x.playerId === this.localPlayerId);
      if (h && !h.downed && this.snap.phase !== "victory" && this.snap.phase !== "defeat") {
        const m = this.input.move;
        const ml = Math.hypot(m.x, m.y);
        if (ml > 0.05) {
          const sp = HERO_CLASSES[h.cls]?.speed ?? 240;
          h.x = Math.max(20, Math.min(this.snap.worldW - 20, h.x + (m.x / ml) * sp * dt));
          h.y = Math.max(20, Math.min(this.snap.worldH - 20, h.y + (m.y / ml) * sp * dt));
          h.facing = Math.atan2(m.y, m.x);
        }
      }
    }
  }

  dispose() {}
}
