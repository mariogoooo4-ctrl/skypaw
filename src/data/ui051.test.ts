/**
 * TASK 051 — visual polish guards: behaviour fixed during the polish (the gallery
 * no longer opens a detail by itself, the Quick Controls wallpaper step stays in
 * the season, deleting a collection needs a confirmation, Settings shows only
 * what works) and the performance rules (no blur in the main window, no looping
 * animation in the new layers, small previews only). Source-level guards where
 * the node runner has no DOM; the rendered UI is verified at runtime.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stepWallpaper, type StepItem } from './wallpaperStep.ts';
import { parseMonitorState } from './monitorState.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('browse: details open only when a card is chosen, and the desktop wallpaper is marked (RC8)', () => {
  const app = src('App.tsx');
  // RC8: Details is a sheet that starts closed; only ⓘ on a card (or the hero) opens it.
  assert.match(app, /useState<SheetState>\(null\)/, 'no sheet open at launch');
  assert.ok(!/highlightId/.test(app), 'no detail seeded from the current wallpaper');
  const browse = src('components/Browse.tsx');
  assert.match(browse, /current=\{w\.id === onDesktopId\}/);
  assert.match(src('components/LookCard.tsx'), /On now/);
  // "More like this" in Details uses the scene profile's season (the same source as the season rows).
  assert.match(src('components/DetailsSheet.tsx'), /seasonOfWallpaper\(x\.id\) === season/);
  assert.match(src('data/browseRows.ts'), /seasonOfWallpaper/);
});

test('quick controls: previous / next stays within the season and skips gradient placeholders', () => {
  const season: Record<string, string | null> = { w1: 'winter', w2: 'winter', g: 'winter', w3: 'winter', s1: 'spring', c1: null, c2: null };
  const seasonOf = (id: string | null) => (id ? season[id] ?? null : null);
  const items: StepItem[] = [
    { id: 'w1', hasPicture: true }, { id: 's1', hasPicture: true }, { id: 'w2', hasPicture: true },
    { id: 'g', hasPicture: false }, { id: 'w3', hasPicture: true }, { id: 'c1', hasPicture: true }, { id: 'c2', hasPicture: true },
  ];
  assert.equal(stepWallpaper(items, 'w1', 1, seasonOf), 'w2');
  assert.equal(stepWallpaper(items, 'w2', 1, seasonOf), 'w3', 'skips the gradient placeholder');
  assert.equal(stepWallpaper(items, 'w3', 1, seasonOf), 'w1', 'wraps within the season');
  assert.equal(stepWallpaper(items, 'w1', -1, seasonOf), 'w3');
  // No season (city profile): every picture.
  assert.equal(stepWallpaper(items, 'c1', 1, seasonOf), 'c2');
  // A season with a single picture falls back to all pictures; nothing to step to → null.
  assert.equal(stepWallpaper(items, 's1', 1, seasonOf), 'w2');
  assert.equal(stepWallpaper([{ id: 'only', hasPicture: true }], 'only', 1, () => null), null);
  // RC8: ◀ ▶ in Quick Controls and the tray's "Next look" ask the main window, which steps with stepWallpaper.
  const qc = src('pages/QuickControlsView.tsx');
  assert.match(qc, /send\(\{ type: 'nextLook', dir: 1 \}\)/);
  const app = src('App.tsx');
  assert.match(app, /if \(a\.type === 'nextLook'\) \{ nextLook\(a\.dir\); return; \}/);
  assert.match(app, /stepWallpaper\(wallpapers\.map\(w => \(\{ id: w\.id, hasPicture: !!thumbOf\(w\) \}\)\), sceneWallpaperId\(\) \?\? featuredId, dir, seasonOfWallpaper\)/);
  assert.match(qc, /type: 'amount', amount: a/, 'the amount of the effects is one tap away');
});

test('collection: deleting a collection or a mix can be undone (RC8: Undo instead of a confirm step)', () => {
  const app = src('App.tsx');
  for (const f of ['components/Browse.tsx', 'components/DetailsSheet.tsx'])
    assert.ok(!/library\.deleteCollection\(/.test(src(f)), `${f}: deleting goes through the Undo path`);
  assert.match(app, /const deleteCollectionWithUndo = useCallback/);
  assert.match(app, /Deleted the collection “\$\{removed\.name\}”`, action: \{ label: 'Undo'/);
  assert.match(app, /const deleteMixWithUndo = useCallback/);
  const browse = src('components/Browse.tsx');
  assert.match(browse, /onDeleteCollection\(r\.collectionId!\)/);
  assert.match(browse, /onDelete=\{\(\) => onDeleteMix\(c\.id\)\}/);
  // The toast stays while the pointer or focus is on it, so Undo can be reached.
  const t = src('components/UndoToast.tsx');
  assert.match(t, /role="status" aria-live="polite"/);
  assert.match(t, /onMouseEnter|onFocus/);
});

test('settings: only controls that work; the stored per-monitor data is untouched', () => {
  const st = src('components/Settings.tsx');
  assert.ok(!/<MultiMonitor/.test(st), 'the disconnected per-monitor editor is not shown');
  assert.match(st, /get_monitors/);
  // Nothing in the app writes the monitor configs any more except the (unused) editor; parsing still works.
  const raw = JSON.stringify({ configs: { '0,0': { key: '0,0', wallpaperId: 'snowy-cabin', effects: {} } }, linkAllWallpapers: true, linkAllEffects: false });
  const parsed = parseMonitorState(raw);
  assert.equal(parsed.configs['0,0'].wallpaperId, 'snowy-cabin');
  assert.equal(parsed.linkAllWallpapers, true);
});

test('effects (RC8): one Amount word set; the card shows its look and previews it only on hover, never with reduced motion', () => {
  const card = src('components/LookCard.tsx');
  assert.match(card, /<EffectParticles\b/);
  assert.match(card, /useReducedMotion\(\)/);
  assert.match(card, /look-fx-preview/);
  const amount = src('data/amount.ts');
  assert.match(amount, /off: 'Off', light: 'Light', medium: 'Medium', heavy: 'Heavy'/);
  // Direction 2: the main window's Amount moved from the hero to the player bar.
  for (const f of ['components/PlayerBar.tsx', 'pages/QuickControlsView.tsx', 'components/Onboarding.tsx']) assert.match(src(f), /AMOUNT_LABELS\[a\]/, f);
});

test('performance: no backdrop blur in the main window; the new layers have no looping animation', () => {
  const css = src('App.css');
  const blurs = css.match(/backdrop-filter:\s*blur\(/g) ?? [];
  assert.equal(blurs.length, 1, 'only the overlay Snow Play toolbar keeps a blur');
  assert.match(css, /\.snowplay-bar \{[^}]*backdrop-filter: blur/);
  const v21 = css.slice(css.indexOf('TASK 051 — design system v2.1'));
  assert.ok(v21.length > 2000, 'v2.1 layer present');
  assert.ok(!/infinite|backdrop-filter/.test(v21));
  assert.match(v21, /prefers-reduced-motion/);
  // Dark native controls are scoped to the app shell, never to :root (the overlay must stay transparent).
  assert.ok(!/:root\s*\{[^}]*color-scheme/.test(css));
  assert.match(v21, /\.app \{ color-scheme: dark;/);
  const q = src('quick.css');
  assert.ok(!/infinite|backdrop-filter/.test(q.slice(q.indexOf('TASK 051'))));
  // Browse: previews and thumbnails only; the hero and Details use the ≤1920 px preview.
  for (const f of ['components/Browse.tsx', 'components/LookCard.tsx', 'components/Hero.tsx', 'components/DetailsSheet.tsx', 'components/Onboarding.tsx'])
    assert.ok(!/src=\{[^}]*\.imageFile/.test(src(f)), `${f}: no 4K master as an image`);
  assert.match(src('components/Hero.tsx'), /previewOf\(w\)/);
  assert.match(src('components/DetailsSheet.tsx'), /previewOf\(w\)/);
  assert.match(src('components/LookCard.tsx'), /thumbOf\(w\)/);
});
