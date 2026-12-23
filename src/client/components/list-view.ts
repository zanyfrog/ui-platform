export interface ListColumn<Row> {
  id: string;
  label: string;
  value: (row: Row) => string | number | undefined;
  render?: (row: Row) => Node;
  required?: boolean;
  initiallyHidden?: boolean;
}
export interface ListViewState {
  query: string;
  hidden: Set<string>;
  sort: string;
  descending: boolean;
}
export function listRows<Row>(rows: readonly Row[], columns: readonly ListColumn<Row>[], state: ListViewState) {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const query = state.query.trim().toLocaleLowerCase();
  const column = columns.find(item => item.id === state.sort);
  return rows.filter(row => !query || columns.some(item =>
    String(item.value(row) ?? '').toLocaleLowerCase().includes(query),
  )).sort((left, right) => {
    const order = column ? collator.compare(String(column.value(left) ?? ''), String(column.value(right) ?? '')) : 0;
    return state.descending ? -order : order;
  });
}

export function mountListView<Row>(target: HTMLElement, options: {
  label: string;
  columns: readonly ListColumn<Row>[];
  rows: readonly Row[];
  state: ListViewState;
  actions: (row: Row) => Node;
  columnsIcon: Node;
}) {
  const { label, columns, state } = options;
  const controls = document.createElement('div');
  controls.className = 'list-view-controls';
  const search = document.createElement('input');
  search.type = 'search';
  search.value = state.query;
  search.placeholder = 'Search ' + label.toLowerCase();
  search.setAttribute('aria-label', search.placeholder);
  const chooser = document.createElement('details');
  chooser.className = 'context-menu list-view-chooser';
  const trigger = document.createElement('summary');
  trigger.title = 'Choose columns';
  trigger.setAttribute('aria-label', trigger.title);
  trigger.append(options.columnsIcon);
  const choices = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Columns';
  choices.append(legend);
  for (const column of columns.filter(column => !column.required)) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !state.hidden.has(column.id);
    input.onchange = () => {
      if (input.checked) state.hidden.delete(column.id);
      else state.hidden.add(column.id);
      if (state.hidden.has(state.sort)) {
        state.sort = columns.find(item => !state.hidden.has(item.id))!.id;
        state.descending = false;
      }
      render();
    };
    label.append(input, column.label);
    choices.append(label);
  }
  chooser.onkeydown = event => {
    if (event.key === 'Escape' && chooser.open) { chooser.open = false; trigger.focus(); }
  };
  chooser.append(trigger, choices);
  controls.append(search, chooser);
  const scroll = document.createElement('div');
  scroll.className = 'list-view-scroll';
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', label + ' list');
  const table = document.createElement('table');
  table.setAttribute('aria-label', label);
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  scroll.append(table);
  target.replaceChildren(controls, scroll, status);
  search.oninput = () => { state.query = search.value; render(); };

  function render(focusColumn?: string) {
    const activeColumns = columns.filter(column => column.required || !state.hidden.has(column.id));
    const matches = listRows(options.rows, columns, state);
    table.replaceChildren();
    const head = document.createElement('thead');
    const header = document.createElement('tr');
    head.append(header);
    table.append(head);
    for (const column of activeColumns) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = column.label;
      if (state.sort === column.id) {
        cell.setAttribute('aria-sort', state.descending ? 'descending' : 'ascending');
        const direction = document.createElement('span');
        direction.setAttribute('aria-hidden', 'true');
        direction.textContent = state.descending ? ' ↓' : ' ↑';
        button.append(direction);
      }
      button.onclick = () => {
        state.descending = state.sort === column.id && !state.descending;
        state.sort = column.id;
        render(column.id);
      };
      cell.append(button);
      header.append(cell);
      if (focusColumn === column.id) button.focus();
    }
    const actionHeader = document.createElement('th');
    actionHeader.scope = 'col';
    actionHeader.textContent = 'Actions';
    header.append(actionHeader);
    const body = document.createElement('tbody');
    table.append(body);
    for (const record of matches) {
      const row = document.createElement('tr');
      body.append(row);
      for (const column of activeColumns) {
        const cell = document.createElement('td');
        row.append(cell);
        const content = column.render?.(record);
        if (content) cell.append(content);
        else cell.textContent = String(column.value(record) ?? '—');
      }
      const actions = document.createElement('td');
      actions.append(options.actions(record));
      row.append(actions);
    }
    status.textContent = matches.length ? label + ' shown: ' + matches.length : 'No matching ' + label.toLowerCase() + '.';
  }
  render();
}
