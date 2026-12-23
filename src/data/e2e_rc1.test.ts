/**
 * RC1 — end-to-end flows of the main window's settings store, without a DOM.
 *
 * `Store` below replays exactly what App.tsx does for each user action (same
 * pure functions, same order): every effects write goes through
 * normalizeEffects + enforceScene, the scene selection is re-synced after every
 * change, a wallpaper change runs resolveWallpaperSwitch from the old profile to
 * the new one, a season applies planSeasonInLibrary. Persistence uses the real
 * load/persist functions over an in-memory localStorage, so "restart" is a new
 * Store built the way App.tsx initialises its state.
 */
import * as FIX from './libraryFixture.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// In-memory localStorage (the modules read the global, as in the browser).
const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};
Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });

const { EFFECT_DEFAULTS, EFFECT_KEYS, normalizeEffects, loadState, persistState, parseSavedConfigs, loadSavedConfigs, persistSavedConfigs } = await import('./effectsState.ts');
const { reduceEffects, isQuickAction } = await import('./quickActions.ts');
const { enforceScene, activeEffects, isAllowedCombination, applyScenePreset } = await import('../scene/enforce.ts');
const { profileForWallpaper, SCENE_PROFILES, OPEN_PROFILE, sceneEffectKeys, sceneInProfile } = await import('../scene/profiles.ts');
const { EMPTY_SELECTION, selectScene, syncSelection, resolveWallpaperSwitch, activeSceneOf, loadSceneSelection, persistSceneSelection, LS_SCENE } = await import('../scene/sceneState.ts');
const season = await import('../scene/seasonExperience.ts');
const lib = await import('./libraryState.ts');
const { loadRecentScenes, persistRecentScenes, pushRecentScene } = await import('./recentScenes.ts');
const { createPendingGate } = await import('./pendingGate.ts');

type EffectsState = ReturnType<typeof normalizeEffects>;
type EffectKey = typeof EFFECT_KEYS[number];
type SeasonKey = typeof season.SEASON_KEYS[number];
type Lib = readonly { id: string; imageFile: string | null }[];

// ── The wallpaper library as the app builds it ───────────────────────────────
// Built-ins parsed from wallpapers.ts (an id has a picture unless its entry says
// `imageFile: null`), then the local imports (present with their files in a dev
// checkout, absent in a public build).
// src/data/libraryFixture.ts reads the owner set, the original art and the legacy (dev-only) built-ins.
const asLib = (ws: readonly { id: string; file: string | null }[]): Lib => ws.map(w => ({ id: w.id, imageFile: w.file ? `/${w.file}` : null }));
const BUILT_IN: Lib = asLib(FIX.BUILT_IN);
const DEV_LIB: Lib = [...BUILT_IN, ...FIX.LOCAL_IDS.map(id => ({ id, imageFile: `/local/${id}.png` }))];
const PUBLIC_LIB: Lib = asLib(FIX.PUBLIC);
const hasPicture = (l: Lib, id: string) => !!l.find(w => w.id === id)?.imageFile;

const fresh = (): EffectsState => normalizeEffects(JSON.parse(JSON.stringify(EFFECT_DEFAULTS)));
const on = (s: EffectsState) => activeEffects(s).slice().sort();

