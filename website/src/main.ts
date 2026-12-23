/**
 * Skypaw landing page. Everything here enhances markup that already works without
 * JavaScript: both downloads (Windows and Mac) are plain <a download> links.
 * The live effects are loaded after the page has loaded (director.ts, effects/).
 */
import { SEASONS, SEASON_ORDER, findLook, isSeason, srcset, type Look, type Season } from './seasons.ts';
import type { Director } from './director.ts';
import type { Amount } from './effects/index.ts';

const doc = document.documentElement;
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as T[];
const os = doc.dataset.os ?? 'unknown';
const browser = doc.dataset.browser ?? 'other';
const reducedMQ = matchMedia('(prefers-reduced-motion: reduce)');
const saveData = doc.hasAttribute('data-save-data');
const KEY = 'skypaw-effects';
const session = { get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } },
  set: (v: string) => { try { sessionStorage.setItem(KEY, v); } catch { /* private mode */ } } };

let season: Season = isSeason(doc.dataset.season ?? '') ? doc.dataset.season as Season : 'winter';
let director: Director | null = null;
let directorLoading: Promise<Director> | null = null;
// Effects run unless the visitor paused them; reduced motion and data-saver visitors opt in with Play effects.
let optIn = session.get() === 'play';
let paused = session.get() === 'paused' || (!optIn && (reducedMQ.matches || saveData));

// ── live region ──────────────────────────────────────────────────────────────
const live = $('#live');
let liveT = 0;
function announce(msg: string): void {
  clearTimeout(liveT);
  live.textContent = '';
  liveT = window.setTimeout(() => { live.textContent = msg; }, 80);
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** Swap a button's visible label for a moment ("Link copied", "Download started"). */
function flashLabel(btn: HTMLElement, text: string, ms: number, cls?: string): void {
  const label = btn.querySelector<HTMLElement>('.btn-label') ?? btn;
  const orig = label.dataset.orig ?? label.textContent ?? '';
  label.dataset.orig = orig;
  label.textContent = text;
  if (cls) btn.classList.add(cls);
  clearTimeout(Number(btn.dataset.flashT ?? 0));
  btn.dataset.flashT = String(window.setTimeout(() => { label.textContent = orig; if (cls) btn.classList.remove(cls); }, ms));
}

const pageUrl = () => location.href.split('#')[0];

// ── panels (disclosures, not dialogs) ─────────────────────────────────────────
const store = $('#panel-store');
let open: { panel: HTMLElement; trigger: HTMLElement } | null = null;

function hostFor(trigger: HTMLElement): HTMLElement {
  if (trigger.closest('.topbar')) return $('#topbar-host');
  if (trigger.closest('.final')) return $('#final-host');
  if (trigger.closest('.panel') && open) return open.panel.parentElement as HTMLElement;
  return $('#hero-host');
}

function setExpanded(panel: HTMLElement, on: boolean): void {
  for (const t of $$(`[aria-controls="${panel.id}"]`)) t.setAttribute('aria-expanded', String(on));
}

function openPanel(panel: HTMLElement, trigger: HTMLElement): void {
  const host = hostFor(trigger);
  if (open && open.panel !== panel) closePanel(false);
  open = { panel, trigger };
  if (panel.parentElement !== host) host.appendChild(panel);
  const wasHidden = panel.hidden;
  panel.hidden = false;
  setExpanded(panel, true);
  if (wasHidden) requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.add('is-open')));
  // Narrow layouts: the panel opens under the buttons, bring it into view without moving focus.
  if (innerWidth < 1200 || host.id !== 'hero-host') {
    window.setTimeout(() => panel.scrollIntoView({ block: 'nearest', behavior: reducedMQ.matches ? 'auto' : 'smooth' }), 60);
  }
  window.setTimeout(refreshAllLedges, 360);
}

function closePanel(focusBack = true): void {
  if (!open) return;
  const { panel, trigger } = open;
  open = null;
  panel.classList.remove('is-open');
  panel.hidden = true;
  setExpanded(panel, false);
  store.appendChild(panel);
  if (focusBack && document.contains(trigger)) trigger.focus();
  window.setTimeout(refreshAllLedges, 60);
}

