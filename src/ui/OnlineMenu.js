import { normalizeRoomCode, MAX_PLAYERS } from '../network/protocol.js';
import { getInitialName, rememberName, suggestName, suggestRoomCode } from './nameSuggestions.js';

/**
 * OnlineMenu.js - joining an online match.
 *
 * Two entry paths, per the brief:
 *   - Room code: type a friend's code, or create one and share the link.
 *     The code is also written into the URL (?room=ABCD) so "send someone
 *     the link" works with no typing at all - which is how most people
 *     will actually do it on a phone.
 *   - Quick match: the server drops you into any public room with space,
 *     or opens a fresh one if none exist.
 */
export class OnlineMenu {
  /**
   * @param {HTMLElement} root
   * @param {object} profile
   * @param {{embedded?: boolean}} [opts] - `embedded` overrides iframe
   *   detection. Tests pass it explicitly because window.top is
   *   non-configurable in jsdom (and read-only in real browsers), so the
   *   only honest way to cover both layouts is to inject the answer.
   */
  constructor(root, profile, opts = {}) {
    this.root = root;
    this.profile = profile;
    this.embedded = opts.embedded ?? isEmbedded();
    this.onJoin = null;
    this.onCancel = null;
  }

  /**
   * The join screen.
   *
   * ── WHY IT LOOKS LIKE THIS ───────────────────────────────────────────
   * The previous version asked for a name AND a room code, then offered
   * three equally-weighted buttons. That is three decisions and two
   * typing tasks standing between someone and a game they have not even
   * seen yet - the worst possible place to spend a player's patience.
   *
   * Now nothing needs to be typed. The name arrives pre-filled (last one
   * used, or a suggestion) and the room code is generated in advance, so
   * the common paths are a single tap:
   *
   *   Quick Match        -> one tap
   *   Create a room      -> one tap (code already made, link ready to share)
   *   Joining a friend   -> only this needs typing, so it's last and small
   *
   * Arriving from a shared ?room= link skips all of it: that becomes the
   * single primary button, because their decision was already made when
   * they tapped the link.
   */
  show(prefillCode = '') {
    this.root.style.display = 'flex';
    const initialName = getInitialName();
    // Generated up front so "create a room" never waits on the player to
    // invent a code.
    this.pendingCode = prefillCode || suggestRoomCode();
    const invited = Boolean(prefillCode);

    this.root.innerHTML = `
      <div class="menu-card join-card">
        <h1>Play Online</h1>
        <p class="subtitle">Up to ${MAX_PLAYERS} players &middot; empty seats become bots</p>

        <div class="name-row">
          <input type="text" id="online-name" maxlength="20" value="${escapeAttr(initialName)}"
                 placeholder="Your name" autocomplete="nickname" aria-label="Your name" />
          <button id="reroll-btn" class="icon-btn" title="Suggest another name" aria-label="Suggest another name">🎲</button>
        </div>

        ${
          invited
            ? `<button id="join-btn" class="primary-action">Join room ${prefillCode}</button>
               <p class="online-or">or</p>
               <button id="quick-btn" class="secondary">Quick Match</button>`
            : `<button id="quick-btn" class="primary-action">Quick Match</button>
               <button id="create-btn" class="secondary">Create a room &middot; <span class="code-chip">${this.pendingCode}</span></button>`
        }

        <details class="join-details" ${invited ? '' : ''}>
          <summary>Have a code from a friend?</summary>
          <div class="join-row">
            <input type="text" id="room-code" maxlength="4" placeholder="ABCD"
                   autocomplete="off" inputmode="text" aria-label="Room code" />
            <button id="code-join-btn" class="secondary">Join</button>
          </div>
        </details>

        <p id="online-status" class="online-status"></p>
        <button id="back-btn" class="ghost">Back</button>
      </div>
    `;

    const nameInput = this.root.querySelector('#online-name');
    // Selecting the whole suggestion on focus means replacing it is one
    // gesture rather than a dozen backspaces.
    nameInput.addEventListener('focus', () => nameInput.select());

    this.root.querySelector('#reroll-btn').addEventListener('click', () => {
      nameInput.value = suggestName();
    });

    const codeInput = this.root.querySelector('#room-code');
    codeInput.addEventListener('input', () => {
      const before = codeInput.value;
      const after = normalizeRoomCode(before);
      codeInput.value = after;
      if (after.length < before.replace(/\s/g, '').length) {
        this.setStatus("I, L and O aren't used in room codes.");
      }
    });
    // Enter should submit - having to reach for a button after typing
    // four characters is needless.
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && codeInput.value) this._join({ roomCode: codeInput.value });
    });

    this.root.querySelector('#quick-btn')?.addEventListener('click', () => {
      this.setStatus('Finding a match…');
      this._join({ quick: true });
    });

    this.root.querySelector('#create-btn')?.addEventListener('click', () => {
      this.setStatus(`Creating room ${this.pendingCode}…`);
      this._join({ roomCode: this.pendingCode });
    });

    this.root.querySelector('#join-btn')?.addEventListener('click', () => {
      this.setStatus(`Joining room ${prefillCode}…`);
      this._join({ roomCode: prefillCode });
    });

    this.root.querySelector('#code-join-btn').addEventListener('click', () => {
      const code = normalizeRoomCode(codeInput.value);
      if (!code) {
        this.setStatus('Type the 4-character code your friend sent you.');
        return;
      }
      this._join({ roomCode: code });
    });

    this.root.querySelector('#back-btn').addEventListener('click', () => {
      this.root.style.display = 'none';
      this.onCancel?.();
    });
  }

  /** Single exit point for every join path, so remembering the name can
   * never be forgotten on one of them. */
  _join(opts) {
    const name = this.getName();
    rememberName(name);
    this.onJoin?.({ ...opts, name });
  }

  getName() {
    return this.root.querySelector('#online-name')?.value?.trim() || 'Player';
  }

  setStatus(text) {
    const el = this.root.querySelector('#online-status');
    if (el) el.textContent = text;
  }

  /** The waiting room: roster, share link, and a ready button. */
  /** Shown when the server adjusted the submitted name, so the change is
   * never silent. */
  showNameNote(note) {
    if (note) this.setStatus(note);
  }

  showLobby(roomCode, players, onReady) {
    // EMBEDDED (itch.io, Poki, any portal): the game runs in an iframe on
    // a different origin than the page the player actually visited, so a
    // link built from window.location points at the iframe, not at
    // anything shareable. Worse, the portal page never forwards ?room= to
    // the iframe, so even if someone opened it the code wouldn't apply.
    //
    // So when embedded we don't offer a link at all - we show the CODE,
    // which is the thing that genuinely works: a friend opens the same
    // portal page and types it in. Offering a broken link is worse than
    // offering no link.
    const embedded = this.embedded;
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${roomCode}`;
    this.root.style.display = 'flex';
    this.root.innerHTML = `
      <div class="menu-card">
        <h1>Room ${roomCode}</h1>
        ${
          embedded
            ? `<p class="subtitle">Give your friends this code:</p>
               <div class="code-display" id="code-display">${roomCode}</div>
               <button id="copy-btn" class="secondary">Copy code</button>`
            : `<p class="subtitle">Share this link so friends can join:</p>
               <div class="share-row">
                 <input type="text" id="share-url" readonly value="${shareUrl}" />
                 <button id="copy-btn" class="secondary">Copy</button>
               </div>`
        }
        <ul id="lobby-players" class="lobby-list"></ul>
        <button id="ready-btn">I'm Ready</button>
        <p class="countdown" id="lobby-countdown"></p>
        <p class="online-status" id="online-status">Waiting for everyone to be ready…</p>
      </div>
    `;

    this.updateLobby(players);

    this.root.querySelector('#copy-btn').addEventListener('click', async () => {
      const input = this.root.querySelector('#share-url');
      const text = input ? input.value : roomCode;
      try {
        await navigator.clipboard.writeText(text);
        this.setStatus(input ? 'Link copied!' : `Code ${roomCode} copied!`);
      } catch {
        // The Clipboard API needs HTTPS and permission, and is commonly
        // blocked inside a sandboxed portal iframe - so always leave the
        // player a way to copy by hand.
        if (input) {
          input.select();
          this.setStatus('Press Ctrl/Cmd+C to copy the link.');
        } else {
          this.setStatus(`Couldn't copy automatically - the code is ${roomCode}`);
        }
      }
    });

    // Ready is a toggle, not a commitment: the common case is readying up
    // before realising nobody else has arrived yet.
    this.root.querySelector('#ready-btn').addEventListener('click', (e) => {
      this._ready = !this._ready;
      e.currentTarget.textContent = this._ready ? "Ready ✓ (tap to cancel)" : "I'm Ready";
      e.currentTarget.classList.toggle('secondary', this._ready);
      onReady?.();
    });
  }

  /** @param {{startsIn: number|null, waitingForPlayers: boolean}} [status] */
  updateLobby(players = [], status = {}) {
    const countdownEl = this.root.querySelector('#lobby-countdown');
    if (countdownEl) {
      if (status.startsIn != null) {
        countdownEl.textContent = `Starting in ${status.startsIn}…`;
        countdownEl.classList.add('is-active');
        // Say plainly that a solo start means bots, rather than letting
        // someone discover it when the match begins.
        this.setStatus(
          status.waitingForPlayers
            ? 'Waiting for others — empty seats will be filled with bots.'
            : 'Everyone is ready!'
        );
      } else {
        countdownEl.textContent = '';
        countdownEl.classList.remove('is-active');
      }
    }

    const list = this.root.querySelector('#lobby-players');
    if (!list) return;
    const rows = players
      .map((p) => `<li>${p.name}${p.ready ? ' <span class="ready-tick">ready</span>' : ''}</li>`)
      .join('');
    const empty = Math.max(0, MAX_PLAYERS - players.length);
    list.innerHTML = rows + Array.from({ length: empty }, () => '<li class="empty-seat">open seat (bot)</li>').join('');
  }

  hide() {
    this.root.style.display = 'none';
  }
}

/** Reads ?room=ABCD so a shared link joins straight into that room. */
/**
 * True when the game is running inside an iframe - which is how every
 * game portal (itch.io, Poki, CrazyGames) serves it. Accessing
 * window.top across origins can throw, and that throw is itself proof we
 * are embedded, so the catch returns true rather than swallowing it.
 */
export function isEmbedded() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** Escapes a value destined for an HTML attribute. Names can contain
 * quotes and angle brackets, and they're interpolated into markup here. */
function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function getRoomFromURL() {
  return normalizeRoomCode(new URLSearchParams(window.location.search).get('room') || '');
}

/** Server URL: ?server=... overrides, otherwise the configured default. */
export function getServerURL(defaultUrl) {
  return new URLSearchParams(window.location.search).get('server') || defaultUrl;
}