/** Replays App.tsx's settings store. */
class Store {
  effects: EffectsState;
  sel: ReturnType<typeof loadSceneSelection>;
  seasonState: ReturnType<typeof season.loadSeasonState>;
  library: ReturnType<typeof lib.loadLibrary>;
  recents: ReturnType<typeof loadRecentScenes>;
  /** The ATMOS wallpaper on the desktop (desktop config active), or null. */
  wallpaper: string | null;
  lib_: Lib;
  constructor(library: Lib, desktopWallpaper: string | null = null) {
    this.lib_ = library;
    // Same initialisers as App.tsx (useState initial values).
    this.wallpaper = desktopWallpaper;
    this.effects = enforceScene(loadState(), null, this.profile);
    this.sel = loadSceneSelection();
    const s = season.loadSeasonState();
    this.seasonState = desktopWallpaper ? season.recordWallpaper(s, desktopWallpaper) : s;
    this.library = lib.loadLibrary();
    this.recents = loadRecentScenes();
    this.afterChange();
  }
  get profile() { return profileForWallpaper(this.wallpaper); }
  get active() { return activeSceneOf(this.effects, this.profile, this.sel.selected); }
  /** App: the syncSelection effect and the recently-used-scenes effect. */
  private afterChange() {
    this.sel = syncSelection(this.sel, this.effects, this.profile);
    const a = this.active;
    if (a.kind === 'scene' && this.wallpaper) this.recents = pushRecentScene(this.recents, this.wallpaper, a.preset.id, Date.now());
  }
  /** App: the [scene] effect (wallpaper changed → resolve against the new profile). */
  private switchProfile(from: ReturnType<typeof profileForWallpaper>) {
    if (from.id === this.profile.id) return;
    const r = resolveWallpaperSwitch(this.effects, this.sel, from, this.profile);
    this.effects = r.effects; this.sel = r.selection;
  }
  /** App.setEffectsState */
  setEffects(next: EffectsState) {
    if (next === this.effects) return;
    this.effects = enforceScene(normalizeEffects(next), this.effects, this.profile);
    this.afterChange();
  }
  /** Quick Controls / Effects page intents (App: reduceEffects). */
  quick(a: unknown) { assert.ok(isQuickAction(a), JSON.stringify(a)); this.setEffects(reduceEffects(this.effects, a)); }
  /** App.selectDesktopWallpaper */
  selectWallpaper(id: string) {
    const from = this.profile;
    this.seasonState = season.recordWallpaper(this.seasonState, id);
    this.library = lib.addRecentlyViewed(this.library, id);
    this.wallpaper = id;
    this.switchProfile(from);
    this.afterChange();
  }
  /** App.applyScenePreset (a scene of the current profile only). */
  applyScene(id: string) {
    const preset = this.profile.presets.find(p => p.id === id);
    assert.ok(preset, `${id} is a scene of ${this.profile.id}`);
    this.sel = selectScene(this.sel, this.profile, preset.id);
    this.effects = applyScenePreset(this.effects, preset, this.profile);
    this.afterChange();
  }
  /** App.selectSeason (all state updates are batched into one render, then the [scene] effect runs). */
  selectSeason(s: SeasonKey) {
    const plan = season.planSeasonInLibrary(s, { state: this.seasonState, selection: this.sel, effects: this.effects }, this.lib_);
    if (!plan) return null;
    const from = this.profile;
    if (plan.wallpaperId !== this.wallpaper) this.library = lib.addRecentlyViewed(this.library, plan.wallpaperId);
    this.wallpaper = plan.wallpaperId;
    this.seasonState = season.recordWallpaper(plan.state, plan.wallpaperId);
    this.sel = plan.selection;
    this.effects = plan.effects;
    this.switchProfile(from);
    this.afterChange();
    return plan;
  }
  /** App.resetSeasonToDefault */
  resetSeason(s: SeasonKey) {
    const r = season.resetSeason(s, this.seasonState, this.sel);
    this.seasonState = r.state; this.sel = r.selection;
    return this.selectSeason(s);
  }
  /** App.turnOffScene */
  off() { for (const k of EFFECT_KEYS) if (this.effects[k].enabled) this.effects = { ...this.effects, [k]: { ...this.effects[k], enabled: false } }; this.afterChange(); }
  /** App's persist effects. */
  persist() {
    persistState(this.effects); persistSceneSelection(this.sel); season.persistSeasonState(this.seasonState);
    lib.persistLibrary(this.library); persistRecentScenes(this.recents);
  }
  /** Invariant after every action: what runs is allowed by the wallpaper's profile. */
  check(label = '') {
    const act = activeEffects(this.effects);
    assert.ok(isAllowedCombination(act, this.profile), `${label}: ${act.join('+')} allowed on ${this.profile.id}`);
    assert.ok(!('embers' in this.effects), 'Campfire Embers never comes back');
  }
}

beforeEach(() => mem.clear());

// ── 1. Seasons from a fresh state ────────────────────────────────────────────

