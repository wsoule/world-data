// FRED (Federal Reserve Economic Data, Federal Reserve Bank of St. Louis): state and county
// series that the ranking pages do not carry, read one series at a time from the FRED API.
//
// States: FHFA all-transactions house price index (yearly and five-year change), Census
// homeownership and rental vacancy rates, new private housing units permitted per 1,000
// residents, and BEA real GDP per person and its yearly growth. Counties: the FHFA county house
// price index and BEA per capita personal income.
//
// With a free key (https://fred.stlouisfed.org/docs/api/api_key.html) in FRED_API_KEY, series come
// from the API; without one, from the same public CSV downloads FRED's graph pages offer, cached
// in the same form. The key is only ever sent to the API: cached files hold the observations
// alone, and log lines never print a request URL. FRED allows 120 requests a
// minute; requests run one at a time with a pause, and each series is cached in its own file, so
// an interrupted fetch picks up where it stopped. Quarterly and monthly series are averaged (or
// summed) into calendar years here, keeping only complete years.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { BLS, FRED } from '../../src/data/external';
import { exists } from '../lib/download';
import {
  type ExternalMetric,
  type ExternalPage,
  type Observation,
  pageFromObservations,
  type SourceContext,
} from '../lib/external';
import type { PageLink } from '../lib/page';
import { FIPS_USPS } from '../lib/states';

const API = 'https://api.stlouisfed.org/fred';
/** Pause between API requests: about 85 a minute, under FRED's limit of 120. */
const PAUSE_MS = 700;
/** First year published; earlier years are read only as the base of a change. */
const FIRST_YEAR = 2000;

/** One FRED series family: the series id for a place, and how its observations make a year. */
interface Family {
  id: (place: string) => string;
  /** Observations in a complete year: 1 annual, 4 quarterly, 12 monthly */
  perYear: 1 | 4 | 12;
  /** How a year's observations combine */
  combine: 'mean' | 'sum';
}

const STATE_FAMILIES = {
  hpi: { id: (st) => `${st}STHPI`, perYear: 4, combine: 'mean' },
  realGdp: { id: (st) => `${st}RGSP`, perYear: 1, combine: 'mean' },
  population: { id: (st) => `${st}POP`, perYear: 1, combine: 'mean' },
  homeownership: { id: (st) => `${st}HOWN`, perYear: 1, combine: 'mean' },
  rentalVacancy: { id: (st) => `${st}RVAC`, perYear: 1, combine: 'mean' },
  permits: { id: (st) => `${st}BPPRIV`, perYear: 12, combine: 'sum' },
  // BLS LAUS annual average, keyed by state FIPS.
  unemployment: {
    id: (st) => `LAUST${USPS_FIPS[st]}0000000000003A`,
    perYear: 1,
    combine: 'mean',
  },
} as const satisfies Record<string, Family>;

const COUNTY_FAMILIES = {
  hpi: { id: (fips) => `ATNHPIUS${fips}A`, perYear: 1, combine: 'mean' },
  income: { id: (fips) => `PCPI${fips}`, perYear: 1, combine: 'mean' },
  unemployment: {
    id: (fips) => `LAUCN${fips}0000000003A`,
    perYear: 1,
    combine: 'mean',
  },
} as const satisfies Record<string, Family>;

/** USPS code → two-digit state FIPS. */
const USPS_FIPS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FIPS_USPS).map(([fips, code]) => [code, fips])
);

/** The real GDP series whose units name the chained-dollar base year. */
const REAL_GDP_UNITS_SERIES = 'ALRGSP';

