import { catalogMatches } from './component-catalog.js';
import { traceBuilder, traceEnabled } from '../builder-workspace/performance-trace.js';
import '@ui-base/ui/menu';
import '@ui-base/ui/layout';
import { UibLayoutTree } from '@ui-base/ui-layout/uib-layout-tree';
import { attachRegionMinimize, iconAction, tabPanels, type DisclosureRow } from '../components/compact-workspace.js';

type Area = 'design' | 'source' | 'data' | 'state' | 'navigation' | 'problems';
type Group = 'properties' | 'appearance' | 'typography' | 'layout' | 'spacing' | 'responsive' | 'bindings' | 'events' | 'advanced';

function region(label: string, className = '') {
  const element = document.createElement('section');
  element.className = className;
  element.setAttribute('aria-label', label);
  return element;
}

function heading(label: string, level: 'h3' | 'h4' = 'h3') {
  const element = document.createElement(level);
  element.textContent = label;
  return element;
}

function designSplitter(side: 'start' | 'end', label: string, size: number, min: number, max: number, remaining: number) {
  const splitter = document.createElement('uib-splitter');
  splitter.className = 'page-design-splitter';
  splitter.setAttribute('resizable','');
  splitter.setAttribute('resize-pane',side);
  splitter.setAttribute(side+'-size',String(size));
  splitter.setAttribute('min-'+side,String(min));
  splitter.setAttribute('max-'+side,String(max));
  splitter.setAttribute(side==='start'?'min-end':'min-start',String(remaining));
  splitter.setAttribute('collapsed-size','44');
  splitter.setAttribute('separator-label','Resize '+label);
  return splitter;
}

