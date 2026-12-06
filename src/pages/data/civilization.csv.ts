import type { APIRoute } from 'astro';
import { csvCell } from '../../export/render-text.ts';
import { getCivilization } from '../../lib/data.ts';

export const GET: APIRoute = () => {
  const data = getCivilization();
  const lines = ['country,table,domain,submodel,source_row,field,value_kind,value,source_commit,source_blob,source_path'];
  for (const { path, blob_sha, dataset } of data?.countries ?? []) {
    for (const [name, table] of Object.entries(dataset.tables)) {
      for (const [index, row] of table.rows.entries()) {
        const route = name === 'metrics' && typeof row.id === 'string' ? dataset.metric_routes[row.id] ?? table : table;
        for (const [field, cell] of Object.entries(row)) {
          const kind = cell === null ? 'null' : typeof cell === 'object' ? 'decimal' : typeof cell;
          const text = cell !== null && typeof cell === 'object' ? cell.decimal : cell;
          const identity = [dataset.country_id, name, route.domain, route.submodel, index + 1, field, kind].map(csvCell);
          const location = [data!.source.commit_sha, blob_sha, path].map(csvCell);
          lines.push([...identity, kind === 'decimal' ? text : csvCell(text), ...location].join(','));
        }
      }
    }
  }
  return new Response(`\uFEFF${lines.join('\r\n')}\r\n`, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
};
