/** Build a bounded Grid query from an already authorized, saved Dataset query.
 * Field IDs must have been resolved by the protected schema operation. */
export interface GridQueryField { fieldId: string; key: string }
export interface GridQueryOptions {
  sort?: { fieldId: string; direction: 'asc' | 'desc' };
  filter?: { fieldId: string; value: string | boolean };
  filters?: Array<{ fieldId: string; value: string | boolean }>;
  search?: { fieldIds: string[]; value: string };
}
export function gridQuery(base: Record<string, unknown>, fields: GridQueryField[], options: GridQueryOptions): Record<string, unknown> {
  if (!base || typeof base.datasetId !== 'string' || !base.datasetId || !Array.isArray(fields)) throw new Error('A protected Dataset query is required.');
  const key = (id: string) => {
    const matches = fields.filter(field => field.fieldId === id);
    if (matches.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(matches[0].key) || ['__proto__', 'prototype', 'constructor'].includes(matches[0].key)) throw new Error('The configured field is unavailable.');
    return matches[0].key;
  };
  const result = structuredClone(base);
  if (options.sort) {
    if (!['asc', 'desc'].includes(options.sort.direction)) throw new Error('Unsupported sort direction.');
    result.orderBy = [{ field: key(options.sort.fieldId), direction: options.sort.direction }];
  }
  const filters = [...(options.filter ? [options.filter] : []), ...(options.filters ?? [])];
  if (filters.length > 16 || new Set(filters.map(filter => filter.fieldId)).size !== filters.length) throw new Error('Invalid Grid filters.');
  for (const item of filters) {
    if ((typeof item.value !== 'string' && typeof item.value !== 'boolean') || typeof item.value === 'string' && item.value.length > 512) throw new Error('Unsupported filter value.');
    const filter = { field: key(item.fieldId), op: 'eq', value: item.value };
    result.where = result.where ? { and: [result.where, filter] } : filter;
  }
  if (options.search && options.search.value !== '') {
    const { fieldIds, value } = options.search;
    if (typeof value !== 'string' || value.length > 128 || !Array.isArray(fieldIds) || !fieldIds.length || fieldIds.length > 8 || new Set(fieldIds).size !== fieldIds.length) throw new Error('Invalid Grid search.');
    const search = { or: fieldIds.map(fieldId => ({ field: key(fieldId), op: 'contains', value })) };
    result.where = result.where ? { and: [result.where, search] } : search;
  }
  return result;
}
