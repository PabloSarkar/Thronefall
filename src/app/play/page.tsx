"use client";
import { Suspense, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { GameController, type MemberInfo } from "@/game/controller";
import { NetClient, type RoomMember } from "@/game/net";
import { Renderer } from "@/game/renderer";
import { AudioEngine } from "@/game/audio";
import { BUILD_ORDER, BUILDINGS, ENEMIES, HERO_CLASSES, HERO_COLORS, waveForNight } from "@/game/content";
import type { BuildingKind, GameSnapshot, HeroClass } from "@/game/types";

type Stage = "connecting" | "loadout" | "lobby" | "playing" | "error";
const CLASSES: HeroClass[] = ["knight", "ranger", "mage"];

export default function PlayPage() {
  return (
    <Suspense fallback={<div className="game-root" />}>
      <Play />
    </Suspense>
  );
}

function Play() {
  const router = useRouter();
  const params = useSearchParams();
  const mode = (params.get("mode") || "solo") as "solo" | "host" | "join";
  const name = params.get("name") || "Knight";
  const joinCode = (params.get("code") || "").toUpperCase();

  const [stage, setStage] = useState<Stage>("connecting");
  const stageRef = useRef<Stage>("connecting");
  const setStageS = (s: Stage) => { stageRef.current = s; setStage(s); };
  const [errMsg, setErrMsg] = useState("");
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [roomCode, setRoomCode] = useState("");
  const [selfId, setSelfId] = useState("solo");
  const [hostId, setHostId] = useState("solo");
  const [cls, setCls] = useState<HeroClass>("knight");
  const [classMap, setClassMap] = useState<Record<string, HeroClass>>({});

  const netRef = useRef<NetClient | null>(null);
  const ctrlRef = useRef<GameController | null>(null);

  useEffect(() => {
    const savedCls = (typeof window !== "undefined" && localStorage.getItem("nw_class")) as HeroClass | null;
    if (savedCls && CLASSES.includes(savedCls)) setCls(savedCls);

    if (mode === "solo") { setStageS("loadout"); return; }

    const net = new NetClient({
      onError: (_c, m) => { setErrMsg(m); setStageS("error"); },
      onRoom: (info) => { setRoomCode(info.code); setSelfId(info.selfId); setHostId(info.hostId); setMembers(info.members); setStageS("lobby"); net.send({ k: "class", cls: savedCls || "knight" }); },
      onPeerJoin: () => { setMembers([...net.members]); net.send({ k: "class", cls: (localStorage.getItem("nw_class") as HeroClass) || "knight" }); },
      onPeerLeave: () => setMembers([...net.members]),
      onPeerRename: () => setMembers([...net.members]),
      onHost: (id) => setHostId(id),
      onMsg: (from, data) => { if (data?.k === "class") setClassMap((m) => ({ ...m, [from]: data.cls })); },
      onStart: (seed) => {
        if (!ctrlRef.current) {
          ctrlRef.current = new GameController("client", { net, localPlayerId: net.selfId, seed });
          setStageS("playing");
        }
      },
      onClose: () => { if (stageRef.current === "lobby" || stageRef.current === "connecting") { setErrMsg("Connection lost."); setStageS("error"); } },
    });
    netRef.current = net;
    net.connect();
    (net as any).h.onConnect = () => { if (mode === "host") net.create(name); else net.join(joinCode, name); };
    return () => { net.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickClass = (c: HeroClass) => {
    setCls(c); localStorage.setItem("nw_class", c);
    setClassMap((m) => ({ ...m, [selfId]: c }));
    netRef.current?.send({ k: "class", cls: c });
  };

  const startSolo = () => {
    ctrlRef.current = new GameController("solo", {
      localPlayerId: "solo", members: [{ id: "solo", name, color: 0, cls }], seed: (Math.random() * 1e9) | 0,
    });
    setStageS("playing");
  };

  const startHost = useCallback(() => {
    const net = netRef.current!;
    const seed = (Math.random() * 1e9) | 0;
    const mem: MemberInfo[] = net.members.map((m) => ({ id: m.id, name: m.name, color: m.color, cls: m.id === net.selfId ? cls : (classMap[m.id] || "knight") }));
    ctrlRef.current = new GameController("host", { net, localPlayerId: net.selfId, seed, members: mem });
    net.start(seed);
    setStageS("playing");
  }, [cls, classMap]);

  if (stage === "error") return <Centered><h1 className="display big" style={{ fontSize: 54 }}>Oops</h1><p className="sub2">{errMsg}</p><button className="btn btn-primary" onClick={() => router.push("/")}>← Back to menu</button></Centered>;
  if (stage === "connecting") return <Centered><div className="spinner" /><p className="sub2">{mode === "host" ? "Creating room…" : "Joining room…"}</p></Centered>;

  if (stage === "loadout") {
    return (
      <Centered wide>
        <div className="brand" style={{ justifyContent: "center", marginBottom: 6 }}><span className="logo">⚔</span><span>NIGHTWARD</span></div>
        <h2 className="display" style={{ margin: "6px 0 2px" }}>Choose your champion</h2>
        <p className="sub2" style={{ marginTop: 0 }}>Welcome, {name}. Pick a hero, then hold the night.</p>
        <ClassPicker selected={cls} onSelect={pickClass} />
        <div className="cta-row" style={{ marginTop: 18 }}>
          <button className="btn btn-ghost" onClick={() => router.push("/")}>← Menu</button>
          <button className="btn btn-primary" onClick={startSolo}>Begin →</button>
        </div>
      </Centered>
    );
  }

  if (stage === "lobby") {
    return <Lobby code={roomCode} members={members} selfId={selfId} hostId={hostId} cls={cls} classMap={classMap} onPick={pickClass} onStart={startHost} onLeave={() => { netRef.current?.close(); router.push("/"); }} />;
  }

  if (!ctrlRef.current) return <Centered><div className="spinner" /><p className="sub2">Loading…</p></Centered>;
  return <GameScreen controller={ctrlRef.current} onLeave={() => { netRef.current?.close(); router.push("/"); }} />;
}

function Centered({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="game-root">
      <div className="bg-stars" /><div className="bg-grid" />
      <div className="overlay"><div style={{ maxWidth: wide ? 760 : 480, width: "100%" }}>{children}</div></div>
    </div>
  );
}

// ============================== CLASS PICKER ==============================
function ClassPicker({ selected, onSelect }: { selected: HeroClass; onSelect: (c: HeroClass) => void }) {
  return (
    <div className="class-grid">
      {CLASSES.map((c) => {
        const d = HERO_CLASSES[c];
        return (
          <button key={c} className={`class-card ${selected === c ? "active" : ""}`} onClick={() => onSelect(c)}>
            <div className="cc-icon">{d.icon}</div>
            <div className="cc-name">{d.name}</div>
            <div className="cc-blurb">{d.blurb}</div>
            <div className="cc-stats">
              <span>❤️ {d.maxHp}</span><span>👟 {Math.round(d.speed / 24)}</span><span>🎯 {d.range > 100 ? "Far" : "Melee"}</span>
            </div>
            <div className="cc-ability">{d.abilityIcon} <b>{d.abilityName}</b> — {d.abilityDesc}</div>
          </button>
        );
      })}
    </div>
  );
}

// ============================== LOBBY =====================================
function Lobby({ code, members, selfId, hostId, cls, classMap, onPick, onStart, onLeave }: {
  code: string; members: RoomMember[]; selfId: string; hostId: string; cls: HeroClass;
  classMap: Record<string, HeroClass>; onPick: (c: HeroClass) => void; onStart: () => void; onLeave: () => void;
}) {
  const isHost = selfId === hostId;
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <div className="game-root">
      <div className="bg-stars" /><div className="bg-grid" />
      <div className="wrap" style={{ paddingTop: 36, paddingBottom: 40, maxHeight: "100vh", overflowY: "auto" }}>
        <div className="lobby" style={{ maxWidth: 760 }}>
          <div className="brand" style={{ justifyContent: "center", marginBottom: 6 }}><span className="logo">⚔</span><span>NIGHTWARD</span></div>
          <p style={{ textAlign: "center", color: "var(--text-dim)", margin: "6px 0 2px" }}>Share this code:</p>
          <div className="roomcode">{code}</div>
          <div style={{ textAlign: "center", marginBottom: 8 }}><button className="copy-btn" onClick={copy}>{copied ? "Copied!" : "Copy code"}</button></div>

          <div className="member-list">
            {members.map((m) => {
              const mc = m.id === selfId ? cls : classMap[m.id];
              return (
                <div className="member" key={m.id}>
                  <span className="swatch" style={{ background: HERO_COLORS[m.color % HERO_COLORS.length] }} />
                  <span>{m.name}</span>
                  <span style={{ color: "var(--text-dim)", fontSize: 13 }}>{mc ? `${HERO_CLASSES[mc].icon} ${HERO_CLASSES[mc].name}` : "choosing…"}</span>
                  {m.id === hostId ? <span className="host-badge">★ HOST</span> : m.id === selfId ? <span className="you">YOU</span> : null}
                </div>
              );
            })}
            {Array.from({ length: Math.max(0, 4 - members.length) }).map((_, i) => (
              <div className="member" key={"e" + i} style={{ opacity: 0.4 }}><span className="swatch" style={{ background: "#33405e" }} /><span style={{ color: "var(--text-dim)" }}>Waiting for player…</span></div>
            ))}
          </div>

          <h3 style={{ textAlign: "center", margin: "10px 0 4px" }}>Your champion</h3>
          <ClassPicker selected={cls} onSelect={onPick} />

          <div style={{ marginTop: 16 }}>
            {isHost ? (
              <button className="btn btn-primary" style={{ width: "100%", fontSize: 18 }} onClick={onStart}>▶ Start the siege ({members.length} {members.length === 1 ? "player" : "players"})</button>
            ) : (
              <p style={{ textAlign: "center", color: "var(--text-dim)" }}><span className="spinner" style={{ width: 22, height: 22, display: "inline-block", verticalAlign: "middle", margin: "0 8px" }} />Waiting for the host…</p>
            )}
            <button className="btn btn-ghost" style={{ width: "100%", marginTop: 10 }} onClick={onLeave}>← Leave</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================== GAME ======================================
function GameScreen({ controller, onLeave }: { controller: GameController; onLeave: () => void; }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const keys = useRef<Record<string, boolean>>({});
  const pointer = useRef<{ down: boolean; x: number; y: number }>({ down: false, x: 0, y: 0 });
  const ui = useRef<{ build: BuildingKind | null; hover: number | null; selected: number | null }>({ build: null, hover: null, selected: null });
  const [, force] = useReducer((x) => x + 1, 0);
  const [hud, setHud] = useState<GameSnapshot>(controller.getSnapshot());
  const toasts = useRef<{ id: number; text: string }[]>([]);
  const paused = useRef(false);
  const [showPause, setShowPause] = useState(false);
  const [vol, setVol] = useState({ master: 0.9, music: 0.32, sfx: 0.7 });
  const [quality, setQuality] = useState<"high" | "low">("high");
  const settings = useRef({ vol, quality });
  settings.current = { vol, quality };
  const hintSeen = useRef(false);

  const setBuild = (k: BuildingKind | null) => { ui.current.build = k; ui.current.selected = null; force(); };
  const selectPlot = (id: number | null) => { ui.current.selected = id; ui.current.build = null; force(); };
  const pushToast = (text: string) => { const id = Date.now() + Math.random(); toasts.current = [...toasts.current, { id, text }].slice(-3); force(); setTimeout(() => { toasts.current = toasts.current.filter((t) => t.id !== id); force(); }, 2800); };

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) { const a = new AudioEngine(); a.init(); a.setVolume(settings.current.vol.master); a.setMusicVol(settings.current.vol.music); a.setSfxVol(settings.current.vol.sfx); a.startMusic("day"); audioRef.current = a; }
    else audioRef.current.resume();
  }, []);

  useEffect(() => { const a = audioRef.current; if (a) { a.setVolume(vol.master); a.setMusicVol(vol.music); a.setSfxVol(vol.sfx); } }, [vol]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const renderer = new Renderer(canvas);
    rendererRef.current = renderer;
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);

    const kd = (e: KeyboardEvent) => {
      ensureAudio();
      const key = e.key.toLowerCase();
      if (e.key === " ") e.preventDefault();
      if (key === "escape") { setShowPause((p) => { const np = !p; paused.current = np; return np; }); return; }
      keys.current[key] = true;
    };
    const ku = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);

    let raf = 0, last = performance.now(), hudAcc = 0;
    const loop = (now: number) => {
      let dt = Math.min(0.05, (now - last) / 1000); last = now;
      const k = keys.current;
      let mx = (k["d"] || k["arrowright"] ? 1 : 0) - (k["a"] || k["arrowleft"] ? 1 : 0);
      let my = (k["s"] || k["arrowdown"] ? 1 : 0) - (k["w"] || k["arrowup"] ? 1 : 0);
      const snapNow = controller.getSnapshot();
      if (pointer.current.down && mx === 0 && my === 0 && ui.current.build === null) {
        const world = renderer.screenToWorld(pointer.current.x, pointer.current.y);
        const me = snapNow.heroes.find((h) => h.id === controller.localHeroId);
        if (me) { const dx = world.x - me.x, dy = world.y - me.y; if (Math.hypot(dx, dy) > 18) { mx = dx; my = dy; } }
      }
      const ability = !!(k[" "] || k["shift"]);
      controller.setLocalInput({ move: { x: mx, y: my }, aim: { x: 0, y: 0 }, attack: true, ability });

      const frozen = paused.current && controller.mode === "solo";
      if (!frozen) controller.update(dt);
      const snap = controller.getSnapshot();

      const events = controller.takeEvents();
      for (const ev of events) {
        if (ev.type === "phase") {
          if (ev.k === "night") { audioRef.current?.setMusicMode("night"); pushToast(`🌙 Night ${snap.night} — brace yourselves!`); }
          else if (ev.k === "day") { audioRef.current?.setMusicMode("day"); pushToast(`☀️ Dawn. Fortify your keep!`); }
        }
        if (ev.type === "gold" && ev.v) pushToast(`＋${ev.v} gold earned`);
      }
      renderer.consumeEvents(events, (n) => audioRef.current?.sfx(n));
      renderer.render(snap, frozen ? 0.0001 : dt, {
        hoveredPlotId: ui.current.hover, buildKind: ui.current.build, localHeroId: controller.localHeroId,
        mouse: null, showRanges: true, gold: snap.gold, quality: settings.current.quality,
      });

      hudAcc += dt; if (hudAcc >= 0.08) { hudAcc = 0; setHud(snap); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku); audioRef.current?.stopMusic(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const findPlot = (sx: number, sy: number) => {
    const r = rendererRef.current!; const w = r.screenToWorld(sx, sy); const snap = controller.getSnapshot();
    let best: number | null = null, bd = 30;
    for (const p of snap.plots) { const d = Math.hypot(p.x - w.x, p.y - w.y); if (d < bd) { bd = d; best = p.id; } }
    return best;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    pointer.current.x = e.clientX - rect.left; pointer.current.y = e.clientY - rect.top;
    const snap = controller.getSnapshot();
    if (snap.phase === "day") { const id = findPlot(pointer.current.x, pointer.current.y); if (id !== ui.current.hover) { ui.current.hover = id; } }
    else if (ui.current.hover !== null) ui.current.hover = null;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    ensureAudio();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    pointer.current = { down: true, x: sx, y: sy };
    const snap = controller.getSnapshot();
    if (snap.phase === "day") {
      const id = findPlot(sx, sy);
      if (id == null) { selectPlot(null); return; }
      const plot = snap.plots.find((p) => p.id === id)!;
      if (plot.building) { selectPlot(id); return; }
      if (ui.current.build) { const def = BUILDINGS[ui.current.build]; if (def.plot === plot.type) controller.command("build", { plotId: id, kind: ui.current.build }); }
      else selectPlot(null);
    }
  };
  const onPointerUp = () => { pointer.current.down = false; };

  const phase = hud.phase;
  const selectedPlot = ui.current.selected != null ? hud.plots.find((p) => p.id === ui.current.selected) : null;
  const me = hud.heroes.find((h) => h.id === controller.localHeroId);
  const meCls = me ? HERO_CLASSES[me.cls] : null;
  const abilityReady = me ? me.abilityCd <= 0 : false;
  const nextWave = waveForNight(hud.night);
  const ended = phase === "victory" || phase === "defeat";

  return (
    <div className="game-root">
      <canvas ref={canvasRef} className="game-canvas" onPointerMove={onPointerMove} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerLeave={onPointerUp} onContextMenu={(e) => { e.preventDefault(); setBuild(null); selectPlot(null); }} />

      <div className="hud">
        <div className="topbar">
          <div className="chip gold">💰 {hud.gold}</div>
          <div className={`chip ${phase === "night" ? "night" : ""}`}>{phase === "night" ? "🌙" : "☀️"} {hud.endless ? "Endless " : "Night "}{hud.night}{!hud.endless && <span className="lbl">/ {hud.maxNight}</span>}</div>
          {phase === "night" && <div className="chip danger">👹 {hud.waveRemaining}</div>}
          <div className="chip" style={{ color: "var(--accent-2)" }}>★ {hud.score}</div>
          <button className="chip" style={{ cursor: "pointer" }} onClick={() => { setShowPause(true); paused.current = true; }}>⚙</button>
        </div>

        <div className="keepbar-wrap">
          <div className="keepbar"><div style={{ width: `${(hud.keep.hp / hud.keep.maxHp) * 100}%` }} /></div>
          <div className="keepbar-label">🏰 KEEP · {Math.ceil(hud.keep.hp)} / {hud.keep.maxHp} · Lv {hud.keep.level}</div>
        </div>

        <div className="players-panel">
          {hud.heroes.map((h) => (
            <div className="player-tag" key={h.id}>
              <span className="swatch" style={{ background: HERO_COLORS[h.color % HERO_COLORS.length] }} />
              <span>{HERO_CLASSES[h.cls].icon} {h.name}{h.id === controller.localHeroId ? " (you)" : ""}</span>
              <span className="hpmini"><div style={{ width: `${(h.hp / h.maxHp) * 100}%`, background: h.downed ? "#ff5a7a" : HERO_COLORS[h.color % HERO_COLORS.length] }} /></span>
              {h.downed && <span style={{ color: "var(--danger)", fontSize: 11 }}>DOWN</span>}
            </div>
          ))}
        </div>

        <div className="toast-zone">{toasts.current.map((t) => <div className="toast" key={t.id}>{t.text}</div>)}</div>

        {/* night intro telegraph */}
        {phase === "night" && hud.intro > 0 && (
          <div className="intro-banner">
            <div className="ib-night">NIGHT {hud.night}</div>
            <div className="ib-sub">The horde gathers… {Math.ceil(hud.intro)}</div>
          </div>
        )}

        {/* day controls */}
        {phase === "day" && !ended && (
          <>
            <div className="wave-preview">
              <span className="wp-label">Incoming Night {hud.night}:</span>
              {nextWave.map((w) => (
                <span className="wp-chip" key={w.kind}><span className="wp-dot" style={{ background: ENEMIES[w.kind].color }} />{w.count}× {w.kind}</span>
              ))}
            </div>
            <button className="begin-btn" onClick={() => { ensureAudio(); controller.command("begin"); }}>⚔ Begin Night {hud.night}</button>
            <div className="buildbar">
              {BUILD_ORDER.map((kind) => {
                const def = BUILDINGS[kind]; const afford = hud.gold >= def.cost;
                return (
                  <button key={kind} className={`build-btn ${ui.current.build === kind ? "active" : ""}`} disabled={!afford} onClick={() => setBuild(ui.current.build === kind ? null : kind)} title={def.desc}>
                    <div className="ico">{def.icon}</div><div className="nm">{def.name}</div><div className="cost">💰{def.cost}</div>
                  </button>
                );
              })}
              <button className="build-btn" disabled={hud.gold < 80 * hud.keep.level} onClick={() => controller.command("keep")} title="Reinforce the keep: +350 max HP.">
                <div className="ico">🏰</div><div className="nm">Keep</div><div className="cost">💰{80 * hud.keep.level}</div>
              </button>
            </div>
          </>
        )}

        {/* inspect */}
        {phase === "day" && selectedPlot?.building && (() => {
          const b = selectedPlot.building!; const def = BUILDINGS[b.kind];
          const upCost = Math.round(def.cost * def.upgradeCostMul * b.level + def.cost * 0.5);
          const canUp = b.level < def.maxLevel && hud.gold >= upCost;
          return (
            <div className="inspect">
              <h4>{def.icon} {def.name} <span className="lvl">Lv {b.level}/{def.maxLevel}</span></h4>
              <p>{def.desc}</p>
              {def.damage && <div className="stat"><span>Damage</span><span>{Math.round(def.damage * (1 + (b.level - 1) * 0.6))}</span></div>}
              {def.range && <div className="stat"><span>Range</span><span>{Math.round(def.range * (1 + (b.level - 1) * 0.08))}</span></div>}
              {def.fireRate && <div className="stat"><span>Fire rate</span><span>{(def.fireRate * (1 + (b.level - 1) * 0.25)).toFixed(1)}/s</span></div>}
              {def.income && <div className="stat"><span>Income</span><span>+{Math.round(def.income * (1 + (b.level - 1) * 0.6))}/night</span></div>}
              <div className="stat"><span>HP</span><span>{Math.round(b.hp)}/{b.maxHp}</span></div>
              <div className="actions">
                <button className="up" disabled={!canUp} onClick={() => controller.command("upgrade", { plotId: b.plotId })}>{b.level >= def.maxLevel ? "MAX" : `⬆ 💰${upCost}`}</button>
                <button className="sell" onClick={() => { controller.command("sell", { plotId: b.plotId }); selectPlot(null); }}>Sell</button>
              </div>
            </div>
          );
        })()}

        {/* ability + controls */}
        {phase === "night" && meCls && (
          <div className="ability-dock">
            <div className={`ability-orb ${abilityReady ? "ready" : ""}`}>
              <div className="ao-icon">{meCls.abilityIcon}</div>
              {!abilityReady && me && <div className="ao-cd" style={{ height: `${Math.min(100, (me.abilityCd / me.abilityMax) * 100)}%` }} />}
              <div className="ao-key">SPACE</div>
            </div>
            <div className="ability-info"><b>{meCls.abilityName}</b><span>{abilityReady ? "Ready!" : `${me!.abilityCd.toFixed(1)}s`}</span></div>
          </div>
        )}
        {phase === "night" && (
          <div className="help-panel">
            <b>Move</b> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / click-hold · <b>{meCls?.abilityName}</b> <kbd>Space</kbd><br />
            You auto-attack the nearest foe. Protect the keep at all costs!
            {me?.downed && <div style={{ color: "var(--danger)", marginTop: 6 }}>You&apos;re down — stay near an ally to revive faster.</div>}
          </div>
        )}

        {/* first-time hint */}
        {phase === "day" && hud.night === 1 && !hintSeen.current && (
          <div className="hint-card">
            <button className="hint-x" onClick={() => { hintSeen.current = true; force(); }}>✕</button>
            <b>👋 Welcome to Nightward</b>
            <p>Click a glowing plot, then pick a tower from the bar below to build. Surround your keep, then press <b>Begin Night</b>. You also control a hero — move with <kbd>WASD</kbd>.</p>
          </div>
        )}

        {/* mobile dash */}
        <div className="mobile-controls">
          <button className="dash-btn" onPointerDown={(e) => { e.stopPropagation(); keys.current[" "] = true; setTimeout(() => (keys.current[" "] = false), 120); }}>⚡</button>
        </div>

        {/* results */}
        {ended && (
          <div className="overlay">
            <div className="result-card">
              <h1 className="display big" style={{ color: phase === "victory" ? "var(--good)" : "var(--danger)" }}>{phase === "victory" ? "Victory!" : "The Keep Has Fallen"}</h1>
              <p className="sub2">{phase === "victory" ? "You survived all ten nights. The realm is saved." : `Overrun on night ${hud.night}. The darkness wins… this time.`}</p>
              <div className="result-stats">
                <div><span>{hud.score}</span>Score</div>
                <div><span>{hud.endless ? hud.night : Math.min(hud.night, hud.maxNight)}</span>Nights</div>
                <div><span>{hud.totalKills}</span>Kills</div>
              </div>
              <div className="cta-row" style={{ marginTop: 18 }}>
                {phase === "victory" && controller.mode !== "client" && <button className="btn btn-primary" onClick={() => controller.command("endless")}>♾ Endless Mode →</button>}
                <button className="btn btn-ghost" onClick={onLeave}>← Menu</button>
              </div>
            </div>
          </div>
        )}

        {/* pause / settings */}
        {showPause && (
          <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowPause(false); paused.current = false; } }}>
            <div className="modal" style={{ maxWidth: 380 }}>
              <h3>⚙ Settings</h3>
              <p className="muted">{controller.mode === "solo" ? "Game paused." : "Adjust your settings."}</p>
              <Slider label="Master" v={vol.master} on={(x) => setVol((s) => ({ ...s, master: x }))} />
              <Slider label="Music" v={vol.music} on={(x) => setVol((s) => ({ ...s, music: x }))} />
              <Slider label="Effects" v={vol.sfx} on={(x) => setVol((s) => ({ ...s, sfx: x }))} />
              <div className="field"><label>Graphics quality</label>
                <div className="row">
                  <button className={`btn ${quality === "high" ? "btn-primary" : "btn-ghost"}`} style={{ flex: 1, padding: 10 }} onClick={() => setQuality("high")}>High</button>
                  <button className={`btn ${quality === "low" ? "btn-primary" : "btn-ghost"}`} style={{ flex: 1, padding: 10 }} onClick={() => setQuality("low")}>Low</button>
                </div>
              </div>
              <div className="help-panel" style={{ position: "static", maxWidth: "none", margin: "6px 0 14px" }}>
                <b>Controls:</b> Move <kbd>WASD</kbd>, Ability <kbd>Space</kbd>, Pause <kbd>Esc</kbd>. Build on glowing plots during the day.
              </div>
              <div className="row">
                <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onLeave}>Leave game</button>
                <button className="btn btn-primary" style={{ flex: 2 }} onClick={() => { setShowPause(false); paused.current = false; }}>Resume</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Slider({ label, v, on }: { label: string; v: number; on: (x: number) => void }) {
  return (
    <div className="field" style={{ marginBottom: 10 }}>
      <label>{label} · {Math.round(v * 100)}%</label>
      <input type="range" min={0} max={1} step={0.01} value={v} onChange={(e) => on(parseFloat(e.target.value))} style={{ width: "100%" }} />
    </div>
  );
}