function togglePanel(panel: HTMLElement, trigger: HTMLElement): void {
  if (open?.panel === panel && open.trigger === trigger) closePanel(); else openPanel(panel, trigger);
}

// Every trigger controls its panel (aria-controls).
const dlPanel = $('#dl-panel'), macPanel = $('#mac-panel'), mobilePanel = $('#mobile-panel');
for (const b of $$('[data-mobile]')) {
  b.setAttribute('aria-controls', 'mobile-panel');
  b.setAttribute('aria-expanded', 'false');
  b.addEventListener('click', () => togglePanel(mobilePanel, b));
}
for (const a of $$<HTMLAnchorElement>('a[data-dl]')) {
  // Windows links open the Windows install steps, Mac links the Mac ones. Only the buttons that open
  // the steps say so (aria-controls / aria-expanded); "Download it again" just downloads.
  const panel = a.dataset.dl === 'mac' ? macPanel : dlPanel;
  const opensSteps = !a.hasAttribute('data-again') && !a.closest('.panel');
  if (opensSteps) { a.setAttribute('aria-controls', panel.id); a.setAttribute('aria-expanded', 'false'); }
  a.addEventListener('click', () => {
    // The browser downloads the file (href + download); we only add the install steps.
    if (opensSteps) {
      flashLabel(a, a.hasAttribute('data-compact') ? 'Started' : 'Download started', 3000, 'is-done');
      openPanel(panel, a);
      announce('Download started. Install steps below.');
    } else announce('Download started.');
  });
}
for (const b of $$('[data-close]')) b.addEventListener('click', () => closePanel());
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (open && (open.panel.contains(document.activeElement) || open.trigger === document.activeElement)) { e.preventDefault(); closePanel(); }
  else if (!menuSheet.hidden) { setMenu(false); menuBtn.focus(); }
});

for (const b of $$('[data-copy-link]')) {
  b.addEventListener('click', async () => {
    const ok = await copyText(pageUrl());
    flashLabel(b, ok ? 'Link copied' : 'Copy failed', 2000);
    announce(ok ? 'Link copied.' : 'Could not copy the link.');
  });
}
const shareBtn = $<HTMLButtonElement>('[data-share]');
if (typeof navigator.share === 'function') {
  shareBtn.hidden = false;
  shareBtn.addEventListener('click', () => { navigator.share({ title: 'Skypaw for Windows and Mac', url: pageUrl() }).catch(() => { /* dismissed */ }); });
}
for (const a of $$<HTMLAnchorElement>('[data-mail-me]')) {
  a.href = `mailto:?subject=${encodeURIComponent('Skypaw for my computer')}&body=${encodeURIComponent(pageUrl())}`;
}
for (const b of $$('[data-other]')) {
  b.addEventListener('click', () => {
    const block = b.closest<HTMLElement>('[data-cta-block]')!;
    const on = !block.hasAttribute('data-show-all');
    block.toggleAttribute('data-show-all', on);
    b.setAttribute('aria-expanded', String(on));
    b.textContent = on ? 'Show fewer options' : 'Not on this computer? Other options';
    window.setTimeout(refreshAllLedges, 60);
  });
}
for (const b of $$('[data-facts-toggle]')) {
  b.addEventListener('click', () => {
    const box = document.getElementById(b.getAttribute('aria-controls') ?? '')!;
    box.hidden = !box.hidden;
    b.setAttribute('aria-expanded', String(!box.hidden));
  });
}
for (const b of $$('[data-copy]')) {
  b.addEventListener('click', async () => {
    const ok = await copyText(b.dataset.copy ?? '');
    const sr = b.querySelector('.sr-only')?.outerHTML ?? '';
    const orig = b.dataset.orig ?? b.innerHTML;
    b.dataset.orig = orig;
    b.innerHTML = (ok ? 'Copied' : 'Copy failed') + sr;
    announce(ok ? 'Copied.' : 'Could not copy.');
    window.setTimeout(() => { b.innerHTML = orig; }, 2000);
  });
}
// Install section: Windows / Mac tabs (WAI-ARIA tabs, automatic activation). Mac visitors start on Mac.
const osTabs = document.querySelector<HTMLElement>('[data-os-tabs]');
if (osTabs) {
  const tabs = $$<HTMLButtonElement>('[data-tab]', osTabs);
  const panes = $$('[data-pane]');
  osTabs.setAttribute('role', 'tablist');
  osTabs.setAttribute('aria-label', 'Install steps for');
  for (const p of panes) { p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', `tab-${p.dataset.pane}`); p.tabIndex = 0; }
  const select = (name: string, focus = false) => {
    for (const t of tabs) {
      const on = t.dataset.tab === name;
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    for (const p of panes) p.hidden = p.dataset.pane !== name;
  };
  osTabs.addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('[data-tab]');
    if (t) select(t.dataset.tab ?? 'win');
  });
  osTabs.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    select(tabs[j].dataset.tab ?? 'win', true);
  });
  select(os === 'mac' ? 'mac' : 'win');
  osTabs.hidden = false;
  // "How to install" links next to the Mac download open the Mac tab.
  for (const a of $$<HTMLAnchorElement>('a[href="#install"]')) {
    if (a.closest('[data-for="mac"], #mac, #mac-panel')) a.addEventListener('click', () => select('mac'));
  }
}

