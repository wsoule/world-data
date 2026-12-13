import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { ExternalPage } from '../scripts/lib/external';
import {
  annualValues,
  chainedBaseYear,
  fredApiKey,
  fredPages,
  parseFredCsv,
  percentChange,
} from '../scripts/sources/fred';
import { BLS, FRED } from '../src/data/external';

const obs = (pairs: [string, string][]) =>
  pairs.map(([date, value]) => ({ date, value }));

describe('annualValues', () => {
  test('averages complete quarterly years and drops a year in progress', () => {
    const v = annualValues(
      obs([
        ['2024-01-01', '100'],
        ['2024-04-01', '102'],
        ['2024-07-01', '104'],
        ['2024-10-01', '106'],
        ['2025-01-01', '110'],
        ['2025-04-01', '112'],
      ]),
      4,
      'mean'
    );
    expect([...v]).toEqual([[2024, 103]]);
  });

  test('sums monthly counts and drops a year with a missing month', () => {
    const months = (year: number, value: string) =>
      Array.from({ length: 12 }, (_, i): [string, string] => [
        `${year}-${String(i + 1).padStart(2, '0')}-01`,
        value,
      ]);
    const gap = months(2023, '5');
    gap[6] = ['2023-07-01', '.'];
    const v = annualValues(obs([...months(2024, '10'), ...gap]), 12, 'sum');
    expect([...v]).toEqual([[2024, 120]]);
  });
});

describe('percentChange', () => {
  test('changes over one and five years, only where the base year is known', () => {
    const v = new Map([
      [2019, 100],
      [2020, 110],
      [2024, 150],
    ]);
    expect([...percentChange(v, 1)]).toEqual([[2020, 10]]);
    expect([...percentChange(v, 5)]).toEqual([[2024, 50]]);
  });
});

describe('chainedBaseYear', () => {
  test('reads the base year from the series units', () => {
    expect(chainedBaseYear('Millions of Chained 2017 Dollars')).toBe(2017);
    expect(chainedBaseYear('Index 1980:Q1=100')).toBeNull();
    expect(chainedBaseYear(null)).toBeNull();
  });
});

describe('fredApiKey', () => {
  test('accepts only a 32-character key', () => {
    const saved = process.env.FRED_API_KEY;
    process.env.FRED_API_KEY = ' abcdef0123456789abcdef0123456789 ';
    expect(fredApiKey()).toBe('abcdef0123456789abcdef0123456789');
    process.env.FRED_API_KEY = 'short';
    expect(fredApiKey()).toBeNull();
    delete process.env.FRED_API_KEY;
    expect(fredApiKey()).toBeNull();
    if (saved != null) process.env.FRED_API_KEY = saved;
  });
});

/** Writes a small FRED cache into `dir` and builds its pages, keyed by slug. */
async function fixturePages(dir: string): Promise<Map<string, ExternalPage>> {
  const put = (name: string, value: unknown) =>
    writeFile(path.join(dir, name), JSON.stringify(value));
  await mkdir(path.join(dir, 'series'), { recursive: true });
  await mkdir(path.join(dir, 'units'), { recursive: true });
  const annual = (id: string, values: Record<number, number>) =>
    put(`series/${id}.json`, {
      id,
      observations: Object.entries(values).map(([y, v]) => ({
        date: `${y}-01-01`,
        value: String(v),
      })),
    });
  // Utah: population in thousands, real GDP in millions, permits monthly.
  await annual('UTPOP', { 2023: 3400, 2024: 3500 });
  await annual('UTRGSP', { 2023: 238_000, 2024: 245_000 });
  await put('series/UTBPPRIV.json', {
    id: 'UTBPPRIV',
    observations: Array.from({ length: 12 }, (_, i) => ({
      date: `2024-${String(i + 1).padStart(2, '0')}-01`,
      value: '2000',
    })),
  });
  await annual('UTHOWN', { 2024: 71.5 });
  await put('series/ALSTHPI.json', { id: 'ALSTHPI', missing: true });
  await annual('ATNHPIUS49035A', {
    2019: 200,
    2020: 210,
    2023: 280,
    2024: 300,
  });
  await annual('PCPI49035', { 2024: 64_000 });
  // BLS unemployment as FRED republishes it: Utah is state FIPS 49.
  await annual('LAUST490000000000003A', { 2009: 7.3, 2010: 7.8, 2025: 3.2 });
  await annual('LAUCN490350000000003A', { 2023: 2.9, 2024: 3.1, 2025: 3.3 });
  await put('units/ALRGSP.json', { units: 'Millions of Chained 2017 Dollars' });

  const pages = await fredPages(dir, {
    known: (type) =>
      type === 'county'
        ? [
            {
              id: '49035',
              name: 'Salt Lake County, UT',
              flag: 'ut',
              sub: 'Utah',
            },
          ]
        : [],
  });
  return new Map(pages.map((p) => [p.slug, p]));
}

