/** Reads JSON that is stored compressed. Files served by our own server arrive already unpacked. */
export async function unpack<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  if (!new URL(url, location.href).pathname.endsWith('.gz')) return (await r.json()) as T;
  return (await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).json()) as T;
}
