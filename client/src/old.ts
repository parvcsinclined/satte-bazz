// Small things that phones from a few years ago do not know yet. Has to be imported before everything else.
const add = (on: object, name: string, f: (...a: never[]) => unknown): void => { if (!(name in on)) Object.defineProperty(on, name, { value: f, writable: true, configurable: true }); };
function at<T>(this: ArrayLike<T>, i: number): T | undefined { const n = Math.trunc(i) || 0; return this[n < 0 ? this.length + n : n]; }
function findLast<T>(this: ArrayLike<T>, f: (x: T, i: number, all: ArrayLike<T>) => unknown): T | undefined { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return this[i]; return undefined; }
function findLastIndex<T>(this: ArrayLike<T>, f: (x: T, i: number, all: ArrayLike<T>) => unknown): number { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return i; return -1; }
for (const C of [Array, String, Object.getPrototypeOf(Uint8Array)]) add(C.prototype, 'at', at);
for (const C of [Array, Object.getPrototypeOf(Uint8Array)]) { add(C.prototype, 'findLast', findLast); add(C.prototype, 'findLastIndex', findLastIndex); }
add(Object, 'hasOwn', (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k));
