"use client";

export default function RecordPagination({
  page,
  size,
  total,
  onPage,
  onSize,
}: {
  page: number;
  size: number;
  total?: number;
  onPage: (page: number) => void;
  onSize?: (size: number) => void;
}) {
  const pages = Math.max(1, Math.ceil((total ?? 0) / size));
  const first = Math.max(1, Math.min(page - 2, pages - 4));
  const numbers = Array.from(
    { length: Math.min(5, pages) },
    (_, index) => first + index,
  );
  return (
    <div className="toolbar membership-paging">
      <p role="status">
        {total === undefined
          ? "Updating count…"
          : `${total} matching records · Page ${page} of ${pages}`}
      </p>
      {onSize && (
        <label>
          Per page
          <select
            value={size}
            onChange={(event) => onSize(Number(event.target.value))}
          >
            {[10, 25, 50, 100].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      )}
      <nav className="record-pagination" aria-label="Record pages">
        <ul className="pagination">
          <li className="page-item">
            <button
              type="button"
              className="page-link"
              aria-label="Previous"
              disabled={page <= 1}
              onClick={() => onPage(Math.min(page - 1, pages))}
            >
              <span aria-hidden="true">‹</span>
            </button>
          </li>
          {numbers.map((number) => (
            <li
              className={number === page ? "page-item active" : "page-item"}
              key={number}
            >
              <button
                type="button"
                className="page-link"
                aria-label={`Page ${number}`}
                aria-current={number === page ? "page" : undefined}
                disabled={total === undefined}
                onClick={() => {
                  if (number !== page) onPage(number);
                }}
              >
                {number}
              </button>
            </li>
          ))}
          <li className="page-item">
            <button
              type="button"
              className="page-link"
              aria-label="Next"
              disabled={total === undefined || page >= pages}
              onClick={() => onPage(page + 1)}
            >
              <span aria-hidden="true">›</span>
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