for (const [name, L] of [['dev', DEV_LIB], ['public', PUBLIC_LIB]] as const) {
  for (const s of season.SEASON_KEYS) {
    test(`e2e season (${name} build): fresh user picks ${s} → a ${s} wallpaper with a picture, the season's scene, its effects`, () => {
      const st = new Store(L);
      const plan = st.selectSeason(s);
      assert.ok(plan, 'a plan');
      st.check(s);
      // The wallpaper: the first of the season's defaults that has a picture (if any wallpaper of the season has one).
      const seasonIds = L.map(w => w.id).filter(id => season.seasonOfWallpaper(id) === s);
      const pictured = seasonIds.filter(id => hasPicture(L, id));
      if (pictured.length) {
        assert.ok(hasPicture(L, st.wallpaper!), `${st.wallpaper} has a picture`);
        const firstDefault = season.SEASON_DEFS[s].wallpapers.find(id => pictured.includes(id));
        if (firstDefault) assert.equal(st.wallpaper, firstDefault);
      }
      assert.equal(st.profile.season, s);
      // The scene: the season's signature scene that this profile offers.
      const expectedScene = season.SEASON_DEFS[s].scenes.map(id => sceneInProfile(st.profile, id)).find(Boolean) ?? sceneInProfile(st.profile, st.profile.defaultScene);
      assert.equal(st.active.kind, 'scene');
      assert.equal(st.active.kind === 'scene' && st.active.preset.id, expectedScene!.id);
      assert.deepEqual(on(st.effects), sceneEffectKeys(expectedScene!).slice().sort());
      assert.equal(season.currentSeason(st.seasonState, st.wallpaper), s);
      assert.equal(st.seasonState.active, s);
      assert.equal(season.seasonWallpaperInLibrary(s, st.seasonState, L), st.wallpaper, 'card preview = what selecting uses');
      assert.equal(st.library.recentlyViewed[0], st.wallpaper);
    });
  }
}

test('e2e season: the shipped defaults (owner library) — Spring = Apricot Valley, Petals + Pollen; Autumn = November Inlet, Rain + Leaves; Winter = Blue Hour Bells', () => {
  for (const L of [DEV_LIB, PUBLIC_LIB]) {
  const st = new Store(L);
  st.selectSeason('spring');
  assert.equal(st.wallpaper, 'apricot-valley');
  assert.deepEqual(on(st.effects), ['pollen', 'sakura']);
  st.selectSeason('summer');
  assert.equal(st.wallpaper, 'august-fireflies');
  assert.deepEqual(on(st.effects), ['fireflies', 'starfall']);
  st.selectSeason('autumn');
  assert.equal(st.wallpaper, 'november-inlet');
  assert.deepEqual(on(st.effects), ['autumnLeaves', 'rain']);
  st.selectSeason('winter');
  assert.equal(st.wallpaper, 'blue-hour-bells');
  assert.deepEqual(on(st.effects), ['snow', 'starfall']);
  st.check();
  }
});

test('e2e season: a customised Spring scene survives Winter and back; so does the Winter choice', () => {
  const st = new Store(DEV_LIB);
  st.selectSeason('spring');
  st.applyScene('spring-night');                       // the user prefers Petals + Fireflies
  assert.deepEqual(on(st.effects), ['fireflies', 'sakura']);
  st.selectSeason('winter');
  st.applyScene('winter-quiet');                       // and plain Snow in winter
  st.selectSeason('summer');
  st.selectSeason('spring');
  assert.equal(st.active.kind === 'scene' && st.active.preset.id, 'spring-night');
  assert.deepEqual(on(st.effects), ['fireflies', 'sakura']);
  st.selectSeason('winter');
  assert.equal(st.active.kind === 'scene' && st.active.preset.id, 'winter-quiet');
  assert.deepEqual(on(st.effects), ['snow']);
  // "Return to the seasonal default" forgets only Winter's choice.
  st.resetSeason('winter');
  assert.equal(st.active.kind === 'scene' && st.active.preset.id, 'winter-night');
  st.selectSeason('spring');
  assert.equal(st.active.kind === 'scene' && st.active.preset.id, 'spring-night');
  st.check();
});

test('e2e season: user preferences that are not part of a scene\'s look survive season switches', () => {
  const st = new Store(DEV_LIB);
  st.selectSeason('winter');
  st.quick({ type: 'effectPatch', key: 'snow', patch: { pauseOnLargeWindow: false } });
  st.setEffects({ ...st.effects, snow: { ...st.effects.snow, accumulation: false, snowDepth: 80 }, rain: { ...st.effects.rain, rainCursor: false } });
  st.quick({ type: 'effectPatch', key: 'snow', patch: { intensity: 90 } });
  st.selectSeason('autumn');
  assert.equal(st.effects.rain.rainCursor, false, 'Rain cursor preference kept');
  st.selectSeason('winter');
  assert.equal(st.effects.snow.pauseOnLargeWindow, false);
  assert.equal(st.effects.snow.accumulation, false);
  assert.equal(st.effects.snow.snowDepth, 80);
  // By design (enforce.ts: a scene always looks the same) the scene's look fields are re-applied.
  assert.equal(st.effects.snow.intensity, 48, 'scene look: Snow + Starfall intensity');
  st.check();
});

