
import { describe, expect, it } from 'vitest';
import { WorkingCopySelection } from '../src/client/visual-artifacts/working-copy-selection.js';

const heading = { id: 'heading' };
const paragraph = { id: 'paragraph' };
describe('Visual Page Designer working-copy selection', () => {
  it('retains independent choices with the working copy across revisions', () => {
    const administration = new WorkingCopySelection();
    const welcome = new WorkingCopySelection();
    administration.update('before', [heading, paragraph]);
    welcome.update('welcome', [heading, paragraph]);
    expect(administration.select('heading')).toBe(true);
    expect(welcome.select('paragraph')).toBe(true);
    for (const source of ['after property edit', 'before', 'after property edit']) {
      expect(administration.update(source, [heading, paragraph])).toBe(false);
      expect(administration.nodeId).toBe('heading');
      expect(welcome.nodeId).toBe('paragraph');
    }
  });

  it('falls back to Page root when a selected node disappears', () => {
    const copy = new WorkingCopySelection();
    copy.update('before', [heading, paragraph]);
    copy.select('heading');
    expect(copy.update('deleted', [paragraph])).toBe(true);
    expect(copy.nodeId).toBe('');
    expect(copy.select('heading')).toBe(false);
    copy.update('before', [heading, paragraph]);
    expect(copy.nodeId).toBe('');
  });

  it('never retargets a manual index after a source change', () => {
    const copy = new WorkingCopySelection();
    copy.update('before', [heading, heading, { id: 'legacy', manual: true }]);
    expect(copy.keyAt(0)).toBe('manual:0');
    expect(copy.keyAt(1)).toBe('manual:1');
    expect(copy.has('heading')).toBe(false);
    expect(copy.select('manual:1')).toBe(true);
    expect(copy.update('changed', [paragraph, heading])).toBe(true);
    expect(copy.nodeId).toBe('');
  });

  it('guards projection inputs by active copy, latest render, and managed membership', () => {
    const copy = new WorkingCopySelection();
    const other = new WorkingCopySelection();
    copy.update('before', [heading, { manual: true }]);
    other.update('before', [heading]);
    const first = copy.captureProjection();
    const newest = copy.captureProjection();
    expect(copy.resolveProjectedNode(first, 'heading')).toBeUndefined();
    expect(other.resolveProjectedNode(newest, 'heading')).toBeUndefined();
    expect(copy.resolveProjectedNode(newest, 'missing')).toBeUndefined();
    expect(copy.resolveProjectedNode(newest, 'manual:1')).toBeUndefined();
    expect(copy.resolveProjectedNode(newest, 'heading')).toBe('heading');
    expect(copy.nodeId).toBe('');
    copy.invalidateProjection();
    expect(copy.resolveProjectedNode(newest, 'heading')).toBeUndefined();
  });
});