// Browser-specific download warning tip (BRIEF §4.3).
for (const tip of $$<HTMLDetailsElement>('[data-browser-tip]')) {
  if (browser === 'firefox') tip.hidden = true;
  else if (browser === 'edge') tip.open = true;
  else if (browser === 'chrome') {
    $('[data-tip-q]', tip).textContent = 'Chrome says the file "isn\'t commonly downloaded"?';
    $('[data-tip-a]', tip).innerHTML = 'In the downloads list, click <b>Keep</b>.';
  }
}

// ── top bar ──────────────────────────────────────────────────────────────────
const topbar = $('#topbar');
const menuBtn = $<HTMLButtonElement>('#menu-btn'), menuSheet = $('#menu-sheet');
function setMenu(on: boolean): void { menuSheet.hidden = !on; menuBtn.setAttribute('aria-expanded', String(on)); topbar.classList.toggle('is-scrolled', on || scrollY > 8); }
menuBtn.addEventListener('click', () => setMenu(menuSheet.hidden === true));
for (const a of $$('a', menuSheet)) a.addEventListener('click', () => setMenu(false));
const onScroll = () => topbar.classList.toggle('is-scrolled', scrollY > 8 || !menuSheet.hidden);
addEventListener('scroll', onScroll, { passive: true });
onScroll();
const compact = $$('[data-compact]');
new IntersectionObserver(([e]) => {
  const show = !e.isIntersecting && e.boundingClientRect.top < 0;
  topbar.classList.toggle('show-cta', show);
  for (const c of compact) c.tabIndex = show ? 0 : -1;
  if (!show && open && open.panel.parentElement?.id === 'topbar-host') closePanel(false);
}).observe($('#hero-cta'));

// ── radio groups (roving tabindex; arrows move, Space/Enter select) ───────────
function radioGroup(group: HTMLElement, onSelect: (el: HTMLElement) => void): void {
  const items = () => $$<HTMLElement>('[role="radio"]', group);
  group.addEventListener('click', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[role="radio"]');
    if (el) onSelect(el);
  });
  group.addEventListener('keydown', (e) => {
    const list = items(), i = list.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    let j = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    if (j < 0) return;
    e.preventDefault();
    for (const el of list) el.tabIndex = -1;
    list[j].tabIndex = 0;
    list[j].focus();
  });
}
function check(group: HTMLElement, pred: (el: HTMLElement) => boolean): void {
  for (const el of $$<HTMLElement>('[role="radio"]', group)) { const on = pred(el); el.setAttribute('aria-checked', String(on)); el.tabIndex = on ? 0 : -1; }
}

