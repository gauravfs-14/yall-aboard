import { useEffect, useMemo, useRef, useState } from 'react';
import { haversine } from '../../../shared/geo.ts';
import type { Mode } from '../../../shared/types.ts';
import { CITIES, goTo, MORE_CITIES, select, showRoute, showStop, SIGHTS, stops, surprise, toggleMode, toggleTraffic, world, type Place, type StopEntry } from '../app.ts';
import { MODE_COLOR, short } from '../engine/fleet.ts';
import { useStore } from '../store.ts';
import { Icon } from './icons.tsx';
import { Shield } from './Shield.tsx';

const MODE_NAME: Record<Mode, string> = { bus: 'Buses', lightrail: 'Light rail', streetcar: 'Streetcars', commuter: 'Commuter rail', amtrak: 'Amtrak', plane: 'Planes' };

/** The left-hand column: name, search, what is moving, and a mileage sign to every big city. */
export function Guide() {
  const [open, setOpen] = useState<'layers' | 'places' | null>(null);
  const riding = useStore((s) => s.ride) !== null;
  return (
    <div className="guide" data-open={open ?? ''} data-riding={riding || undefined}>
      <div className="sign mast">
        <h1>Y’all Aboard</h1>
        <Search />
        {!riding && (
          <div className="starts">
            <button onClick={() => surprise(['lightrail', 'commuter', 'streetcar', 'amtrak'])}>Ride a train</button>
            <button onClick={() => surprise(['bus'])}>Ride a bus</button>
          </div>
        )}
        <div className="tabs">
          <button aria-expanded={open === 'places'} onClick={() => setOpen(open === 'places' ? null : 'places')}>
            Go to
          </button>
          <button aria-expanded={open === 'layers'} onClick={() => setOpen(open === 'layers' ? null : 'layers')}>
            On the map
          </button>
        </div>
      </div>
      <Moving />
      <Mileage done={() => setOpen(null)} />
    </div>
  );
}

