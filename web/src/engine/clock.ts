/** The one clock everything on the map runs on: real time, or any other moment at any speed. */
export class Clock {
  /** Server time minus browser time, in seconds. */
  offset = 0;
  private base: { at: number; since: number; speed: number } | null = null;

  get live(): boolean {
    return this.base === null;
  }

  get speed(): number {
    return this.base ? this.base.speed : 1;
  }

  real(): number {
    return Date.now() / 1000 + this.offset;
  }

  now(): number {
    if (!this.base) return this.real();
    return this.base.at + (performance.now() / 1000 - this.base.since) * this.base.speed;
  }

  travel(at: number, speed = this.speed) {
    this.base = { at, since: performance.now() / 1000, speed };
  }

  setSpeed(speed: number) {
    this.travel(this.now(), speed);
  }

  goLive() {
    this.base = null;
  }
}

export const clock = new Clock();

const formatter = new Map<string, Intl.DateTimeFormat>();
function format(t: number, options: Intl.DateTimeFormatOptions, tz = 'America/Chicago'): string {
  const key = tz + JSON.stringify(options);
  let f = formatter.get(key);
  if (!f) formatter.set(key, (f = new Intl.DateTimeFormat('en-US', { ...options, timeZone: tz })));
  return f.format(t * 1000);
}

export const timeText = (t: number, tz?: string) => format(t, { hour: 'numeric', minute: '2-digit' }, tz);
export const dayText = (t: number) => format(t, { weekday: 'long', month: 'long', day: 'numeric' });
export const zoneText = (t: number, tz?: string) => format(t, { timeZoneName: 'short', hour: 'numeric' }, tz).split(' ').pop()!;
/** The service day in Central Time as YYYYMMDD. It starts at 3 am, when the fewest vehicles are out. */
export function serviceDate(t: number): string {
  const [m, d, y] = format(t - 3 * 3600, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/');
  return y + m + d;
}
