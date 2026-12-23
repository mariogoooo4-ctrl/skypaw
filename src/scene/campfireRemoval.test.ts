/**
 * TASK 050 — Campfire Embers was removed from the product. These tests keep it
 * removed and check that settings saved by earlier versions migrate safely.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFECT_DEFAULTS, EFFECT_KEYS, EFFECT_LABELS, REMOVED_EFFECT_KEYS, normalizeEffects, type EffectsState } from '../data/effectsState.ts';
import { EFFECT_REGISTRY, isAvailableEffect, isEffectKey } from './effectRegistry.ts';
import { SCENE_DEFS } from './scenes.ts';
import { SCENE_PROFILES, OPEN_PROFILE, profileById } from './profiles.ts';
import { AMBIENT_KEYS } from '../ambient/engine.ts';
import { DESKTOP_AMBIENT_KEYS, ambientParamsFor, desktopLayerWanted } from '../ambient/layers.ts';
import { isQuickAction, reduceEffects } from '../data/quickActions.ts';
import { enforceScene, activeEffects } from './enforce.ts';
import { parseSelection, syncSelection, activeSceneOf } from './sceneState.ts';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const legacyEffects = (on: Record<string, boolean>) => {
  const s: Record<string, unknown> = JSON.parse(JSON.stringify(EFFECT_DEFAULTS));
  s.embers = { enabled: false, mode: 'normal', intensity: 45, speed: 50, glowIntensity: 70, glowSize: 55 };
  for (const [k, v] of Object.entries(on)) (s[k] as { enabled: boolean }).enabled = v;
  return s as unknown as Partial<EffectsState>;
};

test('campfire removal: no Campfire Embers effect registration anywhere', () => {
  assert.deepEqual([...REMOVED_EFFECT_KEYS], ['embers']);
  assert.ok(!(EFFECT_KEYS as readonly string[]).includes('embers'));
  assert.ok(!('embers' in EFFECT_DEFAULTS) && !('embers' in EFFECT_LABELS) && !('embers' in EFFECT_REGISTRY));
  assert.ok(!(AMBIENT_KEYS as readonly string[]).includes('embers'), 'no ember system in the ambient engine');
  assert.ok(!(DESKTOP_AMBIENT_KEYS as readonly string[]).includes('embers'));
  assert.ok(!isEffectKey('embers') && !isAvailableEffect('embers'));
  // Fireflies and Starfall are untouched.
  for (const k of ['fireflies', 'starfall'] as const) {
    assert.ok(EFFECT_KEYS.includes(k) && (AMBIENT_KEYS as readonly string[]).includes(k), k);
    assert.equal(EFFECT_REGISTRY[k].kind, 'ambient');
  }
});

test('campfire removal: no scene preset, profile or combination uses it', () => {
  for (const d of SCENE_DEFS) {
    assert.ok(!('embers' in d.effects), `scene ${d.id}`);
    assert.ok(!/campfire|ember/i.test(d.name), `scene name ${d.name}`);
  }
  assert.ok(!SCENE_DEFS.some(d => d.id === 'summer-campfire' || d.id === 'evening-embers'));
  for (const p of [...SCENE_PROFILES, OPEN_PROFILE]) {
    assert.ok(!(p.compatible as readonly string[]).includes('embers'), `${p.id} compatible`);
    assert.ok(!p.combos.some(c => (c as readonly string[]).includes('embers')), `${p.id} combos`);
    assert.ok(p.defaultScene === '' || p.presets.some(s => s.id === p.defaultScene), `${p.id} default scene exists`);
  }
  // Profiles that used to default to a Campfire scene now default to a Fireflies scene.
  assert.equal(profileById('summer-evening').defaultScene, 'evening-glow');
  assert.equal(profileById('summer-campfire').defaultScene, 'summer-sky');
});

test('campfire removal: quick actions cannot switch it on', () => {
  assert.ok(!isQuickAction({ type: 'effect', key: 'embers', enabled: true }));
  assert.ok(!isQuickAction({ type: 'effectPatch', key: 'embers', patch: { intensity: 50 } }));
  assert.ok(!isQuickAction({ type: 'scenePreset', id: 'summer-campfire' }));
  assert.ok(!isQuickAction({ type: 'scenePreset', id: 'evening-embers' }));
  assert.ok(isQuickAction({ type: 'effect', key: 'fireflies', enabled: true }));
  const s = normalizeEffects(EFFECT_DEFAULTS);
  assert.equal(reduceEffects(s, { type: 'effect', key: 'fireflies', enabled: false }), s, 'no-op stays a no-op');
});

test('campfire removal: an old saved state with Campfire running migrates safely', () => {
  // The old "Campfire" scene: Embers + Fireflies on the Summer Campfire wallpaper.
  const saved = legacyEffects({ embers: true, fireflies: true });
  const s = normalizeEffects(saved);
  assert.ok(!('embers' in s), 'the obsolete entry is dropped');
  assert.equal(s.fireflies.enabled, true, 'the rest of the user\'s state is kept');
  assert.equal(s.snow.mode, EFFECT_DEFAULTS.snow.mode);
  const profile = profileById('summer-campfire');
  const e = enforceScene(s, null, profile);
  assert.deepEqual(activeEffects(e), ['fireflies']);
  // The old scene id is dropped from the selection; the remaining effects match the Fireflies scene.
  const sel = parseSelection(JSON.stringify({ v: 1, selected: 'summer-campfire', byProfile: { 'summer-campfire': 'summer-campfire', 'summer-evening': 'evening-embers', 'winter-night': 'winter-night' } }));
  assert.equal(sel.selected, null);
  assert.deepEqual(sel.byProfile, { 'winter-night': 'winter-night' }, 'unrelated choices are kept');
  const synced = syncSelection(sel, e, profile);
  assert.equal(synced.selected, 'summer-fireflies');
  const act = activeSceneOf(e, profile, synced.selected);
  assert.equal(act.kind, 'scene');
  // Embers alone → nothing runs (nothing else is switched on in its place).
  assert.deepEqual(activeEffects(enforceScene(normalizeEffects(legacyEffects({ embers: true })), null, profile)), []);
  // A legacy state never asks for the desktop layer or an ember renderer.
  assert.equal(desktopLayerWanted(normalizeEffects(legacyEffects({ embers: true }))), false);
  const params = ambientParamsFor(normalizeEffects(legacyEffects({ embers: true, fireflies: true })), true, 'overlay');
  assert.deepEqual(Object.keys(params).sort(), [...AMBIENT_KEYS].sort());
});

test('campfire removal: no user-facing control mentions it', () => {
  // Every UI source file (components, pages). The wallpaper titled "Summer Campfire" is a picture, not the effect.
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(tsx?|css)$/.test(f) && !/\.test\.ts$/.test(f)) files.push(p); } };
  walk(join(SRC, 'components')); walk(join(SRC, 'pages'));
  files.push(join(SRC, 'App.tsx'), join(SRC, 'data', 'effects.ts'), join(SRC, 'data', 'seasonsState.ts'));
  for (const f of files) {
    const t = readFileSync(f, 'utf8');
    assert.ok(!/\bembers?\b|Campfire Embers|EMBER_MODES|EmberSystem/i.test(t), `${f} still references Campfire Embers`);
  }
});
