// "Michigan vs Washington" in the search box: works out which places a query sets against each
// other, so search can offer the head-to-head comparison itself instead of two separate places.
//
// Pure module over the documents of a SearchIndex; covered by test/search-matchups.test.ts.

import { normalizeText, type SearchDoc, type SearchIndex } from './searchIndex';
import type { EntityType } from '~/data/types';

/** One place named in a matchup query. */
export interface MatchupPlace {
  /** Entity id, as the /vs page's `e` param lists it */
  id: string;
  name: string;
}

/** A comparison a query asks for: two to four places of one type, in the order typed. */
export interface Matchup {
  type: EntityType;
  places: MatchupPlace[];
  /** "Michigan vs Washington" */
  title: string;
}

/** The words that set places against each other. */
const VERSUS = /\s+(?:vs?\.?|versus|against|compared\s+(?:to|with))\s+/iu;

/**
 * "Texas or Florida" asks the same thing, but "or" is also Oregon's code and an everyday word. It
 * only counts when no clearer word is there, and never completes a half-typed name.
 */
const OR = /(?<!,)\s+or\s+/iu;

/** /vs compares at most this many places (MAX_PLACES there). */
const MOST = 4;

/** Matchups offered when the same names fit several place types ("New York vs Washington"). */
const OFFERED = 2;

/** A half-typed last name needs this many letters before it is completed. */
const MIN_PREFIX = 3;

/** The names a query sets against each other, normalized; null when it is not a matchup. */
export function splitMatchup(raw: string): string[] | null {
  const text = raw.trim().replace(/^compare\s+/iu, '');
  const parts = text.split(VERSUS.test(text) ? VERSUS : OR).map(normalizeText);
  if (parts.length < 2 || parts.length > MOST || parts.includes(''))
    return null;
  return parts;
}

/**
 * Everything a place can be called in a matchup, normalized: its full name ("Portland, OR"), its
 * aliases and codes, and the name without the state or the word "County" ("portland", "cook").
 */
function namesOf(doc: SearchDoc): string[] {
  const bare = normalizeText(doc.title.split(',')[0]);
  return [
    doc.normTitle,
    ...doc.normAliases,
    ...doc.normCodes,
    bare,
    bare.replace(/ county$/, ''),
  ];
}

interface Candidate {
  doc: SearchDoc;
  entity: string;
  /** Named in full, not completed from its first letters */
  exact: boolean;
}

/** The better reading of a name: one spelled out in full, then the more prominent place. */
function better(a: Candidate, b: Candidate | undefined): boolean {
  if (b == null) return true;
  if (a.exact !== b.exact) return a.exact;
  return a.doc.prior > b.doc.prior;
}

/**
 * The comparisons a query asks for, best first. Every name must be a place of the same type, so
 * "Washington vs Michigan" is two states and never a city against a state. The last name may
 * still be half typed ("washington vs mich"). Two readings are offered only when both types have
 * every name in full.
 */
export function findMatchups(
  index: Pick<SearchIndex, 'docs'>,
  raw: string
): Matchup[] {
  const names = splitMatchup(raw);
  if (names == null) return [];
  const last = names.length - 1;
  const completes = VERSUS.test(raw) && names[last].length >= MIN_PREFIX;
  const found = new Map<EntityType, (Candidate | undefined)[]>();
  for (const doc of index.docs.values()) {
    if (doc.kind !== 'place' || doc.type == null || doc.entity == null)
      continue;
    const known = namesOf(doc);
    for (const [k, name] of names.entries()) {
      const exact = known.includes(name);
      const starts =
        completes && k === last && known.some((n) => n.startsWith(name));
      if (!exact && !starts) continue;
      let row = found.get(doc.type);
      if (row == null) {
        row = [];
        found.set(doc.type, row);
      }
      const candidate = { doc, entity: doc.entity, exact };
      if (better(candidate, row[k])) row[k] = candidate;
    }
  }

  const matchups: { matchup: Matchup; exact: boolean; prior: number }[] = [];
  for (const [type, row] of found) {
    const picks = names.map((_, k) => row[k]).filter((c) => c != null);
    if (picks.length < names.length) continue;
    if (new Set(picks.map((c) => c.entity)).size < picks.length) continue;
    const places = picks.map((c) => ({ id: c.entity, name: c.doc.title }));
    matchups.push({
      matchup: { type, places, title: places.map((p) => p.name).join(' vs ') },
      exact: picks.every((c) => c.exact),
      prior: picks.reduce((sum, c) => sum + c.doc.prior, 0),
    });
  }
  matchups.sort((a, b) =>
    a.exact !== b.exact ? Number(b.exact) - Number(a.exact) : b.prior - a.prior
  );
  return matchups
    .filter((m, i) => i === 0 || m.exact)
    .slice(0, OFFERED)
    .map((m) => m.matchup);
}
