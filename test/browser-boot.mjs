/**
 * test/browser-boot.mjs - boots the REAL app in a simulated DOM (jsdom)
 * and plays a round, asserting that characters actually reach the canvas.
 *
 * Why this exists: test/smoke.mjs deliberately never touches the DOM, so
 * it proves the SIMULATION is correct but can say nothing about whether
 * anything is visible. Two bugs so far ("empty canvas after readying up",
 * and a suspected missing-characters bug) lived exactly in that gap - in
 * the wiring between game state and the screen. This closes it.
 *
 * The 2D context is stubbed: we're checking that draw calls are issued
 * with sane arguments, not comparing pixels.
 *
 * Run with: npm run test:browser
 */
import { JSDOM } from 'jsdom';
import assert from 'node:assert';
import fs from 'node:fs';
import { normalizeRoomCode } from '../src/network/protocol.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost:5173/', pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;

// Stub a 2D context: we want JS exceptions, not pixels.
const drawn = [];
const ctxProxy = new Proxy({}, {
  get(t, prop) {
    if (prop === 'canvas') return {};
    return (...a) => { drawn.push(String(prop)); };
  },
  set() { return true; },
});
window.HTMLCanvasElement.prototype.getContext = () => ctxProxy;

// Globals main.js touches
global.window = window;
global.document = window.document;
Object.defineProperty(global, "navigator", { value: window.navigator, configurable: true });
global.screen = window.screen;
const _t0 = Date.now();
const fakePerf = { now: () => Date.now() - _t0 };
Object.defineProperty(global, 'performance', { value: fakePerf, configurable: true });
Object.defineProperty(window, 'performance', { value: fakePerf, configurable: true });
global.HTMLElement = window.HTMLElement;
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener(){}, removeEventListener(){} }));
let rafCbs = [];
global.requestAnimationFrame = window.requestAnimationFrame = (cb) => { rafCbs.push(cb); return rafCbs.length; };
global.fetch = async () => ({ ok: false });

const errors = [];
window.addEventListener('error', e => errors.push('window error: ' + e.message));
process.on('uncaughtException', (e) => {
  // Previously this only pushed onto `errors` and the process exited 0,
  // so an assertion thrown at the top level silently vanished and the
  // suite "passed". A test that can fail invisibly is worse than none.
  console.error('UNCAUGHT:', e.stack || e);
  process.exit(1);
});
// A rejected top-level await would otherwise exit 0 with no output, which
// is exactly how a broken import path in this harness hid itself once.
process.on('unhandledRejection', (e) => {
  console.error('UNHANDLED REJECTION:', e);
  process.exit(1);
});

// Boot the app
await import('../src/main.js');
window.dispatchEvent(new window.Event('DOMContentLoaded'));
window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
await new Promise(r => setTimeout(r, 50));

console.log('after boot — errors:', errors.length ? errors : 'none');

// Start a tournament the way clicking Start does
const startBtn = window.document.querySelector('#start-btn');
console.log('menu rendered, start button present:', !!startBtn);
if (startBtn) startBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise(r => setTimeout(r, 200));

console.log('after start — errors:', errors.length ? errors.slice(0,3) : 'none');

// Ready up: InstructionScreen polls isReadyPressed, which reads keydown codes.
for (const code of ['Space', 'Enter']) {
  window.dispatchEvent(new window.KeyboardEvent('keydown', { code, bubbles: true }));
}
await new Promise(r => setTimeout(r, 400));
console.log('instruction screen display:', window.document.querySelector('#instruction-screen')?.style.display);

// Advance frames
let frames = 0;
for (let i = 0; i < 30; i++) {
  const cbs = rafCbs; rafCbs = [];
  for (const cb of cbs) { try { cb(performance.now() + i * 16); frames++; } catch (e) { errors.push('raf: ' + e.stack); } }
  await new Promise(r => setTimeout(r, 20));
}
console.log('frames ticked:', frames, '| draw ops recorded:', drawn.length);

// ---- Assertions -------------------------------------------------------
assert.strictEqual(errors.length, 0, `no runtime errors expected, got: ${errors.slice(0, 2).join(' | ')}`);
assert.ok(frames > 0, 'the render loop should tick');
assert.ok(drawn.length > 500, `a live round should issue many draw calls, got ${drawn.length}`);

// ellipse() is used by the character renderer (shadow, eyes, highlight)
// and by nothing else in the hot path - so its presence proves characters
// are actually being drawn rather than a fallback shape.
const ellipses = drawn.filter((c) => c === 'ellipse').length;
assert.ok(ellipses > 50, `characters should be rendering (ellipse ops: ${ellipses})`);
console.log('character draw ops (ellipse):', ellipses);
const crash = window.document.querySelector('#crash-screen');
console.log('crash screen visible:', crash?.style.display);
if (crash && crash.style.display === 'flex') console.log('CRASH TEXT:', crash.textContent.slice(0, 600));
if (errors.length) { console.log('\n=== ERRORS ==='); errors.slice(0,3).forEach(e => console.log(e.slice(0,900))); }
// ---- Typing must never be swallowed by game input ----------------------
// WASD/arrows/space/enter are movement keys. The global key handler used
// to preventDefault() on them regardless of focus, so typing a name
// containing "a", "s", "d" or "w" produced nothing at all.
const nameInput = window.document.createElement('input');
nameInput.type = 'text';
window.document.body.appendChild(nameInput);

