import { useEffect, useRef } from 'react';
import { PLANES_BY } from '../source.ts';
import { useStore } from '../store.ts';

export function About({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const nets = useStore((s) => s.nets);
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  const live = nets.filter((n) => n.agency.live).map((n) => n.agency.name);
  const rest = nets.filter((n) => !n.agency.live).map((n) => n.agency.name);
  const a = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  );
  return (
    <dialog ref={ref} className="sign about" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div>
        <h2>About this map</h2>
        <p>Public transit, planes and highway traffic across Texas. Click anything that moves to ride along, or a stop to see what leaves next.</p>
        <h3>What is real</h3>
        <p>
          <b>GPS.</b> {live.join(', ')} report positions, about every half minute for buses. In between, the map moves them along their route.
        </p>
        <p>
          <b>Timetable only.</b> {rest.join(', ')} do not publish live positions without a key, so their vehicles run exactly on schedule here. Real ones may be late. Each panel says which kind you are looking at.
        </p>
        <p>
          <b>Planes</b> broadcast their own position. <b>Highway speeds</b> and incidents come from TxDOT. The cars are drawn to match the measured speed, they are not real cars.
        </p>
        <p>
          <b>Streets and tracks</b> come from OpenStreetMap: lanes, crossings, bridges, platforms and car parks. Routes are laid on them, so vehicles keep to their lane or rail. Traffic lights stand where they are mapped, but their timing is invented and buses do not wait for them. Parked cars are decoration.
        </p>
        <p>
          <b>Other days and hours</b> show the published timetable, without planes or traffic.
        </p>
        <p>Vehicle models, interiors, liveries, facades and trees are illustrations. The land is flat here, also where Texas is not. Not affiliated with any agency. Do not use this map to catch a bus you cannot miss.</p>
        <h3>Keys</h3>
        <dl>
          <dt>/</dt>
          <dd>Search</dd>
          <dt>R</dt>
          <dd>Ride along, or get off</dd>
          <dt>V</dt>
          <dd>Next view while riding</dd>
          <dt>L</dt>
          <dd>Back to live</dd>
          <dt>Space</dt>
          <dd>Pause time, when not live</dd>
          <dt>H</dt>
          <dd>Hide controls</dd>
        </dl>
        <p className="quiet">On the map, right-drag or Ctrl-drag to turn and tilt. On a phone, use two fingers.</p>
        <h3>Sources</h3>
        <p>
          Timetables from each agency. Map {a('https://openfreemap.org', 'OpenFreeMap')}, © {a('https://openmaptiles.org', 'OpenMapTiles')}, © {a('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors')}. Aircraft {a(`https://${PLANES_BY}`, PLANES_BY)}{PLANES_BY === 'adsb.lol' && ' (ODbL)'}. Trains {a('https://amtraker.com', 'Amtraker')} ({a('https://opendatacommons.org/licenses/by/1-0/', 'ODC-By')}). Traffic {a('https://its.txdot.gov', 'TxDOT')}. Relief {a('https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'Terrain Tiles')}. State outline, US Census Bureau.
        </p>
        <p>
          Data provided by VIA Metropolitan Transit. Data is provided by permission of The Metropolitan Transit Authority of Harris County, Texas. Agency data has been modified: routes are moved onto mapped roads and tracks, and names are shortened.
        </p>
        <p>
          Made by {a('https://www.gaurabchhetri.com.np', 'Gaurab Chhetri')}. {a('https://github.com/gauravfs-14/yall-aboard', 'Source code')}, free for personal use. The idea comes from {a('https://ovnl.matttimmermans.com', 'OVNL')} by Matt Timmermans.
        </p>
        <button className="solid" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
