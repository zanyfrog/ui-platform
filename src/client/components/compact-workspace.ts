
import '@ui-base/ui/action-button';
import { registerMtIcon } from '@ui-base/icons';

const shapes = {
  gear:'M9.2 4.5 10 2h4l.8 2.5 2 .9 2.4-.8 2 3.5-1.7 1.8v2.2l1.7 1.8-2 3.5-2.4-.8-2 .9L14 20h-4l-.8-2.5-2-.9-2.4.8-2-3.5 1.7-1.8V9.9L2.8 8.1l2-3.5 2.4.8zM15 11a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  terminal:'m5 7 5 5-5 5m7 0h7',
  'viewport-desktop':'M3 4h18v13H3zM8 21h8m-4-4v4',
  'viewport-tablet':'M5 2h14v20H5zM11 19h2',
  'viewport-mobile':'M8 2h8v20H8zM11 19h2',
  'fit-width':'M3 4v16m18-16v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
  'actual-size':'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5m5-3h6m-3-3v6',
  columns:'M3 5h18v14H3zM9 5v14m6-14v14',
  plus:'M12 5v14M5 12h14',
  minimize:'M5 12h14',
  'expand-branches':'M4 7h7m4 0h5m-2-2v4M4 17h7m4 0h5m-2-2v4',
  'collapse-branches':'M4 7h7m4 0h5M4 17h7m4 0h5',
  restore:'M7 17 17 7M10 7h7v7',
  'arrow-left':'M13 6l-6 6 6 6M7 12h12',
  'arrow-right':'M11 6l6 6-6 6M17 12H5',
  lock:'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z',
  'shape-region':'M3 5h18v14H3zM3 9h18',
  'shape-section':'M4 5h16v14H4zM8 9h8M8 13h8',
  'shape-heading':'M5 5v14M19 5v14M5 12h14',
  'shape-text':'M4 6h16M4 10h16M4 14h16M4 18h10',
  'shape-component':'m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9',
  layers:'M3 9l9-5 9 5-9 5zM3 13l9 5 9-5',
  'chevron-up':'m6 15 6-6 6 6',
  copy:'M8 8h11v12H8zM5 16H4V4h12v1',
  trash:'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  refresh:'M19 9a7 7 0 1 0 .5 5M19 4v5h-5',
  download:'M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3',
  settings:'M4 6h16M4 12h16M4 18h16M8 4v4m7 2v4m-6 2v4',
};
for (const [name,path] of Object.entries(shapes))
  registerMtIcon('workspace-'+name,'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/></svg>');
