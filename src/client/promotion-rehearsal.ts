import '@ui-base/core/styles.css';
import '@ui-base/design-system/styles.css';
import '@ui-base/theme/styles.css';
import '@ui-base/ui/styles.css';
import '@ui-base/ui';
import '@ui-base/forms';
import { mountDevelopmentIdentity } from './artifact-editor/identity-selector.js';
import { editorSessionSnapshot, retainDevelopmentWorkspaceSession } from './artifact-editor/session.js';
import { mountApplicationWorkspace, parkWorkspace } from './builder-workspace/shell.js';

type Application = { key: string; name: string; appId: string };
const picker = document.querySelector<HTMLSelectElement>('#application')!;
const status = document.querySelector('#status')!;
const workspace = document.querySelector<HTMLElement>('#workspace')!;
retainDevelopmentWorkspaceSession();
await mountDevelopmentIdentity(document.querySelector<HTMLElement>('#identity')!);
let apps: Application[] = [];
let revision = 0;
async function refresh() {
  const current = ++revision;
  parkWorkspace();
  workspace.replaceChildren();
  picker.replaceChildren(new Option('Select an application', ''));
  picker.disabled = true;
  status.textContent = '';
  if (!editorSessionSnapshot()?.principal) return;
  try {
    const response = await fetch('/api/apps', { cache: 'no-store' });
    if (!response.ok) throw new Error('Application discovery denied.');
    const visible: Application[] = await response.json();
    if (current !== revision) return;
    apps = visible;
    for (const app of apps) picker.add(new Option(app.name, app.key));
    picker.disabled = !apps.length;
  } catch {
    if (current === revision) status.textContent = 'Application discovery unavailable.';
  }
}
picker.onchange = async () => {
  parkWorkspace();
  workspace.replaceChildren();
  const app = apps.find(item => item.key === picker.value);
  if (!app) return;
  status.textContent = '';
  try { await mountApplicationWorkspace(workspace, app); }
  catch { status.textContent = 'Builder workspace unavailable.'; }
};
window.addEventListener('ui-platform-development-identity-change', () => void refresh());
await refresh();
