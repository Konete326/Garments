import { useCallback, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE_OPTIONS = [5, 10, 15, 20] as const;

export function usePagination<T>(items: readonly T[], initialPageSize = 5) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);

  const setPageSize = useCallback((size: number) => {
    setPageSizeState(size);
    setPage(1);
  }, []);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);

  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(safePage * pageSize, totalItems);

  return {
    page: safePage,
    setPage,
    totalPages,
    totalItems,
    pageSize,
    setPageSize,
    pageSizeOptions: PAGE_SIZE_OPTIONS,
    pageItems,
    startIndex,
    endIndex,
  };
}

export interface DataPaginationProps {
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (size: number) => void;
}

export function DataPagination({
  page,
  totalPages,
  totalItems,
  startIndex,
  endIndex,
  onPageChange,
  pageSize,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  onPageSizeChange,
}: DataPaginationProps) {
  if (totalItems === 0) return null;

  const pages: Array<number | 'ellipsis'> = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (page > 3) pages.push('ellipsis');
    const from = Math.max(2, page - 1);
    const to = Math.min(totalPages - 1, page + 1);
    for (let i = from; i <= to; i++) pages.push(i);
    if (page < totalPages - 2) pages.push('ellipsis');
    pages.push(totalPages);
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs"
      style={{ color: 'var(--corbel-muted-fg)' }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="tabular-nums">
          Showing <strong style={{ color: 'var(--corbel-fg)' }}>{startIndex}</strong>–
          <strong style={{ color: 'var(--corbel-fg)' }}>{endIndex}</strong> of{' '}
          <strong style={{ color: 'var(--corbel-fg)' }}>{totalItems}</strong>
        </span>

        {onPageSizeChange && (
          <div className="inline-flex items-center gap-1.5" role="group" aria-label="Rows per page">
            <span className="hidden sm:inline">Rows</span>
            <div className="inline-flex items-center gap-1">
              {pageSizeOptions.map((opt) => {
                const active = (pageSize ?? pageSizeOptions[0]) === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPageSizeChange(opt)}
                    className="flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-medium tabular-nums"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--corbel-primary)',
                            color: 'var(--corbel-primary-fg)',
                            borderColor: 'transparent',
                          }
                        : {
                            backgroundColor: 'var(--corbel-card)',
                            color: 'var(--corbel-fg)',
                            borderColor: 'var(--corbel-border)',
                          }
                    }
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <nav aria-label="Pagination" className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
            aria-label="Previous page"
            className="flex h-8 w-8 items-center justify-center rounded-lg border disabled:opacity-40"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card)',
              color: 'var(--corbel-fg)',
            }}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          {pages.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span key={`e-${idx}`} className="px-1.5 tabular-nums">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                onClick={() => onPageChange(entry)}
                aria-current={entry === page ? 'page' : undefined}
                className="flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 font-medium tabular-nums"
                style={
                  entry === page
                    ? {
                        backgroundColor: 'var(--corbel-primary)',
                        color: 'var(--corbel-primary-fg)',
                        borderColor: 'transparent',
                      }
                    : {
                        backgroundColor: 'var(--corbel-card)',
                        color: 'var(--corbel-fg)',
                        borderColor: 'var(--corbel-border)',
                      }
                }
              >
                {entry}
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            aria-label="Next page"
            className="flex h-8 w-8 items-center justify-center rounded-lg border disabled:opacity-40"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card)',
              color: 'var(--corbel-fg)',
            }}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </nav>
      )}
    </div>
  );
}
