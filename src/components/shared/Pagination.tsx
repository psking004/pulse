import { Button } from '@/components/ui/button';

export const PAGE_SIZE = 20;

interface PaginationProps {
  page: number;
  total: number;
  onPageChange: (page: number) => void;
  itemLabel: string;
  pageSize?: number;
}

/**
 * Client-side pagination controls for a filtered list. The parent clamps the
 * current page after filtering; this component only renders the controls.
 */
export function Pagination({ page, total, onPageChange, itemLabel, pageSize = PAGE_SIZE }: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  if (total <= pageSize) return null;

  const start = (current - 1) * pageSize + 1;
  const end = Math.min(total, current * pageSize);

  return (
    <nav
      aria-label={`Pagination for ${itemLabel}`}
      className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm"
    >
      <p className="text-muted-foreground">
        Showing {start}–{end} of {total} {itemLabel}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPageChange(current - 1)}
          disabled={current <= 1}
        >
          Previous
        </Button>
        <span className="text-muted-foreground">
          Page {current} of {pageCount}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPageChange(current + 1)}
          disabled={current >= pageCount}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}
