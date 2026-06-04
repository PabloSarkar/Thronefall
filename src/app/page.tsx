"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";

const DemoCanvas = dynamic(() => import("@/components/DemoCanvas"), { ssr: false });

type ModalMode = null | "host" | "join";

export default function Home() {
  const router = useRouter();
  const [modal, setModal] = useState<ModalMode>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("nw_name") : null;
    if (saved) setName(saved);
  }, []);

  const go = (path: string) => {
    if (name.trim()) localStorage.setItem("nw_name", name.trim());
    router.push(path);
  };

  const playSolo = () => go(`/play?mode=solo&name=${encodeURIComponent(name.trim() || "Knight")}`);

  const submitHost = () => go(`/play?mode=host&name=${encodeURIComponent(name.trim() || "Host")}`);
  const submitJoin = () => {
    const c = code.trim().toUpperCase();
    if (c.length !== 4) { setErr("Room codes are 4 letters."); return; }
    go(`/play?mode=join&code=${c}&name=${encodeURIComponent(name.trim() || "Player")}`);
  };

  return (
    <>
      <div className="bg-stars" />
      <div className="bg-grid" />

      <div className="wrap">
        <nav className="nav">
          <div className="brand">
            <span className="logo">⚔</span>
            <span>NIGHTWARD</span>
          </div>
          <div className="nav-links">
            <a href="#features">Features</a>
            <a href="#how">How to play</a>
            <a href="#tech">Tech</a>
          </div>
        </nav>

        <section className="hero">
          <span className="pill"><span className="dot" /> Online co-op · up to 4 players</span>
          <h1 className="display">Hold the Night.</h1>
          <p className="tag">
            Fortify your keep by day. Repel the endless horde by night. A modern co-op
            tower-defense kingdom — play solo or rally friends into a shared room with a single code.
          </p>
          <div className="cta-row">
            <button className="btn btn-primary" onClick={playSolo}>▶ Play Solo</button>
            <button className="btn btn-ghost" onClick={() => { setErr(""); setModal("host"); }}>＋ Create Room</button>
            <button className="btn btn-ghost" onClick={() => { setErr(""); setModal("join"); setTimeout(() => codeRef.current?.focus(), 50); }}>⚑ Join Room</button>
          </div>

          <div className="preview">
            <DemoCanvas />
          </div>
        </section>

        <section className="section" id="features">
          <h2 className="display">Built to be played</h2>
          <p className="sub">No installs, no accounts. Open a link and you&apos;re defending a kingdom in seconds.</p>
          <div className="cards">
            {FEATURES.map((f) => (
              <div className="card" key={f.t}>
                <div className="ico">{f.i}</div>
                <h3>{f.t}</h3>
                <p>{f.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="section" id="how">
          <h2 className="display">How it works</h2>
          <p className="sub">A simple day / night loop with surprising depth.</p>
          <div className="steps">
            {STEPS.map((s, i) => (
              <div className="step" key={s.t}>
                <div className="num">{i + 1}</div>
                <h3>{s.t}</h3>
                <p style={{ color: "var(--text-dim)" }}>{s.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="section" id="tech">
          <h2 className="display">Co-op that just works</h2>
          <p className="sub">
            One player hosts a room and gets a 4-letter code. Friends join instantly from any
            browser. The host runs an authoritative simulation; everyone shares one gold pool,
            one keep, and one very bad night. Built end-to-end on Next.js, React, and a real-time
            WebSocket server — rendered with a hand-tuned HTML5 canvas engine. No art assets, every
            frame is drawn in code.
          </p>
          <div className="cta-row">
            <button className="btn btn-primary" onClick={playSolo}>Start defending</button>
          </div>
        </section>

        <div className="foot">
          NIGHTWARD · a co-op kingdom defense game · made with Next.js + React + WebSockets
        </div>
      </div>

      {modal && (
        <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setModal(null); }}>
          <div className="modal">
            <h3>{modal === "host" ? "Create a room" : "Join a room"}</h3>
            <p className="muted">
              {modal === "host"
                ? "You'll host the game and get a code to share with friends."
                : "Enter the 4-letter code your host shared."}
            </p>
            <div className="field">
              <label>Your name</label>
              <input className="input" value={name} maxLength={16}
                placeholder="Knight" onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && modal === "host") submitHost(); }} />
            </div>
            {modal === "join" && (
              <div className="field">
                <label>Room code</label>
                <input ref={codeRef} className="input code" value={code} maxLength={4}
                  placeholder="ABCD"
                  onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")); setErr(""); }}
                  onKeyDown={(e) => { if (e.key === "Enter") submitJoin(); }} />
              </div>
            )}
            {err && <p className="err">{err}</p>}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setModal(null)}>Cancel</button>
              <button className="btn btn-primary" style={{ flex: 2 }}
                onClick={modal === "host" ? submitHost : submitJoin}>
                {modal === "host" ? "Create room →" : "Join →"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const FEATURES = [
  { i: "🛡️", t: "Three hero classes", d: "Tanky Knight cleaves the front line, Ranger pierces from afar, Mage freezes crowds — each with a signature ability." },
  { i: "🤝", t: "Drop-in co-op", d: "Up to four players share one keep and one gold pool. Coordinate towers, split lanes, revive each other." },
  { i: "🏰", t: "Build your fortress", d: "Archer towers, cannons, frost spires, barracks, homesteads and ramparts — each with three upgrade tiers." },
  { i: "🌙", t: "Escalating nights", d: "Ten nights of grunts, runners, brutes, archers and towering bosses — then Endless mode for the score-chasers." },
  { i: "🎨", t: "Cinematic, code-drawn", d: "Real night lighting, additive bloom, an animated ocean, glowing rifts and floating damage — zero art assets, pure canvas." },
  { i: "🔗", t: "Share a link", d: "No downloads, no logins. Host a room, send a 4-letter code, and you're defending in seconds." },
];

const STEPS = [
  { t: "Build by day", d: "Spend gold to raise towers and walls around your keep. Plan your kill-zones." },
  { t: "Hold the night", d: "Press Begin Night and survive the wave. Your hero and towers fight as one." },
  { t: "Grow stronger", d: "Earn gold for surviving and from homesteads. Upgrade, expand, and dig in." },
  { t: "Outlast ten nights", d: "Beat the campaign — or push your luck into endless mode for a high score." },
];
