import type { TableSort } from './integration-helpers';

/** Column descriptor for Integrations sticky sortable tables. */
export interface SortableColumn<K extends string = string> {
    key: K;
    label: string;
    unit?: string;
    align?: 'right';
}

/**
 * Sticky table header with clickable sort buttons matching `Projects > Database`.
 * Renders `aria-sort` on each `<th>`, keeps `(ms)` lowercase inside uppercase labels, and shows `▲`/`▼` on the active column.
 */
export function SortableTableHead<K extends string>({
    columns,
    sort,
    onSort,
    sortAttr,
}: {
    columns: readonly SortableColumn<K>[];
    sort: TableSort<K> | null;
    onSort: (column: K) => void;
    sortAttr?: string;
}) {
    return (
        <thead className="sticky top-0 z-10 bg-base-200">
            <tr className="text-xs text-base-content/60">
                {columns.map((column) => {
                    const sorted = sort?.column === column.key;
                    const dir = sort?.dir ?? 'asc';
                    const ariaSort = sorted ? (dir === 'desc' ? 'descending' : 'ascending') : 'none';
                    const buttonProps = sortAttr === undefined ? {} : { [sortAttr]: column.key };
                    return (
                        <th
                            key={column.key}
                            scope="col"
                            aria-sort={ariaSort}
                            className={column.align === 'right' ? 'whitespace-nowrap text-right' : 'whitespace-nowrap'}
                        >
                            <button
                                type="button"
                                onClick={() => onSort(column.key)}
                                {...buttonProps}
                                className={`flex items-center gap-1 font-mono text-xs font-semibold uppercase tracking-wide cursor-pointer${
                                    column.align === 'right' ? ' ml-auto justify-end' : ''
                                }`}
                            >
                                <span>
                                    {column.label}
                                    {column.unit === undefined ? null : (
                                        <span className="normal-case">{column.unit}</span>
                                    )}
                                </span>
                                {sorted && <span aria-hidden="true">{dir === 'desc' ? '▼' : '▲'}</span>}
                            </button>
                        </th>
                    );
                })}
            </tr>
        </thead>
    );
}
