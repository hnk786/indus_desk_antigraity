import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
}

export function toggleSort<K extends string>(
  prev: SortState<K> | null,
  key: K,
  defaultDir: SortDir = 'desc'
): SortState<K> {
  if (prev && prev.key === key) {
    return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
  }
  return { key, dir: defaultDir };
}

export function compareNullable(
  a: string | number | boolean | null | undefined,
  b: string | number | boolean | null | undefined,
  dir: SortDir
): number {
  const aEmpty = a === null || a === undefined || (typeof a === 'number' && !Number.isFinite(a)) || a === '';
  const bEmpty = b === null || b === undefined || (typeof b === 'number' && !Number.isFinite(b)) || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1; // nulls always sink to bottom
  if (bEmpty) return -1;

  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    cmp = a - b;
  } else if (typeof a === 'boolean' && typeof b === 'boolean') {
    cmp = (a ? 1 : 0) - (b ? 1 : 0);
  } else {
    cmp = String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  }
  return dir === 'asc' ? cmp : -cmp;
}

interface SortableThProps<K extends string> {
  label: string;
  sortKey: K;
  sort: SortState<K> | null;
  onSort: (key: K, defaultDir?: SortDir) => void;
  defaultDir?: SortDir;
  align?: 'left' | 'right' | 'center';
  className?: string;
  title?: string;
}

export function SortableTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  defaultDir = 'desc',
  align = 'left',
  className = '',
  title,
}: SortableThProps<K>) {
  const active = sort?.key === sortKey;
  const Icon = active ? (sort.dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  const justify =
    align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';
  return (
    <th
      className={`px-2 py-2 select-none whitespace-nowrap ${
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
      } ${className}`}
      title={title ?? `Sort by ${label}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey, defaultDir)}
        className={`inline-flex items-center gap-1 uppercase tracking-wide cursor-pointer transition-colors ${justify} ${
          active
            ? 'text-indigo-700 dark:text-indigo-300 font-bold'
            : 'text-nv-ink-muted hover:text-nv-ink'
        }`}
      >
        <span>{label}</span>
        <Icon className={`w-3 h-3 shrink-0 ${active ? 'opacity-100' : 'opacity-45'}`} />
      </button>
    </th>
  );
}
