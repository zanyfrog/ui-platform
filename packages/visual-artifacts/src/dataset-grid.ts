/** Persist stable IDs; use the current authorized schema to obtain runtime keys. */
export interface DatasetGridColumn { fieldId: string; label: string }
export interface DatasetGridSchema { dataset: { id: string }; fields: Array<{ id: string; key: string; type?: string }> }

export function resolveDatasetGridColumns(datasetId: string, columns: DatasetGridColumn[], schema: DatasetGridSchema, authorization?: Record<string, { read?: boolean }>): Array<{ key: string; label: string }> {
  if (!datasetId || schema.dataset.id !== datasetId) throw new Error('The Dataset schema does not match this grid.');
  return columns.map(column => {
    const matches = schema.fields.filter(field => field.id === column.fieldId);
    if (matches.length !== 1) throw new Error('A configured Dataset field is missing or ambiguous.');
    const field = matches[0];
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field.key) || ['__proto__', 'prototype', 'constructor'].includes(field.key) || authorization?.[field.key]?.read === false) throw new Error('A configured Dataset field is unavailable.');
    return { key: field.key, label: column.label };
  });
}
