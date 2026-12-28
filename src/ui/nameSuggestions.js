import { generateRoomCode } from '../network/protocol.js';

/**
 * nameSuggestions.js - removing typing from the critical path.
 *
 * Every field a player must fill in before they can play is friction, and
 * friction at the lobby is the worst place for it: it's the moment with
 * the least payoff and the highest chance of someone giving up. So the
 * name and the room code both arrive pre-filled with something valid.
 * Typing becomes optional - a preference, not a requirement.
 *
 * Suggestions are original, food-themed and deliberately short so they
 * fit above a character on a phone.
 */
const ADJECTIVES = [
  'Rapid', 'Crispy', 'Spicy', 'Zesty', 'Bouncy', 'Sneaky', 'Mighty',
  'Toasty', 'Jumpy', 'Smooth', 'Wobbly', 'Golden', 'Cheeky', 'Turbo',
];

const NOUNS = [
  'Tomato', 'Noodle', 'Pepper', 'Waffle', 'Mango', 'Pickle', 'Donut',
  'Taco', 'Bagel', 'Olive', 'Cherry', 'Pumpkin', 'Melon', 'Biscuit',
];

const STORAGE_KEY = 'munchie:name';

/** A short, valid, original display name. */
export function suggestName(random = Math.random) {
  const adjective = ADJECTIVES[Math.floor(random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(random() * NOUNS.length)];
  return `${adjective} ${noun}`;
}

/**
 * The name to show in the field: whatever they used last time, else a
 * fresh suggestion. Returning players should never retype their name.
 *
 * localStorage can throw (private windows, blocked site data), and a
 * crash here would take the whole menu with it - so every access is
 * guarded and simply falls back to a suggestion.
 */
export function getInitialName() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) return saved;
  } catch {
    /* storage unavailable - a suggestion is a fine fallback */
  }
  return suggestName();
}

export function rememberName(name) {
  try {
    if (name && name.trim()) localStorage.setItem(STORAGE_KEY, name.trim());
  } catch {
    /* not worth surfacing: failing to remember a name breaks nothing */
  }
}

/**
 * A ready-to-use room code, so "create a room" is a single tap rather
 * than "think of a code, type it, hope it's free".
 */
export function suggestRoomCode() {
  return generateRoomCode();
}
