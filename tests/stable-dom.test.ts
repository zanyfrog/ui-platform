// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { reconcileAroundAnchors } from '../packages/visual-artifacts/src/stable-dom.js';

it('updates neighboring content without disconnecting the focused element', () => {
  const current = document.createElement('div');
  current.innerHTML = '<section data-uip-node="container"><p>old</p><input value="abcd"><p>old tail</p></section>';
  document.body.append(current);
  const section = current.querySelector('section')!, input = current.querySelector('input')!;
  input.focus(); input.setSelectionRange(1, 3);
  const next = document.createDocumentFragment(), draft = document.createElement('section'), marker = document.createComment('anchor');
  draft.dataset.uipNode = 'container'; draft.append('new ', marker, document.createElement('p')); next.append(draft);
  expect(reconcileAroundAnchors(current, next, new Map([[marker, input]]), () => {})).toBe(true);
  expect(current.querySelector('section')).toBe(section);
  expect(current.querySelector('input')).toBe(input);
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  expect(section.textContent).toBe('new ');
  current.remove();
});

it('leaves the original tree untouched when protected elements would reorder', () => {
  const current = document.createElement('div'); current.innerHTML = '<input id="a"><input id="b">';
  const [a, b] = current.children, first = document.createComment('b'), second = document.createComment('a');
  const next = document.createDocumentFragment(); next.append(first, second);
  expect(reconcileAroundAnchors(current, next, new Map([[first, b], [second, a]]), () => {})).toBe(false);
  expect([...current.children]).toEqual([a, b]);
});
