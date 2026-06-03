"use client";
import { Suspense, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { GameController, type Mode } from "@/game/controller";
import { NetClient, type RoomMember } from "@/game/net";
import { Renderer } from "@/game/renderer";
import { AudioEngine } from "@/game/audio";
import { BUILD_ORDER, BUILDINGS, HERO_COLORS } from "@/game/content";
import type { BuildingKind, GameSnapshot } from "@/game/types";

type Stage = "connecting" | "lobby" | "playing" | "error";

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
  const [errMsg, setErrMsg] = useState("");
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [roomCode, setRoomCode] = useState("");
  const [selfId, setSelfId] = useState("solo");
  const [hostId, setHostId] = useState("solo");

  const netRef = useRef<NetClient | null>(null);
  const ctrlRef = useRef<GameController | null>(null);

  // ---- connection / lobby setup ----------------------------------------
  useEffect(() => {
    if (mode === "solo") {
      ctrlRef.current = new GameController("solo", {
        localPlayerId: "solo",
        members: [{ id: "solo", name, color: 0 }],
        seed: (Math.random() * 1e9) | 0,
      });
      setStage("playing");
      return;
    }

    const net = new NetClient({
      onError: (_c, m) => { setErrMsg(m); setStage("error"); },
      onRoom: (info) => {
        setRoomCode(info.code); setSelfId(info.selfId); setHostId(info.hostId);
        setMembers(info.members); setStage("lobby");
      },
      onPeerJoin: () => setMembers([...net.members]),
      onPeerLeave: () => setMembers([...net.members]),
      onPeerRename: () => setMembers([...net.members]),
      onHost: (id) => setHostId(id),
      onStart: (seed) => {
        // client side: build a client controller and begin rendering
        if (!ctrlRef.current) {
          ctrlRef.current = new GameController("client", { net, localPlayerId: net.selfId, seed });
          setStage("playing");
        }
      },
      onClose: () => { if (stage !== "playing") { setErrMsg("Connection lost."); setStage("error"); } },
    });
    netRef.current = net;
    net.connect();
    const onOpen = () => { if (mode === "host") net.create(name); else net.join(joinCode, name); };
    // connect handler
    (net as any).h.onConnect = onOpen;

    return () => { net.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startGame = useCallback(() => {
    const net = netRef.current!;
    const seed = (Math.random() * 1e9) | 0;
    ctrlRef.current = new GameController("host", {
      net, localPlayerId: net.selfId, seed, members: net.members,
    });
    net.start(seed);
    setStage("playing");
  }, []);

  if (stage === "error") {
    return (
      <div className="game-root">
        <div className="bg-stars" />
        <div className="overlay">
          <div>
            <h1 className="display big" style={{ fontSize: 56 }}>Oops</h1>
            <p className="sub2">{errMsg}</p>
            <button className="btn btn-primary" onClick={() => router.push("/")}>← Back to menu</button>
          </div>
        </div>
      </div>
    );
  }

  if (stage === "connecting") {
    return (
      <div className="game-root">
        <div className="bg-stars" />
        <div className="overlay">
          <div>
            <div className="spinner" />
            <p className="sub2">{mode === "host" ? "Creating room…" : "Joining room…"}</p>
          </div>
        </div>
      </div>
    );
  }

  if (stage === "lobby") {
    return (
      <Lobby
        code={roomCode} members={members} selfId={selfId} hostId={hostId}
        onStart={startGame} onLeave={() => { netRef.current?.close(); router.push("/"); }}
      />
    );
  }

  if (!ctrlRef.current) {
    return (
      <div className="game-root">
        <div className="bg-stars" />
        <div className="overlay"><div><div className="spinner" /><p className="sub2">Loading…</p></div></div>
      </div>
    );
  }
  return <GameScreen controller={ctrlRef.current} net={netRef.current} onLeave={() => { netRef.current?.close(); router.push("/"); }} />;
}

// ============================== LOBBY =====================================
function Lobby({ code, members, selfId, hostId, onStart, onLeave }: {
  code: string; members: RoomMember[]; selfId: string; hostId: string;
  onStart: () => void; onLeave: () => void;
}) {
  const isHost = selfId === hostId;
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  return (
    <div className="game-root">
      <div className="bg-stars" />
      <div className="bg-grid" />
      <div className="wrap" style={{ paddingTop: 50 }}>
        <div className="lobby">
          <div className="brand" style={{ justifyContent: "center", marginBottom: 10 }}>
            <span className="logo">⚔</span><span>NIGHTWARD</span>
          </div>
          <h2 className="display" style={{ textAlign: "center", margin: "10px 0" }}>Room lobby</h2>
          <p style={{ textAlign: "center", color: "var(--text-dim)" }}>Share this code so friends can join:</p>
          <div className="roomcode">{code}</div>
          <div style={{ textAlign: "center" }}>
            <button className="copy-btn" onClick={copy}>{copied ? "Copied!" : "Copy code"}</button>
          </div>

          <div className="member-list">
            {members.map((m) => (
              <div className="member" key={m.id}>
                <span className="swatch" style={{ background: HERO_COLORS[m.color % HERO_COLORS.length] }} />
                <span>{m.name}</span>
                {m.id === hostId
                  ? <span className="host-badge">★ HOST</span>
                  : m.id === selfId ? <span className="you">YOU</span> : null}
              </div>
            ))}
            {Array.from({ length: Math.max(0, 4 - members.length) }).map((_, i) => (
              <div className="member" key={"e" + i} style={{ opacity: 0.4 }}>
                <span className="swatch" style={{ background: "#33405e" }} />
                <span style={{ color: "var(--text-dim)" }}>Waiting for player…</span>
              </div>
            ))}
          </div>

          {isHost ? (
            <button className="btn btn-primary" style={{ width: "100%", fontSize: 18 }} onClick={onStart}>
              ▶ Start the siege ({members.length} {members.length === 1 ? "player" : "players"})
            </button>
          ) : (
            <p style={{ textAlign: "center", color: "var(--text-dim)" }}>
              <span className="spinner" style={{ width: 22, height: 22, display: "inline-block", verticalAlign: "middle", margin: "0 8px" }} />
              Waiting for the host to start…
            </p>
          )}
          <button className="btn btn-ghost" style={{ width: "100%", marginTop: 10 }} onClick={onLeave}>← Leave</button>
        </div>
      </div>
    </div>
  );
}

// ============================== GAME ======================================
function GameScreen({ controller, net, onLeave }: { controller: GameController; net: NetClient | null; onLeave: () => void; }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);

  const keys = useRef<Record<string, boolean>>({});
  const pointer = useRef<{ down: boolean; x: number; y: number }>({ down: false, x: 0, y: 0 });
  const ui = useRef<{ build: BuildingKind | null; hover: number | null; selected: number | null }>({ build: null, hover: null, selected: null });
  const [, force] = useReducer((x) => x + 1, 0);
  const [hud, setHud] = useState<GameSnapshot>(controller.getSnapshot());
  const toasts = useRef<{ id: number; text: string }[]>([]);
  const musicMode = useRef<"day" | "night">("day");

  const setBuild = (k: BuildingKind | null) => { ui.current.build = k; ui.current.selected = null; force(); };
  const selectPlot = (id: number | null) => { ui.current.selected = id; ui.current.build = null; force(); };
  const pushToast = (text: string) => {
    const id = Date.now() + Math.random();
    toasts.current = [...toasts.current, { id, text }].slice(-3);
    force();
    setTimeout(() => { toasts.current = toasts.current.filter((t) => t.id !== id); force(); }, 2600);
  };

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const a = new AudioEngine(); a.init(); a.startMusic("day"); audioRef.current = a;
    } else audioRef.current.resume();
  }, []);

  // main loop + setup
  useEffect(() => {
    const canvas = canvasRef.current!;
    const renderer = new Renderer(canvas);
    rendererRef.current = renderer;
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);

    // keyboard
    const kd = (e: KeyboardEvent) => {
      ensureAudio();
      keys.current[e.key.toLowerCase()] = true;
      if (e.key === " ") e.preventDefault();
      if (e.key === "Escape") { ui.current.build = null; ui.current.selected = null; force(); }
    };
    const ku = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);

    let raf = 0, last = performance.now();
    let hudAcc = 0;
    const loop = (now: number) => {
      let dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // build input vector
      const k = keys.current;
      let mx = (k["d"] || k["arrowright"] ? 1 : 0) - (k["a"] || k["arrowleft"] ? 1 : 0);
      let my = (k["s"] || k["arrowdown"] ? 1 : 0) - (k["w"] || k["arrowup"] ? 1 : 0);
      const snapNow = controller.getSnapshot();
      // pointer-hold movement (mobile + click-to-move) when not in build mode
      if (pointer.current.down && mx === 0 && my === 0 && ui.current.build === null) {
        const world = renderer.screenToWorld(pointer.current.x, pointer.current.y);
        const me = snapNow.heroes.find((h) => h.id === controller.localHeroId);
        if (me) {
          const dx = world.x - me.x, dy = world.y - me.y;
          if (Math.hypot(dx, dy) > 18) { mx = dx; my = dy; }
        }
      }
      const ability = !!(k[" "] || k["shift"]);
      controller.setLocalInput({ move: { x: mx, y: my }, aim: { x: 0, y: 0 }, attack: true, ability });

      controller.update(dt);
      const snap = controller.getSnapshot();

      // events → fx, audio, toasts
      const events = controller.takeEvents();
      for (const ev of events) {
        if (ev.type === "phase") {
          if (ev.k === "night") { musicMode.current = "night"; audioRef.current?.setMusicMode("night"); pushToast(`🌙 Night ${snap.night} — Hold the line!`); }
          else if (ev.k === "day") { musicMode.current = "day"; audioRef.current?.setMusicMode("day"); pushToast(`☀️ Dawn breaks. Fortify!`); }
          else if (ev.k === "victory") pushToast("🏆 The kingdom endures!");
          else if (ev.k === "defeat") pushToast("💀 The keep has fallen…");
        }
        if (ev.type === "gold" && ev.v) pushToast(`＋${ev.v} gold`);
      }
      renderer.consumeEvents(events, (n) => audioRef.current?.sfx(n));

      renderer.render(snap, dt, {
        hoveredPlotId: ui.current.hover,
        buildKind: ui.current.build,
        localHeroId: controller.localHeroId,
        mouse: null,
        showRanges: true,
      });

      hudAcc += dt;
      if (hudAcc >= 0.1) { hudAcc = 0; setHud(snap); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      audioRef.current?.stopMusic();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- pointer handling on canvas --------------------------------------
  const findPlot = (sx: number, sy: number) => {
    const r = rendererRef.current!;
    const w = r.screenToWorld(sx, sy);
    const snap = controller.getSnapshot();
    let best: number | null = null, bd = 28;
    for (const p of snap.plots) {
      const d = Math.hypot(p.x - w.x, p.y - w.y);
      if (d < bd) { bd = d; best = p.id; }
    }
    return best;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    pointer.current.x = e.clientX - rect.left;
    pointer.current.y = e.clientY - rect.top;
    const snap = controller.getSnapshot();
    if (snap.phase === "day") {
      const id = findPlot(pointer.current.x, pointer.current.y);
      if (id !== ui.current.hover) { ui.current.hover = id; }
    } else if (ui.current.hover !== null) ui.current.hover = null;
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
      if (ui.current.build) {
        const def = BUILDINGS[ui.current.build];
        if (def.plot === plot.type) controller.command("build", { plotId: id, kind: ui.current.build });
      } else {
        selectPlot(null);
      }
    }
  };
  const onPointerUp = () => { pointer.current.down = false; };

  const phase = hud.phase;
  const selectedPlot = ui.current.selected != null ? hud.plots.find((p) => p.id === ui.current.selected) : null;
  const me = hud.heroes.find((h) => h.id === controller.localHeroId);

  return (
    <div className="game-root">
      <canvas
        ref={canvasRef}
        className="game-canvas"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      />

      <div className="hud">
        {/* top bar */}
        <div className="topbar">
          <div className="chip gold">💰 {hud.gold}<span className="lbl">gold</span></div>
          <div className={`chip ${phase === "night" ? "night" : ""}`}>
            {phase === "night" ? "🌙" : phase === "day" ? "☀️" : "⚔️"} Night {hud.night}<span className="lbl">/ {hud.maxNight}</span>
          </div>
          {phase === "night" && <div className="chip danger">👹 {hud.waveRemaining}<span className="lbl">left</span></div>}
          <button className="chip" style={{ cursor: "pointer" }} onClick={onLeave}>✕<span className="lbl">leave</span></button>
        </div>

        {/* keep health */}
        <div className="keepbar-wrap">
          <div className="keepbar"><div style={{ width: `${(hud.keep.hp / hud.keep.maxHp) * 100}%` }} /></div>
          <div className="keepbar-label">🏰 KEEP · {Math.ceil(hud.keep.hp)} / {hud.keep.maxHp} · Lv {hud.keep.level}</div>
        </div>

        {/* players */}
        <div className="players-panel">
          {hud.heroes.map((h) => (
            <div className="player-tag" key={h.id}>
              <span className="swatch" style={{ background: HERO_COLORS[h.color % HERO_COLORS.length] }} />
              <span>{h.name}{h.id === controller.localHeroId ? " (you)" : ""}</span>
              <span className="hpmini"><div style={{ width: `${(h.hp / h.maxHp) * 100}%`, background: h.downed ? "#ff5a7a" : HERO_COLORS[h.color % HERO_COLORS.length] }} /></span>
              {h.downed && <span style={{ color: "var(--danger)", fontSize: 11 }}>DOWN</span>}
            </div>
          ))}
        </div>

        {/* toasts */}
        <div className="toast-zone">
          {toasts.current.map((t) => <div className="toast" key={t.id}>{t.text}</div>)}
        </div>

        {/* day: begin night button */}
        {phase === "day" && (
          <button className="begin-btn" onClick={() => controller.command("begin")}>
            ⚔ Begin Night {hud.night}
          </button>
        )}

        {/* build bar (day only) */}
        {phase === "day" && (
          <div className="buildbar">
            {BUILD_ORDER.map((kind) => {
              const def = BUILDINGS[kind];
              const afford = hud.gold >= def.cost;
              return (
                <button
                  key={kind}
                  className={`build-btn ${ui.current.build === kind ? "active" : ""}`}
                  disabled={!afford}
                  onClick={() => setBuild(ui.current.build === kind ? null : kind)}
                  title={def.desc}
                >
                  <div className="ico">{def.icon}</div>
                  <div className="nm">{def.name}</div>
                  <div className="cost">💰{def.cost}</div>
                </button>
              );
            })}
            <button
              className={`build-btn ${ui.current.build === ("keep" as any) ? "active" : ""}`}
              disabled={hud.gold < 80 * hud.keep.level}
              onClick={() => controller.command("keep")}
              title="Reinforce the keep: more HP."
            >
              <div className="ico">🏰</div>
              <div className="nm">Keep</div>
              <div className="cost">💰{80 * hud.keep.level}</div>
            </button>
          </div>
        )}

        {/* inspect panel */}
        {phase === "day" && selectedPlot?.building && (() => {
          const b = selectedPlot.building!;
          const def = BUILDINGS[b.kind];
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
                <button className="up" disabled={!canUp}
                  onClick={() => controller.command("upgrade", { plotId: b.plotId })}>
                  {b.level >= def.maxLevel ? "MAX" : `⬆ 💰${upCost}`}
                </button>
                <button className="sell" onClick={() => { controller.command("sell", { plotId: b.plotId }); selectPlot(null); }}>Sell</button>
              </div>
            </div>
          );
        })()}

        {/* controls help */}
        {phase !== "day" && (
          <div className="help-panel">
            <b>Move</b> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or click-hold &nbsp; · &nbsp;
            <b>Dash</b> <kbd>Space</kbd><br />
            Your hero auto-attacks the nearest foe. Protect the keep!
            {me?.downed && <div style={{ color: "var(--danger)", marginTop: 6 }}>You&apos;re down — an ally can revive you, or wait for dawn.</div>}
          </div>
        )}

        {/* end-of-game overlays */}
        {(phase === "victory" || phase === "defeat") && (
          <div className="overlay">
            <div>
              <h1 className="display big">{phase === "victory" ? "Victory" : "Defeated"}</h1>
              <p className="sub2">
                {phase === "victory"
                  ? "You held the night through all ten sieges. The kingdom is safe."
                  : `The keep fell on night ${hud.night}. The horde pours through the gates…`}
              </p>
              <div className="cta-row">
                <button className="btn btn-primary" onClick={onLeave}>← Back to menu</button>
              </div>
            </div>
          </div>
        )}

        {/* mobile dash button */}
        <div className="mobile-controls">
          <button
            className="btn btn-ghost"
            style={{ position: "absolute", bottom: 90, right: 18, borderRadius: 999, width: 76, height: 76, fontSize: 24 }}
            onPointerDown={(e) => { e.stopPropagation(); keys.current[" "] = true; setTimeout(() => (keys.current[" "] = false), 120); }}
          >⚡</button>
        </div>
      </div>
    </div>
  );
}
