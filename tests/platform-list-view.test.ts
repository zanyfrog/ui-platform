import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Window } from '../../ui-base/node_modules/happy-dom/lib/index.js';
import { listRows, mountListView, type ListViewState } from '../src/client/components/list-view';

let window: Window;
beforeAll(async () => {
  window = new Window();
  for (const key of ['window', 'document', 'customElements', 'HTMLElement', 'Element', 'Node', 'CustomEvent', 'Event', 'KeyboardEvent', 'MutationObserver', 'CSS']) {
    vi.stubGlobal(key, key === 'window' ? window : Reflect.get(window, key));
  }
  // Happy DOM removes a node on replaceWith(self); browsers preserve it.
  const original = window.Element.prototype.replaceWith;
  vi.spyOn(window.Element.prototype, 'replaceWith').mockImplementation(function (this: Element, ...nodes: Array<Node|string>) {
    if (nodes.length !== 1 || nodes[0] !== this) original.apply(this, nodes);
  });
  await import('@ui-base/ui');
});
afterAll(async () => { await window.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const rows = [{ name: 'Site 10', status: 'disabled' }, { name: 'Site 2', status: 'active' }];
const columns = [
  { id: 'name', label: 'Name', required: true, value: (row: typeof rows[number]) => row.name },
  { id: 'status', label: 'Status', value: (row: typeof rows[number]) => row.status },
];

test('filters summary fields and sorts configured values numerically without changing source ordering', () => {
  const state: ListViewState = { sort: 'name', descending: false, hidden: new Set(), query: '' };
  expect(listRows(rows, columns, state).map(row => row.name)).toEqual(['Site 2', 'Site 10']);
  expect(listRows(rows, columns, { ...state, query: ' ACTIVE ' })).toEqual([rows[1]]);
  expect(listRows(rows, columns, { ...state, descending: true })).toEqual(rows);
  expect(rows[0].name).toBe('Site 10');
});

test('mounted list handles search, keyboard-accessible sorting, column selection and contextual UIB events', async () => {
  const { contextualMenu } = await import('../src/client/components/ui-context-menu');
  const host = document.createElement('div');
  document.body.append(host);
  const run = vi.fn();
  const state: ListViewState = { sort: 'name', descending: false, hidden: new Set(), query: '' };
  mountListView(host, { label:'Applications', rows, columns, state, columnsIcon:document.createElement('span'),
    actions: row => contextualMenu('Actions for ' + row.name, [{ label: 'Open', run: () => run(row.name) }]),
  });
  const search = host.querySelector('input[type=search]') as HTMLInputElement;
  search.value = '10';
  search.dispatchEvent(new Event('input'));
  expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(host.querySelector('tbody tr')?.textContent).toContain('Site 10');
  const sort = host.querySelector('th:nth-child(2) button') as HTMLButtonElement;
  sort.click();
  expect(host.querySelector('th[aria-sort="ascending"]')?.textContent).toContain('Status');
  const toggle = host.querySelector('input[type=checkbox]') as HTMLInputElement;
  toggle.click();
  expect(host.querySelector('th:nth-child(2)')?.textContent).toBe('Actions');
  expect(state.sort).toBe('name');
  const menu = host.querySelector('tbody details')!;
  menu.open = true;
  const menuItem = menu.querySelector('uib-menuitem')!;
  const button = menuItem.shadowRoot!.querySelector('button')!;
  button.click();
  expect(run).toHaveBeenCalledExactlyOnceWith('Site 10');
  expect(menu.open).toBe(false);
  host.remove();
});

test('Platform Shell uses real Regions and composes the configured Applications Page', async () => {
  const { mountApplicationsHeading, mountPlatformLayout } = await import('../src/client/ux11/platform-composition');
  const { toolDisclosure } = await import('../src/client/components/tool-disclosure');
  const nav = document.createElement('nav');
  const workspace = document.createElement('div');
  const inner = document.createElement('pre');
  const tools = toolDisclosure('Developer Tools', 'menu', inner);
  const shell = mountPlatformLayout(nav, tools, workspace);
  const heading = mountApplicationsHeading();
  document.body.append(shell.host);
  workspace.append(heading.host);
  expect(shell.host.shadowRoot?.querySelector('slot[name="tools"]')).toBeTruthy();
  expect(shell.host.querySelector('[slot="tools"]')).toBe(tools);
  expect(tools.open).toBe(false);
  tools.open = true;
  inner.textContent = 'Test status';
  tools.querySelector('button')!.click();
  expect(tools.open).toBe(false);
  expect(tools.textContent).toContain('Test status');
  expect(heading.host.shadowRoot?.querySelector('h1')?.textContent).toBe('Applications');
  heading.destroy();
  shell.destroy();
});

