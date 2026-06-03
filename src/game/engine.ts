// Authoritative game simulation for Nightward. Runs on the host (or locally
// in single-player). Clients render snapshots produced by snapshot().

import {
  BUILDINGS, ENEMIES, HERO, KEEP, KEEP_BASE, MAX_NIGHT, WORLD_H, WORLD_W,
  buildPlots, nightReward, nightScale, spawnPoints, waveForNight, HERO_COLORS,
} from "./content";
import type {
  Building, BuildingKind, Enemy, GameEvent, GameSnapshot, Hero, Keep, Phase,
  PlayerInput, Plot, Projectile, Soldier,
} from "./types";

interface SpawnTask { kind: Enemy["kind"]; at: number; point: { x: number; y: number }; }
interface FriendlyTarget { id: number; x: number; y: number; kind: string; }

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

export class GameEngine {
  phase: Phase = "day";
  night = 1;
  gold = 140;
  time = 0;
  keep: Keep;
  plots: Plot[];
  heroes: Hero[] = [];
  enemies: Enemy[] = [];
  soldiers: Soldier[] = [];
  projectiles: Projectile[] = [];
  events: GameEvent[] = [];
  private nextId = 1;
  private spawnQueue: SpawnTask[] = [];
  private spawnedAll = false;
  private inputs = new Map<string, PlayerInput>();
  private rng: () => number;

  constructor(seed = 12345) {
    let s = seed >>> 0;
    this.rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
    this.plots = buildPlots();
    this.keep = { x: KEEP.x, y: KEEP.y, hp: KEEP_BASE.hp, maxHp: KEEP_BASE.hp, level: 1 };
  }

  private id() { return this.nextId++; }

  // --- Player / hero management ------------------------------------------
  addPlayer(playerId: string, name: string, colorIdx: number) {
    if (this.heroes.find((h) => h.playerId === playerId)) return;
    const spread = this.heroes.length * 36;
    const h: Hero = {
      id: this.id(), playerId, name, color: colorIdx % HERO_COLORS.length,
      x: KEEP.x + spread - 18, y: KEEP.y + 90, vx: 0, vy: 0,
      hp: HERO.maxHp, maxHp: HERO.maxHp, facing: -Math.PI / 2,
      attackCd: 0, abilityCd: 0, dashTime: 0, downed: false, reviveTimer: 0, kills: 0,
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

  // --- Commands (discrete actions from any player) -----------------------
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
      hp: def.hp, maxHp: def.hp, cooldown: 0, soldierIds: [],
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
    this.spawnedAll = false;
    this.spawnQueue = [];
    const pts = spawnPoints();
    const wave = waveForNight(this.night);
    let t = 0.5;
    // interleave spawns across points and time
    const flat: Enemy["kind"][] = [];
    for (const w of wave) for (let i = 0; i < w.count; i++) flat.push(w.kind);
    // shuffle-ish for variety
    for (let i = flat.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [flat[i], flat[j]] = [flat[j], flat[i]];
    }
    let pIdx = Math.floor(this.rng() * pts.length);
    for (const kind of flat) {
      const point = pts[pIdx % pts.length];
      pIdx += 1 + Math.floor(this.rng() * 2);
      this.spawnQueue.push({ kind, at: t, point });
      t += kind === "boss" ? 1.2 : 0.35 + this.rng() * 0.4;
    }
    // revive all heroes for the night
    for (const h of this.heroes) {
      h.hp = h.maxHp; h.downed = false; h.reviveTimer = 0;
      h.x = KEEP.x + (this.rng() - 0.5) * 80; h.y = KEEP.y + 70;
    }
    this.events.push({ type: "phase", k: "night" });
    return true;
  }

  private endNight(victory: boolean) {
    // award gold: base + houses
    let income = nightReward(this.night);
    for (const p of this.plots) {
      if (p.building?.kind === "house") {
        const def = BUILDINGS.house;
        income += (def.income || 0) * (1 + (p.building.level - 1) * 0.6);
      }
    }
    this.gold += Math.round(income);
    this.events.push({ type: "gold", v: Math.round(income), x: this.keep.x, y: this.keep.y });
    this.enemies = [];
    this.projectiles = this.projectiles.filter((p) => p.fromHero);
    if (victory && this.night >= MAX_NIGHT) {
      this.phase = "victory";
      this.events.push({ type: "phase", k: "victory" });
      return;
    }
    this.night++;
    this.phase = "day";
    this.time = 0;
    // heal keep slightly and revive heroes
    this.keep.hp = Math.min(this.keep.maxHp, this.keep.hp + this.keep.maxHp * 0.12);
    for (const h of this.heroes) { h.hp = h.maxHp; h.downed = false; h.reviveTimer = 0; }
    this.events.push({ type: "phase", k: "day" });
  }

  // --- Main step ---------------------------------------------------------
  step(dt: number) {
    if (this.phase === "victory" || this.phase === "defeat") {
      this.updateHeroes(dt); // let heroes mill about
      return;
    }
    this.time += dt;

    if (this.phase === "night") {
      // spawn from queue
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

    // win/lose checks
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
      slow: 0, slowTimer: 0, attackCd: 0, targetId: -1,
      reward: def.reward, flash: 0,
    };
    this.enemies.push(e);
  }

  // --- Enemy AI ----------------------------------------------------------
  private updateEnemies(dt: number) {
    const sc = nightScale(this.night);
    for (const e of this.enemies) {
      const def = ENEMIES[e.kind];
      if (e.flash > 0) e.flash -= dt;
      if (e.slowTimer > 0) { e.slowTimer -= dt; if (e.slowTimer <= 0) e.slow = 0; }
      const speed = e.speed * (1 - e.slow);

      // find nearest attackable target within range
      const target = this.nearestFriendlyTarget(e.x, e.y, def.range + def.radius + 6);
      if (target) {
        // attack
        e.targetId = target.id;
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = 1 / def.attackRate;
          const dmg = def.damage * sc.damage;
          if (def.range > 60) {
            // ranged: fire a projectile
            this.spawnEnemyProjectile(e, target.x, target.y, dmg);
          } else {
            this.damageFriendly(target, dmg);
            this.events.push({ type: "hit", x: target.x, y: target.y, v: dmg });
          }
        }
        // slight drift toward target to stay in contact for melee
        if (def.range <= 60) {
          const d = dist(e.x, e.y, target.x, target.y);
          if (d > def.radius + 8) {
            e.x += ((target.x - e.x) / d) * speed * dt * 0.5;
            e.y += ((target.y - e.y) / d) * speed * dt * 0.5;
          }
        }
      } else {
        // advance toward keep
        e.targetId = -1;
        const d = dist(e.x, e.y, this.keep.x, this.keep.y) || 1;
        let dx = (this.keep.x - e.x) / d;
        let dy = (this.keep.y - e.y) / d;
        // separation from nearby enemies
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
        e.x += (dx / dl) * speed * dt;
        e.y += (dy / dl) * speed * dt;
      }
    }
  }