test('e2e season (regression): the user\'s own wallpaper for a season is restored even if it is a gradient placeholder', () => {
  // Synthetic library: winter-lake has no picture, snowy-cabin does.
  const L: Lib = DEV_LIB.map(w => (w.id === 'winter-lake' ? { ...w, imageFile: null } : w));
  const st = new Store(L);
  st.selectWallpaper('winter-lake');                   // the user put Winter Lake on the desktop
  assert.equal(st.seasonState.wallpaper.winter, 'winter-lake');
  st.selectSeason('spring');
  st.selectSeason('winter');
  assert.equal(st.wallpaper, 'winter-lake', 'their winter wallpaper, not the pictured default');
  assert.equal(season.seasonWallpaperInLibrary('winter', st.seasonState, L), 'winter-lake');
  // Without a preference the pictured default still wins.
  assert.equal(season.seasonWallpaperInLibrary('winter', season.EMPTY_SEASON_STATE, L), 'blue-hour-bells');
  st.check();
});

// ── 2. Wallpaper changes re-validate effects ─────────────────────────────────

test('e2e wallpaper: same profile keeps tweaks; an incompatible profile drops what does not fit; a compatible custom choice survives', () => {
  const st = new Store(DEV_LIB);
  st.selectWallpaper('snowy-cabin');
  st.applyScene('winter-night');
  st.quick({ type: 'effectPatch', key: 'snow', patch: { intensity: 70 } });
  const before = st.effects;
  st.selectWallpaper('christmas-shop');                // same winter-night profile
  assert.equal(st.effects, before, 'nothing changes on the same profile');
  assert.equal(st.effects.snow.intensity, 70);
  st.selectWallpaper('midnight-forest');               // summer-night: snow is incompatible
  assert.equal(st.effects.snow.enabled, false);
  assert.deepEqual(on(st.effects), sceneEffectKeys(sceneInProfile(st.profile, st.profile.defaultScene)!).slice().sort());
  st.check('summer');
  // A custom choice: Blossom Petals alone at intensity 77 on the blossom lake.
  st.selectWallpaper('cherry-blossom-lake');
  st.off();
  st.quick({ type: 'effect', key: 'sakura', enabled: true });
  st.quick({ type: 'effectPatch', key: 'sakura', patch: { intensity: 77 } });
  st.selectWallpaper('morning-mist');                  // misty-morning allows Petals alone
  assert.deepEqual(on(st.effects), ['sakura']);
  assert.equal(st.effects.sakura.intensity, 77, 'compatible user choice survives');
  // Only one effect at a time there: the freshly enabled one wins.
  st.quick({ type: 'effect', key: 'pollen', enabled: true });
  assert.deepEqual(on(st.effects), ['pollen']);
  st.check('misty');
  // Nothing running → nothing starts on a wallpaper switch.
  st.off();
  st.selectWallpaper('snowy-cabin');
  assert.deepEqual(on(st.effects), []);
});

// ── 3. The seven effects through enforcement ─────────────────────────────────

for (const k of EFFECT_KEYS) {
  test(`e2e effect: ${k} enables and disables through enforcement on a compatible wallpaper, never on an incompatible one`, () => {
    const prof = SCENE_PROFILES.find(p => p.compatible.includes(k as EffectKey))!;
    assert.ok(prof, `${k} has a compatible profile`);
    const wallpaper = DEV_LIB.map(w => w.id).find(id => profileForWallpaper(id).id === prof.id)!;
    const st = new Store(DEV_LIB);
    st.selectWallpaper(wallpaper);
    st.off();
    st.quick({ type: 'effect', key: k, enabled: true });
    assert.deepEqual(on(st.effects), [k], `${k} on (${wallpaper})`);
    st.quick({ type: 'effect', key: k, enabled: false });
    assert.deepEqual(on(st.effects), []);
    // A profile that does not list it: the request is refused by enforcement.
    const other = SCENE_PROFILES.find(p => !p.compatible.includes(k as EffectKey))!;
    const otherWp = DEV_LIB.map(w => w.id).find(id => profileForWallpaper(id).id === other.id)!;
    st.selectWallpaper(otherWp);
    st.quick({ type: 'effect', key: k, enabled: true });
    assert.equal(st.effects[k as EffectKey].enabled, false, `${k} refused on ${other.id}`);
    // The open profile (no ATMOS wallpaper) accepts every effect alone.
    assert.ok(OPEN_PROFILE.compatible.includes(k as EffectKey));
    st.check(k);
  });
}