// ── seasons ──────────────────────────────────────────────────────────────────
const heroMedia = $('#hero-media');
const heroImgAvif = () => /\.avif/.test($<HTMLImageElement>('.hero-pic.is-on img', heroMedia)?.currentSrc ?? '');
const pictureHTML = (look: Look, sizes: string, widths: readonly number[], alt: string, extra = '') => {
  const ws = look.widths.filter(w => widths.includes(w));
  const set = (ext: string) => ws.map(w => `img/wallpapers/${look.id}-${w}.${ext} ${w}w`).join(', ');
  const fallback = `img/wallpapers/${look.id}-${ws.includes(1920) ? 1920 : 1280}.webp`;
  return `<source type="image/avif" srcset="${set('avif')}" sizes="${sizes}"><source type="image/webp" srcset="${set('webp')}" sizes="${sizes}"><img src="${fallback}" alt="${alt}" width="2816" height="1584" decoding="async"${extra}>`;
};

function showHeroLook(look: Look): void {
  const cur = $('.hero-pic.is-on', heroMedia);
  if (cur?.dataset.look === look.id) return;
  for (const old of $$('.hero-pic:not(.is-on)', heroMedia)) old.remove();
  const pic = document.createElement('picture');
  pic.className = 'hero-pic';
  pic.dataset.look = look.id;
  pic.innerHTML = pictureHTML(look, '100vw', [640, 1280, 1920, 2560], `${look.title} wallpaper`);
  heroMedia.appendChild(pic);
  const img = $<HTMLImageElement>('img', pic);
  const go = () => requestAnimationFrame(() => {
    pic.classList.add('is-on');
    cur?.classList.remove('is-on');
    window.setTimeout(() => { if (!cur?.classList.contains('is-on')) cur?.remove(); }, 700);
  });
  img.decode().then(go, go);
}

/**
 * Replace a <picture>'s contents. A lazy <img> that is removed before it loads stops being lazy and
 * fetches its own src (the WebP fallback), so clear the old sources first, and skip same-look swaps.
 */
function setPicture(pic: HTMLElement, lookId: string, html: string): void {
  if (pic.dataset.look === lookId) return;
  for (const el of $$<HTMLImageElement | HTMLSourceElement>('img, source', pic)) { el.removeAttribute('srcset'); el.removeAttribute('src'); }
  pic.dataset.look = lookId;
  pic.innerHTML = html;
}

function showFinalLook(look: Look): void {
  const pic = $('#final-pic');
  const lazy = pic.querySelector('img')?.getAttribute('loading') === 'lazy' ? ' loading="lazy"' : '';
  setPicture(pic, look.id, pictureHTML(look, '100vw', [1280, 1920], '', lazy));
}

const prefetched = new Set<string>();
function prefetch(s: Season): void {
  const look = SEASONS[s].looks[0];
  if (saveData || prefetched.has(look.id)) return;
  prefetched.add(look.id);
  const im = new Image();
  im.sizes = '100vw';
  im.srcset = srcset(look, heroImgAvif() ? 'avif' : 'webp');
}

const dockGroup = $('[data-season-group]');
const hintText = $('#hint-text'), hint = $('#hint');
const coarse = matchMedia('(pointer: coarse)').matches;
/** On touch screens the hint talks about a finger, not a cursor. */
const hintFor = (text: string): string => coarse ? text.replace(/your cursor/g, 'your finger') : text;
if (coarse) hintText.textContent = hintFor(hintText.textContent ?? '');

function setSeason(next: Season, opts: { look?: Look; quiet?: boolean } = {}): void {
  const info = SEASONS[next];
  const look = opts.look ?? info.looks[0];
  const changed = next !== season;
  season = next;
  doc.dataset.season = next;
  check(dockGroup, el => el.dataset.season === next);
  showHeroLook(look);
  showFinalLook(look);
  $('#hero-desc').textContent = info.desc;
  hintText.textContent = hintFor(info.hint);
  $('#kbd-hint').hidden = next !== 'winter';
  $('#final-h').textContent = info.final;
  if (!opts.quiet) {
    history.replaceState(history.state, '', `#${next}`);
    announce(opts.look ? `${look.title} is on the page. ${info.announce}` : info.announce);
  }
  if (director && changed) { director.setKind('hero', info.kind); director.setKind('final', info.kind); }
  if (changed) setFrameSeason(next, 0);
}

