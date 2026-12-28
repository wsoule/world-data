import { describe, expect, test } from 'bun:test';

import { findMatchups, splitMatchup } from '../src/features/search/matchups';
import { loadFullIndex } from './search-fixtures';

describe('splitMatchup', () => {
  test('splits on the words people put between places', () => {
    const pair = ['washington', 'michigan'];
    for (const word of ['vs', 'vs.', 'VS', 'v', 'versus', 'or', 'compared to'])
      expect(splitMatchup(`Washington ${word} Michigan`)).toEqual(pair);
    expect(splitMatchup('compare Washington vs Michigan')).toEqual(pair);
    expect(splitMatchup('wa vs or vs id')).toEqual(['wa', 'or', 'id']);
  });

  test('leaves other queries alone', () => {
    for (const q of ['', 'vs', 'washington vs', 'oregon', 'nevada', 'a vs  '])
      expect(splitMatchup(q)).toBeNull();
    expect(splitMatchup('a vs b vs c vs d vs e')).toBeNull();
  });
});

describe('findMatchups', () => {
  const index = loadFullIndex();
  const top = (q: string) => {
    const m = findMatchups(index, q)[0];
    return m == null ? null : `${m.type}: ${m.places.map((p) => p.id).join()}`;
  };

  test('finds the two places, in the order typed', () => {
    expect(findMatchups(index, 'washington vs michigan')[0]).toEqual({
      type: 'state',
      places: [
        { id: 'WA', name: 'Washington' },
        { id: 'MI', name: 'Michigan' },
      ],
      title: 'Washington vs Michigan',
    });
    expect(top('Michigan vs Washington')).toBe('state: MI,WA');
  });

  test('understands codes, nicknames and more than two places', () => {
    expect(top('ca vs tx')).toBe('state: CA,TX');
    expect(top('wa vs or vs id')).toBe('state: WA,OR,ID');
    expect(top('usa vs uk')).toBe('country: USA,GBR');
    expect(top('Bosnia and Herzegovina vs Croatia')).toBe('country: BIH,HRV');
  });

  test('keeps every place to one type', () => {
    expect(top('new york vs florida')).toBe('state: NY,FL');
    expect(top('new york vs los angeles')).toBe(
      'city: new-york/new-york,california/los-angeles'
    );
    expect(top('georgia vs florida')).toBe('state: GA,FL');
    expect(top('georgia vs armenia')).toBe('country: GEO,ARM');
    expect(top('tokyo vs london')).toStartWith('world-city: ');
    expect(top('portland, or vs seattle, wa')).toBe(
      'city: oregon/portland,washington/seattle'
    );
    expect(top('cook county vs los angeles county')).toBe(
      'county: 17031,06037'
    );
  });

  test('completes the last name while it is being typed, and only that one', () => {
    expect(top('washington vs mich')).toBe('state: WA,MI');
    expect(top('washington vs mi')).toBe('state: WA,MI');
    expect(top('wash vs michigan')).toBeNull();
  });

  test('offers a second reading when the names fit two types in full', () => {
    const types = findMatchups(index, 'new york vs washington').map(
      (m) => m.type
    );
    expect(types).toEqual(['state', 'city']);
  });

  test('stays quiet when it is not places against places', () => {
    for (const q of [
      'income vs rent',
      'crime vs poverty',
      'washington vs washington',
      'washington or rain',
      'texas vs income',
      'california',
    ])
      expect(findMatchups(index, q)).toEqual([]);
  });
});
