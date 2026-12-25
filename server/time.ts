/** Seconds that local time in `tz` is ahead of UTC at epoch second `t`. */
export function utcOffset(tz: string, t: number): number {
  const hour = Math.floor(t / 900);
  const key = `${tz}|${hour}`;
  const hit = offsets.get(key);
  if (hit !== undefined) return hit;
  if (offsets.size > 5000) offsets.clear();
  const d = new Date(t * 1000);
  d.setMilliseconds(0);
  let f = formats.get(tz);
  if (!f) formats.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, +x.value]));
  const v = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - d.getTime() / 1000;
  offsets.set(key, v);
  return v;
}
const offsets = new Map<string, number>();
const formats = new Map<string, Intl.DateTimeFormat>();

/** Local calendar date at `t`, as YYYYMMDD. */
export function localDate(tz: string, t: number): string {
  return new Date((t + utcOffset(tz, t)) * 1000).toISOString().slice(0, 10).replaceAll('-', '');
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8) + days)).toISOString().slice(0, 10).replaceAll('-', '');
}

export function weekday(date: string): number {
  return new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).getUTCDay();
}

/**
 * Zero point for GTFS times on a service date: noon minus twelve hours.
 * That differs from midnight on the two days a year the clocks change, as the spec requires.
 */
export function serviceStart(tz: string, date: string): number {
  const noonUtc = Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), 12) / 1000;
  return noonUtc - utcOffset(tz, noonUtc) - 43200;
}
