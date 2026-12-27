/**
 * Add wallpaper's effects picker (userEffects.ts): which effects suit each season, which
 * combinations the Scene Engine can run, season changes, and the profile a picture's picks
 * become on the desktop.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT_DEFAULTS, EFFECT_KEYS, normalizeEffects, type EffectKey } from '../data/effectsState.ts';
import { AMOUNT_MODES, amountOf } from '../data/amount.ts';
import {
  MAX_PICKS, addReason, cleanPicks, legacyFields, otherEffects, pickProblem, picksFromLegacy, picksName, recommendedPicks,
  reseasonPicks, seasonEffects, setPickLevel, togglePick, userEffectsProfile, type EffectPick, type PickSeason,
} from './userEffects.ts';
import { SCENE_PROFILES, profileById, sceneEffectKeys } from './profiles.ts';
import { SCENE_DEFS } from './scenes.ts';
import { activeEffects, applyScenePreset, enforceScene, validateCombination } from './enforce.ts';
import { activeSceneOf, parseSelection } from './sceneState.ts';
import { visibleLooks } from './looks.ts';

const SEASONS: PickSeason[] = ['winter', 'spring', 'summer', 'autumn', 'any'];
const P = (key: EffectKey, level: EffectPick['level'] = 'medium'): EffectPick => ({ key, level });
const pairs = (): EffectKey[][] => {
  const out: EffectKey[][] = [];
  for (let i = 0; i < EFFECT_KEYS.length; i++) for (let j = i + 1; j < EFFECT_KEYS.length; j++) out.push([EFFECT_KEYS[i], EFFECT_KEYS[j]]);
  return out;
};

test('season → effects: derived from the scene profiles, the default profile first', () => {
  assert.deepEqual(seasonEffects('winter'), ['snow', 'starfall']);
  assert.deepEqual(seasonEffects('spring'), ['sakura', 'pollen', 'fireflies']);
  assert.deepEqual(seasonEffects('summer'), ['fireflies', 'starfall', 'rain', 'pollen']);
  assert.deepEqual(seasonEffects('autumn'), ['autumnLeaves', 'pollen', 'rain', 'starfall']);
  assert.deepEqual(seasonEffects('any'), ['rain', 'starfall', 'fireflies'], 'the profiles of no season (city rain, the coast)');
  for (const s of SEASONS) {
    // Exactly the effects the season's profiles may run: nothing the engine cannot do.
    const fromProfiles = new Set(SCENE_PROFILES.filter(p => p.season === s).flatMap(p => p.compatible));
    assert.deepEqual(new Set(seasonEffects(s)), fromProfiles, s);
    // "Show all effects" adds every other effect the engine has, once.
    assert.deepEqual([...seasonEffects(s), ...otherEffects(s)].sort(), [...EFFECT_KEYS].sort(), s);
  }
});

test('season → recommended effects: the default profile’s default look, at its amounts (Any: none)', () => {
  assert.deepEqual(recommendedPicks('winter'), [P('snow', 'medium'), P('starfall', 'light')]);
  assert.deepEqual(recommendedPicks('spring'), [P('sakura', 'medium')]);
  assert.deepEqual(recommendedPicks('summer'), [P('fireflies', 'medium')]);
  assert.deepEqual(recommendedPicks('autumn'), [P('autumnLeaves', 'medium')]);
  assert.deepEqual(recommendedPicks('any'), []);
  for (const s of SEASONS) {
    for (const p of recommendedPicks(s)) assert.ok(seasonEffects(s).includes(p.key), `${s}: ${p.key} suits the season`);
    assert.equal(pickProblem(recommendedPicks(s).map(p => p.key)), null);
  }
});

test('combinations follow the engine: two at most, one falling effect (Rain + Autumn Leaves excepted), never Rain + Snow', () => {
  assert.equal(pickProblem([]), null);
  for (const k of EFFECT_KEYS) assert.equal(pickProblem([k]), null, `${k} alone`);
  assert.equal(pickProblem(['rain', 'snow']), 'rain-snow');
  assert.equal(pickProblem(['snow', 'sakura']), 'two-falling');
  assert.equal(pickProblem(['snow', 'autumnLeaves']), 'two-falling');
  assert.equal(pickProblem(['rain', 'autumnLeaves']), null, 'the Rain + Autumn Leaves scene lets them fall together');
  assert.equal(pickProblem(['snow', 'starfall']), null);
  assert.equal(pickProblem(['fireflies', 'starfall', 'pollen']), 'too-many');
  assert.equal(MAX_PICKS, 2);
  // Every look the app ships is a set the picker allows.
  for (const d of SCENE_DEFS) assert.equal(pickProblem(Object.keys(d.effects) as EffectKey[]), null, d.id);
  // Every allowed pair really runs: the profile built from it validates it and the store keeps it whole.
  for (const set of pairs()) {
    if (pickProblem(set)) continue;
    const prof = userEffectsProfile('uw-test0000000', set.map(k => P(k)), 'any');
    assert.deepEqual(validateCombination(set, prof), [], set.join('+'));
    const on = normalizeEffects(Object.fromEntries(set.map(k => [k, { enabled: true }])));
    assert.deepEqual(activeEffects(enforceScene(on, null, prof)), set, set.join('+'));
  }
});

test('picker: reasons for blocked tiles, toggling, amounts, and stored picks are never trusted', () => {
  assert.equal(addReason([P('rain')], 'snow'), 'Rain and snow don’t fall together');
  assert.equal(addReason([P('snow')], 'sakura'), 'One falling effect at a time (Snow is on)');
  assert.equal(addReason([P('snow'), P('starfall')], 'fireflies'), 'Two at most: turn one off first');
  assert.equal(addReason([P('snow')], 'starfall'), null);
  assert.equal(addReason([P('snow')], 'snow'), null, 'an effect that is on can always be turned off');
  let picks = togglePick([], 'starfall');
  picks = togglePick(picks, 'snow');
  assert.deepEqual(picks, [P('snow'), P('starfall')], 'display order');
  const blocked = togglePick(picks, 'rain');
  assert.equal(blocked, picks, 'a blocked effect changes nothing');
  assert.deepEqual(setPickLevel(picks, 'snow', 'heavy'), [P('snow', 'heavy'), P('starfall')]);
  assert.deepEqual(togglePick(picks, 'snow'), [P('starfall')]);
  assert.deepEqual(cleanPicks([{ key: 'snow', level: 'huge' }, { key: 'snow' }, { key: 'embers' }, { key: 'rain', level: 'light' }, 7, null, { key: 'starfall', level: 'light' }]),
    [P('snow'), P('starfall', 'light')], 'bad levels become Medium; unknown, removed, repeated and clashing effects are dropped');
  assert.deepEqual(cleanPicks('snow'), []);
  assert.equal(picksName([P('snow'), P('starfall')]), 'Snow + Starfall');
  assert.equal(picksName([P('starfall'), P('autumnLeaves')]), 'Autumn Leaves + Starfall', 'the falling effect first');
  assert.equal(picksName([]), 'No effects');
});

test('changing the season resets to its recommended effects, keeping earlier picks that still suit it', () => {
  const winter = [P('snow', 'heavy'), P('starfall', 'light')];
  assert.deepEqual(reseasonPicks(winter, 'autumn'), [P('starfall', 'light'), P('autumnLeaves')], 'Starfall suits autumn too; Snow does not');
  assert.deepEqual(reseasonPicks(winter, 'spring'), recommendedPicks('spring'), 'nothing carries over');
  assert.deepEqual(reseasonPicks([], 'winter'), recommendedPicks('winter'), 'No effects → the season’s own');
  assert.deepEqual(reseasonPicks([P('rain', 'heavy')], 'any'), [P('rain', 'heavy')], 'Any season recommends nothing, Rain suits it');
  // Kept picks win over the recommendation when both cannot run together.
  assert.deepEqual(reseasonPicks([P('rain', 'light')], 'autumn'), [P('rain', 'light'), P('autumnLeaves')], 'Rain + Autumn Leaves is allowed');
  assert.deepEqual(reseasonPicks([P('fireflies'), P('starfall', 'heavy')], 'summer'), [P('fireflies'), P('starfall', 'heavy')]);
  for (const from of SEASONS) for (const to of SEASONS) {
    const r = reseasonPicks(recommendedPicks(from), to);
    assert.equal(pickProblem(r.map(p => p.key)), null, `${from} → ${to}`);
    assert.ok(r.every(p => seasonEffects(to).includes(p.key)), `${from} → ${to}: only effects of the new season`);
  }
});

test('on the desktop: the picks are a profile whose default look is the mix, each effect also on its own, at the chosen amounts', () => {
  const picks = [P('snow', 'heavy'), P('starfall', 'light')];
  const prof = userEffectsProfile('uw-abcdef123456', picks, 'winter');
  assert.equal(prof.id, 'own:uw-abcdef123456:snow+starfall');
  assert.equal(prof.season, 'winter');
  assert.deepEqual(prof.compatible, ['snow', 'starfall']);
  assert.deepEqual(prof.presets.map(p => [p.id, p.name]), [['my-snow-starfall', 'Snow + Starfall'], ['my-snow', 'Snow'], ['my-starfall', 'Starfall']]);
  assert.equal(prof.defaultScene, 'my-snow-starfall');
  assert.deepEqual(visibleLooks(prof).map(p => p.id), prof.presets.map(p => p.id), 'the hero shows all three');
  const fx = applyScenePreset(normalizeEffects(EFFECT_DEFAULTS), prof.presets[0], prof);
  assert.deepEqual(activeEffects(fx), ['snow', 'starfall'], 'exactly the chosen effects');
  assert.equal(fx.snow.mode, AMOUNT_MODES.snow.heavy);
  assert.equal(fx.starfall.mode, AMOUNT_MODES.starfall.light);
  assert.equal(amountOf(fx), 'heavy', 'the hero’s Amount reads the falling effect');
  const act = activeSceneOf(fx, prof, null);
  assert.ok(act.kind === 'scene' && act.preset.id === 'my-snow-starfall');
  // Two falling effects (Rain + Autumn Leaves) are allowed by the mix look itself.
  const rl = userEffectsProfile('uw-abcdef123456', [P('rain', 'light'), P('autumnLeaves', 'light')], 'autumn');
  assert.ok(rl.presets[0].allowsMultipleFalling);
  assert.deepEqual(activeEffects(applyScenePreset(normalizeEffects(EFFECT_DEFAULTS), rl.presets[0], rl)), ['rain', 'autumnLeaves']);
  // One effect: one look. The saved scene choice keeps these looks across restarts.
  assert.deepEqual(userEffectsProfile('uw-abcdef123456', [P('fireflies')], 'summer').presets.map(p => p.id), ['my-fireflies']);
  assert.deepEqual(parseSelection(JSON.stringify({ selected: 'my-snow-starfall', byProfile: { [prof.id]: 'my-snow', x: 'my-../evil' } })),
    { v: 1, selected: 'my-snow-starfall', byProfile: { [prof.id]: 'my-snow' } });
});

test('1.1.0 profile + look → effects, and back (kept in step for older versions)', () => {
  assert.deepEqual(picksFromLegacy('winter-night', null), [P('snow', 'medium'), P('starfall', 'light')], 'the profile’s default look');
  assert.deepEqual(picksFromLegacy('winter-night', 'winter-quiet'), [P('snow', 'light')]);
  assert.deepEqual(picksFromLegacy('winter-night', 'winter-blizzard'), [P('snow', 'heavy')], 'Blizzard is Snow at Heavy');
  assert.deepEqual(picksFromLegacy('rainy-autumn', 'rainy-autumn-mix'), [P('rain', 'light'), P('autumnLeaves', 'light')]);
  assert.deepEqual(picksFromLegacy('summer-night', 'not-a-look'), [P('fireflies', 'medium')], 'an unknown look: the default');
  assert.deepEqual(picksFromLegacy('open', null), [], 'No effects');
  assert.deepEqual(picksFromLegacy('nope', null), []);
  assert.deepEqual(picksFromLegacy(undefined, undefined), []);
  // Every look 1.1.0 could store turns into picks the new picker allows.
  for (const p of SCENE_PROFILES) for (const l of visibleLooks(p)) {
    const picks = picksFromLegacy(p.id, l.id);
    assert.deepEqual(picks.map(x => x.key), sceneEffectKeys(l), `${p.id}/${l.id}`);
  }
  assert.deepEqual(legacyFields([], 'winter'), { profileId: 'open', lookId: null });
  assert.deepEqual(legacyFields([P('snow'), P('starfall')], 'winter'), { profileId: 'winter-night', lookId: 'winter-night' });
  assert.deepEqual(legacyFields([P('fireflies')], 'summer'), { profileId: 'summer-night', lookId: 'summer-fireflies' }, 'the season’s profiles first');
  assert.deepEqual(legacyFields([P('rain', 'heavy')], 'winter'), { profileId: 'rainy-autumn', lookId: 'rainy-autumn-rain' }, 'another season’s look when the season has none');
  assert.deepEqual(legacyFields([P('autumnLeaves'), P('starfall')], 'autumn'), { profileId: 'open', lookId: null }, 'no 1.1.0 profile runs both: No effects for an old version');
  for (const s of SEASONS) {
    const f = legacyFields(recommendedPicks(s), s);
    assert.deepEqual(picksFromLegacy(f.profileId, f.lookId), recommendedPicks(s), `${s}: round trip`);
    assert.ok(f.profileId === 'open' || profileById(f.profileId).id === f.profileId);
  }
});
