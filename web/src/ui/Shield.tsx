/** Route marker in the agency's own route colour, with text that stays readable on it. */
export function Shield({ text, color, big }: { text: string; color: string; big?: boolean }) {
  const n = parseInt(color.slice(1), 16);
  const light = ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 165;
  return (
    <span className={big ? 'shield big' : 'shield'} style={{ background: color, color: light ? '#111' : '#fff' }}>
      {text}
    </span>
  );
}