test('e2e effect: removed / unknown effects cannot be switched on by an intent', () => {
  assert.ok(!isQuickAction({ type: 'effect', key: 'embers', enabled: true }));
  assert.ok(!isQuickAction({ type: 'effect', key: 'lightning', enabled: true }));
  assert.ok(!isQuickAction({ type: 'season', id: 'monsoon' }));
});

// ── 4. Favourites, collections, recents ──────────────────────────────────────

test('e2e library: favourite + collection lifecycle survives a JSON round trip and corrupted sibling keys', () => {
  let l = lib.loadLibrary();
  assert.deepEqual(l.collections.map(c => c.id), ['preset-art-deco-nights', 'preset-budapest-christmas'], 'fresh library has the built-in collections');
  l = lib.toggleFavorite(l, 'snowy-cabin');
  l = lib.toggleFavorite(l, 'golden-sunset');
  l = lib.toggleFavorite(l, 'snowy-cabin');           // un-favourite
  l = lib.createCollection(l, 'Cozy', 1000);
  l = lib.createCollection(l, 'Cozy too', 1000);       // same millisecond: still a unique id
  const [cozyToo, cozy] = l.collections;
  assert.notEqual(cozy.id, cozyToo.id);
  l = lib.addToCollection(l, cozy.id, 'snowy-cabin');
  l = lib.addToCollection(l, cozy.id, 'winter-lake');
  l = lib.addToCollection(l, cozy.id, 'snowy-cabin');  // no duplicates
  l = lib.renameCollection(l, cozy.id, 'Cozy nights');
  l = lib.removeFromCollection(l, cozy.id, 'winter-lake');
  l = lib.deleteCollection(l, cozyToo.id);
  for (let i = 0; i < 20; i++) l = lib.addRecentlyViewed(l, `w${i}`);
  assert.equal(l.recentlyViewed.length, lib.RECENTLY_VIEWED_MAX);
  assert.equal(l.recentlyViewed[0], 'w19');
  lib.persistLibrary(l);
  // Every sibling key is garbage.
  for (const k of ['atmos-effects-state', 'atmos-saved-configs', LS_SCENE, season.LS_SEASON, 'atmos-recent-scenes']) mem.set(k, '{not json');
  const back = lib.loadLibrary();
  assert.deepEqual(back, l, 'lossless round trip');
  assert.deepEqual(back.favorites, ['golden-sunset']);
  assert.deepEqual(back.collections.find(c => c.id === cozy.id), { id: cozy.id, name: 'Cozy nights', wallpaperIds: ['snowy-cabin'], createdAt: 1000 });
  // The siblings fall back safely.
  assert.deepEqual(loadState(), EFFECT_DEFAULTS);
  assert.deepEqual(loadSavedConfigs(), []);
  assert.deepEqual(loadSceneSelection(), EMPTY_SELECTION);
  assert.deepEqual(season.loadSeasonState(), season.EMPTY_SEASON_STATE);
  assert.deepEqual(loadRecentScenes(), []);
  // …and a whole app start on top of them works.
  const st = new Store(DEV_LIB, 'snowy-cabin');
  st.check('start on garbage');
});

