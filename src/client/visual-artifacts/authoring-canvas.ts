import { readAppearance, validAppearance, type AppearanceProperty } from './appearance-css.js';
import { readCanvasGeometry, type CanvasBox } from './canvas-frame-geometry.js';
import headingBundle from './canvas-heading-bundle.js?raw';
import { componentSummary } from './component-catalog.js';
import { iconAction } from '../components/compact-workspace.js';
import { canvasGeometry, type CanvasZoom } from './canvas-geometry.js';
import { readNodeSettings, legacyPackageSettingContracts, valueErrors, type ArtifactMetadata, type PackageComponent } from '@ui-platform/visual-artifacts';

export interface AuthoringSnapshot {
  readonly key: string;
  readonly source: string;
  readonly css?: string;
  readonly metadata: string;
  readonly artifactId: string;
  readonly partial: boolean;
  readonly canAddRegion?: boolean;
  readonly components?: ReadonlyArray<PackageComponent>;
  readonly forms?: ReadonlyArray<{ metadata: ArtifactMetadata; source: string }>;
}

const staticTags = new Set([
  'section','main','article','aside','header','footer','nav','div','h1','h2','h3','h4','h5','h6',
  'p','span','strong','em','b','i','u','a','abbr','sub','sup','small','blockquote','pre','code','ol','ul','li','dl','dt','dd','hr','br',
]);
const omittedTags = new Set(['script','style','link','meta','base','template','noscript']);
const lengthProperties = new Set(['width','height','gap','padding','margin']);
const keywordProperties: Record<string, ReadonlySet<string>> = {
  display: new Set(['block','flex','grid','none']),
  flexDirection: new Set(['row','row-reverse','column','column-reverse']),
  alignItems: new Set(['start','center','end','stretch','flex-start','flex-end']),
  justifyContent: new Set(['start','center','end','space-between','space-around','space-evenly']),
};
const safeLength = /^(?:0|[0-9]{1,3}(?:\.[0-9]{1,2})?(?:px|rem|%))$/;
// The Inspector's supported grid presets are admitted explicitly; CSS functions,
// URLs, declarations and selectors from Page metadata never enter the frame.
const safeGridColumns = /^(?:[1-9][0-9]?(?:\.[0-9]{1,2})?fr)(?: [1-9][0-9]?(?:\.[0-9]{1,2})?fr){0,11}$/;
const safeGridColumn = /^(?:auto|span [1-9][0-9]?|[1-9][0-9]? \/ -1)$/;
const policy = (nonce: string) => `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'`;

function layoutRules(metadata: ArtifactMetadata, node: string, marker: number): string[] {
  const rules = Object.hasOwn(metadata.layout ?? {}, node) ? metadata.layout?.[node] : undefined;
  const selectors = { base: '', tablet: '@media(max-width:1023px)', mobile: '@media(max-width:639px)' };
  return Object.entries(selectors).flatMap(([view, query]) => {
    const rule = rules?.[view as keyof typeof selectors];
    if (!rule || typeof rule !== 'object') return [];
    const declarations = Object.entries(rule).flatMap(([name, value]) => {
      if (typeof value !== 'string') return [];
      const parts = value.split(' ');
      const allowed = lengthProperties.has(name)
        ? parts.length <= (name === 'margin' || name === 'padding' ? 4 : 1) && parts.every(part => safeLength.test(part) || (part === 'auto' && ['width','height','margin'].includes(name)))
        : name === 'gridTemplateColumns' ? safeGridColumns.test(value)
        : name === 'gridColumn' ? safeGridColumn.test(value)
        : Object.hasOwn(keywordProperties, name) && keywordProperties[name].has(value);
      return allowed ? [name.replace(/[A-Z]/g, char => '-' + char.toLowerCase()) + ':' + value] : [];
    });
    if (!declarations.length) return [];
    const entry = '[data-canvas-node="' + marker + '"]{' + declarations.join(';') + '}';
    return [query ? query + '{' + entry + '}' : entry];
  });
}

