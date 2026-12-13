import { describe, expect, test } from 'bun:test';

import { placesListedOnFewerThan } from '../scripts/lib/entities';
import type { ExternalPage } from '../scripts/lib/external';
import { withoutShadowedFallbacks } from '../scripts/sources';

describe('placesListedOnFewerThan', () => {
  const city = (slug: string) => ({ slug, city: slug, code: 'TX' });
  test('finds the cities only one page lists, counting each page once', () => {
    const pages = [
      { type: 'city' as const, rows: [city('austin'), city('waco')] },
      { type: 'city' as const, rows: [city('austin'), city('austin')] },
      { type: 'state' as const, rows: [{ code: 'TX', state: 'Texas' }] },
    ];
    expect([...placesListedOnFewerThan(pages, 'city', 2)]).toEqual(['waco']);
  });
});

describe('withoutShadowedFallbacks', () => {
  const page = (type: 'state' | 'county', slug: string): ExternalPage => ({
    type,
    slug,
    title: slug,
    cats: [],
    sources: [],
    updated: null,
    rows: [],
    columns: [],
    tables: [],
  });
  const fred = [
    page('state', 'unemployment-rate-by-state-bls'),
    page('county', 'unemployment-rate-by-county-bls'),
    page('state', 'house-price-growth-by-state'),
  ].map((p) => ({ source: 'fred', page: p }));

  test('keeps FRED unemployment when BLS was skipped', () => {
    expect(withoutShadowedFallbacks(fred)).toHaveLength(3);
  });

  test('drops FRED unemployment where BLS built the same topic', () => {
    const bls = {
      source: 'bls',
      page: page('state', 'unemployment-rate-by-state-bls'),
    };
    const kept = withoutShadowedFallbacks([bls, ...fred]);
    expect(kept.map((p) => `${p.type}/${p.slug}`)).toEqual([
      'state/unemployment-rate-by-state-bls',
      'county/unemployment-rate-by-county-bls',
      'state/house-price-growth-by-state',
    ]);
    expect(kept[0]).toBe(bls.page);
  });
});
