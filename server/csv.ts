/** Iterates the rows of a CSV file held as bytes, without ever making one giant string. */
export function eachRow(bytes: Uint8Array, fn: (row: string[]) => void): void {
  const text = new TextDecoder('utf-8');
  const CHUNK = 1 << 22;
  let carry = '';
  let start = 0;
  while (start < bytes.length || carry) {
    const end = Math.min(bytes.length, start + CHUNK);
    const last = end >= bytes.length;
    const chunk = carry + text.decode(bytes.subarray(start, end), { stream: !last });
    start = end;
    let from = 0;
    // Position of the next quote, remembered so that quote-free files stay linear.
    let quote = chunk.indexOf('"');
    for (;;) {
      if (quote >= 0 && quote < from) quote = chunk.indexOf('"', from);
      const nl = lineEnd(chunk, from, quote);
      if (nl < 0) break;
      emit(chunk.slice(from, nl), fn);
      from = nl + 1;
    }
    carry = chunk.slice(from);
    if (last) {
      if (carry) emit(carry, fn);
      return;
    }
  }
}

function lineEnd(s: string, from: number, quote: number): number {
  let nl = s.indexOf('\n', from);
  if (nl < 0) return -1;
  if (quote < 0 || quote > nl) return nl;
  let open = false;
  for (let i = quote; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) open = !open;
    else if (c === 10 && !open) return i;
  }
  return -1;
}

function emit(line: string, fn: (row: string[]) => void) {
  if (line.endsWith('\r')) line = line.slice(0, -1);
  if (line) fn(splitRow(line));
}

export function splitRow(line: string): string[] {
  if (!line.includes('"')) return line.split(',').map((s) => s.trim());
  const out: string[] = [];
  let field = '';
  let open = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (open) {
      if (c === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') open = false;
      else field += c;
    } else if (c === '"') open = true;
    else if (c === ',') {
      out.push(field.trim());
      field = '';
    } else field += c;
  }
  out.push(field.trim());
  return out;
}

/** Rows as a getter by column name. Missing columns read as an empty string. */
export function eachRecord(bytes: Uint8Array | undefined, fn: (get: (col: string) => string) => void): void {
  if (!bytes) return;
  let cols: Map<string, number> | null = null;
  let row: string[] = [];
  const get = (c: string) => {
    const i = cols!.get(c);
    return i === undefined ? '' : (row[i] ?? '');
  };
  eachRow(bytes, (r) => {
    if (!cols) {
      cols = new Map(r.map((c, i) => [c.replace(/^\uFEFF/, '').trim(), i]));
      return;
    }
    row = r;
    fn(get);
  });
}