/** Reconstruct admitted markup. Raw source and arbitrary CSS never enter the frame. */
export function projectAuthoringPage(document: Document, snapshot: AuthoringSnapshot) {
  const metadata = JSON.parse(snapshot.metadata) as ArtifactMetadata;
  if (metadata.kind !== 'page' || metadata.artifactId !== snapshot.artifactId || snapshot.source.length > 512 * 1024)
    throw new Error('The working copy cannot be represented.');
  const inert = document.implementation.createHTMLDocument('canvas projection');
  const source = inert.createElement('template');
  source.innerHTML = snapshot.source;
  const result = inert.createElement('div');
  const dynamic = new Set([
    ...(metadata.bindings ?? []), ...(metadata.conditions ?? []),
  ].map(record => record.node));
  const repeatTemplates = new Set((metadata.repeaters ?? []).map(record => record.node));
  const css: string[] = [];
  const references = new Map<string, string>();
  let nodes = 0;
  const placeholder = (label: string) => {
    const output = inert.createElement('span');
    output.className = 'placeholder';
    output.textContent = label;
    return output;
  };
  // Reconstruct only the public, inert visual structure of authorized Form artifacts.
  // No authored scripts, styles, service adapters, values or event handlers enter the frame.
  function projectForm(id: string | null): HTMLElement | undefined {
    const forms = snapshot.forms?.filter(item => item.metadata.kind === 'component' && item.metadata.componentId === id && item.metadata.capabilities?.includes('form') && item.metadata.form) ?? [];
    if (forms.length !== 1 || forms[0].source.length > 256 * 1024) return;
    const { metadata: formMetadata, source: formSource } = forms[0];
    const form = formMetadata.form!;
    if (!Array.isArray(form.fields) || form.fields.length > 100) return;
    const template = inert.createElement('template'); template.innerHTML = formSource;
    const candidates = [...template.content.querySelectorAll('[data-uip-node]')].filter(el => el.getAttribute('data-uip-node') === form.node && el.localName === 'uib-forms-form');
    if (candidates.length !== 1) return;
    const controls = new Set(['uib-forms-textbox','uib-forms-textarea','uib-forms-email','uib-forms-phone','uib-forms-number','uib-forms-select','uib-forms-checkbox','uib-forms-date','uib-forms-password','uib-forms-rich-text','uib-forms-display-field']);
    const fields = new Map(form.fields.map(field => [field.node, field]));
    let count = 0;
    function copy(node: Node, depth: number): Node | undefined {
      if (++count > 1500 || depth > 32) throw new Error('Form exceeds canvas limits.');
      if (node.nodeType === 3) return inert.createTextNode(node.textContent ?? '');
      if (node.nodeType !== 1) return;
      const el = node as Element, tag = el.localName;
      if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || omittedTags.has(tag)) return;
      const field = fields.get(el.getAttribute('data-uip-node') ?? '');
      if (field && field.visible === false) return;
      if (controls.has(tag) && field) {
        const out = inert.createElement(tag);
        if (typeof field.label === 'string') out.setAttribute('label', field.label.slice(0, 200));
        if (typeof field.help === 'string') out.setAttribute('help', field.help.slice(0, 500));
        if (field.required && field.type !== 'boolean') out.setAttribute('required', '');
        out.setAttribute('disabled', '');
        return out;
      }
      if (tag !== 'uib-forms-form' && !staticTags.has(tag)) return placeholder('Form content unavailable in this view');
      const out = inert.createElement(tag);
      if (tag === 'uib-forms-form') {
        out.setAttribute('disabled', '');
        const label = el.getAttribute('label'); if (label) out.setAttribute('label', label.slice(0, 200));
      }
      for (const child of el.childNodes) { const projected = copy(child, depth + 1); if (projected) out.append(projected); }
      return out;
    }
    const wrapper = inert.createElement('div');
    for (const child of template.content.childNodes) { const projected = copy(child, 0); if (projected) wrapper.append(projected); }
    return wrapper;
  }
  function project(input: Node, depth: number): Node | undefined {
    if (++nodes > 6000 || depth > 64) throw new Error('The working copy exceeds the canvas limits.');
    if (input.nodeType === 3) return inert.createTextNode(input.textContent ?? '');
    if (input.nodeType !== 1) return;
    const element = input as Element;
    const tag = element.localName;
    if (omittedTags.has(tag)) return;
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return placeholder('Content unavailable');
    const dynamicNode = element.getAttribute('data-uip-node');
    if (dynamicNode && dynamic.has(dynamicNode)) {
      let ancestor = element.parentElement;
      while (ancestor && !repeatTemplates.has(ancestor.getAttribute('data-uip-node') ?? '')) ancestor = ancestor.parentElement;
      const bindings = (metadata.bindings ?? []).filter(binding => binding.node === dynamicNode);
      const safeTemplate = ancestor && !metadata.conditions?.some(condition => condition.node === dynamicNode) && bindings.length > 0 && bindings.every(binding => binding.target === 'text' || binding.target.startsWith('setting:'));
      // A template is projected once using static settings; no binding or query is executed in the Canvas.
      if (!safeTemplate) return placeholder('Dynamic content unavailable in this view');
    }
    if (tag === 'uip-component' || element.hasAttribute('data-uip-component') || tag.includes('-')) {
      const id = element.getAttribute('data-uip-component');
      const component = snapshot.components?.find(item => item.id === id);
      if (!component) {
        const form = projectForm(id);
        if (!form) return placeholder('Component unavailable in this view');
        const node = element.getAttribute('data-uip-node');
        if (node) { form.dataset.canvasNode = String(nodes); references.set(String(nodes), node); css.push(...layoutRules(metadata, node, nodes)); }
        return form;
      }
      // Fixed executable allowlist: package metadata still owns configuration and the catalog.
      const trusted = new Map([
        ['@ui-base/ui:uib-heading','uib-heading'],
        ['@ui-base/ui:uib-action-button','uib-action-button'],
        ['@ui-base/ui:uib-panel','uib-panel'],
        ['@ui-base/ui:uib-stack','uib-stack'],
        ['@ui-base/ui:uib-grid','uib-grid'],
        ['@ui-base/ui:uib-data-grid','uib-data-grid'],
        ['@ui-base/ui:uib-row','uib-row'],
        ['@ui-base/ui:uib-column','uib-column'],
        ['@ui-base/ui:uib-splitter','uib-splitter'],
        ['@ui-base/ui:uib-accordion','uib-accordion'],
        ['@ui-base/forms:uib-forms-textbox','uib-forms-textbox'],
        ['@ui-base/forms:uib-forms-textarea','uib-forms-textarea'],
        ['@ui-base/forms:uib-forms-email','uib-forms-email'],
        ['@ui-base/forms:uib-forms-phone','uib-forms-phone'],
        ['@ui-base/forms:uib-forms-number','uib-forms-number'],
        ['@ui-base/forms:uib-forms-select','uib-forms-select'],
        ['@ui-base/forms:uib-forms-checkbox','uib-forms-checkbox'],
        ['@ui-base/forms:uib-forms-date','uib-forms-date'],
        ['@ui-base/forms:uib-forms-password','uib-forms-password'],
        ['@ui-base/forms:uib-forms-rich-text','uib-forms-rich-text'],
        ['@ui-base/forms:uib-forms-display-field','uib-forms-display-field'],
        ['@ui-base/forms:uib-forms-form','uib-forms-form'],
        ['@ui-base/forms:uib-forms-field','uib-forms-field'],
        ['@ui-base/forms:uib-forms-input-group','uib-forms-input-group'],
      ]);
      const admitted = id && trusted.get(id) === tag && component.tagName === tag;
      const output = inert.createElement(admitted ? tag : 'span');
      if (admitted) {
        const nodeId = element.getAttribute('data-uip-node');
        if (tag === 'uib-data-grid' && nodeId) {
          const columns = metadata.dataGrids?.find(grid => grid.node === nodeId)?.columns;
          if (Array.isArray(columns)) output.setAttribute('data-canvas-columns', JSON.stringify(columns.slice(0, 100).map((column, index) => ({ key: `column${index}`, label: typeof column.label === 'string' ? column.label.slice(0, 200) : '' }))));
        }
        const contracts = component.definition?.builder.settings ?? legacyPackageSettingContracts(component);
        let values: Record<string,unknown> = {};
        try { if (nodeId) values = readNodeSettings(snapshot.source,nodeId,component.definition,contracts); } catch { /* Leave defaults on invalid source. */ }
        for (const [name,contract] of Object.entries(contracts)) {
          const binding = component.definition?.builder.settings[name]?.binding;
          const attribute = binding?.kind === 'attribute' ? binding.name : !component.definition ? name : undefined;
          if (!attribute || !/^[a-z][a-z0-9-]*$/.test(attribute) || ['href','src','action','action-token','target','rel','style'].includes(attribute) || (tag === 'uib-forms-password' && attribute === 'value')) continue;
          const value = values[name] ?? contract.default;
          if (value === undefined || value === null || valueErrors(value,contract,name).length) continue;
          if (typeof value === 'boolean') { if (value) output.setAttribute(attribute,''); }
          else if (typeof value === 'string' || typeof value === 'number') output.setAttribute(attribute,String(value));
        }
        for (const child of element.childNodes) {
          const projected = project(child,depth+1);
          if (projected) {
            // A slotted wrapper is a direct child of the trusted component.
            // Keep only slots declared by that component's runtime contract.
            if (child.nodeType === 1 && projected.nodeType === 1) {
              const slot = (child as Element).getAttribute('slot');
              const declared = component.definition?.runtime.slots ?? [];
              if (slot && declared.some(entry => entry.name === slot)) (projected as Element).setAttribute('slot',slot);
            }
            output.append(projected);
          }
        }
      } else if (tag === 'uib-card' && component.tagName === 'uib-card') {
        // Card packages may be admitted under an application-owned permanent
        // component ID. Project an inert template and its selectable children;
        // do not execute the Card or evaluate record data in the Canvas.
        output.className = 'canvas-card-template';
        output.setAttribute('aria-label', 'Card template');
        const heading = (metadata.bindings ?? []).find(binding => binding.node === element.getAttribute('data-uip-node') && binding.target === 'setting:heading' && typeof binding.value === 'string' && /^[A-Za-z]\w*\.[A-Za-z]\w*$/.test(binding.value));
        if (heading) {
          const key = (heading.value as string).split('.')[1].replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, character => character.toUpperCase());
          const label = inert.createElement('strong'); label.textContent = `{${key.slice(0, 100)}}`; output.append(label);
        }
        for (const child of element.childNodes) {
          const projected = project(child, depth + 1);
          if (projected) output.append(projected);
        }
      } else {
        output.className = 'placeholder';
        const keys = Object.keys(component.definition?.builder.settings ?? component.presentation?.settings ?? {});
        output.textContent = componentSummary(component.name ?? component.tagName, keys, name => element.getAttribute(name));
      }
      const node = element.getAttribute('data-uip-node');
      if (node) {
        output.dataset.canvasNode = String(nodes);
        references.set(String(nodes), node);
        css.push(...layoutRules(metadata, node, nodes));
      }
      return output;
    }
    if (tag === 'img' || tag === 'picture' || tag === 'audio' || tag === 'video')
      return placeholder('Media unavailable in this view');
    const node = element.getAttribute('data-uip-node');
    if (!staticTags.has(tag)) return placeholder('Interactive or unsupported content');
    const output = inert.createElement(tag);
    if (element.hasAttribute('data-uip-region') || tag === 'section') output.className = 'region';
    if (node) {
      output.dataset.canvasNode = String(nodes);
      references.set(String(nodes), node);
      css.push(...layoutRules(metadata, node, nodes));
      // Admit only validated, designer-owned declarations for Page HTML; never raw CSS or component internals.
      if (!element.closest('[data-uip-component]') && snapshot.css) {
        try {
          const values = readAppearance(snapshot.css, node);
          const declarations = Object.entries(values).filter(([property,value]) => typeof value === 'string' && validAppearance(property as AppearanceProperty,value));
          if (declarations.length) css.push('[data-canvas-node="' + nodes + '"]{' + declarations.map(([property,value]) => property + ':' + value).join(';') + '}');
        } catch { /* Ambiguous appearance is omitted, never executed. */ }
      }
    }
    for (const child of element.childNodes) {
      const projected = project(child, depth + 1);
      if (projected) output.append(projected);
    }
    const repeatedText = node && (metadata.bindings ?? []).find(binding => binding.node === node && binding.target === 'text' && typeof binding.value === 'string' && /^[A-Za-z]\w*\.[A-Za-z]\w*$/.test(binding.value));
    if (repeatedText && !output.textContent?.trim()) {
      const key = (repeatedText.value as string).split('.')[1].replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, character => character.toUpperCase());
      output.textContent = `{${key.slice(0, 100)}}`;
    }
    if (element.hasAttribute('data-uip-region') && !output.textContent?.trim() && !output.children.length) {
      const name = element.getAttribute('data-uip-region-name') || element.getAttribute('data-uip-region') || 'Region';
      const empty = inert.createElement('span'); empty.className = 'empty-region-label'; empty.textContent = `${name.slice(0, 200)} — empty Region`; output.append(empty);
    }
    return output;
  }
  for (const input of source.content.childNodes) {
    if (snapshot.partial && (input.nodeType !== 1 || !(input as Element).hasAttribute('data-uip-region'))) continue;
    const node = project(input, 0);
    if (node) result.append(node);
  }
  if (!result.hasChildNodes()) result.append(placeholder('No supported Page-owned content to display'));
  result.className = 'canvas-surface';
  const surfaceStyles = `*{box-sizing:border-box}.canvas-surface{font:1rem/1.5 system-ui,sans-serif;margin:0;padding:1rem;color:#17263c;background:#fff;overflow-wrap:anywhere}
    .region{padding:.6rem .8rem;margin:0 0 .6rem;border:1px solid #d6e0ed;border-radius:.3rem}
    section[data-canvas-node]:empty,div[data-canvas-node]:empty,main[data-canvas-node]:empty,article[data-canvas-node]:empty,aside[data-canvas-node]:empty,header[data-canvas-node]:empty,footer[data-canvas-node]:empty,nav[data-canvas-node]:empty{min-height:2.5rem;border:1px dashed #9aacc0;border-radius:.3rem}
    .placeholder{display:inline-block;padding:.15rem .35rem;background:#edf2f7;border-radius:.2rem}.canvas-card-template{display:block;padding:1rem;border:1px solid #d6e0ed;border-radius:.5rem;background:#fff}.empty-region-label{display:block;min-height:2.5rem;color:#50647b;font-size:.875rem}`;
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const token = crypto.randomUUID();
  const bridge = `(() => { const token = ${JSON.stringify(token)}; let scheduled = false;
    for (const grid of document.querySelectorAll('uib-data-grid[data-canvas-columns]')) { try { const columns = JSON.parse(grid.getAttribute('data-canvas-columns')); if (Array.isArray(columns)) grid.columns = columns; } catch {} }
    const send = () => { scheduled = false; const nodes = [...document.querySelectorAll('[data-canvas-node]')].map(el => {
      const r = el.getBoundingClientRect(); return {id:el.getAttribute('data-canvas-node'), x:r.x, y:r.y, w:r.width, h:r.height};
    }); parent.postMessage({type:'uip-canvas-geometry',token,nodes,height:document.documentElement.scrollHeight}, '*'); };
    const update = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(send); } };
    addEventListener('message', event => {
      const data = event.data;
      if (event.source !== parent || !data || data.token !== token) return;
      if (data.type === 'uip-canvas-styles') {
        if (typeof data.css !== 'string' || data.css.length > 262144 || /@import|url\\s*\\(|expression\\s*\\(/i.test(data.css)) return;
        const style = document.querySelector('head style'); if (!style) return;
        style.textContent = data.css; update(); return;
      }
      if (data.type !== 'uip-canvas-paragraph' || typeof data.id !== 'string' || typeof data.html !== 'string' || data.html.length > 131072) return;
      const node = document.querySelector('[data-canvas-node="' + CSS.escape(data.id) + '"]');
      if (!node || node.localName !== 'p') return;
      const template = document.createElement('template'); template.innerHTML = data.html;
      const allowed = new Set(['A','ABBR','B','BR','CODE','EM','I','SMALL','SPAN','STRONG','SUB','SUP','U']);
      if ([...template.content.querySelectorAll('*')].some(el => !allowed.has(el.tagName) || el.attributes.length)) return;
      node.replaceChildren(template.content); update();
    });
    new ResizeObserver(update).observe(document.body); addEventListener('resize', update); document.fonts?.ready.then(update); update(); })();`;
  const script = (headingBundle + '\n' + bridge).replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy(nonce)}">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Page working-copy canvas</title>
    <style>body{margin:0}${surfaceStyles}${css.join('')}</style></head><body>${result.outerHTML}<script nonce="${nonce}">${script}</script></body></html>`;
  return { html, token, references };
}


export interface CanvasSelectionPort {
  capture(): object;
  resolve(stamp: object, nodeId: string): string | undefined;
  selected(): string;
  identify(): string;
  select(nodeId: string): void;
  addRegion?(): void;
  drop?(kind: 'catalog' | 'node', value: string, target: string, position: 'before' | 'after' | 'inside'): void;
}

const presets = [
  { name:'Desktop', width:1120, icon:'viewport-desktop' },
  { name:'Tablet', width:760, icon:'viewport-tablet' },
  { name:'Mobile', width:390, icon:'viewport-mobile' },
] as const;

export function createAuthoringCanvas(document: Document, read: () => AuthoringSnapshot | undefined, selection: CanvasSelectionPort) {
  const host = document.createElement('section');
  host.className = 'authoring-canvas';
  host.setAttribute('aria-label','Authorized Page canvas');
  host.hidden = true;
  const toolbar = document.createElement('div');
  toolbar.className = 'authoring-canvas-toolbar';
  let preset: typeof presets[number] = presets[0];
  let zoom: CanvasZoom = 'fit';
  const deviceControls = document.createElement('div');
  deviceControls.setAttribute('role','group');
  deviceControls.setAttribute('aria-label','Design viewport');
  const icon = (name: string, glyph: string, execute: () => void) => {
    const command = document.createElement('button');
    command.type = 'button';
    command.addEventListener('click',execute);
    return iconAction(command,glyph,name);
  };
  const choices = presets.map(candidate => {
    const action = icon(candidate.name+' viewport',candidate.icon,()=>{
      preset = candidate; syncControls(); resize();
    });
    deviceControls.append(action);
    return action;
  });
  const zoomControls = document.createElement('div');
  zoomControls.setAttribute('role','group');
  zoomControls.setAttribute('aria-label','Canvas zoom');
  const zoomMenu = document.createElement('select');
  zoomMenu.setAttribute('aria-label','Zoom level');
  zoomMenu.title = 'Zoom level';
  zoomMenu.append(new Option('Fit Width','fit'));
  for (const percent of [25,50,75,100,125,150,175,200]) {
    zoomMenu.append(new Option(percent === 100 ? '100% · Actual Size' : percent+'%',String(percent)));
  }
  function setZoom(value: CanvasZoom) { zoom = value; syncControls(); resize(); }
  zoomMenu.addEventListener('change',()=>setZoom(zoomMenu.value === 'fit' ? 'fit' : Number(zoomMenu.value)));
  zoomControls.append(icon('Fit Width','fit-width',()=>setZoom('fit')),
    icon('Actual Size (100%)','actual-size',()=>setZoom(100)),zoomMenu);
  function syncControls() {
    choices.forEach((action,index)=>{
      const selected = presets[index] === preset;
      action.setAttribute('aria-pressed',String(selected));
      action.shadowRoot?.querySelector('button')?.setAttribute('aria-pressed',String(selected));
    });
    zoomMenu.value = String(zoom);
  }
  syncControls();
  const note = document.createElement('span');
  note.className = 'authoring-canvas-note';
  note.setAttribute('role','status');
  const selectedLabel = document.createElement('output');
  selectedLabel.className = 'authoring-canvas-selection';
  selectedLabel.setAttribute('aria-label','Canvas selection');
  toolbar.append(deviceControls,zoomControls,note,selectedLabel);
  const viewport = document.createElement('div');
  viewport.className = 'authoring-canvas-viewport';
  viewport.setAttribute('aria-label','Canvas scroll area');
  viewport.setAttribute('role','region');
  viewport.tabIndex = 0;
  const stage = document.createElement('div');
  stage.className = 'authoring-canvas-stage';
  const empty = document.createElement('div'); empty.className = 'authoring-canvas-empty'; empty.hidden = true;
  const emptyNote = document.createElement('p'); emptyNote.textContent = 'This Page has no Page-owned Region yet.';
  const addRegion = document.createElement('button'); addRegion.type = 'button'; addRegion.textContent = '+ Add Region';
  addRegion.addEventListener('click', () => selection.addRegion?.()); empty.append(emptyNote, addRegion);
  viewport.append(empty, stage);
  host.append(toolbar,viewport);

  type Box = CanvasBox;
  let projection: { stamp:object; targets: Map<string,Box>; frame:HTMLIFrameElement; outline:HTMLElement; height:number; cleanup:()=>void; patchParagraph:(snapshot:AuthoringSnapshot,nodeId:string)=>boolean; patchStyles:(snapshot:AuthoringSnapshot)=>boolean } | undefined;
  let ticket = 0, requested: string | undefined;
  function invalidate() {
    ticket++; requested = undefined;
    projection?.cleanup(); projection = undefined;
    stage.replaceChildren(); selectedLabel.value = ''; note.textContent = '';
    stage.removeAttribute('style'); empty.hidden = true; host.hidden = true;
  }
  function highlight() {
    const current = projection; if (!current) return;
    const item = current.targets.get(selection.selected());
    selectedLabel.textContent = item ? selection.identify() : selection.selected() ? 'Outside Canvas' : 'Page root';
    selectedLabel.title = selectedLabel.textContent;
    current.outline.hidden = !item || item.w <= 0 || item.h <= 0;
    if (!item || current.outline.hidden) return;
    const scale = current.frame.getBoundingClientRect().width / preset.width;
    Object.assign(current.outline.style,{left:item.x+'px',top:item.y+'px',width:item.w+'px',height:item.h+'px',outlineWidth:(2/(scale || 1))+'px'});
  }
  function resize() {
    const current = projection; if (!current) return;
    const pixels = preset.width, box = current.frame.parentElement!;
    box.style.width = pixels+'px';
    const height = Math.max(250,current.height);
    const geometry = canvasGeometry(pixels,height,viewport.clientWidth,zoom);
    if (!geometry) return;
    box.style.transform = 'scale('+geometry.scale+')'; current.frame.style.height = height+'px';
    stage.style.width = geometry.width+'px'; stage.style.height = geometry.height+'px'; highlight();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);

  function refresh() {
    const snapshot = read();
    if (!snapshot) { invalidate(); return; }
    empty.hidden = !snapshot.canAddRegion || !selection.addRegion;
    if (requested === snapshot.key && (!projection || selection.resolve(projection.stamp,'') === '')) { highlight(); return; }
    if (projection && projection.patchStyles(snapshot)) return;
    const scroll = projection ? [viewport.scrollLeft,viewport.scrollTop] : undefined;
    invalidate();
    host.hidden = false;
    empty.hidden = !snapshot.canAddRegion || !selection.addRegion;
    requested = snapshot.key;
    const currentTicket = ++ticket;
    note.textContent = snapshot.partial ? 'Page-owned content · Shell excluded' : 'Read-only working copy';
    queueMicrotask(() => {
      if (currentTicket !== ticket || read()?.key !== snapshot.key) return;
      try {
        const result = projectAuthoringPage(document,snapshot);
        let stamp = selection.capture(), snapshotKey = snapshot.key;
        let projectedBody = new DOMParser().parseFromString(result.html,'text/html');
        projectedBody.querySelectorAll('script').forEach(script => script.remove());
        let renderedBody = projectedBody.body.innerHTML;
        const box = document.createElement('div');
        box.className = 'authoring-canvas-scaled';
        const targets = new Map<string,Box>();
        const frame = document.createElement('iframe');
        frame.title = 'Page working-copy canvas';
        frame.setAttribute('sandbox','allow-scripts');
        frame.referrerPolicy = 'no-referrer'; frame.tabIndex = -1;
        frame.srcdoc = result.html;
        const outline = document.createElement('div');
        outline.className = 'authoring-canvas-highlight';
        outline.hidden = true;
        outline.setAttribute('aria-hidden','true');
        const input = document.createElement('button');
        input.type = 'button';
        input.className = 'authoring-canvas-input';
        input.draggable = true;
        input.setAttribute('aria-label','Canvas selection. Use arrow keys to select elements.');
        const activate = (node: string | undefined) => {
          if (!node || projection?.stamp !== stamp || read()?.key !== snapshotKey) return;
          const current = selection.resolve(stamp,node);
          if (current) selection.select(current);
        };
        const dropTarget = (event: DragEvent) => {
          const rect = frame.getBoundingClientRect(), scale = rect.width / preset.width;
          const x = (event.clientX-rect.left)/scale, y = (event.clientY-rect.top)/scale;
          let hit: [string,Box] | undefined;
          for (const item of targets) { const r = item[1]; if (r.w && r.h && x >= r.x && x <= r.x+r.w && y >= r.y && y <= r.y+r.h) hit = item; }
          if (!hit) return;
          const [id,r] = hit;
          return { id, r, position: (y < r.y + r.h / 3 ? 'before' : y > r.y + 2*r.h / 3 ? 'after' : 'inside') as 'before' | 'after' | 'inside' };
        };
        input.addEventListener('dragstart', event => {
          const hit = dropTarget(event);
          if (hit) activate(hit.id);
          const id = selection.selected();
          if (!id || !selection.drop) { event.preventDefault(); return; }
          event.dataTransfer?.setData('application/x-uip-node',id);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        });
        input.addEventListener('dragover', event => {
          const types = Array.from(event.dataTransfer?.types ?? []);
          if (!selection.drop || !types.some(type => type === 'application/x-uip-catalog' || type === 'application/x-uip-node')) return;
          const hit = dropTarget(event); if (!hit) return;
          event.preventDefault();
          const {r,position} = hit;
          outline.hidden = false; outline.style.left = r.x+'px'; outline.style.width = r.w+'px';
          outline.style.top = (position === 'after' ? r.y+r.h-2 : r.y)+'px';
          outline.style.height = (position === 'inside' ? r.h : 3)+'px';
        });
        input.addEventListener('dragleave',()=>highlight());
        input.addEventListener('drop', event => {
          event.preventDefault();
          const hit = dropTarget(event), catalog = event.dataTransfer?.getData('application/x-uip-catalog'), node = event.dataTransfer?.getData('application/x-uip-node');
          highlight();
          if (hit && selection.drop && (catalog || node) && projection?.stamp === stamp && read()?.key === snapshotKey)
            selection.drop(catalog ? 'catalog' : 'node',catalog || node!,hit.id,hit.position);
        });
        input.addEventListener('click',event => {
          if (!event.detail) return;
          let hit: string | undefined;
          const rect = frame.getBoundingClientRect(), scale = rect.width / preset.width;
          const x = (event.clientX-rect.left)/scale, y = (event.clientY-rect.top)/scale;
          for (const [node,r] of targets) if (r.w && r.h && x >= r.x && x <= r.x+r.w && y >= r.y && y <= r.y+r.h) hit = node;
          activate(hit);
        });
        input.addEventListener('keydown',event => {
          const step = ['ArrowDown','ArrowRight'].includes(event.key) ? 1 : ['ArrowUp','ArrowLeft'].includes(event.key) ? -1 : 0;
          if (!step) return;
          const eligible = [...targets].filter(([,r])=>r.w > 0 && r.h > 0).map(([node])=>node);
          const index = eligible.indexOf(selection.selected());
          event.preventDefault();
          activate(eligible[index < 0 ? step > 0 ? 0 : eligible.length-1 : index+step]);
        });
        const receive = (event: MessageEvent) => {
          if (event.source !== frame.contentWindow || projection?.stamp !== stamp || read()?.key !== snapshotKey) return;
          const geometry = readCanvasGeometry(event.data,result.token,result.references);
          if (!geometry) return;
          const next = new Map<string,Box>();
          for (const [candidate,rect] of geometry.boxes) {
            const node = selection.resolve(stamp,candidate);
            if (node) next.set(node,rect);
          }
          targets.clear(); for (const [id,rect] of next) targets.set(id,rect);
          if (projection?.stamp === stamp) { projection.height = geometry.height; resize(); }
        };
        document.defaultView!.addEventListener('message',receive);
        box.append(frame,outline,input);
        const patchParagraph = (next: AuthoringSnapshot, nodeId: string) => {
          const id = [...result.references].find(([,value]) => value === nodeId)?.[0];
          if (!id || !frame.contentWindow) return false;
          const nextResult = projectAuthoringPage(document,next);
          const nextId = [...nextResult.references].find(([,value]) => value === nodeId)?.[0];
          if (!nextId) return false;
          const parsed = new DOMParser().parseFromString(nextResult.html, 'text/html');
          const paragraph = parsed.querySelector('[data-canvas-node="' + nextId + '"]');
          if (!paragraph || paragraph.localName !== 'p' || paragraph.querySelector('[data-canvas-node]')) return false;
          const html = paragraph.innerHTML;
          if (html.length > 131072) return false;
          parsed.querySelectorAll('script').forEach(script => script.remove());
          renderedBody = parsed.body.innerHTML;
          stamp = selection.capture(); snapshotKey = next.key;
          if (projection) projection.stamp = stamp;
          requested = next.key;
          frame.contentWindow.postMessage({type:'uip-canvas-paragraph',token:result.token,id,html},'*');
          return true;
        };
        const patchStyles = (next: AuthoringSnapshot) => {
          if (!frame.contentWindow) return false;
          const candidate = projectAuthoringPage(document,next);
          if (candidate.references.size !== result.references.size || [...result.references].some(([key,value]) => candidate.references.get(key) !== value)) return false;
          const parsed = new DOMParser().parseFromString(candidate.html,'text/html');
          parsed.querySelectorAll('script').forEach(script => script.remove());
          if (parsed.body.innerHTML !== renderedBody) return false;
          const css = parsed.querySelector('head style')?.textContent;
          if (css === undefined || css.length > 262144 || /@import|url\s*\(|expression\s*\(/i.test(css)) return false;
          stamp = selection.capture(); snapshotKey = next.key;
          if (projection) projection.stamp = stamp;
          requested = next.key;
          frame.contentWindow.postMessage({type:'uip-canvas-styles',token:result.token,css},'*');
          return true;
        };
        projection = { stamp, targets, frame, outline, height:250, cleanup:()=>document.defaultView!.removeEventListener('message',receive), patchParagraph, patchStyles };
        stage.append(box);
        syncControls();
        resize();
        if (scroll) viewport.scrollTo(scroll[0],scroll[1]);
      } catch {
        invalidate();
        host.hidden = false;
        note.textContent = 'This working copy cannot be represented in the canvas.';
      }
    });
  }

  function refreshParagraph(nodeId: string) {
    const snapshot = read();
    if (!snapshot || !projection || !projection.patchParagraph(snapshot,nodeId)) refresh();
  }
  return { host, refresh, refreshParagraph, highlight, invalidate, dispose() { observer.disconnect(); invalidate(); } };
}

