import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bearing, cumulative, decodeBing, decodeLine, encodeLine, simplify, snapToLine, type LngLat } from '../shared/geo.ts';

const congress: LngLat[] = [[-97.7432, 30.2612], [-97.7421, 30.2643], [-97.7403, 30.2747]];

test('polylines survive a round trip', () => {
  assert.deepEqual(decodeLine(encodeLine(congress)), congress);
});

test('decodes a TxDOT road link (Bing point compression)', () => {
  // DFW to Tulsa. The feed gives the start node as 32.759514, -97.093736.
  const line = decodeBing('q624i5z2yJ05tO4otB0ZqyIx9tIp9Jw20C');
  assert.ok(line.length > 5);
  assert.ok(Math.abs(line[0][1] - 32.7595) < 0.02 && Math.abs(line[0][0] + 97.0937) < 0.02);
});

test('snapping finds the distance along the line and respects its window', () => {
  const cum = cumulative(congress);
  const s = snapToLine(congress, cum, [-97.7421, 30.2643]);
  assert.ok(Math.abs(s.along - cum[1]) < 1 && s.off < 1);
  assert.ok(snapToLine(congress, cum, congress[0], cum[1]).along >= cum[1]);
});

test('simplify drops points on a straight line and keeps corners', () => {
  assert.deepEqual(simplify([[0, 0], [0.001, 0], [0.002, 0], [0.002, 0.001]], 1), [0, 2, 3]);
});

test('bearings are clockwise from north', () => {
  assert.equal(Math.round(bearing([-97, 30], [-97, 31])), 0);
  assert.equal(Math.round(bearing([-97, 30], [-96, 30])), 90);
});