test('e2e library (regression): a deleted built-in collection stays deleted after a restart', () => {
  let l = lib.loadLibrary();
  l = lib.deleteCollection(lib.deleteCollection(l, 'preset-budapest-christmas'), 'preset-art-deco-nights');
  lib.persistLibrary(l);
  assert.deepEqual(lib.loadLibrary().collections, []);
  assert.deepEqual(lib.loadLibrary().collections, [], 'and on the launch after that');
  // A library saved before RC1 (no seededPresets) that never had it gets it once…
  mem.set(lib.LS_LIBRARY, JSON.stringify({ favorites: ['a'], recentlyViewed: [], collections: [{ id: 'c1', name: 'Mine', wallpaperIds: ['x'], createdAt: 5 }] }));
  const migrated = lib.loadLibrary();
  assert.deepEqual(migrated.collections.map(c => c.id), ['preset-art-deco-nights', 'preset-budapest-christmas', 'c1']);
  assert.deepEqual(migrated.favorites, ['a']);
  // …and deleting it after that sticks.
  lib.persistLibrary(lib.deleteCollection(migrated, 'preset-budapest-christmas'));
  assert.deepEqual(lib.loadLibrary().collections.map(c => c.id), ['preset-art-deco-nights', 'c1']);
  // A pre-RC1 library that has it keeps it exactly once.
  mem.set(lib.LS_LIBRARY, JSON.stringify({ favorites: [], recentlyViewed: [], collections: [{ id: 'preset-budapest-christmas', name: 'Renamed', wallpaperIds: [], createdAt: 0 }] }));
  const kept = lib.loadLibrary();
  assert.deepEqual(kept.collections.map(c => c.name), ['Art Deco Nights', 'Renamed'], 'the user\'s rename/edits are kept; the new built-in collection is offered once');
});

test('e2e library (regression): malformed stored libraries never throw and never hand the UI a broken collection', () => {
  const cases = ['garbage', 'null', '[]', '42', '"str"', '{}',
    JSON.stringify({ favorites: 'x', recentlyViewed: [1, null, 'w1', 'w1'], collections: [null, 5, { id: 5 }, { id: 'c1' }, { id: 'c1', name: 'dup' }, { id: 'c2', name: 7, wallpaperIds: 'nope', createdAt: 'yesterday' }] })];
  for (const raw of cases) {
    mem.set(lib.LS_LIBRARY, raw);
    const l = lib.loadLibrary();
    assert.ok(Array.isArray(l.favorites) && Array.isArray(l.recentlyViewed) && Array.isArray(l.collections), raw);
    for (const c of l.collections) {
      assert.equal(typeof c.id, 'string'); assert.equal(typeof c.name, 'string');
      assert.ok(Array.isArray(c.wallpaperIds)); assert.equal(typeof c.createdAt, 'number');
      // The App's collection actions work on every loaded collection.
      lib.addToCollection(l, c.id, 'x'); lib.removeFromCollection(l, c.id, 'x');
    }
  }
  const l = lib.loadLibrary(); // the last case
  assert.deepEqual(l.recentlyViewed, ['w1']);
  assert.deepEqual(l.collections.map(c => [c.id, c.name, c.wallpaperIds, c.createdAt]),
    [['preset-art-deco-nights', 'Art Deco Nights', lib.PRESET_COLLECTIONS[0].wallpaperIds, 0], ['preset-budapest-christmas', 'Budapest Christmas', lib.PRESET_COLLECTIONS[1].wallpaperIds, 0], ['c1', 'Untitled', [], 0], ['c2', 'Untitled', [], 0]]);
});

test('e2e library (RC2): a public build offers only built-in collections whose wallpapers exist; the dev set is offered later, once', () => {
  const pub = new Set(FIX.PUBLIC_IDS), dev = new Set([...FIX.BUILT_IN_IDS, ...FIX.LOCAL_IDS]);
  mem.delete(lib.LS_LIBRARY);
  const fresh = lib.loadLibrary(undefined, pub);
  assert.deepEqual(fresh.collections.map(c => c.id), ['preset-art-deco-nights'], 'no Budapest collection of missing wallpapers');
  assert.ok(lib.PRESET_COLLECTIONS[0].wallpaperIds.every(id => pub.has(id)), 'Art Deco Nights ships complete');
  lib.persistLibrary(fresh);
  const later = lib.loadLibrary(undefined, dev);
  assert.deepEqual(later.collections.map(c => c.id), ['preset-budapest-christmas', 'preset-art-deco-nights']);
  lib.persistLibrary(later);
  assert.deepEqual(lib.loadLibrary(undefined, dev).collections.map(c => c.id), ['preset-budapest-christmas', 'preset-art-deco-nights'], 'stable');
});

