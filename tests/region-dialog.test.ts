// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { openRegionDialog } from '../src/client/visual-artifacts/region-dialog.js';

it('offers only available Shell Regions and reports creation errors without closing', async () => {
  vi.stubGlobal('Option', function(text:string,value:string) { const option=document.createElement('option'); option.textContent=text; option.value=value; return option; });
  const create = vi.fn(() => { throw new Error('The Page changed.'); });
  const result = openRegionDialog(document, [{ id: 'region-used', name: 'Used', used: true }, { id: 'region-main', name: 'Main content', used: false }], false, create);
  const dialog = document.querySelector('uib-dialog[heading="Add Region"]')!;
  expect(dialog.hasAttribute('open')).toBe(true);
  const select = dialog.querySelector<HTMLSelectElement>('[aria-label="Shell Region"]')!;
  expect([...select.options].map(option => option.value)).toEqual(['region-main']);
  [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Add Region')!.click();
  expect(create).toHaveBeenCalledWith('region-main', 'Main content');
  expect(dialog.querySelector('[role="alert"]')!.textContent).toContain('The Page changed.');
  expect(dialog.hasAttribute('open')).toBe(true);
  [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Cancel')!.click();
  await result; expect(document.body.contains(dialog)).toBe(false);
});

it('explains when every Shell Region is already used', async () => {
  const result = openRegionDialog(document, [{ id: 'region-main', name: 'Main', used: true }], false, () => {});
  const dialog = document.querySelector('uib-dialog[heading="Add Region"]')!;
  expect(dialog.querySelector('[role="alert"]')!.textContent).toContain('already on the Page');
  expect([...dialog.querySelectorAll('button')].find(button => button.textContent === 'Add Region')!.disabled).toBe(true);
  [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Cancel')!.click(); await result;
});