const FRED_SOURCE: PageLink = {
  url: 'https://fred.stlouisfed.org/',
  name: 'Federal Reserve Bank of St. Louis, FRED',
};
const SOURCES = {
  fhfa: {
    url: 'https://www.fhfa.gov/data/hpi',
    name: 'All-Transactions House Price Index - US Federal Housing Finance Agency',
  },
  hvs: {
    url: 'https://www.census.gov/housing/hvs/',
    name: 'Housing Vacancies and Homeownership - US Census Bureau',
  },
  bps: {
    url: 'https://www.census.gov/construction/bps/',
    name: 'Building Permits Survey - US Census Bureau',
  },
  beaGdp: {
    url: 'https://www.bea.gov/data/gdp/gdp-state',
    name: 'GDP by State - US Bureau of Economic Analysis',
  },
  beaIncome: {
    url: 'https://www.bea.gov/data/income-saving/personal-income-county-metro-and-other-areas',
    name: 'Personal Income by County - US Bureau of Economic Analysis',
  },
} satisfies Record<string, PageLink>;

const HPI_METRICS: ExternalMetric[] = [
  {
    id: FRED.housePriceChange1y,
    key: 'fredHpiChange1y',
    header: 'House Price Change, 1 Year (%)',
    format: 'percAlt',
    pol: 0,
  },
  {
    id: FRED.housePriceChange5y,
    key: 'fredHpiChange5y',
    header: 'House Price Change, 5 Years (%)',
    format: 'percAlt',
    pol: 0,
  },
];
const HOMEOWNERSHIP_METRICS: ExternalMetric[] = [
  {
    id: FRED.homeownership,
    key: 'fredHomeownership',
    header: 'Homeownership Rate (%)',
    format: 'percAlt',
    pol: 1,
  },
  {
    id: FRED.rentalVacancy,
    key: 'fredRentalVacancy',
    header: 'Rental Vacancy Rate (%)',
    format: 'percAlt',
    pol: 0,
  },
];
const PERMIT_METRICS: ExternalMetric[] = [
  {
    id: FRED.permitsPer1000,
    key: 'fredPermitsPer1000',
    header: 'New Housing Units Permitted per 1,000 Residents',
    format: 'floatNumberTenths',
    pol: 0,
  },
];
const gdpMetrics = (base: number | null): ExternalMetric[] => [
  {
    id: FRED.realGdpPerCapita,
    key: 'fredRealGdpPerCapita',
    header:
      base == null
        ? 'Real GDP per Person (Inflation-Adjusted Dollars)'
        : `Real GDP per Person (${base} Dollars)`,
    format: 'moneyWithCurrency',
    pol: 1,
  },
  {
    id: FRED.realGdpGrowth,
    key: 'fredRealGdpGrowth',
    header: 'Real GDP Growth (%)',
    format: 'percAlt',
    pol: 1,
  },
];
/**
 * BLS unemployment rates as FRED republishes them (the LAUS annual averages), under the BLS
 * topics' own slugs, metric id and key, so those pages keep their URLs when bls.ts is skipped (it
 * needs DATA_CONTACT_EMAIL). sources/index.ts drops these when bls.ts built the same topic.
 */
export const UNEMPLOYMENT_FALLBACK = {
  state: 'unemployment-rate-by-state-bls',
  county: 'unemployment-rate-by-county-bls',
} as const;
const UNEMPLOYMENT_METRICS: ExternalMetric[] = [
  {
    id: BLS.unemployment,
    key: 'blsUnemployment',
    header: 'Unemployment Rate (%)',
    format: 'percAlt',
    pol: -1,
  },
];
/** The years bls.ts publishes: states from 2010, counties the two latest workbooks. */
const UNEMPLOYMENT_FROM = { state: 2010, county: 2024 } as const;
const SOURCE_LAUS: PageLink = {
  url: 'https://www.bls.gov/lau/',
  name: 'Local Area Unemployment Statistics - US Bureau of Labor Statistics',
};

const INCOME_METRICS: ExternalMetric[] = [
  {
    id: FRED.perCapitaIncome,
    key: 'fredPerCapitaIncome',
    header: 'Per Capita Personal Income',
    format: 'moneyWithCurrency',
    pol: 1,
  },
];

/** The FRED API key from FRED_API_KEY (32 letters and digits), or null when it is not set. */
export function fredApiKey(): string | null {
  const key = process.env.FRED_API_KEY?.trim();
  return key != null && /^[a-z0-9]{32}$/i.test(key) ? key : null;
}

