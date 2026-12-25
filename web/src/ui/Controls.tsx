import { useEffect, useRef, useState } from 'react';
import { setLight, world } from '../app.ts';
import type { LightMode } from '../engine/sun.ts';
import { set, useStore } from '../store.ts';
import { Icon, type IconName } from './icons.tsx';

const LIGHTS: [LightMode, string][] = [['sun', 'Follow the sun'], ['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']];

export function Controls({ onAbout }: { onAbout: () => void }) {
  const light = useStore((s) => s.light);
  const riding = useStore((s) => s.ride);
  const [menu, setMenu] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [menu]);
  const b = (icon: IconName, name: string, go: () => void) => (
    <button aria-label={name} data-tip={name} onClick={go}>
      <Icon name={icon} />
    </button>
  );
  return (
    <div className="controls">
      {!riding && (
        <div className="sign stack">
          <Compass />
          {b('plus', 'Zoom in', () => world.map.zoomIn())}
          {b('minus', 'Zoom out', () => world.map.zoomOut())}
        </div>
      )}
      <div className="sign stack" ref={wrap}>
        {b('state', 'All of Texas', () => {
          world.stopRide();
          world.home();
        })}
        {!riding &&
          b('locate', 'My location', () =>
            navigator.geolocation?.getCurrentPosition(
              (p) => world.map.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15.5, pitch: 58 }),
              () => {
                set({ problem: 'Your browser did not share a location.' });
                setTimeout(() => set({ problem: null }), 5000);
              },
            ),
          )}
        <button aria-label="Light" data-tip="Light" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <Icon name="sun" />
        </button>
        {b('eye', 'Hide controls (H)', () => set({ clean: true }))}
        {b('info', 'About this map', onAbout)}
        {menu && (
          <div className="sign menu" role="group" aria-label="Light">
            {LIGHTS.map(([m, name]) => (
              <button
                key={m}
                aria-pressed={light === m}
                onClick={() => {
                  setLight(m);
                  setMenu(false);
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Drag to turn and tilt, click to face north. */
function Compass() {
  const needle = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  useEffect(() => {
    const turn = () => needle.current && (needle.current.style.transform = `rotateX(${world.map.getPitch() * 0.7}deg) rotate(${-world.map.getBearing()}deg)`);
    turn();
    world.map.on('move', turn);
    return () => void world.map.off('move', turn);
  }, []);
  return (
    <button
      className="compass"
      aria-label="Drag to turn and tilt, click to face north"
      data-tip="Drag to turn, click for north"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (Math.abs(dx) + Math.abs(dy) < 3 && !d.moved) return;
        drag.current = { x: e.clientX, y: e.clientY, moved: true };
        world.map.jumpTo({ bearing: world.map.getBearing() + dx * 0.8, pitch: Math.min(85, Math.max(0, world.map.getPitch() - dy * 0.5)) });
      }}
      onPointerUp={() => {
        const moved = drag.current?.moved;
        setTimeout(() => (drag.current = null));
        if (moved) return;
        const flat = Math.abs(world.map.getBearing()) < 1;
        world.map.easeTo(flat ? { pitch: world.map.getPitch() > 5 ? 0 : 60 } : { bearing: 0 });
      }}
      onKeyDown={(e) => e.key === 'Enter' && world.map.easeTo({ bearing: 0 })}
    >
      <span ref={needle}>
        <i />
      </span>
    </button>
  );
}
