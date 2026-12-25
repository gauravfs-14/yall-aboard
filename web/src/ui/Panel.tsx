import { useState, type CSSProperties, type ReactNode } from 'react';
import type { Departure, TripStop } from '../../../shared/types.ts';
import { getOff, ride, select, shareLink, showStop, stops, world } from '../app.ts';
import { clock, timeText, zoneText } from '../engine/clock.ts';
import { short, underground, type Vehicle } from '../engine/fleet.ts';
import { useStore } from '../store.ts';
import { Icon } from './icons.tsx';
import { ModelView } from './ModelView.tsx';
import { Shield } from './Shield.tsx';

export function Panel() {
  const s = useStore((x) => x.selection);
  useStore((x) => x.pulse);
  if (!s) return null;
  switch (s.kind) {
    case 'vehicle': {
      const v = world.fleet.vehicles.get(s.id);
      return v ? <VehiclePanel key={s.id} v={v} /> : null;
    }
    case 'plane':
      return <PlanePanel key={s.id} id={s.id} />;
    case 'stop':
      return <StopPanel key={s.ids[0]} name={s.name} agency={s.agency} />;
    case 'incident':
      return <IncidentPanel key={s.id} id={s.id} />;
    case 'route':
      return <RoutePanel key={`${s.agency}/${s.route}`} agency={s.agency} route={s.route} />;
  }
}

function Frame({ kind = '', label, children }: { kind?: string; label: string; children: ReactNode }) {
  const riding = useStore((s) => s.ride) !== null;
  return (
    <aside className={`panel sign ${kind}`} aria-label={label} data-riding={riding || undefined}>
      <button className="x" aria-label="Close" onClick={() => select(null)}>
        <Icon name="close" size={18} />
      </button>
      {children}
    </aside>
  );
}

/** Speed, on the sign drivers read it from. */
function Speed({ mph }: { mph: number }) {
  return (
    <p className="speed">
      <span>Speed</span>
      <b className={mph >= 99.5 ? 'long' : ''}>{Math.round(mph)}</b>
      <span>mph</span>
    </p>
  );
}

