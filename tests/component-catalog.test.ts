import { expect, it } from 'vitest';
import { catalogMatches, componentSummary } from '../src/client/visual-artifacts/component-catalog.js';
it('finds catalog entries by label or existing reference without case sensitivity', () => {
  expect(catalogMatches('Text Input', 'package:forms.text-input', ' INPUT ')).toBe(true);
  expect(catalogMatches('Text Input', 'package:forms.text-input', 'forms')).toBe(true);
  expect(catalogMatches('Text Input', 'package:forms.text-input', 'heading')).toBe(false);
  expect(catalogMatches('Heading', 'html:h1', '')).toBe(true);
});

it('summarizes only metadata-declared values for the inert canvas representation', () => {
  const attrs: Record<string, string> = { size: 'large', hidden: 'secret', align: '<center>' };
  expect(componentSummary('Heading', ['size', 'align', 'missing'], key => attrs[key] ?? null))
    .toBe('Heading (component; size: large, align: <center>)');
  expect(componentSummary('Card', [], () => 'ignored')).toBe('Card (component)');
});
