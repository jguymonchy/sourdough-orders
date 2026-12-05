-- Run with psql -X -qAt -v ON_ERROR_STOP=1 -f legacy-export.sql.
-- One read-only statement takes a consistent snapshot and preserves all columns.
SELECT row_to_json(o)::text
FROM public.orders AS o
ORDER BY o.id;
