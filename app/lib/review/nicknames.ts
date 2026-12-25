// The two-word name a guest reviews a version under. Issued by us, never
// chosen: the guest has no account, so this is the whole of what the owner reads
// beside their remark.
//
// Two lists per language rather than one list of pairs, so a few dozen words on each
// side give hundreds of names. The words are deliberately dull and friendly
// — a name nobody minds being called in front of a client.
//
// A name is issued in the language the guest's browser asked for and is never
// translated afterwards. Nothing records which language that
// was: the pair is stored as the literal text it will always be read as, so there is
// no language for a later reader to act on — see lib/db/review-schema.ts.

import { randomInt } from "node:crypto";

import { nicknameWords } from "@/extensions/nicknames";
import type { WordPair } from "@/lib/extension-points/nicknames";
import type { Locale } from "@/lib/locale/locales";

const EN: WordPair = {
  first: [
    "Swift", "Quiet", "Brave", "Clever", "Kind", "Light",
    "Bright", "Warm", "Nimble", "Wise", "Merry", "Calm",
    "Lively", "Clear", "Friendly", "Keen", "Eager", "Proud",
    "Gentle", "Rapid", "Noble", "Cheerful", "Summer", "Northern",
    "Copper", "Speckled", "Soft", "Steady", "Precise", "Curious",
  ],
  second: [
    "Toucan", "Badger", "Owl", "Hedgehog", "Beaver", "Seal",
    "Whale", "Penguin", "Elk", "Sable", "Stork", "Dolphin",
    "Octopus", "Ferret", "Mole", "Crane", "Bullfinch", "Starling",
    "Lemur", "Bison", "Boar", "Deer", "Walrus", "Swallow",
    "Auroch", "Marmot", "Nightingale", "Camel", "Pelican", "Cheetah",
  ],
};

const LISTS: Record<Locale, WordPair> = { ...nicknameWords, en: EN };

// From this attempt on, a number is appended. The plain pairs run out long before
// the words do — a version holding a couple of hundred remarks cannot have anywhere
// near enough guests to exhaust the pairs by chance — so this is the tail of a very
// long distribution, not a step anyone is expected to reach.
const PLAIN_ATTEMPTS = 10;

/**
 * A name for the nth attempt at a version, in the guest's language. Later attempts
 * carry a number so a run of collisions still terminates instead of retrying the
 * same small space for ever.
 */
export function guestNickname(locale: Locale, attempt = 1): string {
  const { first, second } = LISTS[locale];
  const pair = `${pick(first)} ${pick(second)}`;
  return attempt <= PLAIN_ATTEMPTS ? pair : `${pair} ${attempt - PLAIN_ATTEMPTS + 1}`;
}

/** One word, uniformly — Math.random is not used anywhere a name is minted. */
function pick(words: readonly string[]): string {
  // The lists are non-empty constants above; the fallback only keeps the type honest.
  return words[randomInt(words.length)] ?? words[0] ?? "";
}
