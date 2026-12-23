// TASK 048 — the Effects page explains what the scene rules changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT_DEFAULTS, EFFECT_KEYS, type EffectKey, type EffectsState } from '../data/effectsState.ts';
import { enforceScene } from './enforce.ts';
import { explainChange, startedBy } from './feedback.ts';
import { OPEN_PROFILE, profileById } from './profiles.ts';

const off = (): EffectsState => {
  const s = { ...(EFFECT_DEFAULTS as unknown as EffectsState) };
  for (const k of EFFECT_KEYS) s[k] = { ...s[k], enabled: false };
  return s;
};
const withOn = (s: EffectsState, keys: EffectKey[]) => { const o = { ...s }; for (const k of keys) o[k] = { ...o[k], enabled: true }; return o; };
function ask(prev: EffectsState, k: EffectKey, profileId: string | null) {
  const p = profileId ? profileById(profileId) : OPEN_PROFILE;
  const requested = withOn(prev, [k]);
  const result = enforceScene(requested, prev, p);
  return { msg: explainChange(prev, requested, result, p), result };
}

test('feedback: nothing to say when the request is allowed', () => {
  const prev = withOn(off(), ['snow']);
  assert.equal(ask(prev, 'starfall', 'winter-night').msg, null);
});

test('feedback: a one-effect wallpaper explains why the other effect stopped', () => {
  const prev = withOn(off(), ['rain']);
  const { msg, result } = ask(prev, 'starfall', 'rainy-city');
  assert.deepEqual(startedBy(prev, result), ['starfall'], 'the new choice wins');
  assert.equal(msg, 'Rain was turned off: this wallpaper runs up to 1 effect at a time.');
});

test('feedback: Rain and Snow / two falling effects are explained in plain words', () => {
  const { msg } = ask(withOn(off(), ['snow']), 'rain', null);
  assert.match(msg ?? '', /^Snow was turned off: /);
  assert.match(msg ?? '', /one falling effect|Rain and Snow/);
});

test('feedback: names several effects naturally', () => {
  const prev = withOn(off(), ['fireflies', 'starfall']);
  const { msg } = ask(prev, 'rain', 'summer-night');
  assert.match(msg ?? '', /^Fireflies and Starfall were turned off: /);
});
