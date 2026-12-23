import { mountVisualArtifact } from '@ui-platform/visual-artifacts/runtime';
import { definition, platformComponents, packages } from 'virtual:uip-application-composition';
import navigation from './navigation.json';
import './prototype.css';

function text(tag: string, content: string) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

export function contextActions(label: string, actions: ReadonlyArray<readonly [string, () => void]>) {
  const details = document.createElement('details');
  details.className = 'ux11-actions';
  const trigger = text('summary', '⋯');
  trigger.replaceChildren();
  const menuIcon = document.createElement('uib-icon');
  menuIcon.setAttribute('name','menu');
  menuIcon.setAttribute('decorative','');
  trigger.append(menuIcon);
  trigger.setAttribute('aria-label', label);
  trigger.title = label;
  const menu = document.createElement('uib-menu');
  menu.setAttribute('label', label);
  // Use the installed horizontal menu inside a native disclosure. It has
  // no desktop contextual mode or popup positioning contract.
  menu.setAttribute('breakpoint', '240px');
  for (const [name, action] of actions) {
    const item = text('uib-menuitem', name);
    item.addEventListener('uib-menuitem-select', () => {
      details.open = false;
      trigger.focus();
      action();
    });
    menu.append(item);
  }
  details.addEventListener('keydown', event => {
    if (event.key === 'Escape' && details.open) {
      event.stopPropagation();
      details.open = false;
      trigger.focus();
    }
  });
  details.append(trigger, menu);
  return details;
}

function tabs(entries: Array<{label:string; panel?: HTMLElement}>, label = 'Section navigation') {
  const set = document.createElement('uib-tabs');
  set.setAttribute('aria-label',label);
  const labels = entries.map(({label,panel}) => {
    const tab = text('uib-tab',label);
    if (label === 'Application Settings') {
      const gear = document.createElement('uib-icon');
      gear.setAttribute('name', 'workspace-gear');
      gear.setAttribute('decorative', '');
      tab.prepend(gear);
    }
    tab.toggleAttribute('disabled', !panel);
    return tab;
  });
  const panels = entries.map(({panel}) => {
    const tabPanel = document.createElement('uib-tab-panel');
    if (panel) tabPanel.append(panel);
    return tabPanel;
  });
  set.append(...labels,...panels);
  return set;
}

interface HostOptions {
  name: string; key: string; appId: string;
  canPreview?: boolean; canRemove?: boolean; openDesign?: () => void;
  header: HTMLElement; original: HTMLElement; openPreview: () => void; openApplicationNavigation: () => void;
}
const runtime = { components: platformComponents, packages };
const layoutShell = definition.shells.find(artifact => artifact.metadata.artifactId === 'art_ux11_builder_shell')!;
const layoutPage = (name:string) => definition.pages.find(artifact => artifact.metadata.name === name)!;

export function mountUx11Prototype(options: HostOptions) {
  const {original, header} = options;
  const panels = [...original.querySelectorAll<HTMLElement>(':scope > uib-tab-panel')].map(panel => {
    const content = document.createElement('div');
    content.append(...panel.childNodes);
    return content;
  });
  const oldActions = header.querySelector<HTMLElement>('.app-header-actions')!;
  const run = (action: string) => () => panels[0].querySelector<HTMLElement>('[data-action="'+action+'"]')?.click();
  oldActions.querySelector('.app-actions')?.remove();
  const titleRow = header.querySelector('.app-title-row')!;
  const breadcrumb = header.previousElementSibling;
  const goBack = breadcrumb?.matches('.breadcrumb') && breadcrumb.querySelector<HTMLButtonElement>('[data-action="home"]');
  if (goBack) {
    goBack.title = 'Back to Applications';
    titleRow.prepend(goBack);
    breadcrumb?.remove();
  }
  titleRow.append(contextActions('Application actions',[
    ...(options.canPreview === false ? [] : [['Current Preview', () => { primary.setAttribute('selected','5'); options.openPreview(); }] as const]),
    ['Restore default workspace layout', () => {
      editor.querySelectorAll('[data-workspace-region-splitter]').forEach(splitter =>
        splitter.dispatchEvent(new Event('uib-restore-region-layout')));
    }],
    ['Export ZIP', run('export')],
    ...(options.canRemove === false ? [] : [['Delete to OS Trash', run('delete')] as const]),
  ]));
  for (const action of ['preview','export','delete']) panels[0].querySelector<HTMLElement>('[data-action="'+action+'"]')!.hidden = true;

  const summary = document.createElement('div'); 
  summary.append(text('p','Site key · '+options.key),text('p','Application ID · '+options.appId));
  const overview = mountVisualArtifact(layoutPage('overview'),
    {...runtime,context:{applicationName:options.name}});
  const editor = panels[1].querySelector<HTMLElement>('#builderTarget')!;
  editor.slot = 'editor';
  const pageManager = mountVisualArtifact(layoutPage('page-manager'), {...runtime,slots:[editor]});
  pageManager.host.className = 'ux11-page-manager';

  const navPanel = document.createElement('section');
  const openNavigation = text('button','Open existing menu editor');
  openNavigation.onclick = () => { primary.setAttribute('selected','1'); options.openApplicationNavigation(); };
  navPanel.append(openNavigation);
  const summaryRegion = document.createElement('section');
  summaryRegion.append(overview.host,summary);
  const destinations: Record<string,HTMLElement> = {
    summary:summaryRegion, navigation:navPanel, settings:panels[0], pages:pageManager.host,
    packages:panels[2], presentation:panels[3], preview:panels[4],
  };
  const primary = tabs(navigation.map(({label,pages}) => {
    const children = pages.map(([name,target]) => ({ label:name!, panel:target ? destinations[target] : undefined }));
    const panel = children.some(child=>child.panel) ? tabs(children,label+' navigation') : undefined;
    if (label === 'Pages' && panel) panel.className = 'ux11-page-navigation';
    return {label,panel};
  }), 'Primary Builder navigation');
  primary.className = 'ux11-navigation';
  primary.slot = 'workspace';
  primary.addEventListener('uib-tabs-change', event => {
    if (event.target !== primary) return;
    if (primary.getAttribute('selected') === '5') options.openPreview();
    if (primary.getAttribute('selected') === '3') options.openDesign?.();
  });
  header.slot = 'application';
  const shell = mountVisualArtifact(layoutShell,
    {...runtime,slots:[header,primary]});
  shell.host.className = 'ux11';
  original.replaceWith(shell.host);
  return {
    showPages: () => primary.setAttribute('selected','1'),
    showPreview: () => { primary.setAttribute('selected','5'); options.openPreview(); },
    destroy: () => { pageManager.destroy(); overview.destroy(); shell.destroy(); },
  };
}

