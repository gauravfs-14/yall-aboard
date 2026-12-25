import { useEffect, useState } from 'react';
import { getOff, goLive, ride, select, setSpeed, world } from '../app.ts';
import type { RideView } from '../engine/world.ts';
import { PLANES_BY } from '../source.ts';
import { get, set, useStore } from '../store.ts';
import { About } from './About.tsx';
import { Controls } from './Controls.tsx';
import { Panel } from './Panel.tsx';
import { Guide } from './Guide.tsx';
import { Timeline } from './Timeline.tsx';

export const VIEWS: [RideView, string][] = [['chase', 'Behind'], ['cab', 'Up front'], ['window', 'Window'], ['above', 'Above']];

/** The sources whose terms ask to be named on the map itself. */
function Credit() {
  const to = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  );
  return (
    <p className="credit">
      © {to('https://www.openstreetmap.org/copyright', 'OpenStreetMap')} {to('https://openfreemap.org', 'OpenFreeMap')} © {to('https://openmaptiles.org', 'OpenMapTiles')}, trains {to('https://amtraker.com', 'Amtraker')}, planes {to(`https://${PLANES_BY}`, PLANES_BY)}
    </p>
  );
}

export function App() {
  const clean = useStore((s) => s.clean);
  const problem = useStore((s) => s.problem);
  const riding = useStore((s) => s.ride);
  const [about, setAbout] = useState(false);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (typing) (e.target as HTMLInputElement).blur();
        else if (get().clean) set({ clean: false });
        else if (get().ride) getOff();
        else select(null);
        return;
      }
      if (typing || document.querySelector('dialog[open]')) return;
      const s = get();
      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('search')?.focus();
      } else if (e.key === 'h') set({ clean: !s.clean });
      else if (e.key === 'l') goLive();
      else if (e.key === 'r') s.ride ? getOff() : ride('chase');
      else if (e.key === 'v' && s.ride) ride(VIEWS[(VIEWS.findIndex(([v]) => v === s.ride) + 1) % VIEWS.length][0]);
      else if (e.key === ' ' && !s.live && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setSpeed(s.paused ? s.speed : 0);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  if (clean)
    return (
      <>
        <button className="sign small unhide" onClick={() => set({ clean: false })}>
          Show controls
        </button>
        <Credit />
      </>
    );
  return (
    <>
      <Guide />
      <Panel />
      <Controls onAbout={() => setAbout(true)} />
      {riding && (
        <div className="sign ridebar" role="group" aria-label="Ride view">
          {VIEWS.map(([v, name]) => (
            <button key={v} aria-pressed={riding === v} onClick={() => ride(v)}>
              {name}
            </button>
          ))}
          <button className="off" onClick={() => world.stopRide()}>
            Get off
          </button>
        </div>
      )}
      <Timeline />
      <Credit />
      {problem && (
        <p className="sign warn toast" role="status">
          {problem}
        </p>
      )}
      <About open={about} onClose={() => setAbout(false)} />
    </>
  );
}
