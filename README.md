# ⚔ NIGHTWARD

**Build by day. Hold the night. Together.**

A modern, co-op **tower-defense kingdom game** — a fresh take on the *Thronefall*
formula, built entirely on **Next.js + React** with a real-time **WebSocket**
multiplayer server. Up to **4 players** share one keep, one gold pool, and one
very bad night. No assets, no installs, no logins — every frame is drawn in code
on an HTML5 canvas.

![Nightward](https://img.shields.io/badge/play-solo%20or%20co--op-4fd1ff) ![stack](https://img.shields.io/badge/next.js-react-9d7bff)

---

## ▶ Quick start

```bash
npm install
npm run dev        # http://localhost:3000
```

For production:

```bash
npm run build
npm run start      # serves Next.js + the WebSocket server on one port
```

> The app uses a **custom Node server** (`server.mjs`) that serves the Next.js
> app *and* hosts the multiplayer WebSocket endpoint at `/ws` on the same port.
> Run it on any Node host (Render, Railway, Fly, a VPS, Docker…). Pure-serverless
> hosts that don't keep websockets alive won't support online play, but solo mode
> works anywhere.

## 🎮 How to play

1. **Open the site.** Play **Solo**, **Create a Room** (you become host & get a
   4-letter code), or **Join** with a friend's code.
2. **Build by day.** Spend gold on towers and walls around your keep. Plan your
   kill-zones. Press **Begin Night** when ready.
3. **Hold the night.** Your hero fights alongside your towers. Survive the wave.
4. **Grow stronger.** Earn gold for surviving (and from homesteads), then upgrade
   and expand. Outlast **10 nights** to win.

### Controls
| Action | Input |
| --- | --- |
| Move hero | `W A S D` / arrow keys, or click-and-hold |
| Dash (ability) | `Space` / `Shift` (or the ⚡ button on mobile) |
| Build / select | Click a glowing plot during the day |
| Cancel | `Esc` |

Your hero **auto-attacks** the nearest enemy. Dash deals damage and gives a burst
of speed to plug gaps. If you're downed, an ally can revive you — or you'll
recover at dawn.

### Heroes (choose your class)
🛡️ **Knight** — tanky melee, cleaves a frontal arc, *Whirlwind* dash-spin.
🏹 **Ranger** — rapid **piercing** arrows from range, *Volley Roll* five-arrow fan.
🔮 **Mage** — splashing bolts that chill, *Frost Nova* blink + freeze.
Pick on the solo loadout screen or in the co-op lobby (everyone can run a different class).

### Buildings
🏹 **Archer Tower** · 💣 **Cannon** (splash) · ❄️ **Frost Spire** (slow) ·
⚔️ **Barracks** (soldiers) · 🏠 **Homestead** (income) · 🧱 **Rampart** (walls).
Everything upgrades to **3 tiers**. Reinforce the **🏰 Keep** for more HP.

### Modes
**Campaign** (10 escalating nights, bosses every 5th) → **Endless** (push your score).
Beat night 10 to unlock Endless from the victory screen.

### Looks
Drawn entirely in code on an HTML5 canvas: a day↔night cycle with a travelling sun
& moon, animated ocean + foam shoreline, **real night lighting** (light/shadow
compositing + additive bloom), glowing towers, spawn rifts, floating damage numbers,
screen shake and particle FX. No image or audio assets — every pixel and sound is synthesized.

## 🌐 Multiplayer model

One peer is the **host** and runs the authoritative simulation, broadcasting
state snapshots ~20×/second. Clients render the snapshots, predict their own
hero locally for responsiveness, and send input intents back. The server
(`server.mjs`) is a thin **room registry + relay**: create a room → get a code,
join by code, up to 4 players. Host migration happens automatically if the host
leaves the lobby.

## 🏗 Architecture

```
server.mjs              Custom HTTP server: Next.js handler + ws room relay (/ws)
src/app/
  page.tsx              Landing portal (live self-playing demo, create/join)
  play/page.tsx         Connection → lobby → game (HUD, input, build UI)
src/game/
  types.ts              Shared simulation types
  content.ts            Balance data, map layout, wave generation
  engine.ts             Authoritative simulation (host)
  controller.ts         Bridges engine + net + render loop (solo/host/client)
  net.ts                WebSocket client wrapper
  renderer.ts           Canvas renderer (day/night grading, glow, particles)
  audio.ts              Procedural WebAudio SFX + music (no audio assets)
src/components/
  DemoCanvas.tsx        Self-playing battle used on the landing page
```

## 🧩 Resuming development

See **`PROGRESS.md`** — it tracks build phases and is the source of truth for
picking up where a session left off. To continue: read it top-to-bottom and
resume the first unchecked item.

---

Made with Next.js, React, TypeScript & WebSockets. Every pixel rendered in code.
