import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Window } from '../../ui-base/node_modules/happy-dom/lib/index.js';

const window = new Window();
beforeAll(async () => {
  for (const key of ['window','document','customElements','HTMLElement','Element','Node','CustomEvent','Event','MutationObserver','getComputedStyle'])
    vi.stubGlobal(key, key==='window' ? window : Reflect.get(window,key));
  await import('@ui-base/ui');
});
afterAll(async () => { await window.close(); vi.unstubAllGlobals(); });
test('retains legacy position, slots, and attribute-based slider applications', () => {
  const splitter=document.createElement('uib-splitter');
  splitter.setAttribute('position','200px 1fr');
  document.body.append(splitter);
  expect(splitter.shadowRoot?.innerHTML).toContain('grid-template-columns:200px 1fr');
  expect(splitter.shadowRoot?.querySelector('[role=separator]')).toBeNull();
  splitter.setAttribute('position','350px 1fr');
  expect(splitter.shadowRoot?.innerHTML).toContain('grid-template-columns:350px 1fr');
  expect(splitter.shadowRoot?.querySelectorAll('slot')).toHaveLength(3);
  splitter.remove();
});
test('supports horizontal dividers, keyboard bounds, and restores chosen size', () => {
  const splitter=document.createElement('uib-splitter');
  for (const [key,value] of Object.entries({resizable:'',orientation:'horizontal','start-size':'200','min-start':'120','max-start':'240'}))
    splitter.setAttribute(key,value);
  document.body.append(splitter);
  const divider=()=>splitter.shadowRoot!.querySelector<HTMLElement>('[role=separator]')!;
  const press=(key:string)=>divider().dispatchEvent(new window.KeyboardEvent('keydown',{key,cancelable:true}) as unknown as Event);
  expect(divider().getAttribute('aria-orientation')).toBe('horizontal');
  press('End'); expect(divider().getAttribute('aria-valuenow')).toBe('240');
  press('ArrowDown'); expect(divider().getAttribute('aria-valuenow')).toBe('240');
  press('Home'); expect(divider().getAttribute('aria-valuenow')).toBe('120');
  press('ArrowDown'); expect(divider().getAttribute('aria-valuenow')).toBe('128');
  splitter.setAttribute('start-collapsed','');
  expect(divider().hidden).toBe(true);
  splitter.removeAttribute('start-collapsed');
  expect(divider().getAttribute('aria-valuenow')).toBe('128');
  splitter.remove();
});

test('sizes and restores the end pane without changing slot order', () => {
  const splitter=document.createElement('uib-splitter');
  for (const [key,value] of Object.entries({
    resizable:'','resize-pane':'end','end-size':'280','min-end':'180','max-end':'360','min-start':'300',
  })) splitter.setAttribute(key,value);
  document.body.append(splitter);
  try {
    const divider=()=>splitter.shadowRoot!.querySelector<HTMLElement>('[role=separator]')!;
    const press=(key:string)=>divider().dispatchEvent(new window.KeyboardEvent('keydown',{key,cancelable:true}) as unknown as Event);
    expect(divider().getAttribute('aria-controls')).toBe('split-end');
    expect(Array.from(splitter.shadowRoot!.querySelectorAll('slot')).map(slot=>slot.name)).toEqual(['start','end','']);
    press('ArrowLeft');
    expect(divider().getAttribute('aria-valuenow')).toBe('288');
    splitter.setAttribute('end-collapsed','');
    expect(divider().hidden).toBe(true);
    splitter.removeAttribute('end-collapsed');
    expect(divider().getAttribute('aria-valuenow')).toBe('288');
    press('Home');
    expect(divider().getAttribute('aria-valuenow')).toBe('180');
    press('End');
    expect(divider().getAttribute('aria-valuenow')).toBe('360');
  } finally { splitter.remove(); }
});

test('preserves a preferred pane size on constrained clicks and cancelled drags', () => {
  const splitter = document.createElement('uib-splitter') as HTMLElement & { resetPaneSize(): void };
  for (const [key,value] of Object.entries({
    resizable:'','start-size':'230','min-start':'155','max-start':'360','min-end':'500',
  })) splitter.setAttribute(key,value);
  let width = 1000;
  vi.spyOn(splitter,'getBoundingClientRect').mockImplementation(() => new window.DOMRect(0,0,width,400) as unknown as DOMRect);
  document.body.append(splitter);
  try {
    const divider = splitter.shadowRoot!.querySelector<HTMLElement>('[role=separator]')!;
    const size = () => divider.getAttribute('aria-valuenow');
    const key = (value: string) => divider.dispatchEvent(new window.KeyboardEvent('keydown',{key:value,cancelable:true}) as unknown as Event);
    const viewport = (next: number) => {
      width = next;
      window.dispatchEvent(new window.Event('resize'));
    };
    let captured = false;
    Object.defineProperties(divider, {
      setPointerCapture: { value: () => {captured=true;} },
      hasPointerCapture: { value: () => captured },
      releasePointerCapture: { value: () => {captured=false;} },
    });
    const pointer = (type: string, x: number) => {
      const event = new window.Event(type,{cancelable:true});
      Object.assign(event,{pointerId:1,button:0,clientX:x});
      divider.dispatchEvent(event as unknown as Event);
    };
    key('End');
    expect(size()).toBe('360');
    viewport(713);
    expect(size()).toBe('201');
    pointer('pointerdown',100);
    pointer('pointerup',101);
    expect(captured).toBe(false);
    viewport(1000);
    expect(size()).toBe('360');
    pointer('pointerdown',100);
    pointer('pointermove',20);
    pointer('pointercancel',20);
    expect(captured).toBe(false);
    expect(size()).toBe('360');
    pointer('pointerdown',100);
    pointer('pointermove',20);
    pointer('lostpointercapture',20);
    expect(size()).toBe('360');
    pointer('pointerdown',100);
    pointer('pointerup',60);
    expect(size()).toBe('320');
    splitter.resetPaneSize();
    expect(size()).toBe('230');
  } finally {
    splitter.remove();
  }
});
