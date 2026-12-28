import { Link } from '@tanstack/react-router';

import type { StatRow } from './pairData';
import { Card, cx } from '~/components/ui';
import type { EntityType } from '~/data/types';

/**
 * Statistics side by side: label (linked to its topic) over one value column per place, the
 * better value bold in its place's colour. Two places fit a phone; with three or four the table
 * scrolls sideways under its labels. `sourced` adds who published each figure and for when.
 */
export function RowsCard({
  title,
  subtitle,
  rows,
  places,
  type,
  palette,
  sourced = false,
}: {
  title: string;
  subtitle: string;
  rows: readonly StatRow[];
  places: readonly { id: string; name: string }[];
  type: EntityType;
  palette: readonly string[];
  sourced?: boolean;
}) {
  const wide = places.length > 2;
  return (
    <Card title={title} subtitle={subtitle} className="min-w-0">
      <div className="-mx-4 -mb-4 overflow-x-auto">
        <table
          className={cx(
            'w-full table-fixed border-separate border-spacing-0 text-sm',
            wide && 'min-w-[38rem]'
          )}
        >
          <colgroup>
            <col />
            {places.map((p) => (
              <col key={p.id} className="w-[7rem] sm:w-[8.5rem]" />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                scope="col"
                className="border-app bg-surface-2 text-muted border-y px-3 py-2 text-left text-xs font-medium"
              >
                Statistic
              </th>
              {places.map((p, k) => (
                <th
                  key={p.id}
                  scope="col"
                  className="border-app bg-surface-2 text-muted border-y px-1.5 py-2 text-right text-xs font-medium sm:px-3"
                >
                  <span className="inline-flex max-w-full items-center gap-1.5">
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: palette[k] }}
                      aria-hidden
                    />
                    <span className="truncate">{p.name}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th
                  scope="row"
                  className="border-app border-b px-3 py-2 text-left font-normal"
                >
                  {r.topic != null ? (
                    <Link
                      to="/topics/$type/$slug"
                      params={{ type, slug: r.topic }}
                      className="hover:text-accent-600 dark:hover:text-accent-300 block text-sm break-words hover:underline"
                    >
                      {r.label}
                    </Link>
                  ) : (
                    <span className="block text-sm break-words">{r.label}</span>
                  )}
                  {r.context != null ? (
                    <span className="text-muted block truncate text-xs">
                      {r.context}
                    </span>
                  ) : null}
                  {sourced && r.source != null ? (
                    <span className="text-muted block truncate text-[11px] opacity-80">
                      {r.source}
                    </span>
                  ) : null}
                </th>
                {places.map((p, k) => (
                  <td
                    key={p.id}
                    className="border-app border-b px-1.5 py-2 text-right align-top sm:px-3"
                  >
                    <div
                      className={cx(
                        'tabular text-[13px] break-words sm:text-sm',
                        r.winner === k && 'font-semibold'
                      )}
                      style={r.winner === k ? { color: palette[k] } : undefined}
                    >
                      {r.values[k]}
                    </div>
                    <div className="tabular text-muted text-xs">
                      {r.ranks[k]}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