describe('FRED pages from the cache', () => {
  let dir = '';
  let bySlug = new Map<string, ExternalPage>();
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'fred-test-'));
    bySlug = await fixturePages(dir);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  test('publishes only topics that have data, each citing FRED', () => {
    expect([...bySlug.keys()].sort()).toEqual([
      'homeownership-rate-by-state',
      'house-price-growth-by-county',
      'housing-permits-by-state',
      'per-capita-income-by-county',
      'real-gdp-per-capita-by-state',
      'unemployment-rate-by-county-bls',
      'unemployment-rate-by-state-bls',
    ]);
    for (const p of bySlug.values())
      expect(p.sources.map((s) => s.name)).toContain(
        'Federal Reserve Bank of St. Louis, FRED'
      );
  });

  test('permits per 1,000 residents and real GDP per person use the source units', () => {
    const permits = bySlug.get('housing-permits-by-state');
    expect(permits?.rows).toEqual([
      { code: 'UT', state: 'UT', fredPermitsPer1000_2024: 6.86 },
    ]);
    const gdp = bySlug.get('real-gdp-per-capita-by-state');
    const ut = gdp?.rows[0];
    expect(ut?.fredRealGdpPerCapita_2024).toBe(70_000);
    expect(ut?.fredRealGdpGrowth_2024).toBe(2.94);
    expect(
      gdp?.columns.find((c) => c.id === FRED.realGdpPerCapita)?.header
    ).toBe('Real GDP per Person (2017 Dollars)');
  });

  test('county rows carry the FIPS code and name, with one- and five-year price changes', () => {
    const hpi = bySlug.get('house-price-growth-by-county');
    expect(hpi?.rows).toEqual([
      {
        fips: '49035',
        county: 'Salt Lake County',
        code: 'UT',
        fredHpiChange1y_2020: 5,
        fredHpiChange1y_2024: 7.14,
        fredHpiChange5y_2024: 50,
      },
    ]);
    expect(hpi?.columns.every((c) => c.pol === 0)).toBe(true);
  });

  test("unemployment keeps the BLS topics' metric, key and years", () => {
    const state = bySlug.get('unemployment-rate-by-state-bls');
    expect(state?.rows).toEqual([
      {
        code: 'UT',
        state: 'UT',
        blsUnemployment_2010: 7.8,
        blsUnemployment_2025: 3.2,
      },
    ]);
    expect(state?.columns.map((c) => [c.id, c.pol])).toEqual([
      [BLS.unemployment, -1],
      [BLS.unemployment, -1],
    ]);
    expect(
      bySlug.get('unemployment-rate-by-county-bls')?.rows[0]
    ).toMatchObject({ blsUnemployment_2024: 3.1, blsUnemployment_2025: 3.3 });
    expect(
      bySlug.get('unemployment-rate-by-county-bls')?.rows[0]
    ).not.toHaveProperty('blsUnemployment_2023');
  });
});

describe('parseFredCsv', () => {
  test('reads dates and values, keeping blanks as missing', () => {
    expect(
      parseFredCsv(
        'observation_date,CASTHPI\r\n2024-01-01,700.5\r\n2024-04-01,\r\n'
      )
    ).toEqual([
      { date: '2024-01-01', value: '700.5' },
      { date: '2024-04-01', value: '.' },
    ]);
  });

  test('rejects anything that is not the CSV', () => {
    expect(parseFredCsv('<!DOCTYPE html><html>')).toBeNull();
  });
});
