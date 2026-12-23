// Website snow port: drift building, sweep, snowball roll/throw. No DOM needed (sprites are only built when drawing).
// Run with: npm run web:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnowSystem } from './snow.ts';
import { TUNING, FIXED_DT } from './core.ts';

const W = 1600, H = 900;
function sim(amount: 'light' | 'medium' | 'heavy' = 'medium') {
  const s = new SnowSystem(TUNING.snow[amount], 5);
  s.resize(W, H, H);
  return s;
}
const run = (s: SnowSystem, seconds: number) => { for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) s.step(FIXED_DT); };

test('snow builds a drift on the ground line', () => {
  const s = sim('heavy');
  run(s, 20);
  assert.ok(s.pileMass() > 500, `pile mass ${s.pileMass()}`);
  assert.ok(s.heightAt(W / 2) > 0.5);
});

test('prime() starts with a visible drift that does not exceed the cap', () => {
  const s = sim();
  s.prime();
  const h = s.heightAt(W / 2);
  assert.ok(h > 5 && h < 60, `h=${h}`);
});

test('a fast sweep moves snow away from the pointer path (mass is moved, not deleted)', () => {
  const s = sim();
  s.prime();
  run(s, 0.2);
  const y = H - 4;
  const before = s.heightAt(800);
  for (let k = 0; k <= 30; k++) { s.pointer('move', 650 + k * 10, y, k * 0.01); s.step(FIXED_DT); }
  s.pointer('leave', 0, 0, 0.4);
  assert.ok(s.heightAt(800) < before * 0.8, `before ${before}, after ${s.heightAt(800)}`);
});

test('press on the drift rolls a snowball that grows; a flick throws it', () => {
  const s = sim();
  s.prime();
  run(s, 0.1);
  const top = H - s.heightAt(400);
  assert.equal(s.wantsPress(400, top - 4), true);
  assert.equal(s.wantsPress(400, H - 300), false, 'sky is not the pile');
  assert.equal(s.pointer('down', 400, top - 4, 1), true);
  assert.equal(s.carrying, true);
  for (let k = 1; k <= 40; k++) { s.pointer('move', 400 + k * 8, H - 10, 1 + k / 60); s.step(FIXED_DT); }
  // flick up and to the right
  for (let k = 1; k <= 6; k++) { s.pointer('move', 720 + k * 20, H - 10 - k * 25, 1.67 + k / 60); s.step(FIXED_DT); }
  s.pointer('up', 840, H - 160, 1.78);
  assert.equal(s.carrying, false);
  assert.ok(s.ballCount() >= 1, 'a ball is in flight');
  const mass0 = s.pileMass();
  run(s, 4);
  assert.equal(s.ballCount(), 0, 'it landed and burst or settled');
  assert.ok(s.pileMass() > mass0 * 0.98, 'its snow went back into the drift');
});

test('snow also settles on a ledge (a button top) and stays within its cap', () => {
  const s = sim('heavy');
  s.setLedges([{ x0: 300, x1: 560, y: 500, maxH: 9 }]);
  run(s, 25);
  const m = s.ledgeMass(0);
  assert.ok(m > 100, `ledge mass ${m}`);
  assert.ok(m <= 130 * 9 * 1.1, `ledge over its cap: ${m}`);
});

test('a moved ledge keeps its snow; shaking it knocks the snow down to the drift', () => {
  const s = sim();
  s.setLedges([{ x0: 300, x1: 560, y: 500, maxH: 9 }]);
  s.prime();
  const m0 = s.ledgeMass(0);
  assert.ok(m0 > 50, `primed ledge ${m0}`);
  s.setLedges([{ x0: 320, x1: 580, y: 480, maxH: 9 }]);
  assert.equal(s.ledgeMass(0), m0, 'moving a ledge does not lose snow');
  s.shakeLedge(0, 1);
  assert.ok(s.ledgeMass(0) < 1, 'shaken clean');
  run(s, 0.05);
  assert.ok(s.ledgeMass(0) < 2, 'shaken snow does not land back on the same ledge');
});

test('melt() clears the drift and the ledges, then reports finished', () => {
  const s = sim();
  s.setLedges([{ x0: 300, x1: 560, y: 500 }]);
  s.prime();
  s.melt(1.2);
  run(s, 2.5);
  assert.ok(s.pileMass() < 1, `pile ${s.pileMass()}`);
  assert.ok(s.ledgeMass(0) < 0.5);
  assert.equal(s.finished, true);
});

test('enter() starts with an empty drift and the flakes above the top edge', () => {
  const s = sim();
  s.prime();
  s.enter();
  assert.equal(s.pileMass(), 0);
  run(s, 0.5);
  assert.ok(s.pileMass() < 50, 'nothing has landed yet');
});
