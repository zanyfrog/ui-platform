import '@ui-base/ui/layout';
import '@ui-base/forms/textbox';

type Dialog = HTMLElement & { show(): void; close(): void };
type Textbox = HTMLElement & { value: string; focus(): void };
export interface RegionChoice { id: string; name: string; used: boolean }

/** Use Shell-owned Region identities; creation remains in the current working copy. */
export function openRegionDialog(document: Document, choices: RegionChoice[], allowCustom: boolean, create: (id: string, name: string) => void): Promise<void> {
  const dialog = document.createElement('uib-dialog') as Dialog;
  dialog.setAttribute('heading', 'Add Region');
  const description = document.createElement('p');
  description.textContent = allowCustom ? 'Choose a Region ID and a display name.' : 'Choose an available Region from this Page’s Shell.';
  const available = choices.filter(choice => !choice.used);
  const label = document.createElement('label'); label.textContent = 'Shell Region';
  const select = document.createElement('select'); select.setAttribute('aria-label', 'Shell Region');
  for (const choice of available) select.add(new Option(`${choice.name} (${choice.id})`, choice.id));
  label.append(select);
  const idInput = document.createElement('uib-forms-textbox') as Textbox; idInput.setAttribute('label', 'Region ID');
  const name = document.createElement('uib-forms-textbox') as Textbox; name.setAttribute('label', 'Region display name');
  const setName = () => { const choice = available.find(item => item.id === select.value); name.value = choice?.name ?? ''; };
  select.addEventListener('change', setName); setName();
  const feedback = document.createElement('p'); feedback.setAttribute('role', 'alert');
  if (!allowCustom && !available.length) feedback.textContent = choices.length ? 'All Regions available in this Shell are already on the Page. Select an existing Region in Structure.' : 'The assigned Shell has no available Regions. Check its configuration and your access.';
  const footer = document.createElement('div'); footer.slot = 'footer';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
  const add = document.createElement('button'); add.type = 'button'; add.textContent = 'Add Region'; add.disabled = !allowCustom && !available.length;
  footer.append(cancel, add); dialog.append(description, ...(allowCustom ? [idInput] : [label]), name, feedback, footer);
  return new Promise(resolve => {
    dialog.addEventListener('uib-dialog-close', () => { dialog.remove(); resolve(); }, { once: true });
    cancel.addEventListener('click', () => dialog.close());
    add.addEventListener('click', () => {
      const id = (allowCustom ? idInput.value : select.value).trim(), displayName = name.value.trim();
      if (!id || !displayName) { feedback.textContent = 'Choose a Region and enter a display name.'; return; }
      try { create(id, displayName); dialog.close(); }
      catch (error) { feedback.textContent = `Region was not added. ${error instanceof Error ? error.message : String(error)}`; }
    });
    document.body.append(dialog); dialog.show();
    if (allowCustom) idInput.focus(); else select.focus();
  });
}