/** One observation as the API returns it; "." marks a missing value. */
export interface FredObservation {
  date: string;
  value: string;
}

/** A cached series: its observations, or `missing` when FRED has no series by that id. */
interface CachedSeries {
  id: string;
  missing?: true;
  observations?: FredObservation[];
}

const seriesFile = (dir: string, id: string) =>
  path.join(dir, 'series', `${id}.json`);
const unitsFile = (dir: string, id: string) =>
  path.join(dir, 'units', `${id}.json`);

/** Why a request stopped: the key was refused (stop the whole source) or a transient failure. */
class FredKeyError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * GETs one API endpoint as JSON. Resolves null when FRED says the series does not exist; throws
 * FredKeyError when the key is refused. Errors name the endpoint and series, never the URL,
 * which carries the key.
 */
async function apiGet(
  endpoint: string,
  params: Record<string, string>,
  key: string
): Promise<Record<string, unknown> | null> {
  const url = `${API}/${endpoint}?${new URLSearchParams({ ...params, api_key: key, file_type: 'json' })}`;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url);
    } catch (err) {
      if (attempt >= 3) throw err;
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    const body = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (res.ok && body != null) return body;
    const message =
      typeof body?.error_message === 'string'
        ? body.error_message
        : `HTTP ${res.status}`;
    if (res.status === 400 && /series does not exist/i.test(message))
      return null;
    if (/api_key/i.test(message)) throw new FredKeyError(message);
    if (attempt >= 3)
      throw new Error(`${endpoint} ${params.series_id ?? ''}: ${message}`);
    // 429 means over the rate limit: wait out the minute.
    await sleep(res.status === 429 ? 60_000 : 2000 * 2 ** attempt);
  }
}

/** Writes JSON through a temporary file, so an interrupted write never leaves half a file. */
async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, `${JSON.stringify(value)}\n`);
  await rename(`${file}.tmp`, file);
}

/**
 * The published counties (FIPS code and name without its state, "Los Angeles County"), so only
 * places the site has are fetched, and rows carry the name the build's county identity needs.
 */
async function counties(
  countyEntities: string
): Promise<{ fips: string; county: string }[]> {
  try {
    const list = JSON.parse(await readFile(countyEntities, 'utf8')) as {
      id: string;
      name: string;
    }[];
    return list
      .filter((c) => /^\d{5}$/.test(c.id))
      .map((c) => ({ fips: c.id, county: c.name.replace(/, [A-Z]{2}$/, '') }));
  } catch {
    return [];
  }
}

/** Every series id the source reads: each state family for every state, each county family for every county. */
function wantedSeries(counties: readonly string[]): string[] {
  const states = Object.values(FIPS_USPS);
  return [
    ...Object.values(STATE_FAMILIES).flatMap((f) => states.map(f.id)),
    ...Object.values(COUNTY_FAMILIES).flatMap((f) => counties.map(f.id)),
  ];
}

/** How series are read: the API with a key, or the public CSV downloads without one. */
interface FredClient {
  /** A series' observations, or null when FRED has no series by that id */
  observations(id: string): Promise<FredObservation[] | null>;
  /** A series' units text, such as "Millions of Chained 2017 Dollars", or null */
  units(id: string): Promise<string | null>;
}

function apiClient(key: string): FredClient {
  return {
    async observations(id) {
      const body = await apiGet('series/observations', { series_id: id }, key);
      if (body == null) return null;
      return ((body.observations as FredObservation[] | undefined) ?? []).map(
        ({ date, value }) => ({ date, value })
      );
    },
    async units(id) {
      const body = await apiGet('series', { series_id: id }, key);
      const info = (body?.seriess as { units?: string }[] | undefined)?.[0];
      return info?.units ?? null;
    },
  };
}

const PUBLIC = 'https://fred.stlouisfed.org';
const PUBLIC_HEADERS = {
  'User-Agent': 'Rankodex data builder (+https://rankodex.com)',
};

/**
 * Observations from a fredgraph.csv download ("observation_date,<ID>" then one date and value
 * per line). Empty or "." values are kept as "." (missing), as the API reports them. Null when
 * the text is not that CSV.
 */
