import { parseSource } from '@ui-platform/visual-artifacts';

/** Reject static Password component values before any visual source write. */
export function assertNoPersistedPasswordValue(source: string): void {
  if (!/<\s*\/?\s*uib-forms-password\b/i.test(source)) return;
  const parsed = parseSource(source);
  if (parsed.diagnostics.some(d => d.severity === 'error')) throw new Error('Repair Password component source before saving.');
  for (const node of parsed.nodes.filter(n => n.tag === 'uib-forms-password')) {
    for (const [name, value] of Object.entries(node.attributes)) {
      if (name.toLowerCase() === 'value') throw new Error('Password values cannot be stored in visual source.');
      if (name.toLowerCase() === 'data-uip-settings') {
        let data: unknown;
        try { data = JSON.parse(value); } catch { throw new Error('Repair Password settings before saving.'); }
        if (data && typeof data === 'object' && Object.keys(data).some(key => key.toLowerCase() === 'value'))
          throw new Error('Password values cannot be stored in visual source.');
      }
    }
  }
}