const typedInField = new window.KeyboardEvent('keydown', { code: 'KeyA', bubbles: true, cancelable: true });
nameInput.dispatchEvent(typedInField);
assert.strictEqual(
  typedInField.defaultPrevented,
  false,
  'typing a movement key into a text field must NOT be intercepted - this is what made names untypeable'
);

// ...but it must still be intercepted during actual play.
const pressedInGame = new window.KeyboardEvent('keydown', { code: 'KeyA', bubbles: true, cancelable: true });
window.document.body.dispatchEvent(pressedInGame);
assert.strictEqual(
  pressedInGame.defaultPrevented,
  true,
  'movement keys should still be captured when not typing'
);
console.log('✓ movement keys are ignored while typing, captured during play');

// ---- The join screen must need no typing -------------------------------
// Friction at the lobby is the worst kind: it's the moment with the least
// payoff and the highest chance of someone just leaving. Both no-typing
// paths must be a single tap with valid values already in place.
const onlineScreen = window.document.getElementById('online-screen');
window.document.getElementById('menu-screen')?.querySelector('#online-btn')?.click();
await new Promise((r) => setTimeout(r, 60));

const prefilledName = onlineScreen.querySelector('#online-name')?.value ?? '';
assert.ok(prefilledName.trim().length > 0, 'the name field must arrive pre-filled, not empty');
assert.ok(prefilledName.length <= 20, `suggested name must fit the limit, got ${prefilledName.length} chars`);

assert.ok(onlineScreen.querySelector('#quick-btn'), 'Quick Match must be available without typing');
const createBtn = onlineScreen.querySelector('#create-btn');
assert.ok(createBtn, 'Create-a-room must be available without typing');
const shownCode = createBtn.querySelector('.code-chip')?.textContent ?? '';
assert.strictEqual(shownCode.length, 4, `a room code should be generated up front, got "${shownCode}"`);
assert.strictEqual(
  normalizeRoomCode(shownCode),
  shownCode,
  `the pre-generated code must be valid without normalisation, got "${shownCode}"`
);

// Rerolling must produce a different, still-valid name.
const before = onlineScreen.querySelector('#online-name').value;
let changed = false;
for (let i = 0; i < 12; i++) {
  onlineScreen.querySelector('#reroll-btn').click();
  if (onlineScreen.querySelector('#online-name').value !== before) { changed = true; break; }
}
assert.ok(changed, 'the reroll button should offer a different name');
console.log(`✓ join screen needs no typing (name "${prefilledName}", code ${shownCode}, reroll works)`);

// --- The lobby must not offer a share link when embedded in a portal ---
//
// On itch.io / Poki the game runs in a cross-origin iframe. A link built
// from window.location points at the iframe, and the portal page never
// forwards ?room= into it, so the link is dead on arrival. Players
// clicked it, landed nowhere, and gave up - which is the whole reason
// this test exists.
//
// Two separate OnlineMenu instances, one per window.top value, because
// isEmbedded() is read at render time.
{
  const { OnlineMenu } = await import('../src/ui/OnlineMenu.js');

  const renderLobby = (embedded) => {
    const host = window.document.createElement('div');
    window.document.body.appendChild(host);
    const menu = new OnlineMenu(host, {}, { embedded });
    menu.showLobby('WXYZ', [{ name: 'Ana', ready: false }], () => {});
    return host;
  };

  const embeddedLobby = renderLobby(true);
  assert.strictEqual(
    embeddedLobby.querySelector('#share-url'),
    null,
    'an embedded lobby must not show a share link - it cannot work inside a portal iframe'
  );
  // Assert on the element, not on textContent: the <h1> already says
  // "Room WXYZ", so a whole-lobby text match passes even when the big
  // code display is empty. (It did, the first time this was written.)
  const codeDisplay = embeddedLobby.querySelector('#code-display');
  assert.ok(codeDisplay, 'an embedded lobby must show the code display element');
  assert.strictEqual(
    codeDisplay.textContent.trim(),
    'WXYZ',
    `the code display must carry the room code, got "${codeDisplay.textContent.trim()}"`
  );
  assert.ok(
    embeddedLobby.querySelector('#copy-btn'),
    'the embedded lobby must still offer a way to copy the code'
  );

  const standaloneLobby = renderLobby(false);
  const shareInput = standaloneLobby.querySelector('#share-url');
  assert.ok(shareInput, 'a standalone lobby should still offer the share link');
  assert.ok(
    shareInput.value.includes('room=WXYZ'),
    `the standalone share link must carry the room code, got "${shareInput.value}"`
  );

  // The injected flag covers the layouts; this covers the detection
  // itself, so a bug in isEmbedded() can't hide behind the injection.
  const { isEmbedded } = await import('../src/ui/OnlineMenu.js');
  assert.strictEqual(
    isEmbedded(),
    false,
    'isEmbedded() must be false in a top-level window (jsdom sets window.top === window)'
  );

  console.log('\u2713 lobby shows a code when embedded and a link when standalone');
}

console.log('\n✓ app boots, starts a round, and renders characters to the canvas');