export function mountPageEditingLayout(editor: HTMLElement, selectNode: (id: string) => void, moveInto: () => void = () => {}, moveTree: (id: string, target: string, position: 'before'|'after'|'inside') => void = () => {}) {
  const find = <T extends HTMLElement>(query: string) => editor.querySelector<T>(query)!;
  const area = (label: string) => region(label,'page-edit-area');
  const areas: Record<Area,HTMLElement> = {
    design:area('Design workspace'),source:area('Source workspace'),data:area('Dataset queries'),
    state:area('Page state'),navigation:area('Page navigation'),problems:area('Page problems'),
  };
  const title = heading('Page editor');
  const status = find('[data-status]');
  const toolbar = region('Page commands','page-edit-toolbar');
  toolbar.append(title);
  const controls = (host: HTMLElement, specs: ReadonlyArray<readonly [string,string,string]>) => {
    for (const [selector,icon,label] of specs) host.append(iconAction(find<HTMLButtonElement>(selector),icon,label));
  };
  controls(toolbar, [
    ['[data-save]','check','Save Now'],['[data-undo]','arrow-left','Undo'],['[data-redo]','arrow-right','Redo'],
    ['[data-preview]','external-link','Open or refresh saved Design Preview'],
    ['[data-protected-preview]','lock','Open protected Preview'],
  ]);
  toolbar.append(find('[data-protected-preview-link]'));

  const structure = region('Structure','page-structure');
  const structureBar = region('Structure commands','page-region-toolbar');
  structureBar.append(heading('Structure','h4'));
  controls(structureBar,[['[data-root]','layers','Select Page root'],['[data-add-region]','plus','Add Region']]);
  const nodes = find<HTMLSelectElement>('[data-nodes]');
  const tree = new UibLayoutTree();
  tree.setAttribute('aria-label','Page elements');
  tree.setAttribute('searchable','');
  let treeDrag = '', treeTarget: HTMLElement | undefined, treeDragBound = false;
  function bindTreePlacement() {
    const root = tree.shadowRoot; if (!root) return;
    for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('li[data-row-id] > .line > .pick'))) {
      const id = button.closest<HTMLElement>('li[data-row-id]')?.dataset.rowId;
      button.draggable = !!id && !id.startsWith('manual:');
    }
    if (treeDragBound) return;
    treeDragBound = true;
    const row = (event: Event) => (event.target as Element | null)?.closest<HTMLElement>('li[data-row-id]');
    const clear = () => { if (treeTarget) { treeTarget.style.boxShadow = ''; treeTarget.style.outline = ''; } treeTarget = undefined; };
    const location = (event: DragEvent, item: HTMLElement) => {
      const line = item.querySelector<HTMLElement>(':scope > .line')!, rect = line.getBoundingClientRect();
      const position = event.clientY < rect.top + rect.height/3 ? 'before' : event.clientY > rect.bottom - rect.height/3 ? 'after' : 'inside';
      return {line,position} as const;
    };
    root.addEventListener('dragstart', event => {
      const e = event as DragEvent, item = row(e), id = item?.dataset.rowId;
      if (!id || id.startsWith('manual:')) { e.preventDefault(); return; }
      treeDrag = id; e.dataTransfer?.setData('application/x-uip-structure',id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    root.addEventListener('dragover', event => {
      const e = event as DragEvent, item = row(e), id = item?.dataset.rowId;
      if (!treeDrag || !item || !id || id === treeDrag || id.startsWith('manual:')) return;
      e.preventDefault(); clear(); const target = location(e,item); treeTarget = target.line;
      if (target.position === 'inside') treeTarget.style.outline = '2px solid #205aa7';
      else treeTarget.style.boxShadow = target.position === 'before' ? 'inset 0 3px #205aa7' : 'inset 0 -3px #205aa7';
    });
    root.addEventListener('drop', event => {
      const e = event as DragEvent, item = row(e), id = item?.dataset.rowId, moving = treeDrag;
      clear(); treeDrag = '';
      if (!moving || !item || !id || id === moving) return;
      e.preventDefault(); moveTree(moving,id,location(e,item).position);
    });
    root.addEventListener('dragend', () => { clear(); treeDrag = ''; });
  }
  let selectionSequence = 0;
  tree.addEventListener('uib-layout-node-selected', event => {
    const id = (event as CustomEvent<{nodeId:string}>).detail.nodeId;
    const started = performance.now();
    const sequence = ++selectionSequence;
    selectNode(id);
    if (traceEnabled()) requestAnimationFrame(() => requestAnimationFrame(() => {
      if (sequence === selectionSequence && tree.isConnected)
        traceBuilder('structure-selection-frame', {duration:performance.now()-started,visibility:document.visibilityState});
    }));
  });
  nodes.hidden = true;
  for (const [label,icon,expanded] of [['Expand all','expand-branches',true],['Collapse all','collapse-branches',false]] as const) {
    const command = document.createElement('button');
    command.type = 'button';
    command.addEventListener('click', () => tree.setAllExpanded(expanded));
    structureBar.append(iconAction(command,icon,label));
  }
  const menu = document.createElement('uib-menu');
  menu.setAttribute('contextual','');
  menu.setAttribute('label','Structure actions');
  const menuCommand = (label: string, execute: () => void) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role','menuitem');
    item.tabIndex = -1;
    item.textContent = label;
    item.title = label;
    item.addEventListener('click', execute);
    menu.append(item);
    return item;
  };
  const actions = {
    up: menuCommand('Move up', () => find<HTMLButtonElement>('[data-move="up"]').click()),
    down: menuCommand('Move down', () => find<HTMLButtonElement>('[data-move="down"]').click()),
    into: menuCommand('Move into container', moveInto),
    duplicate: menuCommand('Duplicate section', () => find<HTMLButtonElement>('[data-duplicate-section]').click()),
    remove: menuCommand('Remove selected element', () => find<HTMLButtonElement>('[data-remove-node]').click()),
  };
  let openDefinition: (() => void) | undefined;
  const definition = menuCommand('Open Component definition', () => openDefinition?.());
  menu.slot = 'selected-actions';
  tree.append(menu);
  const insert = find<HTMLSelectElement>('[data-insert]');
  const insertRow = region('Insert element','page-component-catalog');
  const catalog = document.createElement('details');
  const catalogTitle = document.createElement('summary');
  catalogTitle.textContent = 'Add component';
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search components';
  search.setAttribute('aria-label','Search components');
  const results = document.createElement('div');
  results.className = 'page-catalog-results';
  const addButton = find<HTMLButtonElement>('[data-add]');
  insert.hidden = true;
  addButton.hidden = true;
  const renderCatalog = () => {
    results.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    let count = 0;
    const categories = new Map<string, HTMLOptionElement[]>();
    for (const group of Array.from(insert.querySelectorAll('optgroup'))) {
      for (const option of Array.from(group.querySelectorAll('option'))) {
        if (option.disabled || !catalogMatches(option.textContent ?? '', option.value, query)) continue;
        const name = option.dataset.category || (group.label === 'HTML' ? 'Page elements' : group.label);
        const entries = categories.get(name) ?? [];
        entries.push(option); categories.set(name, entries);
      }
    }
    for (const [name, entries] of categories) {
      const section = document.createElement('section');
      const label = document.createElement('h5');
      label.textContent = name;
      section.append(label);
      for (const option of entries) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = option.textContent;
        button.draggable = true;
        button.addEventListener('dragstart', event => {
          event.dataTransfer?.setData('application/x-uip-catalog', option.value);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
        });
        button.addEventListener('click', () => {
          insert.value = option.value;
          addButton.click();
        });
        section.append(button);
        count++;
      }
      results.append(section);
    }
    if (!count) results.textContent = 'No matching components.';
  };
  catalog.addEventListener('toggle', () => { if (catalog.open) renderCatalog(); });
  search.addEventListener('input', renderCatalog);
  catalog.append(catalogTitle,search,results);
  insertRow.append(catalog,insert,addButton);
  const insertHere = menuCommand('Choose an element to insert here', () => {
    catalog.open = true;
    renderCatalog();
    search.focus();
  });
  const inline = region('Actions for selected element','structure-inline-actions');
  inline.append(insertRow);
  const unavailable = document.createElement('p');
  unavailable.className='structure-action-note';
  const structureBody = document.createElement('div');
  structureBody.className = 'page-panel-scroll';
  structureBody.append(nodes,tree,inline,unavailable);
  structure.append(structureBar,structureBody);

  const inspectorHost = region('Contextual Inspector','page-inspector');
  const inspectorTitle = heading('Page properties','h4');
  inspectorTitle.dataset.inspectedItem = '';
  const inspectorType = document.createElement('span');
  inspectorType.dataset.elementType = '';
  const inspectorSummary = region('Selected element','inspector-selection');
  inspectorSummary.append(inspectorType,inspectorTitle);
  let inspectorNode: string | undefined;
  type RemovalDialog = HTMLElement & { showModal(): void; close(value?: string): void; returnValue: string };
  let removalDialog: RemovalDialog | undefined;
  function confirmRemoval(message: string): Promise<boolean> {
    if (removalDialog) return Promise.resolve(false);
    const dialog = document.createElement('uib-dialog') as RemovalDialog;
    removalDialog = dialog;
    dialog.setAttribute('heading','Remove element');
    dialog.setAttribute('no-backdrop-dismiss','');
    const note = document.createElement('p');
    note.textContent = message;
    const footer = document.createElement('div');
    footer.slot = 'footer';
    footer.className = 'page-region-toolbar';
    for (const [label,value] of [['Cancel','cancel'],['Remove element','remove']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => dialog.close(value));
      footer.append(button);
    }
    dialog.append(note,footer);
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        const choice = dialog.returnValue === 'remove';
        removalDialog = undefined;
        dialog.remove();
        resolve(choice);
      }, { once:true });
      editor.append(dialog);
      dialog.showModal();
      footer.querySelector('button')?.focus();
    });
  }
  const groups: Record<Group,HTMLElement> = {
    properties:region('Properties'),appearance:region('Appearance'),typography:region('Typography'),layout:region('Layout'),spacing:region('Spacing'),responsive:region('Responsive settings'),bindings:region('Bindings'),
    events:region('Events'),advanced:region('Advanced configuration'),
  };
  const inspectorGroups = document.createElement('div');
  inspectorGroups.className = 'inspector-groups';
  const disclosures = Object.entries(groups).map(([key,content])=>{
    const group = document.createElement('uib-accordion');
    group.setAttribute('heading',content.getAttribute('aria-label')!);
    group.append(content);
    inspectorGroups.append(group);
    return { key, content, group };
  });
  const inspectorBar = region('Inspector controls','page-region-toolbar');
  inspectorBar.append(heading('Inspector','h4'));
  const inspectorBody = document.createElement('div');
  inspectorBody.className = 'page-panel-scroll';
  inspectorBody.append(inspectorSummary,inspectorGroups);
  inspectorHost.append(inspectorBar,inspectorBody);

  const content = region('Main editing','page-design-content');
  content.append(heading('Page content','h4'), find('[data-main-content]'));
  const preview = find('[data-preview-host]');
  const help = document.createElement('p');
  help.className = 'page-design-hint';
  help.textContent = 'Select an element in Structure to edit it in the Inspector. Saved Design Preview opens here.';
  content.append(help,preview);
  const structureSplit = designSplitter('start','Structure',230,155,360,500);
  const inspectorSplit = designSplitter('end','Inspector',280,180,400,300);
  structure.slot = 'start';
  inspectorSplit.slot = 'end';
  content.slot = 'start';
  inspectorHost.slot = 'end';
  structureBar.append(attachRegionMinimize(structureSplit,structureBar,structureBody,'Structure'));
  inspectorBar.append(attachRegionMinimize(inspectorSplit,inspectorBar,inspectorBody,'Inspector','end'));
  inspectorSplit.append(content,inspectorHost);
  structureSplit.append(structure,inspectorSplit);
  areas.design.append(structureSplit);

  const file = find<HTMLSelectElement>('[data-file]');
  const source = find('[data-source]');
  const sourceHeader = region('Source controls','page-region-toolbar');
  sourceHeader.append(file);
  controls(sourceHeader,[['[data-reload]','refresh','Reload or discard editor changes'],['[data-recover]','download','Download editor recovery']]);
  const advanced = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Advanced source repair';
  advanced.append(summary,find('[data-repair]'));
  areas.source.append(sourceHeader,source,advanced);
  areas.problems.append(find('[data-diagnostics]'));

  const shellProperty = region('Shell assignment');
  controls(shellProperty,[['[data-change-shell]','layers','Change Page Shell']]);
  const pageAdvanced = region('Page advanced operations');
  for (const query of ['[data-enable-composition]','[data-delete]','[data-place-menu]']) pageAdvanced.append(find(query));
  const authoring: Record<'data'|'state'|'navigation',HTMLElement> = {
    data:region('Page Dataset query configuration'),
    state:region('Page state configuration'),
    navigation:region('Page-local menu configuration'),
  };
  for (const key of ['data','state','navigation'] as const) areas[key].append(authoring[key]);
  const tabs = tabPanels([
    ['Design',areas.design],['Source',areas.source],['Data',areas.data],['State',areas.state],
    ['Navigation',areas.navigation],['Problems',areas.problems],
  ]);
  tabs.classList.add('page-edit-tabs');
  const work = find('[data-work]');
  const original = [...work.children] as HTMLElement[];
  for (const child of original) child.classList.add('page-legacy-control-host');
  const header = editor.querySelector<HTMLElement>('.pane-heading');
  if (header) header.hidden = true;
  const standalone = editor.querySelector<HTMLElement>('.pane-heading + .editor-actions');
  if (standalone) standalone.hidden = true;
  const footer = region('Page status','page-edit-status');
  status.setAttribute('role','status');
  const diagnostics = document.createElement('details');
  diagnostics.className = 'page-status-details';
  const diagnosticLabel = document.createElement('summary');
  diagnosticLabel.textContent = 'Preview status';
  diagnostics.append(diagnosticLabel,find('[data-preview-status]'),find('[data-protected-preview-status]'));
  footer.append(status,diagnostics);
  work.append(toolbar,tabs,footer);
  editor.classList.add('page-editor-organized');

  const fixedPageOperations = region('Page operations');
  fixedPageOperations.hidden = true;
  work.append(fixedPageOperations);
  return {
    addAuthoringCanvas(host: HTMLElement) { content.insertBefore(host,content.querySelector('[data-main-content]')); },
    confirmRemoval,
    cancelRemoval() { removalDialog?.close('cancel'); },
    structure(rows: Array<DisclosureRow & {icon?:string}>, id: string, allowed: {up:boolean;down:boolean;into:boolean;duplicate:boolean;remove:boolean}, definitionAction: (()=>void) | undefined, reason: string) {
      for (const key of Object.keys(actions) as (keyof typeof actions)[]) actions[key].hidden = !allowed[key];
      openDefinition = definitionAction;
      definition.hidden = !definitionAction;
      insertHere.hidden = !!reason;
      menu.hidden = !!reason && !definitionAction && !Object.values(allowed).some(Boolean);
      insertRow.hidden = !!reason;
      unavailable.hidden = !reason;
      unavailable.textContent = reason;
      tree.setCompactProjection([{id:'',parent:null,label:'Page root',icon:'workspace-layers'},...rows.map(row => ({
        ...row,parent:row.parent ?? '',readOnly:row.id.startsWith('manual:'),
      }))],id);
      bindTreePlacement();
    },
    focusStructure(id: string) { tree.focusNode(id); },
    showDesign() { tabs.setAttribute('selected','0'); },
    showSource() { tabs.setAttribute('selected','1'); },
    update(name: string, selection: {label:string;kind:string;nodeId:string}, sourceInspector: HTMLElement, pageConfig: HTMLElement, dependency: string) {
      title.textContent = name;

      const sameTypePrefix = selection.label.startsWith(selection.kind + ' - ') || selection.label.startsWith(selection.kind + ' — ');
      inspectorTitle.textContent = sameTypePrefix ? selection.label.slice(selection.kind.length + 3) : selection.label;
      inspectorTitle.title = selection.label;
      inspectorType.textContent = selection.kind;
      help.hidden = !!dependency;
      fixedPageOperations.append(shellProperty,pageAdvanced);
      for (const host of [...Object.values(groups),...Object.values(authoring)]) host.replaceChildren();
      for (const child of [...sourceInspector.children, ...Array.from(pageConfig.children).filter(n => (n as HTMLElement).dataset.authoringArea)] as HTMLElement[]) {
        const destination = child.dataset.authoringArea as keyof typeof authoring | undefined;
        const group = child.dataset.inspectorGroup as Group | undefined;
        (destination ? authoring[destination] : groups[group ?? 'properties']).append(child);
      }
      if (!selection.nodeId) {
        groups.properties.append(shellProperty);
        groups.advanced.append(pageAdvanced);
      }
      const newSelection = inspectorNode !== selection.nodeId;
      for (const {key,content,group} of disclosures) {
        group.hidden = key !== 'properties' && !content.childElementCount;
        if (newSelection) group.toggleAttribute('open',key === 'properties');
      }
      inspectorNode = selection.nodeId;
      for (const host of [groups.properties,...Object.values(authoring)]) if (!host.childElementCount) {
        const empty = document.createElement('p');
        empty.textContent = 'No applicable controls.';
        host.append(empty);
      }
      for (const button of Array.from(authoring.navigation.querySelectorAll<HTMLButtonElement>('button')))
        button.after(iconAction(button,button.dataset.navigationCreate ? 'plus' : 'settings',button.textContent ?? 'Menu action'));
    },
  };
}
