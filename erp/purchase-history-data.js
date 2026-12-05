// Filters shared by the archive page and the caller-scoped chat tool.
export const historyTable = 'erp_purchase_history';
export const historyListFields = 'id,report_year,buyer,po,doc_date,source_date,vendor,job,net';
export function filterHistory(query, filters) {
  if (filters.year) query = query.eq('report_year', Number(filters.year));
  if (filters.buyer) query = query.eq('buyer', filters.buyer);
  for (const key of ['po','vendor','item_names','job']) {
    const term = filters[key]?.trim();
    if (term) query = query.ilike(key, '%' + term.replace(/[\\%_]/g, '\\$&') + '%');
  }
  return query;
}
