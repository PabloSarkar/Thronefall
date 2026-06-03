# NIGHTWARD — Build Progress

> Co-op tower-defense / kingdom-defense game. A modern take on *Thronefall*.
> **Build by day. Hold the night. Together.**
> Stack: Next.js (App Router) + React + TypeScript + HTML5 Canvas, custom Node server with `ws` for real-time multiplayer rooms.

This file is the source of truth for resuming work. If a session ends, read this
top-to-bottom and continue from the first unchecked item.

## How to resume
1. `npm install` (if node_modules missing)
2. `npm run dev` and open http://localhost:3000
3. Read the checklist below; continue the first unchecked phase.

## Architecture
- **server.mjs** — custom HTTP server: serves Next.js + hosts a `ws` server at `/ws`.
  Manages rooms (create/join by 4-letter code), relays messages. Host-authoritative.
- **src/game/** — engine (host simulation), renderer (canvas), netcode, content/balance.
- **src/app/** — landing portal (`/`) and the game client (`/play`).
- Multiplayer model: one peer is **host** and runs the authoritative sim, broadcasting
  state snapshots ~20Hz. Clients render + send input intents. Single-player = local host.

## Phases
- [x] Phase 0: Repo scaffold, config, custom server, build pipeline
- [x] Phase 1: Landing portal (hero, how-to-play, create/join room)
- [x] Phase 2: Netcode — rooms, host election, snapshot/input protocol
- [x] Phase 3: Game engine — day/night loop, economy, building, waves, keep HP
- [x] Phase 4: Combat — heroes, towers, enemies, projectiles, abilities
- [x] Phase 5: Renderer — modern canvas visuals, day/night grading, particles, juice
- [x] Phase 6: Game UI — HUD, build menu, lobby, results, shared gold
- [x] Phase 7: Content/balance — multiple towers, enemy types, 10-night campaign + endless
- [x] Phase 8: Audio (WebAudio synth SFX/music), polish, settings
- [x] Phase 9: QA pass, README, final commit

## Status: COMPLETE — full vertical slice playable solo + co-op