test('e2e recents: the running scene is remembered with its wallpaper, newest first, survives a restart', () => {
  const st = new Store(DEV_LIB);
  st.selectSeason('winter');
  st.selectSeason('spring');
  st.applyScene('spring-night');
  const ids = st.recents.map(r => `${r.wallpaperId}/${r.sceneId}`);
  assert.equal(ids[0], `${st.wallpaper}/spring-night`);
  assert.ok(ids.includes('blue-hour-bells/winter-night'));
  st.persist();
  assert.deepEqual(loadRecentScenes(), st.recents);
});

// ── 5. Saved configurations and stored effects ───────────────────────────────

test('e2e saved configs (regression): a corrupt list never reaches the Effects page; valid ones round-trip unchanged', () => {
  for (const raw of ['null', '{}', '"x"', '42', '{broken']) assert.deepEqual(parseSavedConfigs(raw), [], raw);
  const st = new Store(DEV_LIB);
  st.selectSeason('winter');
  const valid = [{ id: '1', name: 'Mine', state: st.effects, createdAt: 3 }];
  persistSavedConfigs(valid);
  assert.deepEqual(loadSavedConfigs(), valid, 'lossless');
  const mixed = parseSavedConfigs(JSON.stringify([null, { name: 'no id', state: {} }, { id: '2', state: null }, { id: '3', state: { snow: { enabled: true } } }, { id: '3', name: 'dup', state: {} }]));
  assert.deepEqual(mixed.map(c => [c.id, c.name, c.createdAt]), [['3', 'Untitled', 0]]);
  // Applying a saved config is enforced like any other write (App.loadConfig).
  st.setEffects(normalizeEffects({ ...JSON.parse(JSON.stringify(EFFECT_DEFAULTS)), rain: { enabled: true }, snow: { enabled: true }, embers: { enabled: true } } as never));
  st.check('saved config with rain + snow + embers on a winter wallpaper');
  assert.deepEqual(on(st.effects), ['snow']);
});

test('e2e stored effects (regression): wrong field types fall back to defaults; valid states are lossless', () => {
  const st = new Store(DEV_LIB);
  st.selectSeason('autumn');
  const valid = JSON.parse(JSON.stringify(st.effects));
  assert.deepEqual(normalizeEffects(valid), valid, 'a valid state is unchanged');
  const bad = normalizeEffects(JSON.parse(JSON.stringify({
    snow: { enabled: 'yes', intensity: null, mode: 5, accumulation: false, custom: 1 },
    rain: 'x', pollen: [1, 2], fireflies: null, starfall: { speed: 1e400 },
  })));
  assert.equal(bad.snow.enabled, false);
  assert.equal(bad.snow.intensity, EFFECT_DEFAULTS.snow.intensity);
  assert.equal(bad.snow.mode, EFFECT_DEFAULTS.snow.mode);
  assert.equal(bad.snow.accumulation, false, 'valid fields kept');
  assert.equal((bad.snow as unknown as Record<string, unknown>).custom, 1, 'unknown fields kept');
  assert.deepEqual(bad.rain, EFFECT_DEFAULTS.rain);
  assert.deepEqual(bad.pollen, EFFECT_DEFAULTS.pollen);
  assert.deepEqual(bad.fireflies, EFFECT_DEFAULTS.fireflies);
  assert.equal(bad.starfall.speed, EFFECT_DEFAULTS.starfall.speed, 'non-finite numbers fall back');
  assert.deepEqual(normalizeEffects(null), EFFECT_DEFAULTS);
  assert.deepEqual(normalizeEffects(7 as never), EFFECT_DEFAULTS);
});

// ── 6. Restart ───────────────────────────────────────────────────────────────

test('e2e restart: season, wallpaper, scene, effects and the user\'s choices come back as they were', () => {
  const st = new Store(DEV_LIB);
  st.selectSeason('spring');
  st.applyScene('spring-night');
  st.selectSeason('winter');
  st.applyScene('winter-quiet');
  st.quick({ type: 'effectPatch', key: 'snow', patch: { pauseOnLargeWindow: false } });
  st.library = lib.toggleFavorite(st.library, 'snowy-cabin');
  st.persist();
  const before = { effects: st.effects, sel: st.sel, seasonState: st.seasonState, library: st.library, recents: st.recents };
  // Restart with the desktop layer active (desktop config: snowy-cabin, active).
  const again = new Store(DEV_LIB, st.wallpaper);
  assert.deepEqual(again.effects, before.effects);
  assert.deepEqual(again.sel, before.sel);
  assert.deepEqual(again.seasonState, before.seasonState);
  assert.deepEqual(again.library, before.library);
  assert.deepEqual(again.recents, before.recents);
  assert.equal(again.active.kind === 'scene' && again.active.preset.id, 'winter-quiet');
  assert.equal(season.currentSeason(again.seasonState, again.wallpaper), 'winter');
  // …and the remembered Spring choice still applies after the restart.
  again.selectSeason('spring');
  assert.equal(again.active.kind === 'scene' && again.active.preset.id, 'spring-night');
  again.check();
});

