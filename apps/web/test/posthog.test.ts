import { describe, expect, test } from 'bun:test';

import { redactSearch } from '../src/components/PostHogAnalytics';

describe('redactSearch', () => {
  test('removes typed search text from addresses and the title', () => {
    const props: Record<string, unknown> = {
      $current_url: 'https://rankodex.com/search?q=my+salary',
      $referrer: 'https://rankodex.com/search?q=rent',
      $title: 'Search: my salary',
    };
    redactSearch(props);
    expect(props).toEqual({
      $current_url: 'https://rankodex.com/search',
      $referrer: 'https://rankodex.com/search',
      $title: 'Search',
    });
  });

  test('catches the trailing-slash address and nested properties', () => {
    const props: Record<string, unknown> = {
      $current_url: 'https://rankodex.com/search/?q=rent#x',
      $session_entry_url: 'https://rankodex.com/search?q=rent',
      $prev_pageview_url: 'https://rankodex.com/search/?q=tax',
      $set_once: { $initial_current_url: 'https://rankodex.com/search?q=a' },
    };
    redactSearch(props);
    expect(props).toEqual({
      $current_url: 'https://rankodex.com/search/',
      $session_entry_url: 'https://rankodex.com/search',
      $prev_pageview_url: 'https://rankodex.com/search/',
      $set_once: { $initial_current_url: 'https://rankodex.com/search' },
    });
  });

  test('catches relative hrefs, click chains and arrays', () => {
    const props: Record<string, unknown> = {
      $elements_chain:
        'a.result:attr__href="/search?q=rent"nth-child="1";div:text="x"',
      $elements: [{ attr__href: '/search/?q=tax', tag_name: 'a' }],
      list: ['/search?q=a', 'https://rankodex.com/topics/x?m=1'],
    };
    redactSearch(props);
    expect(props).toEqual({
      $elements_chain:
        'a.result:attr__href="/search"nth-child="1";div:text="x"',
      $elements: [{ attr__href: '/search/', tag_name: 'a' }],
      list: ['/search', 'https://rankodex.com/topics/x'],
    });
  });

  test('removes the whole query even with spaces or semicolons', () => {
    const props: Record<string, unknown> = {
      raw: '/search?q=my salary;rent',
      $elements_chain: 'a:attr__href="/search?q=a;b c"nth-child="1"',
    };
    redactSearch(props);
    expect(props).toEqual({
      raw: '/search',
      $elements_chain: 'a:attr__href="/search"nth-child="1"',
    });
  });

  test('removes queries from every page, not only search', () => {
    const props: Record<string, unknown> = {
      $current_url: 'https://rankodex.com/topics/state/x?tq=my+town&m=1',
      $elements_chain: 'a:attr__href="/places/state?q=tex"nth-child="1"',
      $referrer: '$direct',
      $title: 'Rent by state',
      note: 'what? no address here',
    };
    redactSearch(props);
    expect(props).toEqual({
      $current_url: 'https://rankodex.com/topics/state/x',
      $elements_chain: 'a:attr__href="/places/state"nth-child="1"',
      $referrer: '$direct',
      $title: 'Rent by state',
      note: 'what? no address here',
    });
  });
});
