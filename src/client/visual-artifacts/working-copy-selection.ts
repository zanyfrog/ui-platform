
interface SourceIdentity {
  id?: string;
  manual?: boolean;
}

/** Local selection for one editor working copy. Projection stamps are in-memory only. */
export class WorkingCopySelection {
  private source?: string;
  private ids = new Set<string>();
  private managed = new Set<string>();
  private order: string[] = [];
  private selected = '';
  private projection: object = {};

  get nodeId() { return this.selected; }

  update(source: string, nodes: readonly SourceIdentity[]) {
    if (source === this.source) return false;
    this.source = source;
    this.invalidateProjection();
    const counts = new Map<string, number>();
    for (const { id } of nodes) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    this.managed = new Set(nodes.flatMap(({ id, manual }) =>
      id && !manual && !id.startsWith('manual:') && counts.get(id) === 1 ? [id] : []));
    this.order = nodes.map(({ id }, index) => id && this.managed.has(id) ? id : 'manual:' + index);
    this.ids = new Set(this.order);
    if (!this.selected || this.managed.has(this.selected)) return false;
    this.selected = '';
    return true;
  }

  keyAt(index: number) { return this.order[index]; }

  has(nodeId: string) { return nodeId === '' || this.ids.has(nodeId); }

  select(nodeId: string) {
    if (!this.has(nodeId) || this.selected === nodeId) return false;
    this.selected = nodeId;
    return true;
  }

  captureProjection() { this.invalidateProjection(); return this.projection; }

  invalidateProjection() { this.projection = {}; }

  resolveProjectedNode(stamp: object, nodeId: string): string | undefined {
    if (stamp !== this.projection || nodeId && !this.managed.has(nodeId)) return;
    return nodeId;
  }
}

