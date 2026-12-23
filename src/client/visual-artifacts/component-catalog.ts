/** Search the labels and stable references from the existing authoring catalog. */
export function catalogMatches(label: string, reference: string, query: string): boolean {
  return (label + ' ' + reference).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

/** Text-only summary of declared settings for the script-free canvas. */
export function componentSummary(name: string, settings: readonly string[], read: (name: string) => string | null): string {
  const values = settings.flatMap(key => {
    const value = read(key);
    return value === null ? [] : [key + ': ' + value.slice(0, 100)];
  });
  return name + ' (component' + (values.length ? '; ' + values.join(', ') : '') + ')';
}
