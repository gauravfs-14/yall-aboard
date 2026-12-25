/**
 * Fetches on demand, at most once per `ttl`, and keeps serving the last good value while the source is down.
 * Nothing is polled when nobody is looking.
 */
export class Cached<T> {
  private value: T;
  private at = 0;
  private pending: Promise<void> | null = null;
  readonly name: string;
  private ttl: number;
  private load: () => Promise<T>;

  constructor(name: string, ttl: number, initial: T, load: () => Promise<T>) {
    this.name = name;
    this.ttl = ttl;
    this.value = initial;
    this.load = load;
  }

  /** Current value. Waits only the very first time, or when the value is far out of date. */
  async get(): Promise<T> {
    const age = Date.now() - this.at;
    if (age > this.ttl && !this.pending) {
      this.pending = this.load()
        .then((v) => {
          this.value = v;
          this.at = Date.now();
        })
        .catch((e) => {
          console.warn(`${this.name}: ${(e as Error).message}`);
          // Try again soon, not on every request.
          this.at = Math.max(this.at, Date.now() - this.ttl + 5000);
        })
        .finally(() => (this.pending = null));
    }
    if (this.pending && age > this.ttl * 4) await Promise.race([this.pending, new Promise((r) => setTimeout(r, 6000))]);
    return this.value;
  }
}

export async function getJson<T>(url: string, timeout = 20_000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'transit-map/1.0', accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function getBytes(url: string, timeout = 15_000): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'transit-map/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
