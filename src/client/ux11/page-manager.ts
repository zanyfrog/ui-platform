import { attachRegionMinimize, iconAction } from '../components/compact-workspace.js';
import { contextActions } from './prototype.js';

export function decoratePageRow(button: HTMLButtonElement) {
  const row = document.createElement('div');
  row.className = 'ux11-row';
  row.append(button, contextActions(button.textContent + ' actions', [
    ['Open Page', () => { button.focus(); button.click(); }],
  ]));
  return row;
}

export function enhancePageManager(workspace: HTMLElement) {
  if (workspace.dataset.ux11Enhanced) return;
  workspace.dataset.ux11Enhanced = 'true';
  const header = workspace.querySelector('header')!;
  const nav = workspace.querySelector('nav')!;
  const main = workspace.querySelector<HTMLElement>('.workspace-main')!;
  const oldLayout = workspace.querySelector<HTMLElement>('.workspace-layout')!;
  const create = header.querySelector<HTMLButtonElement>('[data-create-visual="page"]')!;
  const collapse = header.querySelector<HTMLButtonElement>('[data-collapse]')!;
  nav.classList.add('ux11-page-list');
  nav.id = 'ux11-page-list';
  main.slot = 'end';

  const splitter = document.createElement('uib-splitter');
  for (const [name, value] of Object.entries({
    resizable: '', 'start-size': '250', 'min-start': '180', 'max-start': '420',
    'min-end': '280', 'collapsed-size': '44', 'separator-label': 'Resize Page list',
  })) splitter.setAttribute(name, value);
  const panel = document.createElement('section');
  panel.slot = 'start';
  panel.className = 'ux11-page-list-panel';
  const heading = document.createElement('div');
  heading.className = 'ux11-list-heading';
  panel.append(heading, nav);
  splitter.append(panel, main);
  splitter.className = 'ux11-workspace-splitter';
  oldLayout.replaceWith(splitter);
  collapse.remove();
  const minimize = attachRegionMinimize(splitter, heading, nav, 'Page list');
  const title = document.createElement('h3');
  title.textContent = 'Pages';
  create.title = 'Create Page';
  create.setAttribute('aria-label','Create Page');
  create.textContent = '+';
  heading.prepend(title,create,iconAction(create,'plus','Create Page'));
  heading.append(minimize);

  const keep = new Set<Element>([collapse, header.querySelector('[data-return-link]')!, header.querySelector('[data-cancel-link]')!]);
  const actions = [...header.querySelectorAll<HTMLButtonElement>('button')].filter(button => !keep.has(button));
  const menu = contextActions('Page Manager actions',actions.map(button => [button.textContent!.trim(), () => button.click()]));
  for (const button of actions) button.hidden = true;
  header.hidden = true;
  heading.insertBefore(menu,minimize);

  const status = document.createElement('footer');
  status.className = 'ux11-workspace-status';
  status.setAttribute('aria-label','Workspace status');
  const text = workspace.querySelector<HTMLElement>('[data-status]')!;
  const statusActions = document.createElement('div');
  statusActions.className = 'ux11-status-actions';
  statusActions.append(...header.querySelectorAll<HTMLElement>('[data-return-link],[data-cancel-link]'));
  status.append(text,statusActions);
  workspace.append(status);
  const compatibility = document.createElement('details');
  compatibility.className = 'ux11-compatibility';
  const summary = document.createElement('summary');
  summary.textContent = 'Validation and Preview readiness';
  const legacyPanels = [...workspace.querySelectorAll<HTMLElement>(':scope > section')];
  compatibility.append(summary,...legacyPanels);
  statusActions.append(compatibility);
}

export function enhancePageEditor(editor: HTMLElement) {
  if (editor.dataset.ux11Enhanced || !editor.querySelector('[data-add]')) return;
  editor.dataset.ux11Enhanced = 'true';
  editor.dispatchEvent(new Event('uib-organize-page-editor'));
}
