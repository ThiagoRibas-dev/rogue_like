/**
 * @file Reusable in-memory `Storage` (`localStorage` / `sessionStorage`) and `IDBFactory` (`indexedDB`)
 * test harnesses for headless Bun unit and integration suites.
 */

export interface MemoryStorageHandle {
  readonly storage: Storage;
  readonly writes: Array<{ readonly key: string; readonly value: string }>;
  clearTracking(): void;
}

/**
 * Creates a deterministic in-memory `Storage` implementation recording write counts.
 */
export function createMemoryStorage(): MemoryStorageHandle {
  const map = new Map<string, string>();
  const writes: Array<{ readonly key: string; readonly value: string }> = [];

  const storage: Storage = {
    get length(): number {
      return map.size;
    },
    clear(): void {
      map.clear();
    },
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number): string | null {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
      writes.push({ key, value: String(value) });
    }
  };

  return {
    storage,
    writes,
    clearTracking(): void {
      writes.length = 0;
    }
  };
}

interface InMemoryStore {
  readonly keyPath: string;
  readonly records: Map<string, unknown>;
}

function extractKeyByPath(record: unknown, keyPath: string): string {
  const parts = keyPath.split('.');
  let current: unknown = record;
  for (const part of parts) {
    if (typeof current !== 'object' || current === null) {
      throw new Error(`Missing keyPath segment "${part}" while indexing record.`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return String(current);
}

function makeSuccessRequest<T>(value: T): IDBRequest<T> {
  const req: {
    result: T;
    error: DOMException | null;
    onsuccess: ((ev: Event) => void) | null;
    onerror: ((ev: Event) => void) | null;
  } = {
    result: value,
    error: null,
    onsuccess: null,
    onerror: null
  };
  queueMicrotask(() => {
    req.onsuccess?.({ target: req } as unknown as Event);
  });
  return req as unknown as IDBRequest<T>;
}

export interface MemoryIndexedDBHandle {
  readonly indexedDB: IDBFactory;
  reset(): void;
  setFailOpenError(err: Error | null): void;
}

/**
 * Creates a minimal in-memory `IDBFactory` supporting `open`, `createObjectStore`,
 * `objectStoreNames.contains`, `put`, `get`, `getAll`, `delete`, `clear`, and simulated open failures.
 */
export function createMemoryIndexedDB(): MemoryIndexedDBHandle {
  const databases = new Map<string, Map<string, InMemoryStore>>();
  let failOpenError: Error | null = null;

  const createObjectStoreWrapper = (store: InMemoryStore): IDBObjectStore => {
    return {
      put(value: unknown, explicitKey?: IDBValidKey): IDBRequest<IDBValidKey> {
        const key = explicitKey !== undefined ? String(explicitKey) : extractKeyByPath(value, store.keyPath);
        store.records.set(key, structuredClone(value));
        return makeSuccessRequest<IDBValidKey>(key);
      },
      get(key: IDBValidKey): IDBRequest<unknown> {
        const val = store.records.get(String(key));
        return makeSuccessRequest<unknown>(val !== undefined ? structuredClone(val) : undefined);
      },
      getAll(): IDBRequest<unknown[]> {
        return makeSuccessRequest<unknown[]>(
          Array.from(store.records.values()).map((v) => structuredClone(v))
        );
      },
      delete(key: IDBValidKey): IDBRequest<undefined> {
        store.records.delete(String(key));
        return makeSuccessRequest<undefined>(undefined);
      },
      clear(): IDBRequest<undefined> {
        store.records.clear();
        return makeSuccessRequest<undefined>(undefined);
      },
      openCursor(): IDBRequest<IDBCursorWithValue | null> {
        const entries = Array.from(store.records.entries());
        let index = 0;
        const req: {
          result: IDBCursorWithValue | null;
          error: DOMException | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
        } = {
          result: null,
          error: null,
          onsuccess: null,
          onerror: null
        };
        const advance = (): void => {
          queueMicrotask(() => {
            if (index >= entries.length) {
              req.result = null;
              req.onsuccess?.({ target: req } as unknown as Event);
              return;
            }
            const [k, v] = entries[index++]!;
            req.result = {
              key: k,
              primaryKey: k,
              value: structuredClone(v),
              delete: (): IDBRequest<undefined> => {
                store.records.delete(k);
                return makeSuccessRequest<undefined>(undefined);
              },
              continue: (): void => {
                advance();
              }
            } as unknown as IDBCursorWithValue;
            req.onsuccess?.({ target: req } as unknown as Event);
          });
        };
        advance();
        return req as unknown as IDBRequest<IDBCursorWithValue | null>;
      }
    } as unknown as IDBObjectStore;
  };

  const indexedDB: IDBFactory = {
    open(name: string): IDBOpenDBRequest {
      const req: {
        result: IDBDatabase | null;
        error: Error | null;
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null
      };

      queueMicrotask(() => {
        if (failOpenError !== null) {
          req.error = failOpenError;
          req.onerror?.({ target: req } as unknown as Event);
          return;
        }
        let stores = databases.get(name);
        const isNew = stores === undefined;
        if (!stores) {
          stores = new Map<string, InMemoryStore>();
          databases.set(name, stores);
        }
        const activeStores = stores;

        const db = {
          objectStoreNames: {
            contains(storeName: string): boolean {
              return activeStores.has(storeName);
            }
          },
          createObjectStore(storeName: string, options?: IDBObjectStoreParameters): IDBObjectStore {
            const keyPath = typeof options?.keyPath === 'string' ? options.keyPath : 'id';
            const store: InMemoryStore = { keyPath, records: new Map<string, unknown>() };
            activeStores.set(storeName, store);
            return createObjectStoreWrapper(store);
          },
          transaction(storeName: string): IDBTransaction {
            const store = activeStores.get(storeName);
            if (!store) {
              throw new Error(`Object store "${storeName}" does not exist in DB "${name}".`);
            }
            const tx: {
              oncomplete: ((ev: Event) => void) | null;
              onerror: ((ev: Event) => void) | null;
              objectStore: (requested: string) => IDBObjectStore;
            } = {
              oncomplete: null,
              onerror: null,
              objectStore: (requested: string): IDBObjectStore => {
                const target = activeStores.get(requested);
                if (!target) {
                  throw new Error(`Object store "${requested}" not found.`);
                }
                return createObjectStoreWrapper(target);
              }
            };
            queueMicrotask(() => {
              tx.oncomplete?.({ target: tx } as unknown as Event);
            });
            return tx as unknown as IDBTransaction;
          },
          close(): void {
            // No-op in memory harness
          },
          onerror: null as ((ev: Event) => void) | null
        } as unknown as IDBDatabase;

        req.result = db;
        if (isNew) {
          req.onupgradeneeded?.({ target: req } as unknown as IDBVersionChangeEvent);
        }
        req.onsuccess?.({ target: req } as unknown as Event);
      });

      return req as unknown as IDBOpenDBRequest;
    }
  } as unknown as IDBFactory;

  return {
    indexedDB,
    reset(): void {
      databases.clear();
      failOpenError = null;
    },
    setFailOpenError(err: Error | null): void {
      failOpenError = err;
    }
  };
}
