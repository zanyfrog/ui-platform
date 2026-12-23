import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Window } from '../../ui-base/node_modules/happy-dom/lib/index.js';

let window: Window;
beforeAll(async () => {
  window = new Window({ url: 'http://127.0.0.1:56419/' });
  for (const key of ['window','document','customElements','HTMLElement','Element','Node','CustomEvent','Event','MouseEvent',
    'MutationObserver','CSS','HTMLSlotElement','HTMLAnchorElement','HTMLSelectElement','HTMLInputElement','HTMLTextAreaElement','getComputedStyle']) {
    const value = key === 'window' ? window : Reflect.get(window,key);
    vi.stubGlobal(key, typeof value === 'function' && key === 'getComputedStyle' ? value.bind(window) : value);
  }
  // Happy DOM removes a node on replaceWith(self). Chromium preserves it.
  const originalReplace = window.Element.prototype.replaceWith;
  const replace = vi.spyOn(window.Element.prototype, 'replaceWith');
  replace.mockImplementation(function (this: Element, ...nodes: Array<Node|string>) {
    if (nodes.length !== 1 || nodes[0] !== this) return originalReplace.apply(this, nodes);
  });
  vi.stubGlobal('Option',function (label = '', value = '') {
    const option = document.createElement('option'); option.textContent=label; option.value=value; return option;
  });
  await import('@ui-base/ui');
});
afterAll(async () => { await window.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('mounts the revision-pinned Builder Shell and Pages and retains the Editor across navigation', async () => {
  const { mountUx11Prototype } = await import('../src/client/ux11/prototype');
  const { definition } = await import('virtual:uip-application-composition');
  const builder = definition.shells.find(shell => shell.metadata.artifactId === 'art_ux11_builder_shell')!;
  expect(definition.pages.filter(page => page.metadata.shellId === builder.metadata.artifactId)).toHaveLength(2);
  expect(builder.source).toContain('data-uip-region="workspace"');
  const host = document.createElement('div');
  host.innerHTML = '<header><div class="app-title-row"></div><div class="app-header-actions"><details class="app-actions"></details></div></header>'
    + '<uib-tabs>' + [
      '<form><button data-action="preview">Preview</button><button data-action="export">Export</button><button data-action="delete">Delete</button></form>',
      '<div id="builderTarget"><textarea aria-label="Draft">retained</textarea></div>',
      '<div>Packages</div>', '<div>Presentation</div>', '<div>Preview</div>', '<div>Settings</div>',
    ].map(value => '<uib-tab-panel>'+value+'</uib-tab-panel>').join('') + '</uib-tabs>';
  document.body.append(host);
  const editor = host.querySelector('#builderTarget')!;
  const openPreview = vi.fn();
  const mounted = mountUx11Prototype({name:'Synthetic North',key:'synthetic-north',appId:'test-app',header:host.querySelector('header')!,
    original:host.querySelector('uib-tabs')!,canRemove:false,openPreview,openApplicationNavigation:vi.fn()});
  const shell = host.querySelector('.ux11')!;
  expect(shell.shadowRoot?.innerHTML).toContain('name="workspace"');
  const appActions = shell.querySelector('.app-title-row [aria-label="Application actions"] + uib-menu');
  expect(appActions).toBeTruthy();
  expect(appActions?.textContent).not.toContain('Delete');
  expect(shell.querySelector('.ux11-page-manager')?.shadowRoot?.innerHTML).toContain('name="editor"');
  expect(editor.getAttribute('slot')).toBe('editor');
  const primary = shell.querySelector('uib-tabs')!;
  expect(primary.children.length).toBe(12);
  expect(primary.querySelector('uib-tab-panel uib-tabs')?.children.length).toBe(6);
  mounted.showPages();
  expect(primary.getAttribute('selected')).toBe('1');
  mounted.showPreview();
  expect(openPreview).toHaveBeenCalledOnce();
  mounted.showPages();
  expect(host.querySelector('#builderTarget')).toBe(editor);
  expect(host.querySelector('textarea')?.value).toBe('retained');
  expect(host.querySelector('.ux11')).toBe(shell);
  const roots = [...shell.querySelectorAll('*')].flatMap(node => node.shadowRoot ? [node.shadowRoot] : []);
  expect(roots.some(root => root.innerHTML.includes('Synthetic North'))).toBe(true);
  mounted.destroy();
});

test('uses a UIB Menu for existing actions and configures the installed Splitter width', async () => {
  const { decoratePageRow, enhancePageManager } = await import('../src/client/ux11/page-manager');
  const section = document.createElement('section');
  section.innerHTML = '<header><button data-collapse>Toggle</button><strong data-title></strong>'
    + '<button data-create-visual="page">Create Page</button><button>Refresh</button></header>'
    + '<p data-status role="status">Checking artifact access.</p><div class="workspace-layout"><nav></nav><div class="workspace-main"></div></div>';
  document.body.append(section);
  const originalStatus = section.querySelector('[data-status]');
  enhancePageManager(section);
  expect(section.querySelector('.ux11-list-heading [aria-label="Page Manager actions"]')).not.toBeNull();
  expect(section.querySelector('header')?.hidden).toBe(true);
  expect(section.querySelector('.ux11-workspace-status [data-status]')).toBe(originalStatus);
  const splitter = section.querySelector('uib-splitter')!;
  const divider=splitter.shadowRoot!.querySelector<HTMLElement>('[role=separator]')!;
  expect(divider.getAttribute('aria-valuenow')).toBe('250');
  divider.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowRight'}) as unknown as Event);
  expect(divider.getAttribute('aria-valuenow')).toBe('258');
  expect(section.querySelector('input[type=range]')).toBeNull();
  const minimize=section.querySelector('uib-action-button[title="Minimize Page list"]')!;
  const restore=section.querySelector('uib-action-button[title="Restore Page list"]')!;
  const navigation=section.querySelector('nav')!;
  const editor=section.querySelector('.workspace-main')!;
  minimize.shadowRoot!.querySelector('button')!.click();
  expect(navigation.hidden).toBe(true);
  restore.shadowRoot!.querySelector('button')!.click();
  expect(navigation.hidden).toBe(false);
  expect(section.querySelector('nav')).toBe(navigation);
  expect(section.querySelector('.workspace-main')).toBe(editor);
  expect(splitter.shadowRoot!.querySelector('[role=separator]')!.getAttribute('aria-valuenow')).toBe('258');
  expect(section.querySelector('button[aria-label="Create Page"]')?.textContent).toBe('+');
  const page = document.createElement('button'); page.textContent='Shared Page';
  const click = vi.fn(); page.onclick = click;
  const row = decoratePageRow(page); section.querySelector('nav')!.append(row);
  row.querySelector('uib-menuitem')!.dispatchEvent(new CustomEvent('uib-menuitem-select'));
  expect(click).toHaveBeenCalledOnce();
});

test('organizes the real Page editor, retains the same source control and reports unavailable Shells', async () => {
  const { mountVisualEditor } = await import('../src/client/visual-artifacts/editor');
  const { enhancePageEditor } = await import('../src/client/ux11/page-manager');
  const metadata = {schemaVersion:1,artifactId:'art_demo',kind:'page',displayName:'Welcome',name:'welcome',route:'/',
    routeId:'route_welcome',shellId:'art_unavailable',state:{rows:[],selectedId:''} } as const;
  const source = '<section data-uip-region="main" data-uip-region-name="Main" data-uip-node="main"><h1 data-uip-node="title">Hello</h1></section>';
  const files = {source,css:'',metadata:JSON.stringify(metadata),fixtures:'{}',code:''};
  const bundle = {metadata,locator:'welcome/page.visual.json',files,hash:'saved-one',diagnostics:[]};
  const workspace={pages:[bundle],components:[],shells:[],packages:[]};
  const saved=vi.fn();
  const request = async <T>(_url: string, init?: RequestInit): Promise<T> => {
    if (init?.method==='PUT') {
      const submitted=JSON.parse(String(init.body));
      saved(submitted);
      return {...bundle,files:submitted.files,hash:'saved-two'} as T;
    }
    throw Error('Unexpected read');
  };
  const host=document.createElement('article');
  document.body.append(host);
  const editor=await mountVisualEditor(host,'synthetic-north',{workspace,initial:{kind:'page',locator:bundle.locator},request});
  try {
    await editor.focus(workspace,{});
    const textarea=host.querySelector<HTMLTextAreaElement>('[data-source]')!;
    enhancePageEditor(host);
    expect([...host.querySelectorAll('.page-edit-tabs > uib-tab')].map(n=>n.textContent)).toEqual(['Design','Source','Data','State','Navigation','Problems']);
    expect(host.querySelector('[aria-label="Source workspace"]')?.contains(textarea)).toBe(true);
    expect(host.querySelector('[aria-label="Design workspace"]')?.contains(textarea)).toBe(false);
    expect(host.querySelector('[data-diagnostics]')?.textContent).toContain('Current dependencies');
    expect(host.querySelector('[data-diagnostics]')?.textContent).toContain('assigned Shell is unavailable');
    expect(host.querySelector('[aria-label="Page state"]')?.textContent).toContain('rows');
    const node=host.querySelector<HTMLSelectElement>('[data-nodes]')!;
    expect([...node.options].map(option=>option.value)).toContain('title');
    node.selectedIndex=[...node.options].findIndex(option=>option.value==='title');
    expect(node.value).toBe('title'); node.dispatchEvent(new Event('change'));
    expect(host.querySelector('[aria-label="Contextual Inspector"] h4')?.textContent).toBe('Inspector');
    expect(host.querySelector('[aria-label="Contextual Inspector"]')?.textContent).toContain('Element properties · h1');
    expect(host.querySelector('[aria-label="Page state"]')?.textContent).toContain('rows');
    const picker=host.querySelector<HTMLSelectElement>('[data-insert]')!;
    picker.value='html:h2';
    host.querySelector<HTMLElement>('uib-action-button[title^="Insert into"]')!.shadowRoot!.querySelector('button')!.click();
    expect(textarea.value).toBe(source);
    textarea.value=source.replace('Hello','Modified');
    textarea.dispatchEvent(new Event('input'));
    expect(editor.state().dirty).toBe(true);
    expect(host.querySelector('[data-source]')).toBe(textarea);
    const save=host.querySelector<HTMLElement>('uib-action-button[title="Save Now"]')!;
    expect(save.getAttribute('label')).toBe('Save Now');
    save.dispatchEvent(new CustomEvent('uib-action-button-click',{cancelable:true}));
    await vi.waitFor(()=>expect(saved).toHaveBeenCalledOnce());
    expect(saved.mock.calls[0][0].expectedHash).toBe('saved-one');
    expect(saved.mock.calls[0][0].files.source).toContain('Modified');
    await vi.waitFor(() => expect(editor.state().dirty).toBe(false));
    const { autosaveConfiguration, configureAutosave } = await import('../src/client/artifact-editor/autosave-configuration');
    const previous = autosaveConfiguration();
    configureAutosave({ enabled:true, delayMs:3000 });
    vi.useFakeTimers();
    try {
      textarea.value=source.replace('Hello','Autosaved after deactivation');
      textarea.dispatchEvent(new Event('input'));
      for (const name of ['Structure','Inspector']) {
        const selectedNode = host.querySelector('uib-layout-tree')?.shadowRoot?.querySelector('[aria-selected=true]');
        expect(selectedNode).not.toBeNull();
        const minimize = host.querySelector<HTMLElement>('uib-action-button[title="Minimize '+name+'"]')!;
        const restore = host.querySelector<HTMLElement>('uib-action-button[title="Restore '+name+'"]')!;
        minimize.shadowRoot!.querySelector('button')!.click();
        expect(restore.hidden).toBe(false);
        restore.shadowRoot!.querySelector('button')!.click();
        expect(host.querySelector('uib-layout-tree')?.shadowRoot?.querySelector('[aria-selected=true]')).toBe(selectedNode);
        expect(textarea.value).toContain('Autosaved after deactivation');
        expect(host.querySelector('[data-source]')).toBe(textarea);
      }
      editor.deactivate();
      await vi.advanceTimersByTimeAsync(2999);
      expect(saved).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(saved).toHaveBeenCalledTimes(2);
      expect(saved.mock.calls[1][0].expectedHash).toBe('saved-two');
      expect(saved.mock.calls[1][0].files.source).toContain('Autosaved after deactivation');
    } finally {vi.useRealTimers();configureAutosave(previous);}
  } finally { await editor.dispose(); host.remove(); }
});

test('uses visible UIB commands to insert, edit, reorder, duplicate, remove, undo, redo, save and reopen', async () => {
  const { mountVisualEditor } = await import('../src/client/visual-artifacts/editor');
  const { enhancePageEditor } = await import('../src/client/ux11/page-manager');
  const metadata = {schemaVersion:1,artifactId:'art_plain',kind:'page',displayName:'Structure verification',name:'structure',route:'/structure'} as const;
  const source='<section data-uip-node="first"><h2 data-uip-node="original">First heading</h2></section>\n<section data-uip-node="second"><p data-uip-node="second-text">Second section</p></section>';
  const files={source,css:'',metadata:JSON.stringify(metadata),fixtures:'{}',code:''};
  let bundle={metadata,locator:'structure/page.visual.json',files,hash:'saved-one',diagnostics:[]};
  const workspace=()=>({pages:[bundle],components:[],shells:[],packages:[]});
  const request=async <T>(_url:string,init?:RequestInit):Promise<T>=>{
    if(init?.method==='PUT'){
      const payload=JSON.parse(String(init.body));
      expect(payload.expectedHash).toBe(bundle.hash);
      bundle={...bundle,files:payload.files,hash:'saved-two'};
    }
    return bundle as T;
  };
  const host=document.createElement('article');document.body.append(host);
  const editor=await mountVisualEditor(host,'synthetic-north',{workspace:workspace(),initial:{kind:'page',locator:bundle.locator},request});
  const output=()=>host.querySelector<HTMLTextAreaElement>('[data-source]')!.value;
  const row=(id:string)=>[...host.querySelector('uib-layout-tree')!.shadowRoot!.querySelectorAll<HTMLButtonElement>('[role=treeitem]')].find(button=>button.closest('li')?.dataset.rowId===id)!;
  const click=(action:string)=>{
    const control=[...host.querySelectorAll<HTMLElement>('uib-action-button[title]')].find(button=>button.title===action)!;
    expect(control).toBeDefined();
    expect(control.hasAttribute('data-inapplicable')).toBe(false);
    control.shadowRoot!.querySelector('button')!.click();
  };
  const contextual = (label:string) => {
    const action = [...host.querySelectorAll<HTMLButtonElement>('uib-menu[contextual] [role=menuitem]')]
      .find(button => button.textContent === label)!;
    expect(action.hidden).toBe(false);
    action.click();
  };
  vi.stubGlobal('confirm',()=>true);
  try{
    editor.focus(workspace(),{});enhancePageEditor(host);
    const branch = row('first');
    const toggle = branch.closest('li')!.querySelector<HTMLButtonElement>('button.toggle')!;
    expect(branch.getAttribute('aria-expanded')).toBe('true');
    toggle.click();
    expect(branch.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    row('original').click();
    const picker=host.querySelector<HTMLSelectElement>('[data-insert]')!;
    picker.value='html:h2';
    click('Insert into selected container or Page root');
    expect(output()).toBe(source);
    expect(host.querySelector('[data-status]')?.textContent).toContain('cannot contain a new layout item');
    row('first').click();
    click('Insert into selected container or Page root');
    let inserted=host.querySelector('uib-layout-tree')!.shadowRoot!.querySelector<HTMLButtonElement>('[aria-selected="true"]')!;
    expect(inserted.title).toContain('Heading 2');
    const field=[...host.querySelectorAll('label')].find(label=>label.textContent==='Text content')!.querySelector('input')!;
    field.value='A heading edited through the Inspector';
    field.dispatchEvent(new Event('change'));
    expect(output()).toContain('A heading edited through the Inspector');
    contextual('Move up');
    expect(output().indexOf('A heading edited')).toBeLessThan(output().indexOf('First heading'));
    contextual('Move down');
    expect(output().indexOf('A heading edited')).toBeGreaterThan(output().indexOf('First heading'));
    row('first').click();
    contextual('Duplicate section');
    expect(output().match(/A heading edited/g)).toHaveLength(2);
    contextual('Remove selected element');
    expect(output().match(/A heading edited/g)).toHaveLength(1);
    await vi.waitFor(()=>expect(host.querySelector('uib-action-button[title="Undo"]')!.hasAttribute('disabled')).toBe(false));
    click('Undo');
    expect(output().match(/A heading edited/g)).toHaveLength(2);
    await vi.waitFor(()=>expect(host.querySelector('uib-action-button[title="Redo"]')!.hasAttribute('disabled')).toBe(false));
    click('Redo');
    expect(output().match(/A heading edited/g)).toHaveLength(1);
    await vi.waitFor(()=>expect(host.querySelector('uib-action-button[title="Save Now"]')!.hasAttribute('disabled')).toBe(false));
    click('Save Now');
    await vi.waitFor(()=>expect(bundle.hash).toBe('saved-two'));
    await vi.waitFor(()=>expect(editor.state().dirty).toBe(false));
    click('Reload or discard editor changes');
    await vi.waitFor(()=>expect(host.querySelector('[data-work]')!.hasAttribute('inert')).toBe(false));
    expect(output()).toBe(bundle.files.source);
  } finally {await editor.dispose();host.remove();}
});

test('opens the shared Component definition from its instance row without changing the Page', async () => {
  const { readFile } = await import('node:fs/promises');
  const { mountVisualEditor } = await import('../src/client/visual-artifacts/editor');
  const { enhancePageEditor } = await import('../src/client/ux11/page-manager');
  const dir=new URL('../components/composition-shared-help/',import.meta.url);
  const componentMetadata=JSON.parse(await readFile(new URL('component.visual.json',dir),'utf8'));
  const componentSource=await readFile(new URL('component.html',dir),'utf8');
  const metadata={schemaVersion:1,artifactId:'art_instance_page',kind:'page',name:'instance',displayName:'Instance',route:'/instance'};
  const source='<section data-uip-node="main"><uip-component data-uip-node="help" data-uip-component="'+componentMetadata.componentId+'"></uip-component></section>';
  const files={source,css:'',metadata:JSON.stringify(metadata),fixtures:'{}',code:''};
  const page={metadata,locator:'instance/page.visual.json',files,hash:'saved-instance',diagnostics:[]};
  const definition={metadata:componentMetadata,locator:'composition-shared-help/component.visual.json',
    files:{...files,source:componentSource,metadata:JSON.stringify(componentMetadata)},hash:'saved-definition',diagnostics:[]};
  const workspace={pages:[page],components:[definition],shells:[],packages:[]};
  const open=vi.fn(), request=vi.fn(async()=>{throw Error('Unexpected request');});
  const host=document.createElement('article');document.body.append(host);
  const editor=await mountVisualEditor(host,'synthetic-north',{workspace,initial:{kind:'page',locator:page.locator},request,onDefinition:open});
  try {
    editor.focus(workspace,{});enhancePageEditor(host);
    const row=host.querySelector('uib-layout-tree')!.shadowRoot!.querySelector<HTMLButtonElement>('[data-row-id="help"] [role=treeitem]')!;
    expect(row.title).toBe('Composition Shared Help');
    row.click();
    const dock=row.parentElement!;
    expect(dock.querySelector('slot')?.name).toBe('selected-actions');
    const action=host.querySelector<HTMLButtonElement>('uib-menu[contextual] [title="Open Component definition"]')!;
    expect(action.hidden).toBe(false);
    expect(host.querySelector('.structure-action-note')?.textContent).toContain('no public insertion slots');
    action.click();
    expect(open).toHaveBeenCalledWith(componentMetadata.componentId);
    expect(host.querySelector<HTMLTextAreaElement>('[data-source]')!.value).toBe(source);
    expect(editor.state().dirty).toBe(false);
    expect(request).not.toHaveBeenCalled();
  } finally {await editor.dispose();host.remove();}
});
