export function toolDisclosure(label: string, iconName: string, content: HTMLElement) {
  const panel = document.createElement('details');
  panel.className = 'platform-developer-tools';
  const summary = document.createElement('summary');
  summary.title = label;
  summary.setAttribute('aria-label', label);
  const icon = document.createElement('uib-icon');
  icon.setAttribute('name', iconName);
  icon.setAttribute('decorative', '');
  summary.append(icon, document.createTextNode(label));
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close ' + label;
  close.onclick = () => { panel.open = false; summary.focus(); };
  const body = document.createElement('section');
  body.className = 'tool-disclosure-body';
  body.setAttribute('aria-label', label);
  body.append(close, content);
  panel.append(summary, body);
  return panel;
}