test('e2e restart: with the ATMOS wallpaper stopped, the stored effects are re-validated for the open profile', () => {
  const st = new Store(DEV_LIB);
  st.selectSeason('autumn');                           // Rain + Leaves: two falling effects, allowed only by that scene
  st.persist();
  const again = new Store(DEV_LIB, null);              // desktop config inactive
  assert.equal(again.profile.id, OPEN_PROFILE.id);
  again.check('open');
  assert.ok(activeEffects(again.effects).length === 1 && ['rain', 'autumnLeaves'].includes(activeEffects(again.effects)[0]), 'trimmed to one falling effect');
  assert.equal(again.sel.byProfile['rainy-autumn'], 'rainy-autumn-mix', 'the autumn choice is still remembered');
  // Putting the autumn wallpaper back: by the TASK 043 rule what is running (the trimmed
  // effect) is allowed there and keeps running; it is valid, and choosing the season again
  // gives a complete autumn scene. (Known limitation, see the RC1 report: the trimmed set
  // then counts as the profile's scene, replacing the remembered Rain + Leaves choice.)
  again.selectWallpaper('autumn-rainy-lantern-path');
  again.check('autumn again');
  assert.ok(activeEffects(again.effects).length >= 1);
  again.selectSeason('autumn');
  again.check('autumn season');
  assert.equal(again.profile.season, 'autumn');
});

// ── 7. The wallpaper poll race (regression) ─────────────────────────────────

test('e2e wallpaper poll (regression): a desktop-config poll during a queued wallpaper change no longer loses the season\'s scene', () => {
  // App.tsx: sceneWallpaper is set at once; the desktop config is written only when
  // the queued setDesktopWallpaper job runs; a 5 s poll re-reads the config.
  const run = (useGate: boolean) => {
    const st = new Store(DEV_LIB);
    st.selectSeason('summer');
    st.applyScene('starfall-sky');                      // Starfall alone on the summer night
    let config: string | null = st.wallpaper;           // what the desktop config says
    const gate = createPendingGate();
    const poll = () => {
      if (useGate && !gate.idle()) return;
      if (config === st.wallpaper) return;
      // App: setSceneWallpaper(sceneWallpaperId()) → the [scene] effect → syncSelection.
      const from = st.profile; st.wallpaper = config;
      const r = resolveWallpaperSwitch(st.effects, st.sel, from, st.profile);
      st.effects = r.effects;
      st.sel = syncSelection(r.selection, st.effects, st.profile);
    };
    st.selectSeason('winter');                          // selectDesktopWallpaper(…): gate.begin(), job queued
    const requested = st.wallpaper;
    gate.begin();
    poll();                                             // the poll lands before the job ran
    config = requested;                                 // the job writes the config…
    if (gate.end()) poll();                             // …and the store re-reads it once settled
    poll();
    return st;
  };
  const fixed = run(true);
  assert.equal(fixed.profile.season, 'winter');
  assert.deepEqual(on(fixed.effects), ['snow', 'starfall'], 'the Winter scene the user chose');
  assert.equal(fixed.active.kind === 'scene' && fixed.active.preset.id, 'winter-night');
  fixed.check();
  // Before RC1 (no gate): the profile flipped back to summer for one poll and the
  // user ended on Starfall alone on the winter wallpaper — the season's scene lost.
  const unfixed = run(false);
  assert.equal(unfixed.profile.season, 'winter');
  assert.deepEqual(on(unfixed.effects), ['starfall']);
  // The gate itself never goes negative and reports the last settle.
  const g = createPendingGate();
  g.begin(); g.begin();
  assert.equal(g.end(), false); assert.equal(g.idle(), false);
  assert.equal(g.end(), true); assert.equal(g.idle(), true);
  assert.equal(g.end(), true); assert.equal(g.idle(), true);
});
