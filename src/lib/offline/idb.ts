/** One IndexedDB object store on this phone, for things too big for localStorage (photos). */
export type Store<T> = { all: () => Promise<T[]>; get: (key: string) => Promise<T | undefined>; put: (value: T) => Promise<void>; remove: (key: string) => Promise<void> };

export function idbStore<T>(db: string, store: string, keyPath: string): Store<T> {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(db, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(store, { keyPath });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  /** Resolves only once the phone has really kept the change (the transaction finished). */
  const tx = async <R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> => {
    const conn = await open();
    try {
      return await new Promise<R>((resolve, reject) => {
        const t = conn.transaction(store, mode);
        const r = fn(t.objectStore(store));
        t.oncomplete = () => resolve(r.result);
        t.onerror = () => reject(t.error ?? r.error);
        t.onabort = () => reject(t.error ?? new Error("storage"));
      });
    } finally {
      conn.close();
    }
  };
  return {
    all: () => tx("readonly", (s) => s.getAll() as IDBRequest<T[]>),
    get: (key) => tx("readonly", (s) => s.get(key) as IDBRequest<T | undefined>),
    put: async (value) => void (await tx("readwrite", (s) => s.put(value))),
    remove: async (key) => void (await tx("readwrite", (s) => s.delete(key))),
  };
}
