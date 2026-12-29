import { expect, it } from 'vitest';
import { gridQuery } from '../packages/visual-artifacts/src/dataset-grid-query.js';

it('combines an exact filter with the saved protected query and sorts by resolved field ID', () => {
  const base = { datasetId: 'people', select: ['id', 'familyName', 'active'], where: { field: 'tenant', op: 'eq', value: 'a' }, limit: 50 };
  const fields = [{ fieldId: 'name-id', key: 'familyName' }, { fieldId: 'active-id', key: 'active' }];
  const result = gridQuery(base, fields, { sort: { fieldId: 'name-id', direction: 'desc' }, filter: { fieldId: 'active-id', value: true } });
  expect(result).toEqual({ ...base, where: { and: [base.where, { field: 'active', op: 'eq', value: true }] }, orderBy: [{ field: 'familyName', direction: 'desc' }] });
  expect(base.where).toEqual({ field: 'tenant', op: 'eq', value: 'a' });
});

it('refuses missing, ambiguous and unsafe fields', () => {
  const base = { datasetId: 'people' };
  expect(() => gridQuery(base, [], { sort: { fieldId: 'missing', direction: 'asc' } })).toThrow();
  expect(() => gridQuery(base, [{ fieldId: 'a', key: 'name' }, { fieldId: 'a', key: 'other' }], { filter: { fieldId: 'a', value: false } })).toThrow();
  expect(() => gridQuery(base, [{ fieldId: 'a', key: '__proto__' }], { sort: { fieldId: 'a', direction: 'asc' } })).toThrow();
});

it('combines bounded equality filters without altering saved constraints or ordering', () => {
  const base = { datasetId: 'people', where: { field: 'tenant', op: 'eq', value: 'a' }, orderBy: [{ field: 'name', direction: 'asc' }], limit: 20 };
  const fields = [{ fieldId: 'active', key: 'active' }, { fieldId: 'name', key: 'name' }];
  const result = gridQuery(base, fields, { filters: [{ fieldId: 'active', value: false }, { fieldId: 'name', value: 'Avery' }] });
  expect(result).toEqual({ ...base, where: { and: [{ and: [base.where, { field: 'active', op: 'eq', value: false }] }, { field: 'name', op: 'eq', value: 'Avery' }] } });
  expect(() => gridQuery(base, fields, { filters: [{ fieldId: 'active', value: true }, { fieldId: 'active', value: false }] })).toThrow();
  expect(() => gridQuery(base, fields, { filters: [{ fieldId: 'name', value: 'x'.repeat(513) }] })).toThrow();
});

it('combines bounded partial text search with saved constraints, filters and ordering', () => {
  const base = { datasetId: 'people', where: { field: 'tenant', op: 'eq', value: 'a' }, limit: 20 };
  const fields = [{ fieldId: 'given-id', key: 'givenName' }, { fieldId: 'email-id', key: 'email' }, { fieldId: 'active-id', key: 'active' }];
  expect(gridQuery(base, fields, { sort: { fieldId: 'given-id', direction: 'asc' }, filters: [{ fieldId: 'active-id', value: true }], search: { fieldIds: ['given-id', 'email-id'], value: 'ex' } })).toEqual({ ...base, where: { and: [{ and: [base.where, { field: 'active', op: 'eq', value: true }] }, { or: [{ field: 'givenName', op: 'contains', value: 'ex' }, { field: 'email', op: 'contains', value: 'ex' }] }] }, orderBy: [{ field: 'givenName', direction: 'asc' }] });
  expect(() => gridQuery(base, fields, { search: { fieldIds: ['given-id', 'given-id'], value: 'x' } })).toThrow();
  expect(() => gridQuery(base, fields, { search: { fieldIds: ['email-id'], value: 'x'.repeat(129) } })).toThrow();
  expect(() => gridQuery(base, fields, { search: { fieldIds: ['missing'], value: 'x' } })).toThrow();
  expect(gridQuery(base, fields, { search: { fieldIds: ['email-id'], value: '' } })).toEqual(base);
});