  /** Returns the closest player-side target (building/keep/hero/soldier) within range. */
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
      this.events.push({ type: "keepHit", x: this.keep.x, y: this.keep.y, v: dmg });
      return;
    }
    if (target.kind === "hero") {
      const h = this.heroes.find((x) => x.id === target.id);
      if (h && !h.downed) {
        h.hp -= dmg;
        if (h.hp <= 0) { h.hp = 0; h.downed = true; h.reviveTimer = HERO.reviveTime; this.events.push({ type: "death", x: h.x, y: h.y, k: "hero" }); }
      }
      return;
    }
    if (target.kind === "soldier") {
      const s = this.soldiers.find((x) => x.id === target.id);
      if (s) { s.hp -= dmg; if (s.hp <= 0) this.killSoldier(s); }
      return;
    }
    // building
    for (const p of this.plots) {
      if (p.building && p.building.id === target.id) {
        p.building.hp -= dmg;
        if (p.building.hp <= 0) {
          this.events.push({ type: "explosion", x: p.building.x, y: p.building.y });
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
      damage: dmg, splash: 0, slow: 0, fromHero: false, hostile: true,
      kind: "enemy", life: 3, color: 0,
    });
  }

  // --- Towers ------------------------------------------------------------
  private updateTowers(dt: number) {
    for (const p of this.plots) {
      const b = p.building;
      if (!b) continue;
      const def = BUILDINGS[b.kind];
      if (b.kind === "barracks") { this.updateBarracks(b, dt); continue; }
      if (!def.damage || !def.fireRate || !def.range) continue;
      b.cooldown -= dt;
      if (b.cooldown > 0) continue;
      const lvl = b.level;
      const range = def.range * (1 + (lvl - 1) * 0.08);
      const target = this.nearestEnemy(b.x, b.y, range);
      if (!target) continue;
      b.cooldown = 1 / (def.fireRate * (1 + (lvl - 1) * 0.25));
      const damage = def.damage * (1 + (lvl - 1) * 0.6);
      const speed = def.projSpeed || 600;
      // simple lead targeting
      const tt = dist(b.x, b.y, target.x, target.y) / speed;
      const tx = target.x + target.vx * tt;
      const ty = target.y + target.vy * tt;
      const d = dist(b.x, b.y, tx, ty) || 1;
      this.projectiles.push({
        id: this.id(), x: b.x, y: b.y - 10, tx, ty,
        vx: ((tx - b.x) / d) * speed, vy: ((ty - b.y) / d) * speed, speed,
        damage, splash: def.splash || 0, slow: def.slow || 0,
        fromHero: false, hostile: false,
        kind: b.kind === "cannon" ? "cannon" : b.kind === "frost" ? "frost" : "arrow",
        life: 2.5, color: 0,
      });
    }
  }

  private updateBarracks(b: Building, dt: number) {
    const def = BUILDINGS.barracks;
    const max = 2 + b.level;
    let mine = this.soldiers.filter((s) => s.ownerBuildingId === b.id);
    b.cooldown -= dt;
    if (mine.length < max && b.cooldown <= 0) {
      b.cooldown = 4;
      const a = Math.random() * Math.PI * 2;
      this.soldiers.push({
        id: this.id(), ownerBuildingId: b.id,
        x: b.x + Math.cos(a) * 20, y: b.y + Math.sin(a) * 20,
        hp: 60 + b.level * 20, maxHp: 60 + b.level * 20, targetId: -1, attackCd: 0,
      });
    }
    void def;
  }

  private updateSoldiers(dt: number) {
    for (const s of this.soldiers) {
      const owner = this.buildingById(s.ownerBuildingId);
      const home = owner ? owner : this.keep;
      const target = this.nearestEnemy(s.x, s.y, 220);
      if (target && dist(s.x, s.y, target.x, target.y) > 220) {
        // too far, return home
      }
      if (target) {
        const d = dist(s.x, s.y, target.x, target.y) || 1;
        if (d > 26) {
          s.x += ((target.x - s.x) / d) * 90 * dt;
          s.y += ((target.y - s.y) / d) * 90 * dt;
        } else {
          s.attackCd -= dt;
          if (s.attackCd <= 0) {
            s.attackCd = 0.8;
            this.damageEnemy(target, 16);
          }
        }
      } else {
        // wander back toward home
        const d = dist(s.x, s.y, home.x, home.y);
        if (d > 50) { s.x += ((home.x - s.x) / d) * 70 * dt; s.y += ((home.y - s.y) / d) * 70 * dt; }
      }
    }
  }

  private updateKeep(dt: number) {
    // keep auto-fires at nearest enemy
    const k = this.keep as Keep & { _cd?: number };
    k._cd = (k._cd ?? 0) - dt;
    if (k._cd > 0) return;
    const range = KEEP_BASE.range * (1 + (this.keep.level - 1) * 0.1);
    const target = this.nearestEnemy(this.keep.x, this.keep.y, range);
    if (!target) return;
    k._cd = 1 / KEEP_BASE.fireRate;
    const speed = KEEP_BASE.projSpeed;
    const d = dist(this.keep.x, this.keep.y, target.x, target.y) || 1;
    this.projectiles.push({
      id: this.id(), x: this.keep.x, y: this.keep.y - 30, tx: target.x, ty: target.y,
      vx: ((target.x - this.keep.x) / d) * speed, vy: ((target.y - this.keep.y) / d) * speed,
      speed, damage: KEEP_BASE.damage * (1 + (this.keep.level - 1) * 0.4), splash: 0, slow: 0,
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

  private damageEnemy(e: Enemy, dmg: number, byHeroId?: number) {
    e.hp -= dmg;
    e.flash = 0.12;
    if (e.hp <= 0) {
      this.gold += e.reward;
      this.events.push({ type: "death", x: e.x, y: e.y, k: e.kind, v: e.reward });
      if (byHeroId != null) { const h = this.heroes.find((x) => x.id === byHeroId); if (h) h.kills++; }
      this.enemies = this.enemies.filter((x) => x.id !== e.id);
    }
  }

  // --- Heroes ------------------------------------------------------------
  private updateHeroes(dt: number) {
    for (const h of this.heroes) {
      const input = this.inputs.get(h.playerId);
      if (h.downed) {
        h.reviveTimer -= dt;
        // ally revive: any standing hero nearby speeds it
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
          const sp = h.dashTime > 0 ? HERO.dashSpeed : HERO.speed;
          h.x += nx * sp * dt;
          h.y += ny * sp * dt;
          h.facing = Math.atan2(ny, nx);
          h.vx = nx * sp; h.vy = ny * sp;
        } else { h.vx = 0; h.vy = 0; }
        // ability: dash
        if (input.ability && h.abilityCd <= 0) {
          h.abilityCd = HERO.dashCd;
          h.dashTime = HERO.dashTime;
          this.events.push({ type: "ability", x: h.x, y: h.y, k: "dash" });
        }
        // dash damages enemies passed through
        if (h.dashTime > 0) {
          for (const e of [...this.enemies]) {
            if (dist(h.x, h.y, e.x, e.y) < ENEMIES[e.kind].radius + HERO.radius + 6) {
              this.damageEnemy(e, HERO.damage * 1.2, h.id);
            }
          }
        }
      }
      // clamp to world
      h.x = Math.max(20, Math.min(WORLD_W - 20, h.x));
      h.y = Math.max(20, Math.min(WORLD_H - 20, h.y));

      // auto-attack nearest enemy in range
      if (h.attackCd <= 0) {
        const target = this.nearestEnemy(h.x, h.y, HERO.range);
        if (target) {
          h.attackCd = 1 / HERO.fireRate;
          h.facing = Math.atan2(target.y - h.y, target.x - h.x);
          const d = dist(h.x, h.y, target.x, target.y) || 1;
          this.projectiles.push({
            id: this.id(), x: h.x, y: h.y, tx: target.x, ty: target.y,
            vx: ((target.x - h.x) / d) * HERO.projSpeed, vy: ((target.y - h.y) / d) * HERO.projSpeed,
            speed: HERO.projSpeed, damage: HERO.damage, splash: 0, slow: 0,
            fromHero: true, hostile: false, kind: "heroshot", life: 1.5, color: h.color,
          });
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
      let hit = false;
      if (p.hostile) {
        // hits keep / buildings / heroes / soldiers near impact
        const t = this.nearestFriendlyTarget(p.x, p.y, 14);
        if (t) {
          this.damageFriendly(t, p.damage);
          this.events.push({ type: "hit", x: p.x, y: p.y });
          hit = true;
        }
      } else {
        // friendly: hits enemies
        let closest: Enemy | null = null; let cd = 16;
        for (const e of this.enemies) {
          const d = dist(p.x, p.y, e.x, e.y);
          if (d < cd + ENEMIES[e.kind].radius - 6) { cd = d; closest = e; }
        }
        if (closest) {
          if (p.splash > 0) {
            this.events.push({ type: "explosion", x: p.x, y: p.y, v: p.splash });
            for (const e of [...this.enemies]) {
              if (dist(p.x, p.y, e.x, e.y) < p.splash + ENEMIES[e.kind].radius) {
                this.damageEnemy(e, p.damage);
              }
            }
          } else {
            this.damageEnemy(closest, p.damage, p.fromHero ? this.heroAt(p) : undefined);
            this.events.push({ type: "hit", x: p.x, y: p.y });
          }
          if (p.slow > 0 && this.enemies.find((e) => e.id === closest!.id)) {
            closest.slow = Math.max(closest.slow, p.slow);
            closest.slowTimer = 1.8;
          }
          hit = true;
        }
      }
      if (!hit && p.life > 0 && p.x > -50 && p.x < WORLD_W + 50 && p.y > -50 && p.y < WORLD_H + 50) {
        alive.push(p);
      }
    }
    this.projectiles = alive;
  }

  private heroAt(_p: Projectile): number | undefined { return undefined; }

  // --- Snapshot for networking / rendering -------------------------------
  snapshot(): GameSnapshot {
    const waveRemaining = this.spawnQueue.filter((t) => t.at >= 0).length + this.enemies.length;
    const snap: GameSnapshot = {
      phase: this.phase, night: this.night, maxNight: MAX_NIGHT, gold: Math.floor(this.gold),
      time: this.time, waveRemaining,
      keep: { ...this.keep },
      heroes: this.heroes.map((h) => ({ ...h })),
      enemies: this.enemies.map((e) => ({ ...e })),
      soldiers: this.soldiers.map((s) => ({ ...s })),
      projectiles: this.projectiles.map((p) => ({ ...p })),
      plots: this.plots.map((p) => ({ id: p.id, x: p.x, y: p.y, type: p.type, building: p.building ? { ...p.building } : null })),
      events: this.events,
      worldW: WORLD_W, worldH: WORLD_H,
    };
    this.events = [];
    return snap;
  }
}