function Moving() {
  const counts = useStore((s) => s.counts);
  const hidden = useStore((s) => s.hidden);
  const live = useStore((s) => s.live);
  const traffic = useStore((s) => s.traffic);
  const jams = useStore((s) => s.jams);
  const loaded = useStore((s) => s.loaded);
  const total = useStore((s) => s.total);
  const modes = (Object.keys(MODE_NAME) as Mode[]).filter((m) => live || m !== 'plane');
  const sum = modes.reduce((n, m) => n + (hidden.includes(m) ? 0 : counts[m]), 0);
  return (
    <section className="sign moving" aria-label="On the map">
      <p className="sum">
        <strong>{sum.toLocaleString('en-US')}</strong> {live ? 'moving right now' : 'on the timetable'}
      </p>
      {total > 0 && loaded < total && <p className="quiet">Loading routes: {loaded} of {total} agencies</p>}
      <ul>
        {modes.map((m) => (
          <li key={m}>
            <button aria-pressed={!hidden.includes(m)} onClick={() => toggleMode(m)}>
              <i style={{ background: MODE_COLOR[m] }} />
              <span>{MODE_NAME[m]}</span>
              <b>{counts[m].toLocaleString('en-US')}</b>
            </button>
          </li>
        ))}
        {live && (
          <li>
            <button aria-pressed={traffic} onClick={toggleTraffic}>
              <i className="road" />
              <span>Highway traffic</span>
              <b>{jams ? `${jams} mi slow` : 'Clear'}</b>
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

/** A real mileage sign: nearest city first, distances from wherever the map is. */
function Mileage({ done }: { done: () => void }) {
  const center = useStore((s) => s.center);
  const [sights, setSights] = useState(false);
  const rows = useMemo(() => {
    const far = (p: Place) => haversine(center, p.at) / 1609.344;
    return CITIES.map((p) => ({ p, miles: far(p) })).sort((a, b) => a.miles - b.miles);
  }, [center]);
  const go = (p: Place) => {
    goTo(p);
    done();
  };
  return (
    <div className="places">
      <nav className="sign mileage" aria-label="Cities" hidden={sights}>
        {rows.map(({ p, miles }) => (
          <button key={p.name} onClick={() => go(p)} aria-label={miles < 4 ? `${p.name}, you are here` : `${p.name}, ${Math.round(miles)} miles`}>
            <span>{p.name}</span>
            <b>{miles < 4 ? 'Here' : Math.round(miles)}</b>
          </button>
        ))}
      </nav>
      <nav className="sign brown sights" aria-label="Sights">
        <button className="head" aria-expanded={sights} onClick={() => setSights(!sights)}>
          <span>Sights</span>
          <Icon name={sights ? 'minus' : 'plus'} size={16} />
        </button>
        {sights && (
          <ul>
            {SIGHTS.map((p) => (
              <li key={p.name}>
                <button onClick={() => go(p)}>
                  <span>{p.name}</span>
                  <small>{p.note}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </nav>
    </div>
  );
}

interface Hit {
  key: string;
  title: string;
  sub: string;
  badge?: { text: string; color: string };
  score: number;
  go: () => void;
}

function find(q: string): Hit[] {
  const { nets } = useStore.getState();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rate = (text: string): number => {
    const t = text.toLowerCase();
    let s = 0;
    for (const w of words) {
      const i = t.indexOf(w);
      if (i < 0) return 0;
      s += i === 0 ? 3 : /[\s/@&-]/.test(t[i - 1]) ? 2 : 0.6;
    }
    return s / words.length + Math.min(1, q.length / t.length);
  };
  const out: Hit[] = [];
  const c = world.map.getCenter();
  const near = (lon: number, lat: number) => Math.max(0, 1 - Math.hypot(lon - c.lng, lat - c.lat) / 3);
  for (const p of [...CITIES, ...MORE_CITIES]) {
    const s = rate(p.name);
    if (s) out.push({ key: `c${p.name}`, title: p.name, sub: 'City', score: s + 3, go: () => goTo(p) });
  }
  for (const p of SIGHTS) {
    const s = rate(p.name);
    if (s) out.push({ key: `s${p.name}`, title: p.name, sub: 'Sight', score: s + 1.5, go: () => goTo(p) });
  }
  nets.forEach((n, a) =>
    n.routes.forEach((r, i) => {
      const s = Math.max(rate(`${r.short} ${r.long}`), rate(`${n.agency.name} ${r.short} ${r.long}`) * 0.9);
      if (s) out.push({ key: `r${a}/${i}`, title: r.long, sub: `${n.agency.name}, ${n.agency.city}`, badge: { text: short(r), color: r.color }, score: s + (r.mode === 'bus' ? 0.6 : 1.8), go: () => showRoute(a, i) });
    }),
  );
  // Both sides of a street are one stop to someone searching by name.
  const poles = new Map<string, StopEntry>();
  for (const e of stops) {
    if (!rate(e.name)) continue;
    const key = `${e.agency}/${e.name}`;
    const twin = poles.get(key);
    if (twin && haversine(twin.at, e.at) < 250) poles.set(key, { ...twin, ids: [...twin.ids, ...e.ids] });
    else poles.set(twin ? `${key}/${e.ids[0]}` : key, e);
  }
  for (const [key, e] of poles) {
    out.push({ key: `p${key}`, title: e.name, sub: `${e.rail ? 'Station' : 'Stop'}, ${nets[e.agency].agency.name}`, score: rate(e.name) + (e.rail ? 1.6 : 0) + near(...e.at), go: () => showStop(e) });
  }
  for (const p of world.fleet.planes.values()) {
    const s = Math.max(rate(p.data.call), rate(p.data.reg));
    if (s) out.push({ key: `a${p.id}`, title: p.data.call, sub: `Plane, ${p.data.type || 'type unknown'}`, score: s, go: () => { select({ kind: 'plane', id: p.id }); world.map.flyTo({ center: [p.lon, p.lat], zoom: 12.5 }); } });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 9);
}

function Search() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => (open ? find(q) : []), [q, open]);
  useEffect(() => {
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, []);
  const take = (h: Hit) => {
    h.go();
    setQ('');
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  return (
    <div className="search" ref={box} role="search">
      <Icon name="search" size={18} />
      <input
        id="search"
        type="text"
        value={q}
        placeholder="Stop, route, city or flight"
        aria-label="Search for a stop, route, city or flight"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open && q !== ''}
        aria-controls="hits"
        aria-activedescendant={hits[at] ? `hit-${at}` : undefined}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setAt((at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % Math.max(1, hits.length));
          } else if (e.key === 'Enter' && hits[at]) take(hits[at]);
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {!q && <kbd>/</kbd>}
      {open && q && (
        <div className="hits" id="hits" role="listbox" aria-label="Results">
          {!hits.length && <p>Nothing matches “{q}”. Try a street, a station or a route number.</p>}
          {hits.map((h, i) => (
            <button key={h.key} id={`hit-${i}`} role="option" aria-selected={i === at} onPointerEnter={() => setAt(i)} onClick={() => take(h)}>
              {h.badge && <Shield text={h.badge.text} color={h.badge.color} />}
              <span>
                {h.title}
                <small>{h.sub}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
