import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { calm, corner, destination, compile } from '../server/compile.ts';
import { eachRecord, splitRow } from '../server/csv.ts';
import { Schedule } from '../server/schedule.ts';
import { localDate, serviceStart, shiftDate } from '../server/time.ts';
import { shield } from '../server/traffic.ts';

const cfg = { id: 'test', name: 'Test', city: 'Test', gtfs: '' };

function sample() {
  const f = {
    'agency.txt': 'agency_id,agency_name,agency_timezone\n1,Test,America/Chicago',
    'routes.txt': 'route_id,route_short_name,route_long_name,route_type,route_color\nR,1,NORTH LAMAR,3,FF0000',
    'calendar.txt': 'service_id,sunday,monday,tuesday,wednesday,thursday,friday,saturday,start_date,end_date\nWK,0,1,1,1,1,1,0,20260101,20261231',
    'calendar_dates.txt': 'service_id,date,exception_type\nWK,20261225,2',
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nA,First,30.0,-97.0\nB,Middle,30.01,-97.0\nC,Last,30.02,-97.0',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,30.0,-97.0,1\nS,30.01,-97.0,2\nS,30.02,-97.0,3',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,shape_id\nR,WK,T1,1 DOWNTOWN,S\nR,WK,T2,1 DOWNTOWN,S',
    'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,A,1\nT1,,,B,2\nT1,08:10:00,08:10:00,C,3\nT2,24:30:00,24:30:00,A,1\nT2,24:35:00,24:35:00,B,2\nT2,24:40:00,24:40:00,C,3',
  };
  return compile(cfg, zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, strToU8(v)]))));
}

test('CSV handles quotes, commas, BOM and newlines inside fields', () => {
  assert.deepEqual(splitRow('a,"b, ""c""",d'), ['a', 'b, "c"', 'd']);
  const rows: string[] = [];
  eachRecord(strToU8('\uFEFFid,name\r\n1,"two\nlines"\r\n2,plain'), (g) => rows.push(g('id') + g('name') + g('nope')));
  assert.deepEqual(rows, ['1two\nlines', '2plain']);
});

test('the compiler fills missing times and shares profiles', () => {
  const c = sample();
  assert.equal(c.trips.id.length, 2);
  assert.equal(c.patterns.length, 1);
  assert.equal(c.profiles.length, 1);
  assert.deepEqual(c.profiles[0], [0, 300, 600, 0, 300, 600]);
  assert.equal(c.patterns[0].head, 'Downtown');
  assert.equal(c.routes[0].long, 'North Lamar');
});

test('vehicles run on service days only, also past midnight', () => {
  const s = new Schedule(cfg, 0, sample());
  const at = (date: string, h: number, m: number) => serviceStart('America/Chicago', date) + h * 3600 + m * 60;
  const count = (t: number) => s.vehicles(t, t + 30, t, null).length;
  assert.equal(count(at('20261223', 8, 5)), 1);
  assert.equal(count(at('20261223', 7, 0)), 0);
  assert.equal(count(at('20261224', 0, 35)), 1);
  assert.equal(count(at('20261225', 8, 5)), 0, 'holiday');
  assert.equal(count(at('20261226', 8, 5)), 0, 'Saturday');
});

test('a GPS fix moves the vehicle and sets its delay', () => {
  const s = new Schedule(cfg, 0, sample());
  const now = serviceStart('America/Chicago', '20261223') + 8 * 3600 + 480;
  const [v] = s.vehicles(now, now + 30, now, (id) => (id === 'T1' ? { fix: { lon: -97, lat: 30.01, t: now } } : undefined));
  assert.equal(v.src, 'gps');
  assert.ok(Math.abs(v.delay! - 180) < 3);
});

test('canceled trips disappear', () => {
  const s = new Schedule(cfg, 0, sample());
  const now = serviceStart('America/Chicago', '20261223') + 8 * 3600 + 60;
  assert.equal(s.vehicles(now, now + 30, now, () => ({ canceled: true })).length, 0);
});

test('service days follow the clock change', () => {
  assert.equal(serviceStart('America/Chicago', '20260308') % 86400, 5 * 3600);
  assert.equal(serviceStart('America/Chicago', '20260307') % 86400, 6 * 3600);
  assert.equal(localDate('America/Denver', Date.UTC(2026, 11, 25, 6) / 1000), '20261224');
  assert.equal(shiftDate('20261231', 1), '20270101');
});

test('control room shorthand is dropped', () => {
  assert.equal(destination('S - Green Line - Buckner', 'Green Line'), 'Buckner');
  assert.equal(destination('Tech Ridge Park & Ride NB', '1'), 'Tech Ridge Park & Ride');
  assert.equal(destination('METRORail - FANNIN SOUTH', 'Red Line'), 'Fannin South');
  assert.equal(destination('Outbound', 'Westheimer'), 'Westheimer, outbound');
  assert.equal(corner('MCKINNEY @ MAPLE - N - NS'), 'McKinney & Maple');
  assert.equal(corner('Piedras\\Silver'), 'Piedras/Silver');
  assert.equal(corner('3001 S 1ST/Powell'), '3001 S 1st/Powell');
  assert.equal(corner('Alpine Amtrak Station'), 'Alpine');
});

test('names are readable', () => {
  assert.equal(calm('NORTH LAMAR/SOUTH CONGRESS'), 'North Lamar/South Congress');
  assert.equal(calm('UTSA'), 'UTSA');
  assert.equal(shield('IH35W'), 'I-35W');
  assert.equal(shield('LP-1604'), 'Loop 1604');
  assert.equal(shield('SH-130 Toll'), 'SH 130');
});