function Actions({ name }: { name: string }) {
  const riding = useStore((s) => s.ride);
  const live = useStore((s) => s.live);
  const [copied, setCopied] = useState(false);
  return (
    <div className="actions">
      <button className="solid" onClick={() => (riding ? getOff() : ride('chase'))}>
        {riding ? 'Get off' : name}
      </button>
      {live && (
        <button
          onClick={() => {
            navigator.clipboard?.writeText(shareLink()).then(
              () => setCopied(true),
              () => window.prompt('Copy this link', shareLink()),
            );
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          <Icon name="link" size={17} />
          {copied ? 'Link copied' : 'Copy link'}
        </button>
      )}
    </div>
  );
}

function late(delay: number | null): { text: string; tone: string } {
  if (delay === null) return { text: 'On the timetable', tone: 'plain' };
  const m = Math.round(delay / 60);
  if (m >= 2) return { text: m >= 90 ? `${Math.floor(m / 60)} h ${m % 60} min late` : `${m} min late`, tone: m >= 6 ? 'bad' : 'soso' };
  if (m <= -2) return { text: `${-m} min early`, tone: 'soso' };
  return { text: 'On time', tone: 'good' };
}

const SOURCE = { gps: 'Position from GPS', predicted: 'Position from live predictions', timetable: 'Position from the timetable, not GPS' };

function VehiclePanel({ v }: { v: Vehicle }) {
  const trip = useStore((s) => s.trip);
  const state = late(v.data.delay);
  const mph = world.fleet.speed(v);
  const next = trip?.stops.find((s) => s.d > v.d + 15);
  const tz = v.net.agency.tz === 'America/New_York' ? 'America/Chicago' : v.net.agency.tz;
  const now = clock.now();
  const away = next ? Math.round((next.eta - now) / 60) : null;
  return (
    <Frame label={`${v.route.long} to ${v.data.head}`}>
      <header>
        <p className="tab">
          {v.net.agency.name}
          {trip?.number ? `, train ${trip.number}` : ''}
        </p>
        <div className="route">
          <Shield big text={short(v.route)} color={v.route.color} />
          <span>{v.route.long.toLowerCase() !== short(v.route).toLowerCase() ? v.route.long : ''}</span>
        </div>
        <h2>{v.data.head}</h2>
      </header>
      <div className="now">
        <div>
          <p className={`state ${state.tone}`}>{state.text}</p>
          <p className="quiet">{underground(v, v.lon, v.lat) ? 'In the tunnel under US 75' : SOURCE[v.data.src]}</p>
          {next && (
            <p className="next">
              Next stop <b>{next.name}</b> {away !== null && (away <= 0 ? 'now' : `in ${away} min`)}
            </p>
          )}
        </div>
        <Speed mph={mph} />
      </div>
      <Actions name="Ride along" />
      <div className="scroll">
        {trip ? <Line stops={trip.stops} at={v.d} color={v.route.color} tz={tz} agency={v.net.agency.id} /> : <p className="quiet pad">Loading stops</p>}
        <section className="about-vehicle">
          <h3>{v.consist.about.name}</h3>
          <ModelView units={v.consist.units} tint={v.consist.tint} />
          <dl>
            {v.consist.about.facts.map(([k, x]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{x}</dd>
              </div>
            ))}
          </dl>
          {v.consist.about.note && <p className="quiet">{v.consist.about.note}</p>}
          <p className="quiet">This is the type that usually runs here. The feed does not name the vehicle.</p>
        </section>
      </div>
    </Frame>
  );
}

/** The stops as a line with the vehicle on it. Stops already served fold away. */
function Line({ stops: list, at, color, tz, agency }: { stops: TripStop[]; at: number; color: string; tz: string; agency: string }) {
  const [all, setAll] = useState(false);
  const next = Math.max(0, list.findIndex((s) => s.d > at + 15));
  const done = list.every((s) => s.d <= at + 15) ? list.length : next;
  const from = all ? 0 : Math.max(0, done - 1);
  const prev = list[done - 1];
  const to = list[done];
  const f = prev && to && to.d > prev.d ? Math.min(1, Math.max(0, (at - prev.d) / (to.d - prev.d))) : 0;
  const tone = color === '#000000' ? '#c8ccd0' : color;
  const open = (s: TripStop) => {
    const e = stops.find((x) => x.ids.includes(s.stop) && useStore.getState().nets[x.agency].agency.id === agency);
    if (e) showStop(e);
  };
  return (
    <section className="line" style={{ '--c': tone } as CSSProperties}>
      {done > 1 && (
        <button className="fold" onClick={() => setAll(!all)}>
          {all ? 'Hide earlier stops' : `Show ${done - 1} earlier ${done === 2 ? 'stop' : 'stops'}`}
        </button>
      )}
      <ol>
        {list.slice(from).map((s, k) => {
          const i = from + k;
          const slip = Math.round((s.eta - s.sched) / 60);
          return (
            <li key={`${s.stop}${i}`} className={i < done ? 'past' : ''} style={i === done - 1 ? ({ '--f': f } as CSSProperties) : undefined} data-here={i === done - 1 && done < list.length ? '' : undefined}>
              <button onClick={() => open(s)}>
                <span>{s.name}</span>
                <time>
                  {timeText(s.eta, tz)}
                  {Math.abs(slip) >= 2 && i >= done && <s>{timeText(s.sched, tz)}</s>}
                </time>
              </button>
            </li>
          );
        })}
      </ol>
      {tz === 'America/Denver' && <p className="quiet">Times in {zoneText(clock.now(), tz)}, El Paso’s zone.</p>}
    </section>
  );
}

function StopPanel({ name, agency }: { name: string; agency: string }) {
  const list = useStore((s) => s.departures);
  const nets = useStore((s) => s.nets);
  const net = nets.find((n) => n.agency.id === agency);
  if (!net) return null;
  const now = clock.now();
  const tz = net.agency.tz === 'America/New_York' ? 'America/Chicago' : net.agency.tz;
  const due = (list ?? []).filter((d) => d.eta > now - 25);
  const wait = (d: Departure) => {
    const m = Math.round((d.eta - now) / 60);
    return m < 1 ? 'Now' : m < 60 ? `${m} min` : timeText(d.eta, tz);
  };
  return (
    <Frame kind="blue" label={`Departures from ${name}`}>
      <header>
        <p className="tab">{net.agency.name}</p>
        <h2>{name}</h2>
      </header>
      <div className="scroll">
        {list === null && <p className="quiet pad">Loading departures</p>}
        {list !== null && !due.length && <p className="pad">Nothing leaves in the next six hours. Drag the timeline below to see another time.</p>}
        <ul className="board">
          {due.map((d) => {
            const r = net.routes[d.route];
            const out = world.fleet.vehicles.has(d.trip);
            const slip = Math.round((d.eta - d.sched) / 60);
            return (
              <li key={d.trip}>
                <button
                  disabled={!out}
                  onClick={() => {
                    select({ kind: 'vehicle', id: d.trip });
                    ride('chase');
                  }}
                >
                  <Shield text={short(r)} color={r.color} />
                  <span>
                    {d.head}
                    <small>
                      {d.src === 'timetable' ? 'Timetable' : slip >= 2 ? `${slip} min late` : slip <= -2 ? `${-slip} min early` : 'On time'}
                      {out && ', click to ride'}
                    </small>
                  </span>
                  <b>{wait(d)}</b>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Frame>
  );
}

function RoutePanel({ agency, route }: { agency: number; route: number }) {
  const net = useStore((s) => s.nets)[agency];
  if (!net) return null;
  const r = net.routes[route];
  const out = [...world.fleet.vehicles.values()].filter((v) => v.data.agency === agency && v.data.route === route);
  const by = new Map<string, Vehicle[]>();
  for (const v of out) by.set(v.data.head, [...(by.get(v.data.head) ?? []), v]);
  return (
    <Frame label={r.long}>
      <header>
        <p className="tab">{net.agency.name}</p>
        <div className="route">
          <Shield big text={short(r)} color={r.color} />
        </div>
        <h2>{r.long}</h2>
      </header>
      <div className="scroll">
        <p className="pad">{out.length ? `${out.length} out ${clock.live ? 'now' : 'at this time'}. Pick one to ride.` : 'Nothing is running on this route right now. Drag the timeline to see it at another hour.'}</p>
        {[...by].map(([head, list]) => (
          <section key={head} className="group">
            <h3>To {head}</h3>
            <ul className="board">
              {list
                .sort((a, b) => b.d - a.d)
                .map((v) => {
                  const st = late(v.data.delay);
                  return (
                    <li key={v.id}>
                      <button
                        onClick={() => {
                          select({ kind: 'vehicle', id: v.id });
                          ride('chase');
                        }}
                      >
                        <span className="bar">
                          <i style={{ left: `${(v.d / v.cum[v.cum.length - 1]) * 100}%`, background: r.color }} />
                        </span>
                        <small className={st.tone}>{st.text}</small>
                      </button>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
      </div>
    </Frame>
  );
}

function PlanePanel({ id }: { id: string }) {
  const flight = useStore((s) => s.flight);
  const a = world.fleet.planes.get(id);
  if (!a)
    return (
      <Frame label="Plane">
        <p className="pad gone">This plane has left Texas or switched off its transponder.</p>
      </Frame>
    );
  const p = a.data;
  const feet = Math.round((a.alt * 3.28084) / 100) * 100;
  const fpm = Math.round((p.climb * 196.85) / 100) * 100;
  return (
    <Frame label={`Plane ${p.call}`}>
      <header>
        <p className="tab">{flight?.airline ?? 'Plane'}</p>
        <h2>{p.call}</h2>
        {flight?.from && flight.to && (
          <div className="flight">
            <span>
              <b>{flight.from.code}</b>
              {flight.from.city}
            </span>
            <Icon name="next" />
            <span>
              <b>{flight.to.code}</b>
              {flight.to.city}
            </span>
          </div>
        )}
      </header>
      <div className="now">
        <div>
          <p className="state plain">{a.alt < 5 ? 'On the ground' : `${feet.toLocaleString('en-US')} ft up`}</p>
          <p className="quiet">{a.alt < 5 ? '' : Math.abs(fpm) < 200 ? 'Level' : `${fpm > 0 ? 'Climbing' : 'Descending'} ${Math.abs(fpm).toLocaleString('en-US')} ft a minute`}</p>
        </div>
        <Speed mph={p.speed * 2.23694} />
      </div>
      <Actions name="Fly along" />
      <div className="scroll">
        <section className="about-vehicle">
          <ModelView units={[{ model: a.model.model, length: a.model.span }]} tint={a.model.tint} />
          <dl>
            <div>
              <dt>Aircraft</dt>
              <dd>{p.type || 'Unknown'}</dd>
            </div>
            <div>
              <dt>Registration</dt>
              <dd>{p.reg || 'Unknown'}</dd>
            </div>
          </dl>
          <p className="quiet">Position broadcast by the plane. Height is above the ground nearby. The route is looked up by flight number and can be out of date.</p>
        </section>
      </div>
    </Frame>
  );
}

function IncidentPanel({ id }: { id: string }) {
  const i = useStore((s) => s.incidents).find((x) => x.id === id);
  if (!i) return null;
  return (
    <Frame kind={/construct|work|maint/i.test(i.kind) ? 'warn orange' : 'warn'} label={i.kind}>
      <header>
        <p className="tab">TxDOT</p>
        <h2>{i.kind}</h2>
        <p>{i.where}</p>
      </header>
      <dl className="facts">
        {i.lanes && (
          <div>
            <dt>Affected</dt>
            <dd>{i.lanes}</dd>
          </div>
        )}
        <div>
          <dt>Since</dt>
          <dd>{i.since.replace(/(\d+\/\d+)\/\d{4}/, '$1')}</dd>
        </div>
        <div>
          <dt>Severity</dt>
          <dd>{i.severity || 'Not given'}</dd>
        </div>
      </dl>
    </Frame>
  );
}
