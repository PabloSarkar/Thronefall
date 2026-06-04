// Authoritative game simulation for Nightward. Runs on the host (or locally
// in single-player). Clients render snapshots produced by snapshot().

import {
  BUILDINGS, ENEMIES, HERO, HERO_CLASSES, INTRO_TIME, KEEP, KEEP_BASE, MAX_NIGHT,
  WORLD_H, WORLD_W, buildPlots, nightReward, nightScale, spawnPoints, waveForNight, HERO_COLORS,
} from "./content";
import type {
  Building, BuildingKind, Enemy, GameEvent, GameSnapshot, Hero, HeroClass, Keep, Phase,
  PlayerInput, Plot, Portal, Projectile, Soldier,
} from "./types";

interface SpawnTask { kind: Enemy["kind"]; at: number; point: { x: number; y: number }; }
interface FriendlyTarget { id: number; x: number; y: number; kind: string; }

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
const angDiff = (a: number, b: number) => { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

export class GameEngine {
  phase: Phase = "day";
  night = 1;
  endless = false;
  gold = 140;
  score = 0;
  totalKills = 0;
  time = 0;
  intro = 0;
  keep: Keep;
  plots: Plot[];
  heroes: Hero[] = [];
  enemies: Enemy[] = [];
  soldiers: Soldier[] = [];
  projectiles: Projectile[] = [];
  portals: Portal[] = [];
  events: GameEvent[] = [];
  private classOf = new Map<string, HeroClass>();
  private nextId = 1;
  private spawnQueue: SpawnTask[] = [];
  private spawnedAll = false;
  private inputs = new Map<string, PlayerInput>();
  private keepCd = 0;
  private rng: () => number;

  constructor(seed = 12345) {
    let s = seed >>> 0;
    this.rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
    this.plots = buildPlots();
    this.keep = { x: KEEP.x, y: KEEP.y, hp: KEEP_BASE.hp, maxHp: KEEP_BASE.hp, level: 1, flash: 0 };
  }

  private id() { return this.nextId++; }

  // --- Player / hero management ------------------------------------------
  addPlayer(playerId: string, name: string, colorIdx: number, cls: HeroClass = "knight") {
    if (this.heroes.find((h) => h.playerId === playerId)) return;
    this.classOf.set(playerId, cls);
    const def = HERO_CLASSES[cls];
    const spread = this.heroes.length * 36;
    const h: Hero = {
      id: this.id(), playerId, name, cls, color: colorIdx % HERO_COLORS.length,
      x: KEEP.x + spread - 18, y: KEEP.y + 100, vx: 0, vy: 0,
      hp: def.maxHp, maxHp: def.maxHp, facing: -Math.PI / 2,
      attackCd: 0, attackAnim: 0, abilityCd: 0, abilityMax: def.abilityCd,
      dashTime: 0, downed: false, reviveTimer: 0, kills: 0, hurt: 0,
    };
    this.heroes.push(h);
    this.inputs.set(playerId, { move: { x: 0, y: 0 }, aim: { x: h.x, y: h.y }, attack: false, ability: false });
  }

  removePlayer(playerId: string) {
    this.heroes = this.heroes.filter((h) => h.playerId !== playerId);
    this.inputs.delete(playerId);
  }

  setInput(playerId: string, input: PlayerInput) {
    this.inputs.set(playerId, input);
  }

  // --- Commands ----------------------------------------------------------
  build(playerId: string, plotId: number, kind: BuildingKind): boolean {
    if (this.phase !== "day") return false;
    const plot = this.plots.find((p) => p.id === plotId);
    if (!plot || plot.building) return false;
    const def = BUILDINGS[kind];
    if (def.plot !== plot.type) return false;
    if (this.gold < def.cost) return false;
    this.gold -= def.cost;
    const b: Building = {
      id: this.id(), kind, plotId, x: plot.x, y: plot.y, level: 1,
      hp: def.hp, maxHp: def.hp, cooldown: 0, turret: -Math.PI / 2, recoil: 0, soldierIds: [],
    };
    plot.building = b;
    this.events.push({ type: "build", x: plot.x, y: plot.y, k: kind });
    return true;
  }

  upgrade(playerId: string, plotId: number): boolean {
    if (this.phase !== "day") return false;
    const plot = this.plots.find((p) => p.id === plotId);
    if (!plot || !plot.building) return false;
    const b = plot.building;
    const def = BUILDINGS[b.kind];
    if (b.level >= def.maxLevel) return false;
    const cost = Math.round(def.cost * def.upgradeCostMul * b.level + def.cost * 0.5);
    if (this.gold < cost) return false;
    this.gold -= cost;
    b.level++;
    b.maxHp = Math.round(def.hp * (1 + (b.level - 1) * 0.5));
    b.hp = b.maxHp;
    this.events.push({ type: "levelup", x: b.x, y: b.y });
    return true;
  }

  sell(playerId: string, plotId: number): boolean {
    if (this.phase !== "day") return false;
    const plot = this.plots.find((p) => p.id === plotId);
    if (!plot || !plot.building) return false;
    const def = BUILDINGS[plot.building.kind];
    let spent = def.cost;
    for (let l = 1; l < plot.building.level; l++) spent += Math.round(def.cost * def.upgradeCostMul * l + def.cost * 0.5);
    this.gold += Math.round(spent * 0.6);
    this.soldiers = this.soldiers.filter((s) => s.ownerBuildingId !== plot.building!.id);
    plot.building = null;
    return true;
  }

  upgradeKeep(): boolean {
    if (this.phase !== "day") return false;
    const cost = 80 * this.keep.level;
    if (this.gold < cost) return false;
    this.gold -= cost;
    this.keep.level++;
    this.keep.maxHp += 350;
    this.keep.hp = this.keep.maxHp;
    this.events.push({ type: "levelup", x: this.keep.x, y: this.keep.y });
    return true;
  }

  beginNight(): boolean {
    if (this.phase !== "day") return false;
    this.phase = "night";
    this.time = 0;
    this.intro = INTRO_TIME;
    this.spawnedAll = false;
    this.spawnQueue = [];
    const pts = spawnPoints();
    const wave = waveForNight(this.night);
    const flat: Enemy["kind"][] = [];
    for (const w of wave) for (let i = 0; i < w.count; i++) flat.push(w.kind);
    for (let i = flat.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [flat[i], flat[j]] = [flat[j], flat[i]];
    }
    let t = INTRO_TIME + 0.2;
    const usedPts = new Set<number>();
    let pIdx = Math.floor(this.rng() * pts.length);
    for (const kind of flat) {
      const pi = pIdx % pts.length;
      const point = pts[pi];
      usedPts.add(pi);
      pIdx += 1 + Math.floor(this.rng() * 2);
      this.spawnQueue.push({ kind, at: t, point });
      t += kind === "boss" ? 1.2 : 0.35 + this.rng() * 0.4;
    }
    this.portals = [...usedPts].map((i) => ({ x: pts[i].x, y: pts[i].y, t: 0 }));
    for (const h of this.heroes) {
      h.hp = h.maxHp; h.downed = false; h.reviveTimer = 0;
      h.x = KEEP.x + (this.rng() - 0.5) * 80; h.y = KEEP.y + 80;
    }
    this.events.push({ type: "phase", k: "night" });
    return true;
  }

  private endNight(victory: boolean) {
    let income = nightReward(this.night);
    for (const p of this.plots) {
      if (p.building?.kind === "house") {
        const def = BUILDINGS.house;
        income += (def.income || 0) * (1 + (p.building.level - 1) * 0.6);
      }
    }
    this.gold += Math.round(income);
    this.score += this.night * 50;
    this.events.push({ type: "gold", v: Math.round(income), x: this.keep.x, y: this.keep.y });
    this.enemies = [];
    this.portals = [];
    this.projectiles = this.projectiles.filter((p) => p.fromHero);
    if (victory && this.night >= MAX_NIGHT && !this.endless) {
      this.phase = "victory";
      this.events.push({ type: "phase", k: "victory" });
      return;
    }
    this.night++;
    this.phase = "day";
    this.time = 0;
    this.keep.hp = Math.min(this.keep.maxHp, this.keep.hp + this.keep.maxHp * 0.12);
    for (const h of this.heroes) { h.hp = h.maxHp; h.downed = false; h.reviveTimer = 0; }
    this.events.push({ type: "phase", k: "day" });
  }

  continueEndless(): boolean {
    if (this.phase !== "victory") return false;
    this.endless = true;
    this.night++;
    this.phase = "day";
    this.time = 0;
    this.keep.hp = this.keep.maxHp;
    for (const h of this.heroes) { h.hp = h.maxHp; h.downed = false; h.reviveTimer = 0; }
    this.events.push({ type: "phase", k: "day" });
    return true;
  }

  // --- Main step ---------------------------------------------------------
  step(dt: number) {
    if (this.keep.flash > 0) this.keep.flash -= dt;
    if (this.phase === "victory" || this.phase === "defeat") {
      this.updateHeroes(dt);
      this.updateProjectiles(dt);
      return;
    }
    this.time += dt;

    if (this.phase === "night") {
      if (this.intro > 0) this.intro = Math.max(0, this.intro - dt);
      for (const p of this.portals) p.t += dt;
      let remaining = false;
      for (const task of this.spawnQueue) {
        if (task.at >= 0 && this.time >= task.at) {
          this.spawnEnemy(task.kind, task.point.x, task.point.y);
          task.at = -1;
        }
        if (task.at >= 0) remaining = true;
      }
      this.spawnedAll = !remaining;
      this.updateEnemies(dt);
      this.updateTowers(dt);
      this.updateSoldiers(dt);
      this.updateKeep(dt);
    }

    this.updateHeroes(dt);
    this.updateProjectiles(dt);

    if (this.keep.hp <= 0) {
      this.keep.hp = 0;
      this.phase = "defeat";
      this.events.push({ type: "phase", k: "defeat" });
      return;
    }
    if (this.phase === "night" && this.spawnedAll && this.enemies.length === 0) {
      this.endNight(true);
    }
  }

  private spawnEnemy(kind: Enemy["kind"], x: number, y: number) {
    const def = ENEMIES[kind];
    const sc = nightScale(this.night);
    const e: Enemy = {
      id: this.id(), kind, x, y, vx: 0, vy: 0,
      hp: def.hp * sc.hp, maxHp: def.hp * sc.hp, speed: def.speed,
      slow: 0, slowTimer: 0, attackCd: 0, attackAnim: 0, targetId: -1,
      reward: def.reward, flash: 0, spawnT: 0, walk: this.rng() * 6.28,
    };
    this.enemies.push(e);
    this.events.push({ type: "spawn", x, y, k: kind });
  }

  // --- Enemy AI ----------------------------------------------------------
  private updateEnemies(dt: number) {
    const sc = nightScale(this.night);
    for (const e of this.enemies) {
      const def = ENEMIES[e.kind];
      if (e.flash > 0) e.flash -= dt;
      if (e.attackAnim > 0) e.attackAnim -= dt * 3;
      if (e.spawnT < 1) e.spawnT = Math.min(1, e.spawnT + dt / 0.35);
      if (e.slowTimer > 0) { e.slowTimer -= dt; if (e.slowTimer <= 0) e.slow = 0; }
      const speed = e.speed * (1 - e.slow) * (0.4 + 0.6 * e.spawnT);

      const target = this.nearestFriendlyTarget(e.x, e.y, def.range + def.radius + 6);
      if (target) {
        e.targetId = target.id;
        e.vx = target.x - e.x; e.vy = target.y - e.y;
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = 1 / def.attackRate;
          e.attackAnim = 1;
          const dmg = def.damage * sc.damage;
          if (def.range > 60) {
            this.spawnEnemyProjectile(e, target.x, target.y, dmg);
          } else {
            this.damageFriendly(target, dmg);
            this.events.push({ type: "hit", x: target.x, y: target.y, v: dmg });
          }
        }
        if (def.range <= 60) {
          const d = dist(e.x, e.y, target.x, target.y);
          if (d > def.radius + 8) {
            e.x += ((target.x - e.x) / d) * speed * dt * 0.5;
            e.y += ((target.y - e.y) / d) * speed * dt * 0.5;
            e.walk += speed * dt * 0.03;
          }
        }
      } else {
        e.targetId = -1;
        const d = dist(e.x, e.y, this.keep.x, this.keep.y) || 1;
        let dx = (this.keep.x - e.x) / d;
        let dy = (this.keep.y - e.y) / d;
        let sx = 0, sy = 0;
        for (const o of this.enemies) {
          if (o === e) continue;
          const od = dist(e.x, e.y, o.x, o.y);
          if (od > 0 && od < def.radius + ENEMIES[o.kind].radius + 4) {
            sx += (e.x - o.x) / od; sy += (e.y - o.y) / od;
          }
        }
        dx += sx * 0.4; dy += sy * 0.4;
        const dl = Math.hypot(dx, dy) || 1;
        e.vx = dx / dl; e.vy = dy / dl;
        e.x += (dx / dl) * speed * dt;
        e.y += (dy / dl) * speed * dt;
        e.walk += speed * dt * 0.03;
      }
    }
  }

  private nearestFriendlyTarget(x: number, y: number, range: number): FriendlyTarget | null {
    let best: FriendlyTarget | null = null;
    let bestD = range;
    const consider = (id: number, tx: number, ty: number, r: number, kind: string) => {
      const d = dist(x, y, tx, ty) - r;
      if (d < bestD) { bestD = d; best = { id, x: tx, y: ty, kind }; }
    };
    consider(-1, this.keep.x, this.keep.y, 52, "keep");
    for (const p of this.plots) if (p.building) consider(p.building.id, p.building.x, p.building.y, 22, "building");
    for (const h of this.heroes) if (!h.downed) consider(h.id, h.x, h.y, HERO.radius, "hero");
    for (const s of this.soldiers) consider(s.id, s.x, s.y, 11, "soldier");
    return best;
  }

  private damageFriendly(target: { id: number; kind: string }, dmg: number) {
    if (target.kind === "keep") {
      this.keep.hp -= dmg;
      this.keep.flash = 0.25;
      this.events.push({ type: "keepHit", x: this.keep.x, y: this.keep.y, v: dmg });
      return;
    }
    if (target.kind === "hero") {
      const h = this.heroes.find((x) => x.id === target.id);
      if (h && !h.downed) {
        h.hp -= dmg; h.hurt = 0.25;
        if (h.hp <= 0) { h.hp = 0; h.downed = true; h.reviveTimer = HERO.reviveTime; this.events.push({ type: "death", x: h.x, y: h.y, k: "hero" }); }
      }
      return;
    }
    if (target.kind === "soldier") {
      const s = this.soldiers.find((x) => x.id === target.id);
      if (s) { s.hp -= dmg; if (s.hp <= 0) this.killSoldier(s); }
      return;
    }
    for (const p of this.plots) {
      if (p.building && p.building.id === target.id) {
        p.building.hp -= dmg;
        if (p.building.hp <= 0) {
          this.events.push({ type: "explosion", x: p.building.x, y: p.building.y, r: 40 });
          this.soldiers = this.soldiers.filter((s) => s.ownerBuildingId !== p.building!.id);
          p.building = null;
        }
        return;
      }
    }
  }

  private killSoldier(s: Soldier) {
    this.soldiers = this.soldiers.filter((x) => x.id !== s.id);
    this.events.push({ type: "death", x: s.x, y: s.y, k: "soldier" });
  }

  private spawnEnemyProjectile(e: Enemy, tx: number, ty: number, dmg: number) {
    const d = dist(e.x, e.y, tx, ty) || 1;
    const speed = 360;
    this.projectiles.push({
      id: this.id(), x: e.x, y: e.y, tx, ty,
      vx: ((tx - e.x) / d) * speed, vy: ((ty - e.y) / d) * speed, speed,
      damage: dmg, splash: 0, slow: 0, pierce: 0, fromHero: false, hostile: true,
      kind: "enemy", life: 3, color: 0,
    });
  }

  // --- Towers ------------------------------------------------------------
  private updateTowers(dt: number) {
    for (const p of this.plots) {
      const b = p.building;
      if (!b) continue;
      if (b.recoil > 0) b.recoil = Math.max(0, b.recoil - dt * 4);
      const def = BUILDINGS[b.kind];
      if (b.kind === "barracks") { this.updateBarracks(b, dt); continue; }
      if (!def.damage || !def.fireRate || !def.range) continue;
      const lvl = b.level;
      const range = def.range * (1 + (lvl - 1) * 0.08);
      const target = this.nearestEnemy(b.x, b.y, range);
      if (target) b.turret = Math.atan2(target.y - b.y, target.x - b.x);
      b.cooldown -= dt;
      if (b.cooldown > 0 || !target) continue;
      b.cooldown = 1 / (def.fireRate * (1 + (lvl - 1) * 0.25));
      b.recoil = 1;
      const damage = def.damage * (1 + (lvl - 1) * 0.6);
      const speed = def.projSpeed || 600;
      const tt = dist(b.x, b.y, target.x, target.y) / speed;
      const tx = target.x + target.vx * target.speed * tt;
      const ty = target.y + target.vy * target.speed * tt;
      const d = dist(b.x, b.y, tx, ty) || 1;
      this.events.push({ type: "shoot", x: b.x, y: b.y - 14, a: b.turret, k: b.kind });
      this.projectiles.push({
        id: this.id(), x: b.x, y: b.y - 14, tx, ty,
        vx: ((tx - b.x) / d) * speed, vy: ((ty - b.y) / d) * speed, speed,
        damage, splash: def.splash || 0, slow: def.slow || 0, pierce: 0,
        fromHero: false, hostile: false,
        kind: b.kind === "cannon" ? "cannon" : b.kind === "frost" ? "frost" : "arrow",
        life: 2.5, color: 0,
      });
    }
  }

  private updateBarracks(b: Building, dt: number) {
    const max = 2 + b.level;
    const mine = this.soldiers.filter((s) => s.ownerBuildingId === b.id);
    b.cooldown -= dt;
    if (mine.length < max && b.cooldown <= 0) {
      b.cooldown = 4;
      const a = this.rng() * Math.PI * 2;
      this.soldiers.push({
        id: this.id(), ownerBuildingId: b.id,
        x: b.x + Math.cos(a) * 20, y: b.y + Math.sin(a) * 20, vx: 0, vy: 0,
        hp: 60 + b.level * 20, maxHp: 60 + b.level * 20, targetId: -1, attackCd: 0,
      });
    }
  }

  private updateSoldiers(dt: number) {
    for (const s of this.soldiers) {
      const owner = this.buildingById(s.ownerBuildingId);
      const home = owner ? owner : this.keep;
      const target = this.nearestEnemy(s.x, s.y, 220);
      if (target) {
        const d = dist(s.x, s.y, target.x, target.y) || 1;
        s.vx = (target.x - s.x) / d; s.vy = (target.y - s.y) / d;
        if (d > 26) {
          s.x += s.vx * 90 * dt;
          s.y += s.vy * 90 * dt;
        } else {
          s.attackCd -= dt;
          if (s.attackCd <= 0) { s.attackCd = 0.8; this.damageEnemy(target, 16); }
        }
      } else {
        const d = dist(s.x, s.y, home.x, home.y);
        if (d > 50) { s.vx = (home.x - s.x) / d; s.vy = (home.y - s.y) / d; s.x += s.vx * 70 * dt; s.y += s.vy * 70 * dt; }
        else { s.vx = 0; s.vy = 0; }
      }
    }
  }

  private updateKeep(dt: number) {
    this.keepCd -= dt;
    if (this.keepCd > 0) return;
    const range = KEEP_BASE.range * (1 + (this.keep.level - 1) * 0.1);
    const target = this.nearestEnemy(this.keep.x, this.keep.y, range);
    if (!target) return;
    this.keepCd = 1 / KEEP_BASE.fireRate;
    const speed = KEEP_BASE.projSpeed;
    const d = dist(this.keep.x, this.keep.y, target.x, target.y) || 1;
    this.events.push({ type: "shoot", x: this.keep.x, y: this.keep.y - 30, a: Math.atan2(target.y - this.keep.y, target.x - this.keep.x), k: "keep" });
    this.projectiles.push({
      id: this.id(), x: this.keep.x, y: this.keep.y - 30, tx: target.x, ty: target.y,
      vx: ((target.x - this.keep.x) / d) * speed, vy: ((target.y - this.keep.y) / d) * speed,
      speed, damage: KEEP_BASE.damage * (1 + (this.keep.level - 1) * 0.4), splash: 0, slow: 0, pierce: 0,
      fromHero: false, hostile: false, kind: "arrow", life: 2, color: 0,
    });
  }

  private buildingById(id: number): Building | null {
    for (const p of this.plots) if (p.building?.id === id) return p.building;
    return null;
  }

  private nearestEnemy(x: number, y: number, range: number): Enemy | null {
    let best: Enemy | null = null;
    let bestD = range;
    for (const e of this.enemies) {
      const d = dist(x, y, e.x, e.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  private damageEnemy(e: Enemy, dmg: number, byHeroId?: number, crit = false) {
    e.hp -= dmg;
    e.flash = 0.12;
    this.events.push({ type: "hit", x: e.x, y: e.y - ENEMIES[e.kind].radius, v: Math.round(dmg), crit });
    if (e.hp <= 0) {
      this.gold += e.reward;
      this.score += e.reward + 5;
      this.totalKills++;
      this.events.push({ type: "death", x: e.x, y: e.y, k: e.kind, v: e.reward });
      if (byHeroId != null) { const h = this.heroes.find((x) => x.id === byHeroId); if (h) h.kills++; }
      this.enemies = this.enemies.filter((x) => x.id !== e.id);
    }
  }

  // --- Heroes ------------------------------------------------------------
  private updateHeroes(dt: number) {
    for (const h of this.heroes) {
      const def = HERO_CLASSES[h.cls];
      const input = this.inputs.get(h.playerId);
      if (h.hurt > 0) h.hurt -= dt;
      if (h.attackAnim > 0) h.attackAnim -= dt * 4;
      if (h.downed) {
        h.reviveTimer -= dt;
        for (const a of this.heroes) {
          if (a !== h && !a.downed && dist(a.x, a.y, h.x, h.y) < 60) h.reviveTimer -= dt * 2;
        }
        if (h.reviveTimer <= 0) { h.downed = false; h.hp = h.maxHp * 0.5; }
        continue;
      }
      h.attackCd -= dt;
      h.abilityCd -= dt;
      if (h.dashTime > 0) h.dashTime -= dt;

      if (input) {
        const mlen = Math.hypot(input.move.x, input.move.y);
        if (mlen > 0.05) {
          const nx = input.move.x / mlen, ny = input.move.y / mlen;
          const sp = h.dashTime > 0 ? HERO.dashSpeed : def.speed;
          h.x += nx * sp * dt;
          h.y += ny * sp * dt;
          h.facing = Math.atan2(ny, nx);
          h.vx = nx * sp; h.vy = ny * sp;
        } else { h.vx = 0; h.vy = 0; }

        if (input.ability && h.abilityCd <= 0 && this.phase === "night") {
          this.activateAbility(h, input);
        }
        // dash/whirlwind contact damage
        if (h.dashTime > 0 && h.cls === "knight") {
          for (const e of [...this.enemies]) {
            if (dist(h.x, h.y, e.x, e.y) < ENEMIES[e.kind].radius + HERO.radius + 8) {
              this.damageEnemy(e, def.damage * 0.5, h.id);
            }
          }
        }
      }
      h.x = Math.max(20, Math.min(WORLD_W - 20, h.x));
      h.y = Math.max(20, Math.min(WORLD_H - 20, h.y));

      // auto-attack
      if (h.attackCd <= 0 && this.phase === "night") {
        const target = this.nearestEnemy(h.x, h.y, def.range);
        if (target) {
          h.attackCd = 1 / def.fireRate;
          h.attackAnim = 1;
          h.facing = Math.atan2(target.y - h.y, target.x - h.x);
          this.heroAttack(h, def, target);
        }
      }
    }
  }

  private heroAttack(h: Hero, def: typeof HERO_CLASSES[HeroClass], target: Enemy) {
    if (def.attack === "melee") {
      // cleave: hit all enemies within range in a frontal arc
      this.events.push({ type: "slash", x: h.x, y: h.y, a: h.facing, r: def.range, k: h.cls });
      for (const e of [...this.enemies]) {
        const d = dist(h.x, h.y, e.x, e.y);
        if (d <= def.range + ENEMIES[e.kind].radius) {
          const a = Math.atan2(e.y - h.y, e.x - h.x);
          if (Math.abs(angDiff(a, h.facing)) < 1.1) this.damageEnemy(e, def.damage, h.id);
        }
      }
    } else {
      this.fireHeroBolt(h, def, target.x, target.y);
    }
  }

  private fireHeroBolt(h: Hero, def: typeof HERO_CLASSES[HeroClass], tx: number, ty: number) {
    const d = dist(h.x, h.y, tx, ty) || 1;
    const speed = def.projSpeed;
    const isMage = def.attack === "bolt";
    this.events.push({ type: "shoot", x: h.x, y: h.y, a: Math.atan2(ty - h.y, tx - h.x), k: h.cls });
    this.projectiles.push({
      id: this.id(), x: h.x, y: h.y, tx, ty,
      vx: ((tx - h.x) / d) * speed, vy: ((ty - h.y) / d) * speed, speed,
      damage: def.damage, splash: isMage ? 48 : 0, slow: isMage ? 0.3 : 0,
      pierce: def.attack === "arrow" ? 2 : 0,
      fromHero: true, hostile: false, kind: isMage ? "magebolt" : "heroshot",
      life: 1.6, color: h.color,
    });
  }

  private activateAbility(h: Hero, input: PlayerInput) {
    const def = HERO_CLASSES[h.cls];
    h.abilityCd = def.abilityCd;
    let ax = input.move.x, ay = input.move.y;
    const al = Math.hypot(ax, ay);
    if (al < 0.05) { ax = Math.cos(h.facing); ay = Math.sin(h.facing); } else { ax /= al; ay /= al; }

    if (h.cls === "knight") {
      h.dashTime = 0.3;
      this.events.push({ type: "nova", x: h.x, y: h.y, r: 95, k: "knight" });
      for (const e of [...this.enemies]) {
        if (dist(h.x, h.y, e.x, e.y) < 95 + ENEMIES[e.kind].radius) this.damageEnemy(e, def.damage * 1.3, h.id, true);
      }
    } else if (h.cls === "ranger") {
      h.dashTime = HERO.dashTime;
      // 5-arrow fan toward aim/facing
      const base = Math.atan2(ay, ax);
      for (let i = -2; i <= 2; i++) {
        const a = base + i * 0.18;
        const tx = h.x + Math.cos(a) * 400, ty = h.y + Math.sin(a) * 400;
        this.fireHeroBolt(h, def, tx, ty);
      }
      this.events.push({ type: "ability", x: h.x, y: h.y, k: "ranger" });
    } else {
      // mage: blink then frost nova at destination
      h.x = Math.max(20, Math.min(WORLD_W - 20, h.x + ax * 150));
      h.y = Math.max(20, Math.min(WORLD_H - 20, h.y + ay * 150));
      this.events.push({ type: "nova", x: h.x, y: h.y, r: 130, k: "mage" });
      for (const e of [...this.enemies]) {
        if (dist(h.x, h.y, e.x, e.y) < 130 + ENEMIES[e.kind].radius) {
          this.damageEnemy(e, def.damage, h.id);
          e.slow = Math.max(e.slow, 0.7); e.slowTimer = 3;
        }
      }
    }
  }

  // --- Projectiles -------------------------------------------------------
  private updateProjectiles(dt: number) {
    const alive: Projectile[] = [];
    for (const p of this.projectiles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      let dead = false;
      if (p.hostile) {
        const t = this.nearestFriendlyTarget(p.x, p.y, 14);
        if (t) { this.damageFriendly(t, p.damage); this.events.push({ type: "hit", x: p.x, y: p.y }); dead = true; }
      } else {
        let closest: Enemy | null = null; let cd = 16;
        const hitSet: number[] = (p as unknown as { _hit?: number[] })._hit ?? ((p as unknown as { _hit?: number[] })._hit = []);
        for (const e of this.enemies) {
          if (hitSet.includes(e.id)) continue;
          const d = dist(p.x, p.y, e.x, e.y);
          if (d < cd + ENEMIES[e.kind].radius - 6) { cd = d; closest = e; }
        }
        if (closest) {
          if (p.splash > 0) {
            this.events.push({ type: "explosion", x: p.x, y: p.y, r: p.splash });
            for (const e of [...this.enemies]) {
              if (dist(p.x, p.y, e.x, e.y) < p.splash + ENEMIES[e.kind].radius) {
                this.damageEnemy(e, p.damage);
                if (p.slow > 0) { e.slow = Math.max(e.slow, p.slow); e.slowTimer = 1.8; }
              }
            }
            dead = true;
          } else {
            this.damageEnemy(closest, p.damage, p.fromHero ? undefined : undefined);
            if (p.slow > 0) { closest.slow = Math.max(closest.slow, p.slow); closest.slowTimer = 1.8; }
            if (p.pierce > 0) { p.pierce--; hitSet.push(closest.id); }
            else dead = true;
          }
        }
      }
      if (!dead && p.life > 0 && p.x > -60 && p.x < WORLD_W + 60 && p.y > -60 && p.y < WORLD_H + 60) {
        alive.push(p);
      }
    }
    this.projectiles = alive;
  }

  // --- Snapshot ----------------------------------------------------------
  snapshot(): GameSnapshot {
    const waveRemaining = this.spawnQueue.filter((t) => t.at >= 0).length + this.enemies.length;
    const snap: GameSnapshot = {
      phase: this.phase, night: this.night, maxNight: MAX_NIGHT, endless: this.endless,
      gold: Math.floor(this.gold), score: Math.floor(this.score),
      time: this.time, intro: this.intro, waveRemaining, totalKills: this.totalKills,
      keep: { ...this.keep },
      heroes: this.heroes.map((h) => ({ ...h })),
      enemies: this.enemies.map((e) => ({ ...e })),
      soldiers: this.soldiers.map((s) => ({ ...s })),
      projectiles: this.projectiles.map((p) => ({ ...p })),
      portals: this.portals.map((p) => ({ ...p })),
      plots: this.plots.map((p) => ({ id: p.id, x: p.x, y: p.y, type: p.type, building: p.building ? { ...p.building } : null })),
      events: this.events,
      worldW: WORLD_W, worldH: WORLD_H,
    };
    this.events = [];
    return snap;
  }
}
