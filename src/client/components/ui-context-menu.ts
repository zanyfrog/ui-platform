export interface MenuAction {
  label: string;
  run: () => void;
}

export function contextualMenu(label: string, actions: readonly MenuAction[], iconName = 'menu') {
  const details = document.createElement('details');
  details.className = 'context-menu';
  const summary = document.createElement('summary');
  summary.title = label;
  summary.setAttribute('aria-label', label);
  const image = document.createElement('uib-icon');
  image.setAttribute('name', iconName);
  image.setAttribute('decorative', '');
  summary.append(image);
  const menu = document.createElement('uib-menu');
  menu.setAttribute('label', label);
  menu.setAttribute('breakpoint', '1px');
  menu.setAttribute('open', '');
  function add({ label: text, run }: MenuAction) {
    const item = document.createElement('uib-menuitem');
    item.textContent = text;
    item.addEventListener('uib-menuitem-select', () => {
      details.open = false;
      summary.focus();
      run();
    });
    menu.append(item);
  }
  actions.forEach(add);
  details.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !details.open) return;
    event.stopPropagation();
    details.open = false;
    summary.focus();
  });
  details.append(summary, menu);
  return Object.assign(details, { addAction: add });
}
