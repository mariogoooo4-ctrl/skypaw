/** TASK 050 — per-monitor configs saved by older versions load safely (the Settings page crashed on them). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT_KEYS } from './effectsState.ts';
import { parseMonitorState } from './monitorState.ts';

test('monitor state: old configs gain missing effects and lose removed ones', () => {
  const old = JSON.stringify({
    configs: { '0,0': { key: '0,0', wallpaperId: null, effects: { snow: { enabled: true, intensity: 60 }, rain: { enabled: false }, embers: { enabled: true } } } },
    linkAllWallpapers: true,
  });
  const s = parseMonitorState(old);
  const e = s.configs['0,0'].effects;
  assert.deepEqual(Object.keys(e).sort(), [...EFFECT_KEYS].sort(), 'every current effect exists, embers dropped');
  assert.equal(e.snow.enabled, true);
  assert.equal(e.snow.intensity, 60);
  assert.equal(e.pollen.enabled, false, 'missing effects get their defaults');
  assert.equal(s.linkAllWallpapers, true);
  assert.equal(s.linkAllEffects, false);
});

test('monitor state: garbage is tolerated', () => {
  assert.deepEqual(parseMonitorState('nope'), { configs: {}, linkAllWallpapers: false, linkAllEffects: false });
  assert.deepEqual(parseMonitorState(null).configs, {});
  assert.deepEqual(Object.keys(parseMonitorState('{"configs":{"a":null,"b":{"effects":null}}}').configs), ['b']);
});