/** Shared presentation helpers for existing commands. Command authority remains with the bound control. */
export function iconAction(command: HTMLButtonElement, icon: string, label: string): HTMLElement {
  const action = document.createElement('uib-action-button');
  action.className = 'compact-icon-action';
  action.title = label;
  action.setAttribute('label', label);
  action.setAttribute('variant', 'tertiary');
  const image = document.createElement('uib-icon');
  image.setAttribute('name', Object.hasOwn(shapes,icon) ? 'workspace-'+icon : icon);
  image.setAttribute('decorative', '');
  const name = document.createElement('span');
  name.className = 'compact-action-caption';
  name.textContent = label;
  action.append(image, name);
  const sync = () => {
    action.hidden = command.hidden;
    action.toggleAttribute('disabled', command.disabled);
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(command, {attributes:true,attributeFilter:['hidden','disabled']});
  action.addEventListener('uib-action-button-click', event => {
    if (!command.disabled && !command.hidden) command.click();
    else event.preventDefault();
  });
  command.classList.add('projected-command');
  return action;
}

/** Connect local presentation state to the selected pane of an opt-in UIB Splitter. */
export function attachRegionMinimize(splitter: HTMLElement, header: HTMLElement, region: HTMLElement, name: string, side: 'start' | 'end' = 'start') {
  const control = document.createElement('div');
  control.dataset.regionMinimize = '';
  const commands = [
    { command:document.createElement('button'), icon:'minimize', label:'Minimize '+name },
    { command:document.createElement('button'), icon:'restore', label:'Restore '+name },
  ];
  const actions = commands.map(({command,icon,label}) => {
    command.type = 'button';
    command.tabIndex = -1;
    command.setAttribute('aria-hidden','true');
    return iconAction(command,icon,label);
  });
  const sync = (collapsed: boolean) => {
    splitter.toggleAttribute(side+'-collapsed', collapsed);
    header.toggleAttribute('data-minimized', collapsed);
    region.hidden = collapsed;
    actions.forEach((action,index) => {
      action.hidden = index !== Number(collapsed);
      action.setAttribute('aria-expanded', String(!collapsed));
      if (region.id) action.setAttribute('aria-controls', region.id);
    });
  };
  commands.forEach(({command},index) => {
    command.addEventListener('click', () => {
      const collapsed = index===0;
      sync(collapsed);
      actions[Number(collapsed)].shadowRoot?.querySelector<HTMLElement>('button,a')?.focus();
    });
  });
  splitter.dataset.workspaceRegionSplitter = '';
  splitter.addEventListener('uib-restore-region-layout', () => {
    sync(false);
    (splitter as HTMLElement & { resetPaneSize?: () => void }).resetPaneSize?.();
  });
  control.append(...actions);
  sync(splitter.hasAttribute(side+'-collapsed'));
  return control;
}

export function tabPanels(entries: ReadonlyArray<readonly [string, HTMLElement]>): HTMLElement {
  const tabs = document.createElement('uib-tabs');
  tabs.className = 'compact-tabs';
  for (const [name] of entries) {
    const tab = document.createElement('uib-tab');
    tab.textContent = name;
    tabs.append(tab);
  }
  for (const [, content] of entries) {
    const panel = document.createElement('uib-tab-panel');
    panel.append(content);
    tabs.append(panel);
  }
  tabs.setAttribute('selected','0');
  return tabs;
}

export interface DisclosureRow {
  id: string;
  parent?: string;
  label: string;
}

/** A selectable hierarchy using native disclosure semantics. Actions can be placed beside the active row. */
export function disclosureList(host: HTMLElement, select: (id: string) => void) {
  const document = host.ownerDocument;
  const buttons = new Map<string, HTMLButtonElement>();
  const disclosures = new Map<string, HTMLDetailsElement>();
  let topology: Array<Pick<DisclosureRow, 'id' | 'parent'>> = [];
  let previousSelection: string | undefined;

  return (rows: DisclosureRow[], selected: string, actions: HTMLElement) => {
    const rebuilt = rows.length !== topology.length ||
      rows.some(({ id, parent }, index) => id !== topology[index]?.id || parent !== topology[index]?.parent);
    const previous = document.activeElement;
    const restoreFocus = previous && host.contains(previous);
    const previousId = previous?.closest<HTMLButtonElement>('[data-structure-select]')?.dataset.structureSelect;
    const byId = new Map(rows.map(row => [row.id, row]));

    if (rebuilt) {
      const closed = new Set([...disclosures].filter(([, disclosure]) => !disclosure.open).map(([id]) => id));
      const byParent = new Map<string | undefined, DisclosureRow[]>();
      for (const row of rows) {
        const siblings = byParent.get(row.parent) ?? [];
        siblings.push(row);
        byParent.set(row.parent, siblings);
      }
      buttons.clear();
      disclosures.clear();
      function branch(parent?: string): HTMLElement {
        const list = document.createElement('ul');
        for (const { id } of byParent.get(parent) ?? []) {
          const item = document.createElement('li');
          const line = document.createElement('div');
          line.className = 'structure-row';
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.structureSelect = id;
          button.onclick = () => select(id);
          buttons.set(id, button);
          line.append(button);
          item.append(line);
          if (byParent.has(id)) {
            const disclosure = document.createElement('details');
            const summary = document.createElement('summary');
            summary.textContent = 'Children';
            disclosure.open = !closed.has(id);
            disclosure.append(summary, branch(id));
            disclosures.set(id, disclosure);
            item.append(disclosure);
          }
          list.append(item);
        }
        return list;
      }
      host.replaceChildren(branch());
      topology = rows.map(({ id, parent }) => ({ id, parent }));
    }

    // Keep the pointer's target alive while a focused Inspector field commits on blur.
    for (const { id, label } of rows) {
      const button = buttons.get(id);
      if (button) {
        if (button.textContent !== label) button.textContent = label;
        button.title = label;
        button.setAttribute('aria-pressed', String(id === selected));
      }
      const summary = disclosures.get(id)?.firstElementChild;
      summary?.setAttribute('aria-label', 'Expand or collapse ' + label);
      summary?.setAttribute('title', 'Expand or collapse ' + label);
    }

    if (rebuilt || previousSelection !== selected) {
      for (let parent = byId.get(selected)?.parent; parent !== undefined; parent = byId.get(parent)?.parent) {
        const disclosure = disclosures.get(parent);
        if (disclosure) disclosure.open = true;
      }
    }
    previousSelection = selected;
    const selectedButton = buttons.get(selected);
    const line = selectedButton?.parentElement;
    if (line && actions.parentElement !== line) line.append(actions);
    if (!line && host.contains(actions)) actions.remove();

    if (rebuilt && restoreFocus) {
      (previousId === undefined ? selectedButton : buttons.get(previousId) ?? selectedButton)
        ?.focus({ preventScroll: true });
    }
  };
}
