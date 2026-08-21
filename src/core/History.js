/**
 * Undo / redo stack.
 *
 * Snapshots are cheap because a build is just a flat array of voxel records,
 * and the stack is capped so a long session cannot grow without bound.
 */
export class History {
  constructor(world, limit = 80) {
    this.world = world;
    this.limit = limit;
    this.past = [];
    this.future = [];
    this.pending = null;
  }

  /** Call immediately BEFORE a mutation you want to be undoable. */
  capture(label = 'edit') {
    this.past.push({ label, rows: this.world.list().map((v) => ({ ...v })) });
    if (this.past.length > this.limit) this.past.shift();
    this.future.length = 0;
  }

  /**
   * Coalesce a burst of edits (a drag-paint stroke) into one history entry.
   * Repeated calls with the same tag while the stroke is open do nothing.
   */
  beginStroke(tag) {
    if (this.pending === tag) return;
    this.pending = tag;
    this.capture(tag);
  }

  endStroke() {
    this.pending = null;
  }

  undo() {
    const snap = this.past.pop();
    if (!snap) return false;
    this.future.push({ label: snap.label, rows: this.world.list().map((v) => ({ ...v })) });
    this.world.replaceAll(snap.rows);
    return true;
  }

  redo() {
    const snap = this.future.pop();
    if (!snap) return false;
    this.past.push({ label: snap.label, rows: this.world.list().map((v) => ({ ...v })) });
    this.world.replaceAll(snap.rows);
    return true;
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  clear() {
    this.past.length = 0;
    this.future.length = 0;
    this.pending = null;
  }
}
