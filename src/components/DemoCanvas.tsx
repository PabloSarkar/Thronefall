"use client";
import { useEffect, useRef } from "react";
import { GameEngine } from "@/game/engine";
import { Renderer } from "@/game/renderer";
import { BUILD_ORDER, BUILDINGS } from "@/game/content";
import type { BuildingKind } from "@/game/types";

// A self-playing battle used as eye-candy on the landing page. It drives the
// real engine + renderer with a tiny scripted AI so visitors see live gameplay.
export default function DemoCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const renderer = new Renderer(canvas);
    const engine = new GameEngine(Date.now() & 0xffff);
    engine.gold = 99999;
    const demoClass = (["knight", "ranger", "mage"] as const)[(Date.now() / 1000 | 0) % 3];
    engine.addPlayer("demo", "Champion", 0, demoClass);

    // auto-build a sensible layout
    const towerPlots = engine.plots.filter((p) => p.type === "tower");
    const wallPlots = engine.plots.filter((p) => p.type === "wall");
    const kinds: BuildingKind[] = ["archer", "cannon", "frost", "archer", "barracks", "house"];
    towerPlots.forEach((p, i) => engine.build("demo", p.id, kinds[i % kinds.length]));
    wallPlots.forEach((p) => engine.build("demo", p.id, "wall"));

    let raf = 0, last = performance.now();
    let aiTime = 0;
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);

    engine.beginNight();

    const loop = (now: number) => {
      let dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      aiTime += dt;

      // scripted hero AI: roam toward nearest enemy cluster
      const h = engine.heroes[0];
      if (h) {
        const target = engine.enemies[0];
        let mx = Math.sin(aiTime * 0.7), my = Math.cos(aiTime * 0.5);
        if (target) { mx = target.x - h.x; my = target.y - h.y; }
        engine.setInput("demo", { move: { x: mx, y: my }, aim: { x: h.x, y: h.y }, attack: true, ability: false });
      }
      // keep the fight perpetual for the demo
      if (engine.phase === "day") { engine.gold = 99999; engine.beginNight(); }
      if (engine.phase === "victory" || engine.phase === "defeat") {
        engine.keep.hp = engine.keep.maxHp; engine.phase = "day"; engine.night = 1;
      }

      engine.step(dt);
      const snap = engine.snapshot();
      renderer.consumeEvents(snap.events, () => {});
      renderer.render(snap, dt, { hoveredPlotId: null, buildKind: null, localHeroId: h?.id ?? null, mouse: null, showRanges: false });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    void BUILD_ORDER; void BUILDINGS;
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);

  return <canvas ref={ref} className="game-canvas" style={{ position: "absolute" }} />;
}
