import { useMemo, useRef, useState } from 'react';
import { goLive, loadDay, setSpeed, travel } from '../app.ts';
import { clock, dayText, serviceDate, timeText } from '../engine/clock.ts';
import { sunAt } from '../engine/sun.ts';
import { useStore } from '../store.ts';
import { Icon } from './icons.tsx';

const W = 1000;
const H = 46;
const SPEEDS: [number, string][] = [[1, '1×'], [10, '10×'], [60, '1 min/s'], [600, '10 min/s']];

/** One day of Texas transit, 3 am to 3 am. Its height is how many vehicles are out. Drag to go there. */
export function Timeline() {
  const day = useStore((s) => s.day);
  const live = useStore((s) => s.live);
  const speed = useStore((s) => s.speed);
  const paused = useStore((s) => s.paused);
  useStore((s) => s.pulse);
  const track = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const dragging = useRef(false);
  const now = clock.now();

  const art = useMemo(() => {
    if (!day) return null;
    const top = Math.max(1200, ...day.counts);
    const n = day.counts.length - 1;
    const pts = day.counts.map((c, i) => `${((i / n) * W).toFixed(1)},${(H - (c / top) * (H - 4)).toFixed(1)}`);
    // Daylight behind the curve, from the real sunrise and sunset in Austin.
    const stops = Array.from({ length: 49 }, (_, i) => {
      const alt = sunAt(day.start + (i / 48) * n * day.step, -97.74, 30.27).altitude * 57.3;
      return { o: i / 48, a: Math.min(1, Math.max(0, (alt + 6) / 14)) };
    });
    return { area: `0,${H} ${pts.join(' ')} ${W},${H}`, line: pts.join(' '), stops };
  }, [day]);

  if (!day || !art) return <div className="sign timeline" aria-hidden="true" />;
  const span = (day.counts.length - 1) * day.step;
  const f = (now - day.start) / span;
  const at = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(0.9999, Math.max(0, (x - r.left) / r.width));
  };
  const count = (p: number) => day.counts[Math.round(p * (day.counts.length - 1))];
  const shift = (d: number) => {
    const t = now + d * 86400;
    travel(t);
    void loadDay(serviceDate(t));
  };
  const shown = hover ?? (f >= 0 && f <= 1 ? f : null);
  return (
    <section className="sign timeline" aria-label="Time">
      <div className="when">
        <b>{timeText(now)}</b>
        <span>
          <button aria-label="Day before" onClick={() => shift(-1)}>
            <Icon name="back" size={14} />
          </button>
          {dayText(now)}
          <button aria-label="Day after" onClick={() => shift(1)}>
            <Icon name="next" size={14} />
          </button>
        </span>
      </div>
      <div
        className="track"
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Time of day"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(1, Math.max(0, f)) * 100)}
        aria-valuetext={`${timeText(now)}, ${count(Math.min(1, Math.max(0, f)))} vehicles in service`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          travel(day.start + at(e.clientX) * span);
        }}
        onPointerMove={(e) => {
          setHover(at(e.clientX));
          if (dragging.current) travel(day.start + at(e.clientX) * span);
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -600, ArrowRight: 600, PageDown: -3600, PageUp: 3600 }[e.key];
          if (!step) return;
          e.preventDefault();
          travel(Math.min(day.start + span - 1, Math.max(day.start, now + step)));
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="daylight">
              {art.stops.map((s) => (
                <stop key={s.o} offset={s.o} stopColor="#ffd98a" stopOpacity={0.05 + s.a * 0.33} />
              ))}
            </linearGradient>
          </defs>
          <rect width={W} height={H} fill="url(#daylight)" />
          <polygon points={art.area} fill="#fff" fillOpacity="0.32" />
          <polyline points={art.line} fill="none" stroke="#fff" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        </svg>
        {[3, 9, 15, 21].map((h) => (
          <span key={h} className="hour" style={{ left: `${(h / 24) * 100}%` }}>
            {['6 am', 'Noon', '6 pm', 'Midnight'][(h - 3) / 6]}
          </span>
        ))}
        {f >= 0 && f <= 1 && <i className="head" style={{ left: `${f * 100}%` }} />}
        {hover !== null && <i className="ghost" style={{ left: `${hover * 100}%` }} />}
        {hover !== null && shown !== null && (
          <span className="read" style={{ left: `${Math.min(92, Math.max(8, shown * 100))}%` }}>
            {timeText(day.start + shown * span)}, {count(shown).toLocaleString('en-US')} out
          </span>
        )}
      </div>
      <div className="pace">
        {live ? (
          <p className="live">Live</p>
        ) : (
          <>
            <button aria-label={paused ? 'Play' : 'Pause'} onClick={() => setSpeed(paused ? speed : 0)}>
              <Icon name={paused ? 'play' : 'pause'} size={18} />
            </button>
            <select aria-label="Speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {SPEEDS.map(([v, name]) => (
                <option key={v} value={v}>
                  {name}
                </option>
              ))}
            </select>
            <button className="solid" onClick={goLive}>
              Back to live
            </button>
          </>
        )}
      </div>
    </section>
  );
}