radioGroup(dockGroup, (el) => {
  const s = el.dataset.season ?? '';
  if (isSeason(s) && s !== season) setSeason(s);
});
for (const chip of $$('[data-season]', dockGroup)) {
  const s = chip.dataset.season as Season;
  chip.addEventListener('pointerenter', () => prefetch(s));
  chip.addEventListener('focus', () => prefetch(s));
}
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (isSeason(h) && h !== season) setSeason(h); });

// ── the mini panel replica (#amount) ─────────────────────────────────────────
const frame = $('#frame');
const qcStatus = $('#qc-status'), qcPause = $<HTMLButtonElement>('#qc-pause');
const amountGroup = $('[data-amount-group]'), qcSeasonGroup = $('[data-qc-season-group]');
let frameSeason: Season = season, frameLook = 0, frameAmount: Amount | 'off' = 'medium', framePaused = false;
const AMOUNT_WORD: Record<Amount | 'off', string> = { off: 'Off', light: 'Light', medium: 'Medium', heavy: 'Heavy' };

function frameStatus(): void {
  const s = framePaused ? 'Paused' : frameAmount === 'off' ? 'Off' : `${SEASONS[frameSeason].effectName} · ${AMOUNT_WORD[frameAmount]}`;
  qcStatus.textContent = `· ${s}`;
}
function setFrameSeason(s: Season, lookIndex: number): void {
  const changed = s !== frameSeason;
  frameSeason = s; frameLook = (lookIndex + 4) % 4;
  const look = SEASONS[s].looks[frameLook];
  check(qcSeasonGroup, el => el.dataset.season === s);
  setPicture($('#frame-pic'), look.id, pictureHTML(look, '(min-width: 1024px) 760px, 92vw', [640, 1280], `${look.title} wallpaper`, ' loading="lazy"'));
  const thumb = $<HTMLImageElement>('#qc-thumb');
  thumb.src = `img/wallpapers/${look.id}-640.webp`;
  $('#qc-title').textContent = look.title;
  const more = `more ${SEASONS[s].label.toLowerCase()} looks`;
  $('#qc-more').textContent = `Arrows: ${more}`;
  $('[data-look-step="-1"]').setAttribute('aria-label', `Previous look: ${more}`);
  $('[data-look-step="1"]').setAttribute('aria-label', `Next look: ${more}`);
  if (changed) director?.setKind('frame', SEASONS[s].kind);
  frameStatus();
}
radioGroup(qcSeasonGroup, (el) => { const s = el.dataset.season ?? ''; if (isSeason(s)) setFrameSeason(s, 0); });
for (const b of $$('[data-look-step]')) b.addEventListener('click', () => setFrameSeason(frameSeason, frameLook + Number(b.dataset.lookStep)));
radioGroup(amountGroup, (el) => {
  const a = el.dataset.amount as Amount | 'off';
  frameAmount = a;
  check(amountGroup, x => x.dataset.amount === a);
  frame.classList.toggle('is-off', a === 'off');
  if (a === 'off') window.setTimeout(() => { if (frameAmount === 'off') director?.setOff('frame', true); }, 620);
  else { director?.setAmount('frame', a); director?.setOff('frame', framePaused); }
  frameStatus();
});
qcPause.addEventListener('click', () => {
  framePaused = !framePaused;
  $('span', qcPause).textContent = framePaused ? 'Play' : 'Pause';
  qcPause.setAttribute('aria-pressed', String(framePaused));
  director?.setOff('frame', framePaused || frameAmount === 'off');
  frameStatus();
});
const coach = $('#coach');
$('#qc-play').addEventListener('click', () => {
  if (frameSeason !== 'winter') setFrameSeason('winter', 0);
  if (frameAmount === 'off') ($('[data-amount="medium"]', amountGroup) as HTMLElement).click();
  if (framePaused) qcPause.click();
  coach.hidden = false;
  if (!director) startEffects(true);
  window.clearTimeout(Number(coach.dataset.t ?? 0));
  coach.dataset.t = String(window.setTimeout(() => { coach.hidden = true; }, 5000));
});

