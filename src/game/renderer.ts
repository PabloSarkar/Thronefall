// Canvas renderer for Nightward. Fits the battlefield to the viewport and layers
// a cinematic look: animated sea + island, day/night sky with a travelling sun &
// moon, real night lighting (light/shadow compositing), additive bloom, detailed
// animated units, projectile trails, floating combat text, screen shake & flashes.

import { BUILDINGS, ENEMIES, HERO, HERO_COLORS } from "./content";
import type { GameSnapshot, GameEvent } from "./types";

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; grav: number; ring: boolean; ringMax: number; }
interface FloatText { x: number; y: number; vy: number; life: number; max: number; text: string; color: string; size: number; }
interface Light { x: number; y: number; r: number; color: string; a: number; }

export interface RenderOpts {
  hoveredPlotId: number | null;
  buildKind: string | null;
  localHeroId: number | null;
  mouse: { x: number; y: number } | null;
  showRanges: boolean;
  gold?: number;
  quality?: "high" | "low";
}

const KIND_COLOR: Record<string, string> = {
  archer: "#7ef0a6", cannon: "#ffb14e", frost: "#7fd8ff", barracks: "#ff9bb3",
  house: "#ffe28a", wall: "#9aa6b8",
};

// tiny seeded RNG for deterministic scenery
function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  dpr = 1;
  scale = 1; ox = 0; oy = 0;
  worldW = 1600; worldH = 1000;
  t = 0;
  nightAmt = 0;
  shake = 0;
  flash = 0; flashColor = "255,90,90";
  quality: "high" | "low" = "high";
  particles: Particle[] = [];
  floats: FloatText[] = [];
  private trails = new Map<number, { x: number; y: number }>();
  private stars: { x: number; y: number; r: number; p: number }[] = [];
  private scenery: { x: number; y: number; type: number; s: number; sway: number; c: string }[] = [];
  private lightBuf: HTMLCanvasElement; private lightCtx: CanvasRenderingContext2D;
  private glowBuf: HTMLCanvasElement; private glowCtx: CanvasRenderingContext2D;
  private bloomOk = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    const rng = mulberry(1337);
    for (let i = 0; i < 110; i++) this.stars.push({ x: rng(), y: rng() * 0.72, r: rng() * 1.7 + 0.4, p: rng() * 6.28 });
    this.buildScenery(rng);
    this.lightBuf = document.createElement("canvas"); this.lightCtx = this.lightBuf.getContext("2d")!;
    this.glowBuf = document.createElement("canvas"); this.glowCtx = this.glowBuf.getContext("2d")!;
    this.resize();
  }

  private buildScenery(rng: () => number) {
    const cx = this.worldW / 2, cy = this.worldH / 2;
    const rx = this.worldW / 2, ry = this.worldH / 2;
    let tries = 0;
    while (this.scenery.length < 56 && tries < 2000) {
      tries++;
      const x = rng() * this.worldW, y = rng() * this.worldH;
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      const rr = nx * nx + ny * ny;
      if (rr > 0.92) continue; // outside island
      const dc = Math.hypot(x - cx, y - cy);
      if (dc < 150) continue; // keep play core clear
      const type = rng() < 0.5 ? 0 : rng() < 0.7 ? 1 : 2; // tree / rock / bush
      const greens = ["#3f8f4e", "#357a44", "#4aa05c", "#2f6b3c"];
      this.scenery.push({ x, y, type, s: 0.7 + rng() * 0.8, sway: rng() * 6.28, c: greens[(rng() * greens.length) | 0] });
    }
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.scale = Math.min(w / this.worldW, h / this.worldH) * 0.98;
    this.ox = (w - this.worldW * this.scale) / 2;
    this.oy = (h - this.worldH * this.scale) / 2;
    const lw = Math.max(2, Math.floor(w * dpr * 0.5)), lh = Math.max(2, Math.floor(h * dpr * 0.5));
    this.lightBuf.width = lw; this.lightBuf.height = lh;
    this.glowBuf.width = lw; this.glowBuf.height = lh;
  }

  screenToWorld(sx: number, sy: number) { return { x: (sx - this.ox) / this.scale, y: (sy - this.oy) / this.scale }; }
  private wx(x: number) { return this.ox + x * this.scale; }
  private wy(y: number) { return this.oy + y * this.scale; }
  private ws(v: number) { return v * this.scale; }

  // ---- particles / text -------------------------------------------------
  burst(x: number, y: number, color: string, count: number, speed: number, size = 3, grav = 0) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * 6.28, s = speed * (0.4 + Math.random() * 0.9);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.45, max: 0.95, size: size * (0.6 + Math.random() * 0.8), color, grav, ring: false, ringMax: 0 });
    }
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
  }
  ring(x: number, y: number, color: string, r = 34) {
    this.particles.push({ x, y, vx: 0, vy: 0, life: 0.4, max: 0.4, size: 4, color, grav: 0, ring: true, ringMax: r });
  }
  float(x: number, y: number, text: string, color: string, size = 16) {
    this.floats.push({ x, y, vy: -42, life: 0.9, max: 0.9, text, color, size });
    if (this.floats.length > 44) this.floats.shift();
  }

  consumeEvents(events: GameEvent[], onSfx: (n: string) => void) {
    for (const e of events) {
      switch (e.type) {
        case "hit":
          this.burst(e.x!, e.y!, "#fff2cc", 4, 90, 2);
          if (e.v && e.v >= 1) this.float(e.x!, e.y!, "" + e.v, e.crit ? "#ffd14e" : "#ffffff", e.crit ? 22 : 14);
          onSfx("hit"); break;
        case "explosion":
          this.burst(e.x!, e.y!, "#ffb14e", 22, 230, 4); this.burst(e.x!, e.y!, "#ff6b3b", 10, 120, 6);
          this.ring(e.x!, e.y!, "#ffd58a", (e.r || 50) * 1.4); this.shake = Math.min(16, this.shake + 9);
          this.flash = Math.max(this.flash, 0.25); this.flashColor = "255,150,80"; onSfx("cannon"); break;
        case "death":
          this.burst(e.x!, e.y!, e.k === "hero" ? "#4fd1ff" : "#ff6b6b", e.k === "boss" ? 40 : 12, e.k === "boss" ? 260 : 150, e.k === "boss" ? 5 : 3, 30);
          if (e.k === "boss") { this.shake = 18; this.ring(e.x!, e.y!, "#ff2d55", 120); }
          onSfx("death"); break;
        case "build": this.ring(e.x!, e.y!, KIND_COLOR[e.k || "archer"] || "#fff", 40); this.burst(e.x!, e.y!, "#cfe8ff", 14, 120, 3, -40); onSfx("build"); break;
        case "levelup": this.ring(e.x!, e.y!, "#ffe28a", 46); this.burst(e.x!, e.y!, "#ffe28a", 22, 150, 3, -70); onSfx("levelup"); break;
        case "keepHit": this.burst(e.x!, e.y!, "#ff5a5a", 8, 120, 3); this.shake = Math.min(20, this.shake + 7); this.flash = Math.max(this.flash, 0.3); this.flashColor = "255,60,70"; onSfx("keepHit"); break;
        case "gold": this.burst(e.x!, e.y!, "#ffe28a", 26, 170, 3, -60); if (e.v) this.float(e.x!, e.y! - 30, "+" + e.v + "g", "#ffd968", 20); onSfx("gold"); break;
        case "ability": this.ring(e.x!, e.y!, "#9d7bff", 50); onSfx("dash"); break;
        case "slash": this.spawnSlash(e); onSfx("arrow"); break;
        case "nova": this.ring(e.x!, e.y!, e.k === "mage" ? "#7fd8ff" : "#ffd14e", e.r || 90); this.ring(e.x!, e.y!, "#ffffff", (e.r || 90) * 0.6); this.burst(e.x!, e.y!, e.k === "mage" ? "#7fd8ff" : "#ffd14e", 26, 220, 3); this.shake = Math.min(14, this.shake + 6); onSfx(e.k === "mage" ? "frost" : "cannon"); break;
        case "shoot": onSfx(e.k === "cannon" ? "cannon" : e.k === "frost" || e.k === "mage" ? "frost" : "shoot"); this.burst(e.x!, e.y!, "#ffe9b0", 2, 60, 1.5); break;
        case "spawn": this.ring(e.x!, e.y!, "#b15bff", 26); break;
        case "phase":
          if (e.k === "night") onSfx("nightStart");
          if (e.k === "victory") onSfx("victory");
          if (e.k === "defeat") onSfx("defeat");
          break;
      }
    }
  }

  private spawnSlash(e: GameEvent) {
    const a0 = (e.a || 0) - 0.9;
    for (let i = 0; i < 10; i++) {
      const a = a0 + (i / 9) * 1.8, r = (e.r || 70) * (0.5 + Math.random() * 0.5);
      this.particles.push({ x: e.x! + Math.cos(a) * r, y: e.y! + Math.sin(a) * r, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, life: 0.25, max: 0.25, size: 3, color: "#eaf2ff", grav: 0, ring: false, ringMax: 0 });
    }
  }

  private update(dt: number) {
    for (const p of this.particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.grav * dt; p.vx *= 0.95; p.vy *= 0.95; }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const f of this.floats) { f.life -= dt; f.y += f.vy * dt; f.vy *= 0.92; }
    this.floats = this.floats.filter((f) => f.life > 0);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 38);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 1.6);
  }

  // ---- main render ------------------------------------------------------
  render(snap: GameSnapshot, dt: number, opts: RenderOpts) {
    this.t += dt;
    this.quality = opts.quality || "high";
    this.worldW = snap.worldW; this.worldH = snap.worldH;
    this.update(dt);
    const target = snap.phase === "night" || snap.phase === "defeat" ? 1 : 0;
    this.nightAmt += (target - this.nightAmt) * Math.min(1, dt * 1.6);

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    ctx.translate(sx, sy);

    const lights: Light[] = [];
    this.drawSky(ctx, lights);
    this.drawSea(ctx);
    this.drawIsland(ctx);
    this.drawScenery(ctx, lights);
    this.drawRoads(ctx);

    if (snap.phase === "day") this.drawPlotHints(ctx, snap, opts);
    this.drawPortals(ctx, snap, lights);

    // depth-sorted draw
    this.drawKeep(ctx, snap, lights);
    const buildings = snap.plots.filter((p) => p.building).sort((a, b) => a.y - b.y);
    for (const p of buildings) this.drawBuilding(ctx, p.building, snap, opts, lights);

    if (opts.showRanges && opts.hoveredPlotId != null && snap.phase === "day") this.drawHoverRange(ctx, snap, opts);

    const units: any[] = [
      ...snap.soldiers.map((s) => ({ y: s.y, kind: "sol", o: s })),
      ...snap.enemies.map((e) => ({ y: e.y, kind: "ene", o: e })),
      ...snap.heroes.map((h) => ({ y: h.y, kind: "her", o: h })),
    ].sort((a, b) => a.y - b.y);
    for (const u of units) {
      if (u.kind === "sol") this.drawSoldier(ctx, u.o);
      else if (u.kind === "ene") this.drawEnemy(ctx, u.o, lights);
      else this.drawHero(ctx, u.o, opts, lights);
    }

    this.drawProjectiles(ctx, snap, lights);
    this.drawParticles(ctx);

    // build ghost
    if (snap.phase === "day" && opts.buildKind && opts.hoveredPlotId != null) this.drawBuildGhost(ctx, snap, opts);

    // lighting + bloom passes
    if (this.nightAmt > 0.02) this.applyLighting(ctx, lights);
    if (this.quality === "high") this.applyBloom(ctx, snap, lights);

    this.drawFloats(ctx);
    this.drawVignette(ctx);
    if (this.flash > 0.01) { ctx.fillStyle = `rgba(${this.flashColor},${this.flash * 0.5})`; ctx.fillRect(-40, -40, this.canvas.clientWidth + 80, this.canvas.clientHeight + 80); }
    ctx.restore();
  }

  private lerpColor(a: number[], b: number[], t: number) {
    return `rgb(${(a[0] + (b[0] - a[0]) * t) | 0},${(a[1] + (b[1] - a[1]) * t) | 0},${(a[2] + (b[2] - a[2]) * t) | 0})`;
  }

  private drawSky(ctx: CanvasRenderingContext2D, lights: Light[]) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, n = this.nightAmt;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, this.lerpColor([255, 179, 120], [10, 14, 38], n));
    g.addColorStop(0.45, this.lerpColor([255, 214, 170], [16, 20, 52], n));
    g.addColorStop(1, this.lerpColor([150, 205, 215], [6, 9, 24], n));
    ctx.fillStyle = g; ctx.fillRect(-40, -40, w + 80, h + 80);

    // sun/moon arc
    const prog = (Math.sin(this.t * 0.05) + 1) / 2;
    const cx = w * (0.15 + prog * 0.7);
    if (n < 0.5) {
      const cy = h * (0.36 - Math.sin(prog * Math.PI) * 0.22);
      const sg = ctx.createRadialGradient(cx, cy, 6, cx, cy, 150);
      sg.addColorStop(0, "rgba(255,247,214,0.95)"); sg.addColorStop(1, "rgba(255,221,150,0)");
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(cx, cy, 150, 0, 6.3); ctx.fill();
      ctx.fillStyle = "#fff4d6"; ctx.beginPath(); ctx.arc(cx, cy, 30, 0, 6.3); ctx.fill();
      this.drawClouds(ctx, 1 - n);
    } else {
      // stars
      ctx.save(); ctx.globalAlpha = n;
      for (const s of this.stars) { const tw = 0.5 + 0.5 * Math.sin(this.t * 2 + s.p); ctx.fillStyle = `rgba(255,255,255,${0.25 + tw * 0.6})`; ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 6.3); ctx.fill(); }
      // aurora ribbons
      ctx.globalAlpha = n * 0.18; ctx.lineWidth = 26; ctx.lineCap = "round";
      for (let k = 0; k < 2; k++) {
        ctx.strokeStyle = k ? "#7fffd4" : "#9d7bff"; ctx.beginPath();
        for (let i = 0; i <= 20; i++) { const xx = (i / 20) * w; const yy = h * 0.2 + Math.sin(i * 0.6 + this.t * 0.6 + k * 2) * 30 + k * 26; if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy); }
        ctx.stroke();
      }
      ctx.restore();
      // moon
      const my = h * 0.18;
      const mg = ctx.createRadialGradient(cx, my, 6, cx, my, 90);
      mg.addColorStop(0, "rgba(225,235,255,0.9)"); mg.addColorStop(1, "rgba(180,200,255,0)");
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(cx, my, 90, 0, 6.3); ctx.fill();
      ctx.fillStyle = "#e6edff"; ctx.beginPath(); ctx.arc(cx, my, 28, 0, 6.3); ctx.fill();
      ctx.fillStyle = "rgba(190,205,240,0.6)"; ctx.beginPath(); ctx.arc(cx + 10, my - 6, 7, 0, 6.3); ctx.arc(cx - 8, my + 8, 5, 0, 6.3); ctx.fill();
      lights.push({ x: cx, y: my, r: 360, color: "150,180,255", a: 0.25 });
    }
  }

  private drawClouds(ctx: CanvasRenderingContext2D, amt: number) {
    ctx.save(); ctx.globalAlpha = 0.5 * amt; ctx.fillStyle = "#fff";
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    for (let i = 0; i < 5; i++) {
      const x = ((this.t * 8 + i * 360) % (w + 300)) - 150, y = h * (0.1 + i * 0.06);
      for (let j = 0; j < 4; j++) { ctx.beginPath(); ctx.ellipse(x + j * 36, y + Math.sin(j) * 6, 40 - j * 4, 20, 0, 0, 6.3); ctx.fill(); }
    }
    ctx.restore();
  }

  private drawSea(ctx: CanvasRenderingContext2D) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, n = this.nightAmt;
    const sea1 = this.lerpColor([46, 130, 170], [10, 28, 60], n);
    const sea2 = this.lerpColor([28, 96, 140], [6, 16, 40], n);
    const g = ctx.createRadialGradient(this.wx(this.worldW / 2), this.wy(this.worldH / 2), this.ws(300), this.wx(this.worldW / 2), this.wy(this.worldH / 2), this.ws(this.worldW * 0.7));
    g.addColorStop(0, sea2); g.addColorStop(1, sea1);
    ctx.fillStyle = g; ctx.fillRect(-40, -40, w + 80, h + 80);
    // shimmering wave lines
    ctx.save(); ctx.globalAlpha = 0.10 + (1 - n) * 0.06; ctx.strokeStyle = n > 0.5 ? "#9fd0ff" : "#dff3ff"; ctx.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      const rad = this.ws(540 + i * 70);
      ctx.beginPath();
      for (let a = 0; a <= 6.3; a += 0.25) { const wob = Math.sin(a * 6 + this.t * 1.2 + i) * 6; const rx = this.wx(this.worldW / 2) + Math.cos(a) * (rad + wob); const ry = this.wy(this.worldH / 2) + Math.sin(a) * (rad * 0.62 + wob); if (a === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry); }
      ctx.closePath(); ctx.stroke();
    }
    ctx.restore();
  }

  private drawIsland(ctx: CanvasRenderingContext2D) {
    const n = this.nightAmt;
    const cx = this.wx(this.worldW / 2), cy = this.wy(this.worldH / 2);
    const rx = this.ws(this.worldW / 2) * 1.0, ry = this.ws(this.worldH / 2) * 1.0;
    // sand / foam shoreline
    const foam = 0.55 + 0.45 * Math.sin(this.t * 2);
    ctx.save();
    ctx.beginPath(); ctx.ellipse(cx, cy, rx + this.ws(16), ry + this.ws(16), 0, 0, 6.3);
    ctx.fillStyle = `rgba(${n > 0.5 ? "120,150,200" : "240,230,200"},${0.25 + foam * 0.25})`; ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx, cy + this.ws(8), rx, ry, 0, 0, 6.3);
    ctx.fillStyle = this.lerpColor([214, 196, 150], [40, 50, 70], n); ctx.fill();
    // grass
    const grad = ctx.createRadialGradient(cx, cy, this.ws(40), cx, cy, Math.max(rx, ry));
    grad.addColorStop(0, this.lerpColor([120, 186, 116], [34, 60, 64], n));
    grad.addColorStop(1, this.lerpColor([86, 156, 92], [22, 44, 50], n));
    ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.94, ry * 0.94, 0, 0, 6.3); ctx.fillStyle = grad; ctx.fill();
    // subtle grass texture
    ctx.clip(); ctx.globalAlpha = 0.06; ctx.strokeStyle = n > 0.5 ? "#0a141e" : "#2f5e36"; ctx.lineWidth = 1;
    const step = this.ws(56);
    for (let x = this.ox; x < this.ox + this.ws(this.worldW); x += step) { ctx.beginPath(); ctx.moveTo(x, this.oy); ctx.lineTo(x, this.oy + this.ws(this.worldH)); ctx.stroke(); }
    ctx.restore();
  }

  private drawRoads(ctx: CanvasRenderingContext2D) {
    const cx = this.wx(this.worldW / 2), cy = this.wy(this.worldH / 2);
    ctx.save(); ctx.globalAlpha = 0.10; ctx.strokeStyle = "#caa86a"; ctx.lineWidth = this.ws(22); ctx.lineCap = "round";
    for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * this.ws(560), cy + Math.sin(a) * this.ws(420)); ctx.stroke(); }
    ctx.restore();
  }

  private drawScenery(ctx: CanvasRenderingContext2D, lights: Light[]) {
    const n = this.nightAmt;
    for (const o of this.scenery) {
      const x = this.wx(o.x), y = this.wy(o.y), s = this.ws(o.s);
      const sway = Math.sin(this.t * 1.4 + o.sway) * 2;
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.22)"; ctx.beginPath(); ctx.ellipse(x, y + 6 * s, 14 * s, 5 * s, 0, 0, 6.3); ctx.fill();
      if (o.type === 0) { // tree
        ctx.fillStyle = "#5b3d23"; ctx.fillRect(x - 2.5 * s, y - 6 * s, 5 * s, 16 * s);
        const c = n > 0.5 ? this.shade(o.c, -55) : o.c;
        ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x + sway, y - 18 * s, 16 * s, 18 * s, 0, 0, 6.3); ctx.fill();
        ctx.fillStyle = this.shade(c, 22); ctx.beginPath(); ctx.ellipse(x - 5 * s + sway, y - 24 * s, 9 * s, 10 * s, 0, 0, 6.3); ctx.fill();
      } else if (o.type === 1) { // rock
        ctx.fillStyle = n > 0.5 ? "#42505f" : "#8a96a4"; ctx.beginPath(); ctx.ellipse(x, y, 12 * s, 9 * s, 0, 0, 6.3); ctx.fill();
        ctx.fillStyle = n > 0.5 ? "#566576" : "#a7b3c0"; ctx.beginPath(); ctx.ellipse(x - 3 * s, y - 3 * s, 6 * s, 4 * s, 0, 0, 6.3); ctx.fill();
      } else { // bush + flowers
        ctx.fillStyle = n > 0.5 ? this.shade(o.c, -50) : o.c; ctx.beginPath(); ctx.ellipse(x + sway, y - 4 * s, 12 * s, 9 * s, 0, 0, 6.3); ctx.fill();
        if (n < 0.5) { ctx.fillStyle = "#ffd1e8"; ctx.beginPath(); ctx.arc(x - 4 * s, y - 6 * s, 2 * s, 0, 6.3); ctx.arc(x + 5 * s, y - 3 * s, 2 * s, 0, 6.3); ctx.fill(); }
      }
      ctx.restore();
      // fireflies at night
      if (n > 0.6 && o.type !== 1 && Math.sin(this.t * 2 + o.sway) > 0.7) {
        const fx = x + Math.cos(this.t + o.sway) * 14 * s, fy = y - 20 * s + Math.sin(this.t * 1.3 + o.sway) * 8 * s;
        lights.push({ x: this.toWorldX(fx), y: this.toWorldY(fy), r: 30, color: "180,255,150", a: 0.5 });
        ctx.fillStyle = "rgba(200,255,160,0.9)"; ctx.beginPath(); ctx.arc(fx, fy, 1.6, 0, 6.3); ctx.fill();
      }
    }
  }
  private toWorldX(sx: number) { return (sx - this.ox) / this.scale; }
  private toWorldY(sy: number) { return (sy - this.oy) / this.scale; }

  private drawPortals(ctx: CanvasRenderingContext2D, snap: GameSnapshot, lights: Light[]) {
    for (const p of snap.portals) {
      const x = this.wx(p.x), y = this.wy(p.y);
      const grow = Math.min(1, p.t / 1.2);
      const r = this.ws(30) * grow * (1 + 0.08 * Math.sin(this.t * 6));
      ctx.save();
      ctx.translate(x, y);
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.6);
      g.addColorStop(0, "rgba(190,90,255,0.9)"); g.addColorStop(0.6, "rgba(120,40,200,0.5)"); g.addColorStop(1, "rgba(80,20,160,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r * 1.6, 0, 6.3); ctx.fill();
      ctx.strokeStyle = "rgba(220,160,255,0.9)"; ctx.lineWidth = 2.5;
      for (let k = 0; k < 3; k++) { ctx.rotate(this.t * (k % 2 ? -1 : 1) * 0.8); ctx.beginPath(); ctx.ellipse(0, 0, r * (1 - k * 0.22), r * 0.5 * (1 - k * 0.22), 0, 0, 6.3); ctx.stroke(); }
      ctx.restore();
      lights.push({ x: p.x, y: p.y, r: 120 * grow, color: "180,90,255", a: 0.6 });
    }
  }

  private drawHoverRange(ctx: CanvasRenderingContext2D, snap: GameSnapshot, opts: RenderOpts) {
    const plot = snap.plots.find((p) => p.id === opts.hoveredPlotId);
    if (!plot) return;
    let range = 0, col = "#9be7ff";
    if (plot.building) { const d = BUILDINGS[plot.building.kind]; if (d.range) { range = d.range * (1 + (plot.building.level - 1) * 0.08); col = KIND_COLOR[plot.building.kind]; } }
    else if (opts.buildKind && (BUILDINGS as any)[opts.buildKind]?.range) { range = (BUILDINGS as any)[opts.buildKind].range; col = KIND_COLOR[opts.buildKind]; }
    if (range > 0) {
      ctx.save(); ctx.beginPath(); ctx.arc(this.wx(plot.x), this.wy(plot.y), this.ws(range), 0, 6.3);
      ctx.fillStyle = col + "14"; ctx.fill(); ctx.strokeStyle = col + "aa"; ctx.lineWidth = 2; ctx.setLineDash([7, 7]); ctx.stroke(); ctx.restore();
    }
  }

  private drawPlotHints(ctx: CanvasRenderingContext2D, snap: GameSnapshot, opts: RenderOpts) {
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 3);
    for (const p of snap.plots) {
      if (p.building) continue;
      const compatible = !opts.buildKind || BUILDINGS[opts.buildKind as keyof typeof BUILDINGS]?.plot === p.type;
      const hov = p.id === opts.hoveredPlotId;
      const x = this.wx(p.x), y = this.wy(p.y), r = this.ws(p.type === "wall" ? 15 : 21);
      ctx.save();
      const col = p.type === "wall" ? "#9aa6b8" : "#9be7ff";
      ctx.globalAlpha = compatible ? 1 : 0.3;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.3);
      ctx.fillStyle = hov ? col + "55" : col + (((18 + pulse * 18) | 0).toString(16).padStart(2, "0"));
      ctx.fill(); ctx.lineWidth = hov ? 3 : 1.5; ctx.strokeStyle = col + (hov ? "ff" : "77"); ctx.setLineDash([5, 5]); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = "#ffffffcc"; ctx.font = `700 ${this.ws(16)}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(p.type === "wall" ? "🧱" : "+", x, y);
      ctx.restore();
    }
  }

  private drawBuildGhost(ctx: CanvasRenderingContext2D, snap: GameSnapshot, opts: RenderOpts) {
    const plot = snap.plots.find((p) => p.id === opts.hoveredPlotId);
    if (!plot || plot.building) return;
    const def = BUILDINGS[opts.buildKind as keyof typeof BUILDINGS];
    if (!def || def.plot !== plot.type) return;
    const afford = opts.gold == null || opts.gold >= def.cost;
    ctx.save(); ctx.globalAlpha = 0.55;
    const x = this.wx(plot.x), y = this.wy(plot.y), s = this.ws(1);
    ctx.fillStyle = afford ? "#9effa0" : "#ff8a8a";
    ctx.beginPath(); ctx.arc(x, y, 22 * s, 0, 6.3); ctx.fill();
    ctx.globalAlpha = 1; ctx.font = `${18 * s}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(def.icon, x, y - 4 * s);
    ctx.restore();
  }

  // ---- entities ---------------------------------------------------------
  private drawKeep(ctx: CanvasRenderingContext2D, snap: GameSnapshot, lights: Light[]) {
    const k = snap.keep, x = this.wx(k.x), y = this.wy(k.y), s = this.ws(1);
    const dmg = 1 - k.hp / k.maxHp;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.34)"; ctx.beginPath(); ctx.ellipse(x, y + 34 * s, 58 * s, 20 * s, 0, 0, 6.3); ctx.fill();
    // base walls
    ctx.fillStyle = k.flash > 0 ? "#ffd2d2" : "#9aa6bd";
    this.roundRect(ctx, x - 46 * s, y - 6 * s, 92 * s, 42 * s, 6 * s); ctx.fill();
    ctx.fillStyle = k.flash > 0 ? "#ffbcbc" : "#7c8aa6";
    for (let i = -2; i <= 2; i++) ctx.fillRect(x + i * 18 * s - 6 * s, y - 16 * s, 12 * s, 14 * s);
    // central tower
    const grd = ctx.createLinearGradient(x, y - 64 * s, x, y + 10 * s);
    grd.addColorStop(0, k.flash > 0 ? "#ffe0e0" : "#cdd6e6"); grd.addColorStop(1, k.flash > 0 ? "#e9a7a7" : "#7b8aa3");
    ctx.fillStyle = grd; this.roundRect(ctx, x - 24 * s, y - 60 * s, 48 * s, 64 * s, 6 * s); ctx.fill();
    ctx.fillStyle = k.flash > 0 ? "#ffbcbc" : "#aeb9cc";
    for (let i = -1; i <= 1; i++) ctx.fillRect(x + i * 16 * s - 6 * s, y - 72 * s, 12 * s, 14 * s);
    // lit windows at night
    if (this.nightAmt > 0.3) {
      ctx.fillStyle = `rgba(255,210,120,${0.4 + this.nightAmt * 0.5})`;
      ctx.fillRect(x - 6 * s, y - 44 * s, 12 * s, 14 * s);
      ctx.fillRect(x - 30 * s, y - 2 * s, 9 * s, 12 * s); ctx.fillRect(x + 21 * s, y - 2 * s, 9 * s, 12 * s);
      lights.push({ x: k.x, y: k.y, r: 260, color: "120,180,255", a: 0.7 });
    }
    // cracks when damaged
    if (dmg > 0.4) { ctx.strokeStyle = "rgba(20,20,30,0.5)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 10 * s, y - 50 * s); ctx.lineTo(x - 4 * s, y - 30 * s); ctx.lineTo(x - 12 * s, y - 12 * s); ctx.stroke(); }
    // flag
    const fw = Math.sin(this.t * 4) * 4 * s;
    ctx.shadowColor = "rgba(120,180,255,0.9)"; ctx.shadowBlur = 14;
    ctx.fillStyle = "#4fd1ff"; ctx.beginPath(); ctx.moveTo(x, y - 86 * s); ctx.lineTo(x + 22 * s + fw, y - 80 * s); ctx.lineTo(x, y - 74 * s); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = "#dfe7f2"; ctx.lineWidth = 2 * s; ctx.beginPath(); ctx.moveTo(x, y - 90 * s); ctx.lineTo(x, y - 60 * s); ctx.stroke();
    // level pips
    for (let i = 0; i < k.level; i++) { ctx.fillStyle = "#ffe28a"; ctx.beginPath(); ctx.arc(x - (k.level - 1) * 5 * s + i * 10 * s, y + 22 * s, 3 * s, 0, 6.3); ctx.fill(); }
    ctx.restore();
    this.bar(ctx, x, y - 96 * s, 92 * s, k.hp / k.maxHp, "#4fd1ff", 6 * s);
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, b: any, snap: GameSnapshot, opts: RenderOpts, lights: Light[]) {
    const def = BUILDINGS[b.kind as keyof typeof BUILDINGS];
    const x = this.wx(b.x), y = this.wy(b.y), s = this.ws(1), col = KIND_COLOR[b.kind];
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.26)"; ctx.beginPath(); ctx.ellipse(x, y + 16 * s, 19 * s, 7 * s, 0, 0, 6.3); ctx.fill();

    if (b.kind === "wall") {
      ctx.fillStyle = "#8794a6"; this.roundRect(ctx, x - 19 * s, y - 13 * s, 38 * s, 24 * s, 3 * s); ctx.fill();
      ctx.fillStyle = "#6b7686"; for (let i = 0; i < 3; i++) ctx.fillRect(x - 17 * s + i * 12 * s, y - 13 * s, 9 * s, 24 * s);
      ctx.fillStyle = "#9aa6b8"; for (let i = 0; i < 4; i++) ctx.fillRect(x - 18 * s + i * 10 * s, y - 18 * s, 7 * s, 6 * s);
    } else {
      // pedestal
      ctx.fillStyle = "#566175"; this.roundRect(ctx, x - 17 * s, y - 3 * s, 34 * s, 20 * s, 4 * s); ctx.fill();
      ctx.fillStyle = "#3f495b"; this.roundRect(ctx, x - 17 * s, y + 9 * s, 34 * s, 8 * s, 3 * s); ctx.fill();
      const night = this.nightAmt > 0.25;
      // tower turret
      const recoil = b.recoil || 0;
      if (b.kind === "archer" || b.kind === "cannon" || b.kind === "frost") {
        if (night) { ctx.shadowColor = col; ctx.shadowBlur = 12; }
        // body
        const grd = ctx.createLinearGradient(x, y - 30 * s, x, y + 6 * s);
        grd.addColorStop(0, col); grd.addColorStop(1, this.shade(col, -55));
        ctx.fillStyle = grd; this.roundRect(ctx, x - 12 * s, y - 30 * s, 24 * s, 34 * s, 5 * s); ctx.fill();
        ctx.shadowBlur = 0;
        // turret cap rotates to target
        ctx.save(); ctx.translate(x, y - 30 * s); ctx.rotate(b.turret + Math.PI / 2);
        const back = recoil * 4 * s;
        ctx.fillStyle = this.shade(col, 18);
        if (b.kind === "cannon") { ctx.fillRect(-5 * s, -22 * s + back, 10 * s, 22 * s); }
        else if (b.kind === "archer") { ctx.strokeStyle = "#5b3d23"; ctx.lineWidth = 2.5 * s; ctx.beginPath(); ctx.arc(0, back, 10 * s, -1, 1); ctx.stroke(); }
        else { ctx.fillStyle = "#bfeeff"; ctx.beginPath(); ctx.moveTo(0, -14 * s + back); ctx.lineTo(6 * s, 0); ctx.lineTo(0, 8 * s); ctx.lineTo(-6 * s, 0); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      } else if (b.kind === "barracks") {
        ctx.fillStyle = this.shade(col, -30); this.roundRect(ctx, x - 14 * s, y - 24 * s, 28 * s, 28 * s, 4 * s); ctx.fill();
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x - 16 * s, y - 22 * s); ctx.lineTo(x, y - 34 * s); ctx.lineTo(x + 16 * s, y - 22 * s); ctx.closePath(); ctx.fill();
        const fw = Math.sin(this.t * 5) * 3 * s; ctx.fillStyle = "#ff9bb3"; ctx.fillRect(x - 1 * s, y - 44 * s, 2 * s, 14 * s);
        ctx.beginPath(); ctx.moveTo(x + 1 * s, y - 44 * s); ctx.lineTo(x + 12 * s + fw, y - 41 * s); ctx.lineTo(x + 1 * s, y - 38 * s); ctx.closePath(); ctx.fill();
      } else if (b.kind === "house") {
        ctx.fillStyle = "#caa06a"; this.roundRect(ctx, x - 14 * s, y - 18 * s, 28 * s, 22 * s, 3 * s); ctx.fill();
        ctx.fillStyle = "#a35b3a"; ctx.beginPath(); ctx.moveTo(x - 17 * s, y - 16 * s); ctx.lineTo(x, y - 32 * s); ctx.lineTo(x + 17 * s, y - 16 * s); ctx.closePath(); ctx.fill();
        ctx.fillStyle = this.nightAmt > 0.3 ? "#ffd27a" : "#6b4a2a"; ctx.fillRect(x - 4 * s, y - 12 * s, 8 * s, 10 * s);
        // chimney smoke
        ctx.fillStyle = "rgba(200,200,210,0.4)";
        for (let i = 0; i < 3; i++) { const sy = y - 34 * s - ((this.t * 20 + i * 14) % 30) * s; ctx.beginPath(); ctx.arc(x + 8 * s + Math.sin(this.t + i) * 3 * s, sy, (2 + i) * s, 0, 6.3); ctx.fill(); }
        if (this.nightAmt > 0.3) lights.push({ x: b.x, y: b.y, r: 90, color: "255,200,120", a: 0.5 });
      }
      // emoji marker (small)
      ctx.font = `${Math.max(8, 13 * s)}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.globalAlpha = 0.92; ctx.fillText(def.icon, x, y + 4 * s); ctx.globalAlpha = 1;
      if (this.nightAmt > 0.25 && (b.kind === "archer" || b.kind === "cannon" || b.kind === "frost")) lights.push({ x: b.x, y: b.y - 20, r: 110, color: this.rgbOf(col), a: 0.5 });
    }
    // level pips
    for (let i = 0; i < b.level; i++) { ctx.fillStyle = "#ffe28a"; ctx.beginPath(); ctx.arc(x - (b.level - 1) * 4 * s + i * 8 * s, y + 13 * s, 2.2 * s, 0, 6.3); ctx.fill(); }
    ctx.restore();
    if (b.hp < b.maxHp) this.bar(ctx, x, y - (b.kind === "wall" ? 22 : 40) * s, 30 * s, b.hp / b.maxHp, col, 4 * s);
    if (snap.phase === "day" && opts.hoveredPlotId === b.plotId) { ctx.save(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(x, y, 25 * s, 0, 6.3); ctx.stroke(); ctx.restore(); }
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, e: any, lights: Light[]) {
    const def = ENEMIES[e.kind as keyof typeof ENEMIES];
    const x = this.wx(e.x), y = this.wy(e.y), s = this.ws(1);
    const grow = e.spawnT < 1 ? e.spawnT * e.spawnT * (3 - 2 * e.spawnT) : 1;
    const r = def.radius * s * grow;
    const bob = Math.abs(Math.sin(e.walk)) * 3 * s;
    const flash = e.flash > 0, slowed = e.slow > 0;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.32)"; ctx.beginPath(); ctx.ellipse(x, y + r * 0.7, r, r * 0.4, 0, 0, 6.3); ctx.fill();
    ctx.translate(x, y - bob);
    if (slowed) { ctx.shadowColor = "#7fd8ff"; ctx.shadowBlur = 12; }
    const base = flash ? "#ffffff" : def.color;
    const grd = ctx.createRadialGradient(-r * 0.3, -r * 0.4, 1, 0, 0, r);
    grd.addColorStop(0, flash ? "#fff" : this.shade(def.color, 34)); grd.addColorStop(1, flash ? "#ffcaca" : base);
    ctx.fillStyle = grd;
    // body shape per type
    if (e.kind === "runner") { ctx.beginPath(); ctx.ellipse(0, 0, r * 0.8, r, e.attackAnim ? 0.3 : 0, 0, 6.3); ctx.fill(); }
    else if (e.kind === "brute") { this.roundRect(ctx, -r, -r, r * 2, r * 2, r * 0.4); ctx.fill(); }
    else if (e.kind === "boss") {
      ctx.shadowColor = "#ff2d55"; ctx.shadowBlur = 24;
      ctx.fillStyle = this.shade(def.color, -20);
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.3 + this.t * 0.5; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); ctx.lineTo(Math.cos(a) * r * 1.45, Math.sin(a) * r * 1.45); ctx.lineTo(Math.cos(a + 0.3) * r, Math.sin(a + 0.3) * r); ctx.fill(); }
      ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.3); ctx.fill();
      lights.push({ x: e.x, y: e.y, r: 160, color: "255,45,85", a: 0.6 });
    } else { ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.3); ctx.fill(); }
    ctx.shadowBlur = 0;
    // eyes
    const ang = Math.atan2(e.vy || 0, e.vx || 1);
    const ex = Math.cos(ang) * r * 0.35, ey = Math.sin(ang) * r * 0.35;
    ctx.fillStyle = e.kind === "boss" ? "#ffe14e" : "#1b1020";
    ctx.beginPath(); ctx.arc(ex - r * 0.22, ey - r * 0.12, r * 0.16, 0, 6.3); ctx.arc(ex + r * 0.22, ey - r * 0.12, r * 0.16, 0, 6.3); ctx.fill();
    ctx.restore();
    const barW = e.kind === "boss" ? r * 2.6 : r * 2.2;
    if (e.hp < e.maxHp || e.kind === "boss") this.bar(ctx, x, y - r - 8 * s - bob, barW, e.hp / e.maxHp, e.kind === "boss" ? "#ff2d55" : "#ff6b6b", e.kind === "boss" ? 5 * s : 3.5 * s);
    if (e.kind !== "boss" && this.nightAmt > 0.2 && this.quality === "high") lights.push({ x: e.x, y: e.y, r: def.radius * 3, color: this.rgbOf(def.color), a: 0.32 });
  }

  private drawSoldier(ctx: CanvasRenderingContext2D, s: any) {
    const x = this.wx(s.x), y = this.wy(s.y), sc = this.ws(1);
    const moving = Math.hypot(s.vx, s.vy) > 0.1;
    const bob = moving ? Math.abs(Math.sin(this.t * 10)) * 2 * sc : 0;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.beginPath(); ctx.ellipse(x, y + 9 * sc, 8 * sc, 3 * sc, 0, 0, 6.3); ctx.fill();
    ctx.translate(x, y - bob);
    ctx.fillStyle = "#e3ebf6"; this.roundRect(ctx, -6 * sc, -10 * sc, 12 * sc, 18 * sc, 3 * sc); ctx.fill();
    ctx.fillStyle = "#8fa0bb"; ctx.fillRect(-6 * sc, -2 * sc, 12 * sc, 4 * sc);
    ctx.fillStyle = "#cfe0ff"; ctx.beginPath(); ctx.arc(0, -12 * sc, 4 * sc, 0, 6.3); ctx.fill();
    // shield
    ctx.fillStyle = "#9db4d6"; ctx.beginPath(); ctx.arc(7 * sc, -2 * sc, 4 * sc, 0, 6.3); ctx.fill();
    ctx.restore();
    if (s.hp < s.maxHp) this.bar(ctx, x, y - 16 * sc, 14 * sc, s.hp / s.maxHp, "#a0e0a0", 3 * sc);
  }

  private drawHero(ctx: CanvasRenderingContext2D, h: any, opts: RenderOpts, lights: Light[]) {
    const x = this.wx(h.x), y = this.wy(h.y), s = this.ws(1), r = HERO.radius * s;
    const color = HERO_COLORS[h.color % HERO_COLORS.length];
    const moving = Math.hypot(h.vx, h.vy) > 1;
    const bob = moving ? Math.abs(Math.sin(this.t * 12)) * 3 * s : Math.sin(this.t * 2) * 1.2 * s;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.beginPath(); ctx.ellipse(x, y + r * 0.8, r, r * 0.4, 0, 0, 6.3); ctx.fill();

    if (h.downed) {
      ctx.globalAlpha = 0.55; ctx.fillStyle = "#7a8290"; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.3); ctx.fill();
      ctx.globalAlpha = 1; ctx.fillStyle = "#fff"; ctx.font = `${13 * s}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("✕", x, y);
      ctx.restore();
      this.bar(ctx, x, y - r - 9 * s, r * 2.4, 1 - h.reviveTimer / HERO.reviveTime, "#7ef0a6", 4 * s);
      return;
    }
    const local = h.id === opts.localHeroId;
    if (local) { ctx.strokeStyle = color; ctx.globalAlpha = 0.55; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.arc(x, y + r * 0.75, r + 7 * s, 0, 6.3); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    if (h.dashTime > 0) { ctx.shadowColor = color; ctx.shadowBlur = 22; }
    ctx.translate(x, y - bob);
    // body
    const hurt = h.hurt > 0;
    const grd = ctx.createRadialGradient(-r * 0.3, -r * 0.4, 1, 0, 0, r);
    grd.addColorStop(0, hurt ? "#ffffff" : "#ffffff"); grd.addColorStop(1, hurt ? "#ff8a8a" : color);
    ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.3); ctx.fill();
    ctx.shadowBlur = 0;
    // class weapon, swings on attackAnim
    const swing = h.attackAnim > 0 ? Math.sin((1 - h.attackAnim) * Math.PI) : 0;
    ctx.save(); ctx.rotate(h.facing);
    if (h.cls === "knight") {
      ctx.rotate(-0.9 + swing * 1.8);
      ctx.strokeStyle = "#eaf2ff"; ctx.lineWidth = 3.4 * s; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(r * 0.4, 0); ctx.lineTo(r * 2.2, 0); ctx.stroke();
      ctx.fillStyle = "#c9d4e6"; ctx.beginPath(); ctx.arc(r * 2.2, 0, 2.4 * s, 0, 6.3); ctx.fill();
    } else if (h.cls === "ranger") {
      ctx.strokeStyle = "#caa06a"; ctx.lineWidth = 2.4 * s;
      ctx.beginPath(); ctx.arc(r * 0.9, 0, r * (1 - swing * 0.2), -1, 1); ctx.stroke();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.2 * s; ctx.beginPath(); ctx.moveTo(r * 0.6, -r * 0.8); ctx.lineTo(r * 0.6, r * 0.8); ctx.stroke();
    } else {
      ctx.strokeStyle = "#b9905a"; ctx.lineWidth = 2.6 * s; ctx.beginPath(); ctx.moveTo(r * 0.3, r * 0.6); ctx.lineTo(r * 1.4, -r * 1.2); ctx.stroke();
      ctx.shadowColor = "#7fd8ff"; ctx.shadowBlur = 10 + swing * 16; ctx.fillStyle = "#bfeeff";
      ctx.beginPath(); ctx.arc(r * 1.5, -r * 1.35, (2.6 + swing * 2) * s, 0, 6.3); ctx.fill(); ctx.shadowBlur = 0;
    }
    ctx.restore();
    // little eyes
    ctx.fillStyle = "#1b2030"; const fa = h.facing;
    ctx.beginPath(); ctx.arc(Math.cos(fa) * r * 0.3 - 2 * s, Math.sin(fa) * r * 0.3, 1.6 * s, 0, 6.3); ctx.arc(Math.cos(fa) * r * 0.3 + 2 * s, Math.sin(fa) * r * 0.3, 1.6 * s, 0, 6.3); ctx.fill();
    ctx.restore();
    this.bar(ctx, x, y - r - 11 * s - bob, r * 2.4, h.hp / h.maxHp, color, 4 * s);
    ctx.save(); ctx.fillStyle = "rgba(255,255,255,0.92)"; ctx.font = `700 ${Math.max(8, 11 * s)}px sans-serif`; ctx.textAlign = "center";
    ctx.fillText(h.name + (local ? " ⟵" : ""), x, y - r - 17 * s - bob); ctx.restore();
    if (this.nightAmt > 0.2) lights.push({ x: h.x, y: h.y, r: 150, color: this.rgbOf(color), a: 0.55 });
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, snap: GameSnapshot, lights: Light[]) {
    const seen = new Set<number>();
    for (const p of snap.projectiles) {
      seen.add(p.id);
      const x = this.wx(p.x), y = this.wy(p.y), s = this.ws(1);
      let color = "#fff2cc";
      if (p.kind === "cannon") color = "#ffb14e"; else if (p.kind === "frost") color = "#7fd8ff";
      else if (p.kind === "magebolt") color = "#9d7bff"; else if (p.kind === "heroshot") color = HERO_COLORS[(p.color || 0) % HERO_COLORS.length];
      else if (p.kind === "enemy") color = "#ff5a7a";
      // trail
      const prev = this.trails.get(p.id);
      if (prev) { ctx.save(); ctx.strokeStyle = color; ctx.globalAlpha = 0.5; ctx.lineWidth = (p.kind === "cannon" ? 5 : 3) * s; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(this.wx(prev.x), this.wy(prev.y)); ctx.lineTo(x, y); ctx.stroke(); ctx.restore(); }
      this.trails.set(p.id, { x: p.x, y: p.y });
      ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 10; ctx.fillStyle = color;
      const rr = (p.kind === "cannon" ? 5 : p.kind === "magebolt" ? 4.5 : 3) * s;
      const ang = Math.atan2(p.vy, p.vx);
      ctx.translate(x, y); ctx.rotate(ang); ctx.beginPath(); ctx.ellipse(0, 0, rr * 2, rr, 0, 0, 6.3); ctx.fill(); ctx.restore();
      if (this.nightAmt > 0.2) lights.push({ x: p.x, y: p.y, r: 60, color: this.rgbOf(color), a: 0.4 });
    }
    // cleanup stale trails
    if (this.trails.size > seen.size + 40) for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);
  }

  private drawParticles(ctx: CanvasRenderingContext2D) {
    for (const p of this.particles) {
      const x = this.wx(p.x), y = this.wy(p.y), a = Math.max(0, p.life / p.max);
      ctx.save(); ctx.globalAlpha = a;
      if (p.ring) { ctx.strokeStyle = p.color; ctx.lineWidth = 3; ctx.globalAlpha = a * 0.85; ctx.beginPath(); ctx.arc(x, y, this.ws(p.ringMax) * (1 - a) + 3, 0, 6.3); ctx.stroke(); }
      else { ctx.shadowColor = p.color; ctx.shadowBlur = 6; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(x, y, this.ws(p.size), 0, 6.3); ctx.fill(); }
      ctx.restore();
    }
  }

  private drawFloats(ctx: CanvasRenderingContext2D) {
    for (const f of this.floats) {
      const x = this.wx(f.x), y = this.wy(f.y), a = Math.max(0, Math.min(1, f.life / f.max * 1.5));
      ctx.save(); ctx.globalAlpha = a; ctx.font = `900 ${this.ws(f.size)}px ui-sans-serif, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.strokeText(f.text, x, y); ctx.fillStyle = f.color; ctx.fillText(f.text, x, y);
      ctx.restore();
    }
  }

  // ---- lighting & bloom -------------------------------------------------
  private applyLighting(ctx: CanvasRenderingContext2D, lights: Light[]) {
    // Light buffer is a multiply mask: dark (≈night ambient) where unlit, bright/warm
    // where lit. Opaque base fill self-clears each frame.
    const lc = this.lightCtx, lw = this.lightBuf.width, lh = this.lightBuf.height;
    const n = this.nightAmt;
    const k = 0.5 * this.dpr;
    // ambient brightness floor: bright by day, deep moonlit blue by night
    const br = Math.round(70 + (1 - n) * 185);
    const bg = Math.round(82 + (1 - n) * 173);
    const bb = Math.round(120 + (1 - n) * 135);
    lc.globalCompositeOperation = "source-over"; lc.globalAlpha = 1;
    lc.fillStyle = `rgb(${br},${bg},${bb})`; lc.fillRect(0, 0, lw, lh);
    // add light pools (toward warm white) additively
    lc.globalCompositeOperation = "lighter";
    for (const li of lights) {
      const lx = this.wx(li.x) * k, ly = this.wy(li.y) * k, lr = Math.max(3, this.ws(li.r) * k);
      const g = lc.createRadialGradient(lx, ly, 0, lx, ly, lr);
      const a = li.a * (0.5 + 0.5 * n);
      g.addColorStop(0, `rgba(${li.color},${a})`); g.addColorStop(0.5, `rgba(${li.color},${a * 0.4})`); g.addColorStop(1, `rgba(${li.color},0)`);
      lc.fillStyle = g; lc.beginPath(); lc.arc(lx, ly, lr, 0, 6.3); lc.fill();
    }
    lc.globalCompositeOperation = "source-over";
    ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.lightBuf, 0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    ctx.restore();
  }

  private applyBloom(ctx: CanvasRenderingContext2D, snap: GameSnapshot, lights: Light[]) {
    const gc = this.glowCtx, gw = this.glowBuf.width, gh = this.glowBuf.height;
    gc.setTransform(1, 0, 0, 1, 0, 0); gc.clearRect(0, 0, gw, gh);
    const k = 0.5 * this.dpr;
    gc.save(); gc.scale(k, k);
    // glowing things: projectiles, particles (bright), portals
    for (const p of snap.projectiles) {
      let color = "255,242,200"; if (p.kind === "cannon") color = "255,177,78"; else if (p.kind === "frost") color = "127,216,255"; else if (p.kind === "magebolt") color = "157,123,255"; else if (p.kind === "enemy") color = "255,90,122"; else if (p.kind === "heroshot") color = this.rgbOf(HERO_COLORS[(p.color || 0) % HERO_COLORS.length]);
      gc.fillStyle = `rgb(${color})`; gc.beginPath(); gc.arc(this.wx(p.x), this.wy(p.y), this.ws(5), 0, 6.3); gc.fill();
    }
    for (const pt of this.particles) { if (pt.ring) continue; gc.fillStyle = pt.color; gc.globalAlpha = Math.max(0, pt.life / pt.max) * 0.8; gc.beginPath(); gc.arc(this.wx(pt.x), this.wy(pt.y), this.ws(pt.size), 0, 6.3); gc.fill(); }
    gc.globalAlpha = 1;
    gc.restore();
    // blur + composite
    ctx.save();
    try {
      if (this.bloomOk) ctx.filter = "blur(6px)";
      ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.85;
      ctx.drawImage(this.glowBuf, 0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
      ctx.filter = "none";
    } catch { this.bloomOk = false; ctx.filter = "none"; }
    ctx.restore();
    void lights;
  }

  private drawVignette(ctx: CanvasRenderingContext2D) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.36, w / 2, h / 2, h * 0.92);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${0.3 + this.nightAmt * 0.28})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }

  // ---- helpers ----------------------------------------------------------
  private bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, frac: number, color: string, h = 4) {
    frac = Math.max(0, Math.min(1, frac));
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.55)"; this.roundRect(ctx, x - w / 2 - 1, y - 1, w + 2, h + 2, (h + 2) / 2); ctx.fill();
    const g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0); g.addColorStop(0, this.shade(color, -10)); g.addColorStop(1, this.shade(color, 30));
    ctx.fillStyle = g; this.roundRect(ctx, x - w / 2, y, w * frac, h, h / 2); ctx.fill();
    ctx.restore();
  }
  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  private shade(hex: string, amt: number) {
    if (hex[0] !== "#") return hex;
    const c = hex.replace("#", ""); let r = parseInt(c.substring(0, 2), 16), g = parseInt(c.substring(2, 4), 16), b = parseInt(c.substring(4, 6), 16);
    r = Math.max(0, Math.min(255, r + amt)); g = Math.max(0, Math.min(255, g + amt)); b = Math.max(0, Math.min(255, b + amt));
    return `rgb(${r},${g},${b})`;
  }
  private rgbOf(hex: string) {
    const c = hex.replace("#", ""); return `${parseInt(c.substring(0, 2), 16)},${parseInt(c.substring(2, 4), 16)},${parseInt(c.substring(4, 6), 16)}`;
  }
}
