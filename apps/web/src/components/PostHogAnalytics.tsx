import { useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';

import { POSTHOG_HOST, POSTHOG_KEY } from '~/site';

let started = false;

/**
 * PostHog product analytics, loaded only when the build sets VITE_POSTHOG_KEY. It starts after
 * hydration (an effect never runs on the server), keeps nothing in the browser (memory
 * persistence, so no cookies or local storage) and records page views, including route changes
 * inside the app, and clicks (without element text). Session recording and surveys stay off. The library is imported
 * on demand, so builds without a key never download it. The embeddable /widget is skipped: its
 * views happen on other people's sites.
 */
export function PostHogAnalytics() {
  const isWidget = useRouterState({
    select: (s) => s.location.pathname === '/widget',
  });
  useEffect(() => {
    if (POSTHOG_KEY == null || isWidget || started) return;
    started = true;
    const key = POSTHOG_KEY;
    void import('posthog-js').then(({ default: posthog }) => {
      posthog.init(key, {
        api_host: POSTHOG_HOST,
        persistence: 'memory',
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        capture_pageleave: true,
        disable_session_recording: true,
        disable_surveys: true,
        advanced_disable_toolbar_metrics: true,
        // Clicks are recorded by element and link, never by visible text, which on the
        // search page can repeat what was typed.
        mask_all_text: true,
        // Heatmaps key their data by page address; they are not used.
        enable_heatmaps: false,
        capture_dead_clicks: false,
        before_send: (event) => {
          if (event != null) redactSearch(event.properties);
          return event;
        },
      });
    });
  }, [isWidget]);
  return null;
}

/**
 * Matches a page address with a query or fragment, absolute ("https://…/topics/x?tq=…") or
 * relative ("/search?q=…"), anywhere in a string, including inside the `$elements_chain` that
 * records a clicked link's href. Everything after the path is removed up to a closing quote (the
 * end of an attribute) or the end of the string, so a query holding spaces or semicolons is never
 * cut short; over-removing is the safe side. Group 1 is the address without its query.
 */
const ADDRESS_QUERY =
  /((?:https?:\/\/[^\s"?#/]+)?\/[A-Za-z0-9._~%/-]*)[?#][^"]*/g;

/**
 * Several pages keep what a visitor typed in their address: the search page (/search?q=…), the
 * topic table's place filter (?tq=…) and others. The privacy page promises typed text is never
 * sent, so every string in the event, at any depth (objects and arrays: $current_url, $referrer,
 * $prev_pageview_url, $session_entry_*, $set_once, $elements_chain, link hrefs), loses the query
 * and fragment of every address in it, on every page; page views still say which page it was.
 * The search page's title ("Search: …") is cut back to "Search". A pattern is used rather than
 * URL parsing so relative hrefs and addresses inside longer strings are caught too.
 */
export function redactSearch(props: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(props)) {
    props[key] = redactValue(key, value);
  }
}

function redactValue(key: string, value: unknown): unknown {
  if (typeof value === 'string') {
    if (key === '$title' && value.startsWith('Search:')) return 'Search';
    return value.replace(ADDRESS_QUERY, '$1');
  }
  if (Array.isArray(value)) return value.map((v) => redactValue('', v));
  if (value != null && typeof value === 'object') {
    redactSearch(value as Record<string, unknown>);
  }
  return value;
}
