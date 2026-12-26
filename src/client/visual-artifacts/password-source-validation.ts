/** Prevent the Designer from persisting a configured Password value. */
export function assertNoConfiguredPasswordValue(source: string): void {
  const template = document.createElement('template');
  template.innerHTML = source;
  for (const element of template.content.querySelectorAll('uib-forms-password')) {
    if (element.hasAttribute('value')) throw new Error('Remove the Password value from Source before saving; credentials must not be stored in Page configuration.');
    const raw = element.getAttribute('data-uip-settings');
    if (!raw) continue;
    let settings: unknown;
    try { settings = JSON.parse(raw); } catch { throw new Error('Repair Password settings before saving.'); }
    if (settings && typeof settings === 'object' && Object.hasOwn(settings, 'value'))
      throw new Error('Remove the Password value from Source before saving; credentials must not be stored in Page configuration.');
  }
}
