// Canvas renderer for Nightward. Fits the whole battlefield to the viewport
// and layers a modern look: day/night color grading, soft glow, particles,
// screen shake, animated water/grass, and clean vector buildings.

import { BUILDINGS, ENEMIES, HERO, HERO_COLORS } from "./content";
import type { GameSnapshot, GameEvent } from "./types";

interface Particle {
  x: number; y: number; vx: number; vy: number; life: number; max: number;
  size: number; color: string; glow: boolean; gravity: number; ring?: boolean;
}

export interface RenderOpts {
  hoveredPlotId: number | null;
  buildKind: string | null;
  localHeroId: number | null;
  mouse: { x: number; y: number } | null;
  showRanges: boolean;
}

const KIND_COLOR: Record<string, string> = {
  archer: "#7ef0a6", cannon: "#ffb14e", frost: "#7fd8ff", barracks: "#ff9bb3",
  house: "#ffe28a", wall: "#9aa6b8",
};

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  dpr = 1;
  scale = 1;
  ox = 0;
  oy = 0;
  worldW = 1600;
  worldH = 1000;
  particles: Particle[] = [];
  shake = 0;
  t = 0;
  // smooth day/night transition value 0=day 1=night
  nightAmt = 0;
  stars: { x: number; y: number; r: number; p: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    for (let i = 0; i < 90; i++) {
      this.stars.push({ x: Math.random(), y: Math.random() * 0.7, r: Math.random() * 1.6 + 0.4, p: Math.random() * Math.PI * 2 });
    }
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    const pad = 0.97;
    this.scale = Math.min((w / this.worldW), (h / this.worldH)) * pad;
    this.ox = (w - this.worldW * this.scale) / 2;
    this.oy = (h - this.worldH * this.scale) / 2;
  }

  screenToWorld(sx: number, sy: number) {
    return { x: (sx - this.ox) / this.scale, y: (sy - this.oy) / this.scale };
  }

  private wx(x: number) { return this.ox + x * this.scale; }
  private wy(y: number) { return this.oy + y * this.scale; }
  private ws(v: number) { return v * this.scale; }

  // ---- particles --------------------------------------------------------
  burst(x: number, y: number, color: string, count: number, speed: number, opts: Partial<Particle> = {}) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: 0.5 + Math.random() * 0.4, max: 0.9,
        size: opts.size ?? 2 + Math.random() * 3, color, glow: opts.glow ?? true,
        gravity: opts.gravity ?? 0, ring: false,
      });
    }
  }

  ring(x: number, y: number, color: string) {
    this.particles.push({ x, y, vx: 0, vy: 0, life: 0.35, max: 0.35, size: 6, color, glow: true, gravity: 0, ring: true });
  }

  consumeEvents(events: GameEvent[], onSfx: (n: string) => void) {
    for (const e of events) {
      switch (e.type) {
        case "hit": this.burst(e.x!, e.y!, "#fff2cc", 4, 90, { size: 2 }); onSfx("hit"); break;
        case "explosion":
          this.burst(e.x!, e.y!, "#ffb14e", 18, 200, { size: 4 });
          this.ring(e.x!, e.y!, "#ffd58a"); this.shake = Math.min(14, this.shake + 8); onSfx("cannon"); break;
        case "death":
          this.burst(e.x!, e.y!, e.k === "hero" ? "#4fd1ff" : "#ff6b6b", 12, 150, { size: 3 });
          onSfx("death"); break;
        case "build": this.ring(e.x!, e.y!, KIND_COLOR[e.k || "archer"] || "#fff"); this.burst(e.x!, e.y!, "#cfe8ff", 14, 120); onSfx("build"); break;
        case "levelup": this.ring(e.x!, e.y!, "#ffe28a"); this.burst(e.x!, e.y!, "#ffe28a", 20, 160, { gravity: -60 }); onSfx("levelup"); break;
        case "keepHit": this.burst(e.x!, e.y!, "#ff5a5a", 10, 130); this.shake = Math.min(18, this.shake + 6); onSfx("keepHit"); break;
        case "gold": this.burst(e.x!, e.y!, "#ffe28a", 24, 180, { gravity: -40 }); onSfx("gold"); break;
        case "ability": this.ring(e.x!, e.y!, "#9d7bff"); onSfx("dash"); break;
        case "phase":
          if (e.k === "night") onSfx("nightStart");
          if (e.k === "victory") onSfx("victory");
          if (e.k === "defeat") onSfx("defeat");
          break;
      }
    }
  }

  private updateParticles(dt: number) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= 0.96; p.vy *= 0.96;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 40);
  }

  // ---- main render ------------------------------------------------------
  render(snap: GameSnapshot, dt: number, opts: RenderOpts) {
    this.t += dt;
    this.worldW = snap.worldW; this.worldH = snap.worldH;
    this.updateParticles(dt);

    const targetNight = snap.phase === "night" || snap.phase === "defeat" ? 1 : 0;
    this.nightAmt += (targetNight - this.nightAmt) * Math.min(1, dt * 2);

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const sx = (Math.random() - 0.5) * this.shake;
    const sy = (Math.random() - 0.5) * this.shake;
    ctx.translate(sx, sy);

    this.drawBackground(ctx);
    this.drawGround(ctx);

    // build phase: highlight empty plots
    if (snap.phase === "day") this.drawPlotHints(ctx, snap, opts);

    // range preview
    if (opts.showRanges && opts.hoveredPlotId != null && opts.buildKind && snap.phase === "day") {
      const plot = snap.plots.find((p) => p.id === opts.hoveredPlotId);
      const def = (BUILDINGS as any)[opts.buildKind];
      if (plot && def?.range) this.drawRange(ctx, plot.x, plot.y, def.range, KIND_COLOR[opts.buildKind]);
    }

    this.drawKeep(ctx, snap);
    for (const p of snap.plots) if (p.building) this.drawBuilding(ctx, p.building, snap, opts);
    for (const s of snap.soldiers) this.drawSoldier(ctx, s);
    for (const e of snap.enemies) this.drawEnemy(ctx, e);
    for (const h of snap.heroes) this.drawHero(ctx, h, opts);
    for (const p of snap.projectiles) this.drawProjectile(ctx, p);

    this.drawParticles(ctx);

    // cursor target marker for local hero
    if (opts.mouse && opts.localHeroId != null && snap.phase !== "lobby") {
      // nothing - movement is keyboard; keep clean
    }

    this.drawVignette(ctx);
    ctx.restore();
  }

  private lerpColor(a: number[], b: number[], t: number) {
    return `rgb(${(a[0] + (b[0] - a[0]) * t) | 0},${(a[1] + (b[1] - a[1]) * t) | 0},${(a[2] + (b[2] - a[2]) * t) | 0})`;
  }

  private drawBackground(ctx: CanvasRenderingContext2D) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const n = this.nightAmt;
    const top = this.lerpColor([255, 196, 140], [18, 22, 48], n);
    const bot = this.lerpColor([120, 190, 210], [8, 10, 26], n);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, top); g.addColorStop(1, bot);
    ctx.fillStyle = g; ctx.fillRect(-30, -30, w + 60, h + 60);

    // stars / moon at night
    if (n > 0.05) {
      ctx.save();
      ctx.globalAlpha = n;
      for (const s of this.stars) {
        const tw = 0.5 + 0.5 * Math.sin(this.t * 2 + s.p);
        ctx.fillStyle = `rgba(255,255,255,${0.3 + tw * 0.6})`;
        ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 7); ctx.fill();
      }
      // moon
      const mx = w * 0.82, my = h * 0.16;
      const mg = ctx.createRadialGradient(mx, my, 4, mx, my, 60);
      mg.addColorStop(0, "rgba(220,230,255,0.95)"); mg.addColorStop(1, "rgba(180,200,255,0)");
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, 60, 0, 7); ctx.fill();
      ctx.fillStyle = "#dde6ff"; ctx.beginPath(); ctx.arc(mx, my, 26, 0, 7); ctx.fill();
      ctx.restore();
    } else {
      // sun glow during day
      ctx.save();
      const mx = w * 0.8, my = h * 0.18;
      const sg = ctx.createRadialGradient(mx, my, 6, mx, my, 120);
      sg.addColorStop(0, "rgba(255,240,200,0.9)"); sg.addColorStop(1, "rgba(255,220,160,0)");
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(mx, my, 120, 0, 7); ctx.fill();
      ctx.restore();
    }
  }

  private drawGround(ctx: CanvasRenderingContext2D) {
    const n = this.nightAmt;
    // island/field
    const cx = this.wx(this.worldW / 2), cy = this.wy(this.worldH / 2);
    const rx = this.ws(this.worldW / 2) * 1.02, ry = this.ws(this.worldH / 2) * 1.02;
    ctx.save();
    // outer shadow / depth
    ctx.beginPath(); ctx.ellipse(cx, cy + 10, rx, ry, 0, 0, 7);
    ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.fill();

    const grassDay = [86, 154, 92], grassNight = [30, 54, 64];
    const grass = this.lerpColor(grassDay, grassNight, n);
    const grad = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(rx, ry));
    grad.addColorStop(0, this.lerpColor([110, 178, 110], [40, 66, 76], n));
    grad.addColorStop(1, grass);
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 7); ctx.fillStyle = grad; ctx.fill();

    // subtle grid of grass tufts
    ctx.clip();
    ctx.globalAlpha = 0.12;
    ctx.strokeStyle = n > 0.5 ? "#0a1620" : "#3d6b41";
    ctx.lineWidth = 1;
    const step = this.ws(64);
    for (let x = this.ox; x < this.ox + this.ws(this.worldW); x += step) {
      ctx.beginPath(); ctx.moveTo(x, this.oy); ctx.lineTo(x, this.oy + this.ws(this.worldH)); ctx.stroke();
    }
    for (let y = this.oy; y < this.oy + this.ws(this.worldH); y += step) {
      ctx.beginPath(); ctx.moveTo(this.ox, y); ctx.lineTo(this.ox + this.ws(this.worldW), y); ctx.stroke();
    }
    ctx.restore();
  }

  private drawRange(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
    ctx.save();
    ctx.beginPath(); ctx.arc(this.wx(x), this.wy(y), this.ws(r), 0, 7);
    ctx.strokeStyle = color + "aa"; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.stroke();
    ctx.fillStyle = color + "18"; ctx.fill();
    ctx.restore();
  }

  private drawPlotHints(ctx: CanvasRenderingContext2D, snap: GameSnapshot, opts: RenderOpts) {
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 3);
    for (const p of snap.plots) {
      if (p.building) continue;
      const hov = p.id === opts.hoveredPlotId;
      const x = this.wx(p.x), y = this.wy(p.y);
      const r = this.ws(p.type === "wall" ? 14 : 20);
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
      const col = p.type === "wall" ? "#9aa6b8" : "#9be7ff";
      ctx.fillStyle = hov ? col + "55" : col + `${(18 + pulse * 20) | 0}`;
      ctx.fill();
      ctx.lineWidth = hov ? 3 : 1.5;
      ctx.strokeStyle = col + (hov ? "ff" : "88");
      ctx.setLineDash([4, 4]); ctx.stroke();
      if (hov) { ctx.fillStyle = "#fff"; ctx.font = `${this.ws(18)}px sans-serif`; ctx.textAlign = "center"; ctx.fillText("+", x, y + this.ws(6)); }
      ctx.restore();
    }
  }

  private drawKeep(ctx: CanvasRenderingContext2D, snap: GameSnapshot) {
    const k = snap.keep;
    const x = this.wx(k.x), y = this.wy(k.y);
    const s = this.ws(1);
    ctx.save();
    // glow base
    ctx.shadowColor = "rgba(120,180,255,0.5)"; ctx.shadowBlur = 24;
    // shadow
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath(); ctx.ellipse(x, y + 30 * s, 50 * s, 18 * s, 0, 0, 7); ctx.fill();
    // tower body
    const grd = ctx.createLinearGradient(x, y - 50 * s, x, y + 30 * s);
    grd.addColorStop(0, "#cdd6e6"); grd.addColorStop(1, "#7b8aa3");
    ctx.fillStyle = grd;
    this.roundRect(ctx, x - 34 * s, y - 40 * s, 68 * s, 70 * s, 6 * s); ctx.fill();
    // battlements
    ctx.fillStyle = "#aeb9cc";
    for (let i = -2; i <= 2; i++) ctx.fillRect(x + i * 14 * s - 5 * s, y - 52 * s, 10 * s, 14 * s);
    // banner glow
    ctx.shadowColor = "rgba(120,180,255,0.8)"; ctx.shadowBlur = 16 * (0.6 + this.nightAmt);
    ctx.fillStyle = "#4fd1ff";
    ctx.beginPath(); ctx.moveTo(x, y - 70 * s); ctx.lineTo(x - 10 * s, y - 56 * s); ctx.lineTo(x + 10 * s, y - 56 * s); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    // crown / level pips
    for (let i = 0; i < k.level; i++) {
      ctx.fillStyle = "#ffe28a";
      ctx.beginPath(); ctx.arc(x - (k.level - 1) * 5 * s + i * 10 * s, y - 10 * s, 3 * s, 0, 7); ctx.fill();
    }
    ctx.restore();
    this.bar(ctx, x, y - 64 * s, 70 * s, k.hp / k.maxHp, "#4fd1ff");
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, b: any, snap: GameSnapshot, opts: RenderOpts) {
    const def = BUILDINGS[b.kind as keyof typeof BUILDINGS];
    const x = this.wx(b.x), y = this.wy(b.y);
    const s = this.ws(1);
    const col = KIND_COLOR[b.kind] || "#fff";
    ctx.save();
    // shadow
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath(); ctx.ellipse(x, y + 16 * s, 18 * s, 7 * s, 0, 0, 7); ctx.fill();

    if (b.kind === "wall") {
      ctx.fillStyle = "#8794a6";
      this.roundRect(ctx, x - 18 * s, y - 12 * s, 36 * s, 22 * s, 3 * s); ctx.fill();
      ctx.fillStyle = "#6b7686";
      for (let i = 0; i < 3; i++) ctx.fillRect(x - 16 * s + i * 12 * s, y - 12 * s, 9 * s, 22 * s);
    } else {
      // pedestal
      ctx.fillStyle = "#5c6678";
      this.roundRect(ctx, x - 16 * s, y - 4 * s, 32 * s, 20 * s, 4 * s); ctx.fill();
      // tower with glow accent
      const showGlow = snap.phase === "night";
      if (showGlow) { ctx.shadowColor = col; ctx.shadowBlur = 14; }
      const grd = ctx.createLinearGradient(x, y - 30 * s, x, y + 10 * s);
      grd.addColorStop(0, col); grd.addColorStop(1, this.shade(col, -40));
      ctx.fillStyle = grd;
      this.roundRect(ctx, x - 12 * s, y - 30 * s, 24 * s, 34 * s, 5 * s); ctx.fill();
      ctx.shadowBlur = 0;
      // emoji icon
      ctx.font = `${Math.max(10, 18 * s)}px sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(def.icon, x, y - 12 * s);
    }
    // level pips
    for (let i = 0; i < b.level; i++) {
      ctx.fillStyle = "#ffe28a"; ctx.beginPath();
      ctx.arc(x - (b.level - 1) * 4 * s + i * 8 * s, y + 12 * s, 2.2 * s, 0, 7); ctx.fill();
    }
    ctx.restore();
    if (b.hp < b.maxHp) this.bar(ctx, x, y - (b.kind === "wall" ? 18 : 38) * s, 30 * s, b.hp / b.maxHp, col);

    // hover highlight in day
    if (snap.phase === "day" && opts.hoveredPlotId === b.plotId) {
      ctx.save();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(x, y, 24 * s, 0, 7); ctx.stroke();
      ctx.restore();
      if (opts.showRanges && def.range) this.drawRange(ctx, b.x, b.y, def.range, col);
    }
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, e: any) {
    const def = ENEMIES[e.kind as keyof typeof ENEMIES];
    const x = this.wx(e.x), y = this.wy(e.y);
    const s = this.ws(1);
    const r = def.radius * s;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.7, r, r * 0.4, 0, 0, 7); ctx.fill();
    const flash = e.flash > 0;
    const slowed = e.slow > 0;
    if (slowed) { ctx.shadowColor = "#7fd8ff"; ctx.shadowBlur = 10; }
    const grd = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r);
    grd.addColorStop(0, flash ? "#ffffff" : this.shade(def.color, 30));
    grd.addColorStop(1, flash ? "#ffaaaa" : def.color);
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    // eyes
    if (e.kind !== "boss") {
      ctx.fillStyle = "#1b1020";
      ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.1, r * 0.15, 0, 7); ctx.arc(x + r * 0.3, y - r * 0.1, r * 0.15, 0, 7); ctx.fill();
    } else {
      // boss spikes + crown
      ctx.fillStyle = this.shade(def.color, -30);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        ctx.lineTo(x + Math.cos(a) * r * 1.4, y + Math.sin(a) * r * 1.4);
        ctx.lineTo(x + Math.cos(a + 0.3) * r, y + Math.sin(a + 0.3) * r); ctx.fill();
      }
      ctx.fillStyle = "#ffe28a";
      ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.2, r * 0.16, 0, 7); ctx.arc(x + r * 0.3, y - r * 0.2, r * 0.16, 0, 7); ctx.fill();
    }
    ctx.restore();
    this.bar(ctx, x, y - r - 7 * s, r * 2.2, e.hp / e.maxHp, "#ff6b6b");
  }

  private drawSoldier(ctx: CanvasRenderingContext2D, s: any) {
    const x = this.wx(s.x), y = this.wy(s.y);
    const sc = this.ws(1);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath(); ctx.ellipse(x, y + 8 * sc, 8 * sc, 3 * sc, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#dfe7f2";
    this.roundRect(ctx, x - 6 * sc, y - 10 * sc, 12 * sc, 18 * sc, 3 * sc); ctx.fill();
    ctx.fillStyle = "#8fa0bb";
    ctx.fillRect(x - 6 * sc, y - 2 * sc, 12 * sc, 4 * sc);
    ctx.restore();
    if (s.hp < s.maxHp) this.bar(ctx, x, y - 14 * sc, 14 * sc, s.hp / s.maxHp, "#a0e0a0");
  }

  private drawHero(ctx: CanvasRenderingContext2D, h: any, opts: RenderOpts) {
    const x = this.wx(h.x), y = this.wy(h.y);
    const s = this.ws(1);
    const r = HERO.radius * s;
    const color = HERO_COLORS[h.color % HERO_COLORS.length];
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.8, r, r * 0.4, 0, 0, 7); ctx.fill();

    if (h.downed) {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = "#888";
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#fff"; ctx.font = `${12 * s}px sans-serif`; ctx.textAlign = "center";
      ctx.fillText("⬇", x, y + 4 * s);
      this.bar(ctx, x, y - r - 8 * s, r * 2.4, 1 - h.reviveTimer / HERO.reviveTime, "#7ef0a6");
      ctx.restore();
      return;
    }
    const isLocal = h.id === opts.localHeroId;
    // selection / local ring
    if (isLocal) {
      ctx.strokeStyle = color; ctx.globalAlpha = 0.6; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, r + 6 * s, 0, 7); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (h.dashTime > 0) { ctx.shadowColor = color; ctx.shadowBlur = 20; }
    // body
    const grd = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r);
    grd.addColorStop(0, "#ffffff"); grd.addColorStop(1, color);
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    ctx.shadowBlur = 0;
    // direction blade
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 3 * s; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(h.facing) * r * 1.6, y + Math.sin(h.facing) * r * 1.6); ctx.stroke();
    ctx.restore();
    this.bar(ctx, x, y - r - 9 * s, r * 2.4, h.hp / h.maxHp, color);
    // name
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.font = `${Math.max(8, 11 * s)}px sans-serif`;
    ctx.textAlign = "center"; ctx.fillText(h.name, x, y - r - 14 * s); ctx.restore();
  }

  private drawProjectile(ctx: CanvasRenderingContext2D, p: any) {
    const x = this.wx(p.x), y = this.wy(p.y);
    const s = this.ws(1);
    ctx.save();
    let color = "#fff";
    if (p.kind === "cannon") color = "#ffb14e";
    else if (p.kind === "frost") color = "#7fd8ff";
    else if (p.kind === "heroshot") color = HERO_COLORS[(p.color || 0) % HERO_COLORS.length];
    else if (p.kind === "enemy") color = "#ff5a7a";
    else color = "#fff2cc";
    ctx.shadowColor = color; ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    const rr = (p.kind === "cannon" ? 5 : 3) * s;
    // trail
    const ang = Math.atan2(p.vy, p.vx);
    ctx.beginPath();
    ctx.ellipse(x, y, rr * 2.2, rr, ang, 0, 7);
    ctx.fill();
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D) {
    for (const p of this.particles) {
      const x = this.wx(p.x), y = this.wy(p.y);
      const a = Math.max(0, p.life / p.max);
      ctx.save();
      ctx.globalAlpha = a;
      if (p.glow) { ctx.shadowColor = p.color; ctx.shadowBlur = 8; }
      ctx.fillStyle = p.color;
      if (p.ring) {
        ctx.globalAlpha = a * 0.8;
        ctx.strokeStyle = p.color; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, this.ws(30) * (1 - a) + 4, 0, 7); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(x, y, this.ws(p.size), 0, 7); ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawVignette(ctx: CanvasRenderingContext2D) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, h * 0.85);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${0.35 + this.nightAmt * 0.25})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }

  // ---- helpers ----------------------------------------------------------
  private bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, frac: number, color: string) {
    frac = Math.max(0, Math.min(1, frac));
    const h = Math.max(3, this.ws(4));
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    this.roundRect(ctx, x - w / 2 - 1, y - 1, w + 2, h + 2, h / 2); ctx.fill();
    ctx.fillStyle = color;
    this.roundRect(ctx, x - w / 2, y, w * frac, h, h / 2); ctx.fill();
    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private shade(hex: string, amt: number) {
    const c = hex.replace("#", "");
    let r = parseInt(c.substring(0, 2), 16), g = parseInt(c.substring(2, 4), 16), b = parseInt(c.substring(4, 6), 16);
    r = Math.max(0, Math.min(255, r + amt)); g = Math.max(0, Math.min(255, g + amt)); b = Math.max(0, Math.min(255, b + amt));
    return `rgb(${r},${g},${b})`;
  }
}
