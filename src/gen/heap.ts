/** Binary min-heap of integer ids keyed by a number. */
export class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, key: number): void {
    const { ids, keys } = this;
    let n = ids.length;
    ids.push(id);
    keys.push(key);
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (keys[p] <= key) break;
      ids[n] = ids[p];
      keys[n] = keys[p];
      n = p;
    }
    ids[n] = id;
    keys[n] = key;
  }

  pop(): number | undefined {
    const { ids, keys } = this;
    if (ids.length === 0) return undefined;
    const top = ids[0];
    const lastId = ids.pop()!, lastKey = keys.pop()!;
    const len = ids.length;
    if (len > 0) {
      let n = 0;
      for (;;) {
        const l = 2 * n + 1, r = l + 1;
        let m = n, mk = lastKey;
        if (l < len && keys[l] < mk) { m = l; mk = keys[l]; }
        if (r < len && keys[r] < mk) { m = r; }
        if (m === n) break;
        ids[n] = ids[m];
        keys[n] = keys[m];
        n = m;
      }
      ids[n] = lastId;
      keys[n] = lastKey;
    }
    return top;
  }
}