// ── effect cards (#effects) ──────────────────────────────────────────────────
let previewCard: HTMLElement | null = null;
function setPreview(card: HTMLElement | null): void {
  if (previewCard === card) return;
  if (previewCard) { previewCard.classList.remove('is-live'); $('.fx-play', previewCard).setAttribute('aria-pressed', 'false'); }
  previewCard = card;
  if (card) { card.classList.add('is-live'); $('.fx-play', card).setAttribute('aria-pressed', 'true'); }
  director?.preview(card && !paused ? `card:${card.dataset.kind}` : null);
}
for (const card of $$('.fx-card')) {
  let t = 0;
  card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') t = window.setTimeout(() => setPreview(card), 300); });
  card.addEventListener('pointerleave', () => { clearTimeout(t); if (previewCard === card) setPreview(null); });
  const btn = $('.fx-play', card);
  btn.addEventListener('focus', () => { t = window.setTimeout(() => setPreview(card), 300); });
  btn.addEventListener('blur', () => { clearTimeout(t); if (previewCard === card) setPreview(null); });
  btn.addEventListener('click', () => {
    clearTimeout(t);
    if (paused) { setEffectsOn(true); }
    setPreview(previewCard === card ? null : card);
  });
}

// ── wallpapers (#wallpapers) ─────────────────────────────────────────────────
const wpRow = $('#wp-row'), wpAll = $<HTMLButtonElement>('#wp-all'), wpCount = $('#wp-count');
const COUNTS: Record<string, number> = { all: 46, winter: 12, spring: 10, summer: 13, autumn: 10 };
for (const b of $$('[data-filter]')) {
  b.addEventListener('click', () => {
    const f = b.dataset.filter!;
    for (const x of $$('[data-filter]')) x.setAttribute('aria-pressed', String(x === b));
    let n = 0;
    for (const li of $$('.wp', wpRow)) { const on = f === 'all' || li.dataset.season === f; li.hidden = !on; if (on) n++; }
    wpCount.textContent = f === 'all'
      ? `Showing ${n} of the 46 wallpapers here. All 46 come with the app.`
      : `Showing ${n} of the ${COUNTS[f]} ${f} wallpapers here. All ${COUNTS[f]} come with the app.`;
    wpRow.scrollLeft = 0;
  });
}
wpAll.addEventListener('click', () => {
  const on = !wpRow.classList.contains('is-grid');
  wpRow.classList.toggle('is-grid', on);
  wpAll.setAttribute('aria-expanded', String(on));
  wpAll.textContent = on ? 'Show as a row' : 'Show all';
});
for (const b of $$('.wp-try')) {
  b.addEventListener('click', () => {
    const f = findLook(b.dataset.look ?? '');
    if (!f) return;
    setSeason(f.season, { look: f.look });
    scrollTo({ top: 0, behavior: reducedMQ.matches ? 'auto' : 'smooth' });
    ($('[aria-checked="true"]', dockGroup) as HTMLElement).focus({ preventScroll: true });
  });
}

// ── hero hint and mascot ─────────────────────────────────────────────────────
const cat = $('#cat'), catSay = $('#cat-say');
let hintGone = false, nudged = false, praised = false, sayT = 0;
function dropHint(): void { if (!hintGone) { hintGone = true; hint.classList.add('is-gone'); } }
function say(text: string, ms = 4200): void {
  catSay.textContent = text;
  catSay.classList.add('is-on');
  clearTimeout(sayT);
  sayT = window.setTimeout(() => catSay.classList.remove('is-on'), ms);
}
function onPlay(e: 'sweep' | 'throw'): void {
  dropHint();
  if (e === 'throw') {
    window.setTimeout(() => { cat.classList.remove('is-blink'); void cat.offsetWidth; cat.classList.add('is-blink'); }, 650);
    if (!praised) { praised = true; window.setTimeout(() => say('Nice throw!', 2600), 500); }
  }
}
window.setTimeout(dropHint, 8000);
const hero = $('#hero');
let idleT = window.setTimeout(nudge, 6000);
function nudge(): void {
  if (nudged || season !== 'winter' || !director?.isRunning('hero')) return;
  nudged = true;
  dropHint();   // the cat's bubble takes over from the hint (on narrow screens they would overlap)
  say('Psst. The snow is real. Give it a push.');
}
hero.addEventListener('pointermove', () => {
  clearTimeout(idleT);
  if (!nudged) idleT = window.setTimeout(nudge, 6000);
  if (catSay.classList.contains('is-on') && !praised) catSay.classList.remove('is-on');
}, { passive: true });
hero.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target as HTMLElement;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  const k = e.key.toLowerCase();
  if ((k === 's' || k === 'b') && season === 'winter' && director?.gesture('hero', k === 's' ? 'sweep' : 'throw')) dropHint();
});