export function parseFredCsv(text: string): FredObservation[] | null {
  const lines = text.trim().split(/\r?\n/);
  if (!/^observation_date,/i.test(lines[0] ?? '')) return null;
  return lines.slice(1).flatMap((line) => {
    const [date = '', value = ''] = line.split(',').map((x) => x.trim());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    return [{ date, value: value === '' ? '.' : value }];
  });
}

/** GETs a public FRED page; null on 404, retrying transient failures. */
async function publicGet(url: string): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: PUBLIC_HEADERS });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (attempt >= 3) throw err;
      await sleep(2000 * 2 ** attempt);
    }
  }
}

/** The keyless client: fredgraph.csv for observations, the series page for its units. */
const publicClient: FredClient = {
  async observations(id) {
    const text = await publicGet(
      `${PUBLIC}/graph/fredgraph.csv?${new URLSearchParams({ id })}`
    );
    if (text == null) return null;
    const parsed = parseFredCsv(text);
    if (parsed == null) throw new Error('unexpected content (not the CSV)');
    return parsed;
  },
  async units(id) {
    const html = await publicGet(`${PUBLIC}/series/${encodeURIComponent(id)}`);
    return /Chained \d{4} Dollars/i.exec(html ?? '')?.[0] ?? null;
  },
};

export async function fetchFred(
  dir: string,
  countyEntities: string,
  refresh: boolean
): Promise<void> {
  const key = fredApiKey();
  if (key == null)
    console.log(
      'FRED: no FRED_API_KEY, reading the public CSV downloads (a free key from https://fred.stlouisfed.org/docs/api/api_key.html uses the API instead)'
    );
  const client = key == null ? publicClient : apiClient(key);
  const ids = wantedSeries((await counties(countyEntities)).map((c) => c.fips));
  const todo: string[] = [];
  for (const id of ids)
    if (refresh || !(await exists(seriesFile(dir, id)))) todo.push(id);
  console.log(
    `FRED: ${ids.length - todo.length} series cached, ${todo.length} to fetch`
  );
  try {
    const units = unitsFile(dir, REAL_GDP_UNITS_SERIES);
    if (refresh || !(await exists(units))) {
      await writeJson(units, {
        units: await client.units(REAL_GDP_UNITS_SERIES),
      });
      await sleep(PAUSE_MS);
    }
    let done = 0;
    let failed = 0;
    for (const id of todo) {
      try {
        const observations = await client.observations(id);
        const cached: CachedSeries =
          observations == null ? { id, missing: true } : { id, observations };
        await writeJson(seriesFile(dir, id), cached);
      } catch (err) {
        if (err instanceof FredKeyError) throw err;
        // Not cached, so the next fetch tries this series again.
        failed++;
        console.warn(
          `FRED ${id}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      if (++done % 250 === 0) console.log(`FRED: ${done}/${todo.length}`);
      await sleep(PAUSE_MS);
    }
    if (failed > 0)
      console.warn(`FRED: ${failed} series failed; fetch again to retry them`);
  } catch (err) {
    if (err instanceof FredKeyError)
      console.warn(
        `FRED skipped: the API refused FRED_API_KEY (${err.message})`
      );
    else throw err;
  }
}

/**
 * Calendar-year values of one series: observations grouped by the year of their date, combined
 * by mean or sum, and kept only for years with every observation present (`perYear` of them),
 * so a year still in progress or with a gap never stands in for a whole year.
 */
export function annualValues(
  observations: readonly FredObservation[],
  perYear: number,
  combine: 'mean' | 'sum'
): Map<number, number> {
  const byYear = new Map<number, number[]>();
  for (const o of observations) {
    const year = Number(o.date.slice(0, 4));
    const v = o.value === '.' ? Number.NaN : Number(o.value);
    if (!Number.isInteger(year)) continue;
    const list = byYear.get(year) ?? [];
    list.push(v);
    byYear.set(year, list);
  }
  const out = new Map<number, number>();
  for (const [year, list] of byYear) {
    if (list.length !== perYear || list.some((v) => !Number.isFinite(v)))
      continue;
    const sum = list.reduce((a, b) => a + b, 0);
    out.set(year, combine === 'sum' ? sum : sum / perYear);
  }
  return out;
}

/** Percent change of each year over the year `lag` years before it, where both are known. */
export function percentChange(
  values: ReadonlyMap<number, number>,
  lag: number
): Map<number, number> {
  const out = new Map<number, number>();
  for (const [year, v] of values) {
    const base = values.get(year - lag);
    if (base == null || base === 0) continue;
    out.set(year, round((v / base - 1) * 100, 2));
  }
  return out;
}

/** The base year of a "Millions of Chained 2017 Dollars" unit, or null. */
export function chainedBaseYear(
  units: string | null | undefined
): number | null {
  const m = /chained (\d{4}) dollars/i.exec(units ?? '');
  return m == null ? null : Number(m[1]);
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/** A cached series' annual values; empty when it was not fetched or FRED has no such series. */
async function readAnnual(
  dir: string,
  family: Family,
  place: string
): Promise<Map<number, number>> {
  let cached: CachedSeries;
  try {
    cached = JSON.parse(
      await readFile(seriesFile(dir, family.id(place)), 'utf8')
    ) as CachedSeries;
  } catch {
    return new Map();
  }
  return annualValues(
    cached.observations ?? [],
    family.perYear,
    family.combine
  );
}

/** Observations of one metric from yearly values, from FIRST_YEAR on. */
function observe(
  place: string,
  identity: Record<string, unknown>,
  key: string,
  values: ReadonlyMap<number, number>
): Observation[] {
  return [...values]
    .filter(([year]) => year >= FIRST_YEAR)
    .sort(([a], [b]) => a - b)
    .map(([year, value]) => ({ place, identity, key, year, value }));
}

/** House price change over one and five years from a yearly price index. */
function hpiObservations(
  place: string,
  identity: Record<string, unknown>,
  index: ReadonlyMap<number, number>
): Observation[] {
  return [
    ...observe(place, identity, 'fredHpiChange1y', percentChange(index, 1)),
    ...observe(place, identity, 'fredHpiChange5y', percentChange(index, 5)),
  ];
}

export async function fredPages(
  dir: string,
  ctx: SourceContext
): Promise<ExternalPage[]> {
  const s = STATE_FAMILIES;
  const hpi: Observation[] = [];
  const homes: Observation[] = [];
  const permits: Observation[] = [];
  const gdp: Observation[] = [];
  const unemployment: Observation[] = [];
  /** Yearly values from `from` on (the observe() floor is FIRST_YEAR). */
  const since = (values: ReadonlyMap<number, number>, from: number) =>
    new Map([...values].filter(([year]) => year >= from));
  for (const code of Object.values(FIPS_USPS)) {
    const identity = { code, state: code };
    unemployment.push(
      ...observe(
        code,
        identity,
        'blsUnemployment',
        since(
          await readAnnual(dir, s.unemployment, code),
          UNEMPLOYMENT_FROM.state
        )
      )
    );
    hpi.push(
      ...hpiObservations(code, identity, await readAnnual(dir, s.hpi, code))
    );
    homes.push(
      ...observe(
        code,
        identity,
        'fredHomeownership',
        await readAnnual(dir, s.homeownership, code)
      ),
      ...observe(
        code,
        identity,
        'fredRentalVacancy',
        await readAnnual(dir, s.rentalVacancy, code)
      )
    );
    // Population is in thousands, so units per thousand residents is units / population.
    const population = await readAnnual(dir, s.population, code);
    const units = await readAnnual(dir, s.permits, code);
    const perThousand = new Map<number, number>();
    for (const [year, n] of units) {
      const pop = population.get(year);
      if (pop != null && pop > 0) perThousand.set(year, round(n / pop, 2));
    }
    permits.push(...observe(code, identity, 'fredPermitsPer1000', perThousand));
    // Real GDP is in millions of chained dollars and population in thousands.
    const realGdp = await readAnnual(dir, s.realGdp, code);
    const perPerson = new Map<number, number>();
    for (const [year, v] of realGdp) {
      const pop = population.get(year);
      if (pop != null && pop > 0)
        perPerson.set(year, Math.round((v * 1000) / pop));
    }
    gdp.push(
      ...observe(code, identity, 'fredRealGdpPerCapita', perPerson),
      ...observe(code, identity, 'fredRealGdpGrowth', percentChange(realGdp, 1))
    );
  }

  const countyHpi: Observation[] = [];
  const countyIncome: Observation[] = [];
  const countyUnemployment: Observation[] = [];
  // The counties the ranking pages have, named as the build knows them.
  for (const { id: fips, name } of ctx.known('county')) {
    const county = name.replace(/, [A-Z]{2}$/, '');
    const code = FIPS_USPS[fips.slice(0, 2)];
    if (code == null) continue;
    const identity = { fips, county, code };
    countyHpi.push(
      ...hpiObservations(
        fips,
        identity,
        await readAnnual(dir, COUNTY_FAMILIES.hpi, fips)
      )
    );
    countyIncome.push(
      ...observe(
        fips,
        identity,
        'fredPerCapitaIncome',
        await readAnnual(dir, COUNTY_FAMILIES.income, fips)
      )
    );
    countyUnemployment.push(
      ...observe(
        fips,
        identity,
        'blsUnemployment',
        since(
          await readAnnual(dir, COUNTY_FAMILIES.unemployment, fips),
          UNEMPLOYMENT_FROM.county
        )
      )
    );
  }

  let base: number | null = null;
  try {
    const { units } = JSON.parse(
      await readFile(unitsFile(dir, REAL_GDP_UNITS_SERIES), 'utf8')
    ) as { units: string | null };
    base = chainedBaseYear(units);
  } catch {
    // Not fetched: the header falls back to "inflation-adjusted dollars".
  }

  const page = (
    type: 'state' | 'county',
    slug: string,
    title: string,
    source: PageLink,
    metrics: readonly ExternalMetric[],
    obs: Observation[]
  ): ExternalPage[] =>
    obs.length === 0
      ? []
      : [
          pageFromObservations(
            {
              type,
              slug,
              title,
              cats: ['economics'],
              sources: [source, FRED_SOURCE],
              updated: null,
            },
            metrics,
            obs
          ),
        ];
  return [
    ...page(
      'state',
      'house-price-growth-by-state',
      'House Price Growth by State (FHFA)',
      SOURCES.fhfa,
      HPI_METRICS,
      hpi
    ),
    ...page(
      'state',
      'homeownership-rate-by-state',
      'Homeownership Rate by State (Census)',
      SOURCES.hvs,
      HOMEOWNERSHIP_METRICS,
      homes
    ),
    ...page(
      'state',
      'housing-permits-by-state',
      'New Housing Permits by State (Census)',
      SOURCES.bps,
      PERMIT_METRICS,
      permits
    ),
    ...page(
      'state',
      'real-gdp-per-capita-by-state',
      'Real GDP per Capita by State (BEA)',
      SOURCES.beaGdp,
      gdpMetrics(base),
      gdp
    ),
    ...page(
      'county',
      'house-price-growth-by-county',
      'House Price Growth by County (FHFA)',
      SOURCES.fhfa,
      HPI_METRICS,
      countyHpi
    ),
    ...page(
      'county',
      'per-capita-income-by-county',
      'Per Capita Personal Income by County (BEA)',
      SOURCES.beaIncome,
      INCOME_METRICS,
      countyIncome
    ),
    ...page(
      'state',
      UNEMPLOYMENT_FALLBACK.state,
      'Unemployment Rate by State (BLS)',
      SOURCE_LAUS,
      UNEMPLOYMENT_METRICS,
      unemployment
    ),
    ...page(
      'county',
      UNEMPLOYMENT_FALLBACK.county,
      'Unemployment Rate by County (BLS)',
      SOURCE_LAUS,
      UNEMPLOYMENT_METRICS,
      countyUnemployment
    ),
  ];
}
