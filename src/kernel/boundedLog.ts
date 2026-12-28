/**
 * Append-only list that keeps the newest `max` items. Eviction only moves a start
 * index, so a full log costs the same per append as an empty one; trimming an array
 * from the front moves every retained item on each publish.
 */
export class BoundedLog<T> {
  private items: Array<T | undefined> = [];
  private start = 0;

  constructor(private readonly max: number = Infinity) {}

  push(item: T): void {
    this.items.push(item);
    if (this.items.length - this.start <= this.max) return;
    this.items[this.start] = undefined; // Release the evicted item now, not at compaction.
    this.start += 1;
    if (this.start > this.max) {
      this.items = this.items.slice(this.start);
      this.start = 0;
    }
  }

  toArray(): T[] {
    return this.items.slice(this.start) as T[];
  }

  clear(): void {
    this.items = [];
    this.start = 0;
  }
}