// ── the snow scene (#snow): draggable windows ────────────────────────────────
const scene = $('#scene');
const wins = $$('[data-win]', scene);
for (const [i, w] of wins.entries()) {
  const bar = $('.win-bar', w);
  let sx = 0, sy = 0, ox = 0, oy = 0, moved = false, id = -1;
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    id = e.pointerId; bar.setPointerCapture(id);
    sx = e.clientX; sy = e.clientY; ox = w.offsetLeft; oy = w.offsetTop; moved = false;
    w.classList.add('is-drag');
    e.preventDefault();
  });
  bar.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!moved && Math.hypot(dx, dy) > 4) { moved = true; director?.shake('scene', i, Math.sign(dx)); }
    if (!moved) return;
    const maxX = scene.clientWidth - w.offsetWidth, maxY = scene.clientHeight - w.offsetHeight - 44;
    const x = Math.max(0, Math.min(maxX, ox + dx)), y = Math.max(28, Math.min(maxY, oy + dy));
    w.style.setProperty('--x', `${(x / scene.clientWidth) * 100}%`);
    w.style.setProperty('--y', `${(y / scene.clientHeight) * 100}%`);
    director?.refreshLedges('scene');
  });
  const end = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; w.classList.remove('is-drag'); director?.refreshLedges('scene'); };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}
$('#scene-shake').addEventListener('click', () => { if (!director) startEffects(true); wins.forEach((_, i) => director?.shake('scene', i, i ? 1 : -1)); });
$('#scene-throw').addEventListener('click', () => { if (!director) startEffects(true); director?.gesture('scene', 'throw'); });

// ── effects on/off (Pause effects / Play effects) ────────────────────────────
const toggles = $$<HTMLButtonElement>('[data-fx-toggle]');
function syncToggles(): void {
  for (const t of toggles) {
    t.setAttribute('aria-pressed', String(paused));
    $('.fx-toggle-label', t).textContent = paused ? 'Play effects' : 'Pause effects';
  }
}
function setEffectsOn(on: boolean): void {
  paused = !on;
  if (on) optIn = true;
  session.set(on ? 'play' : 'paused');
  syncToggles();
  if (on && !director) { startEffects(true); return; }
  if (on && reducedMQ.matches) director?.setForceMotion(true);
  director?.setPaused(paused);
}
for (const t of toggles) t.addEventListener('click', () => setEffectsOn(paused));
syncToggles();

// ── ledges: the snow caps on the primary buttons, the cat and the windows ────
const heroCanvas = $<HTMLCanvasElement>('#hero-fx'), finalCanvas = $<HTMLCanvasElement>('#final-fx'), sceneCanvas = $<HTMLCanvasElement>('#scene-fx');
const visible = (el: Element) => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).display !== 'none';
function primaryIn(block: ParentNode): HTMLElement | null {
  const sel = os === 'mac' ? '[data-dl="mac"]' : os === 'mobile' ? '[data-mobile]' : '[data-dl="win"]';
  const el = block.querySelector<HTMLElement>(`.cta ${sel}`);
  return el && visible(el) ? el : null;
}
const heroPrimary = () => primaryIn($('#hero-cta'));
const finalPrimary = () => primaryIn($('.final [data-cta-block]'));
for (const el of [heroPrimary(), finalPrimary()]) el?.classList.add('is-ledge');
function rectIn(el: Element | null, canvas: HTMLCanvasElement, maxH: number, inset = 6): { x0: number; x1: number; y: number; maxH: number } | null {
  if (!el || !visible(el)) return null;
  const r = el.getBoundingClientRect(), c = canvas.getBoundingClientRect();
  if (r.width < 8) return null;
  return { x0: r.left - c.left + inset, x1: r.right - c.left - inset, y: r.top - c.top, maxH };
}
function refreshAllLedges(): void { director?.refreshLedges('hero'); director?.refreshLedges('final'); }

