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

## v2 — "Make it amazing" upgrade
- [x] Cinematic renderer: real night lighting (multiply light-mask + additive bloom),
      animated sea/island/foam, travelling sun & moon, clouds, stars, aurora, fireflies,
      scenery (trees/rocks/bushes), lit roads, depth-sorted draw.
- [x] Detailed animated units: class heroes (sword/bow/staff w/ swing anims), enemy
      types with distinct silhouettes + squash/walk, animated turrets (rotate/recoil),
      keep with lit windows + damage cracks, soldiers, projectile trails.
- [x] Hero classes: Knight (melee cleave + Whirlwind), Ranger (piercing arrows + Volley
      Roll), Mage (AoE bolts + Frost Nova). Class select on solo + in lobby (synced in MP).
- [x] Juice: floating damage numbers, screen shake, impact flashes, spawn rifts/portals,
      night-intro telegraph, muzzle/explosion FX, hit flashes.
- [x] Depth & UX: endless mode + score, results screen, ability cooldown dock, wave
      preview, pause/settings (volume sliders + quality toggle), onboarding hint.
- [x] Bug fixes: stale stage closure, null-controller race, per-class prediction speed.
- [x] Verified headless (real renderer → PNG) + full multi-class/endless sim test.

### Visual testing (dev only)
`@napi-rs/canvas` is a devDependency enabling headless renders. To screenshot:
mock `window`/`document`, build a `Renderer` over a `createCanvas`, call `render()`,
write `canvas.toBuffer("image/png")`. Not used by the app itself.