/** Knock the cap off the primary button on hover/focus (BRIEF §3.1 wow 2). */
for (const [area, get] of [['hero', heroPrimary], ['final', finalPrimary]] as const) {
  const b = get();
  if (!b) continue;
  const knock = (dir: number) => { if (!reducedMQ.matches || optIn) director?.shake(area, 0, dir); };
  b.addEventListener('pointerenter', (e) => { const r = b.getBoundingClientRect(); knock(e.clientX < r.left + r.width / 2 ? 1 : -1); });
  b.addEventListener('focus', () => knock(0));
}

// ── start the effects after load ─────────────────────────────────────────────
function startEffects(force = false): Promise<Director> | null {
  if (directorLoading) return directorLoading;
  if (!force && paused) return null;
  directorLoading = import('./director.ts').then(({ Director: D }) => {
    const dir = new D({ paused, forceMotion: optIn && reducedMQ.matches });
    director = dir;
    doc.classList.add('fx-live');
    const dock = $('#dock'), catImg = $('#cat img');
    const kindNow = SEASONS[season].kind;
    dir.add('hero', {
      root: hero, canvas: heroCanvas, kind: kindNow, amount: innerWidth < 768 ? 'light' : 'medium', pointerTarget: hero, maxDpr: 1.5, onPlay,
      ground: () => dock.offsetTop,
      ledges: () => [rectIn(heroPrimary(), heroCanvas, 9), rectIn(catImg, heroCanvas, 7, 4)],
    });
    dir.add('frame', {
      root: frame, canvas: $<HTMLCanvasElement>('#frame-fx'), kind: SEASONS[frameSeason].kind, amount: frameAmount === 'off' ? 'medium' : frameAmount, maxDpr: 2,
      ground: () => $('.taskbar', frame).offsetTop,
    });
    dir.add('scene', {
      root: scene, canvas: sceneCanvas, kind: 'snow', amount: 'medium', maxDpr: 1.5,
      ground: () => $('.scene-taskbar', scene).offsetTop,
      ledges: () => wins.map(w => rectIn(w, sceneCanvas, 14, 2)),
    });
    dir.add('final', {
      root: $('#final'), canvas: finalCanvas, kind: kindNow, amount: 'medium', maxDpr: 1.5,
      ground: () => finalCanvas.clientHeight,
      ledges: () => [rectIn(finalPrimary(), finalCanvas, 9)],
    });
    for (const card of $$('.fx-card')) {
      const kind = card.dataset.kind as Parameters<Director['setKind']>[1];
      dir.add(`card:${kind}`, { root: card, canvas: $<HTMLCanvasElement>('canvas', card), kind, amount: 'medium', previewOnly: true, maxDpr: 2, pointerTarget: $('.fx-media', card) });
    }
    if (frameAmount === 'off' || framePaused) dir.setOff('frame', true);
    if (previewCard) dir.preview(`card:${previewCard.dataset.kind}`);
    return dir;
  });
  return directorLoading;
}

// Initial state from the URL hash / month (set before first paint by the inline script).
setSeason(season, { quiet: true });
setFrameSeason(season, 0);
check(amountGroup, el => el.dataset.amount === 'medium');

const idle = (fn: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200));
const afterLoad = () => idle(() => {
  // Reduced motion: the effects draw one still frame until the visitor presses Play effects.
  // Data saver: nothing loads until then.
  if (!saveData || optIn) startEffects(true);
  // Warm the other seasons' heroes after a quiet moment (not with data saver).
  window.setTimeout(() => { for (const s of SEASON_ORDER) if (s !== season) prefetch(s); }, 3000);
});
if (document.readyState === 'complete') afterLoad(); else addEventListener('load', afterLoad, { once: true });
reducedMQ.addEventListener?.('change', () => { if (reducedMQ.matches && !optIn) { paused = true; syncToggles(); director?.setPaused(true); } });
