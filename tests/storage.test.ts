import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearLocalState,
  DB_NAME,
  DSL_KEY,
  EDITOR_SIZE_KEY,
  loadLocalState,
  normalizeStoredDsl,
  normalizeStoredEditorSize,
  saveStoredDsl,
  saveStoredEditorSize,
  STORE_NAME,
} from "../src/storage";

function createFakeIndexedDB(): {
  factory: IDBFactory;
  stores: Map<string, Map<IDBValidKey, unknown>>;
} {
  const stores = new Map<string, Map<IDBValidKey, unknown>>();

  const db = {
    onversionchange: null as (() => void) | null,
    onclose: null as (() => void) | null,
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => {
      if (!stores.has(name)) {
        stores.set(name, new Map());
      }
      return {} as IDBObjectStore;
    },
    close: () => {
      db.onclose?.();
    },
    transaction: (storeName: string, mode: IDBTransactionMode) => {
      const data = stores.get(storeName);
      if (!data) {
        throw new Error(`Object store not found: ${storeName}`);
      }

      let pending = 0;
      let finished = false;
      const tx = {
        mode,
        error: null as DOMException | null,
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: () => store,
      };

      const maybeComplete = () => {
        if (!finished && pending === 0) {
          finished = true;
          queueMicrotask(() => tx.oncomplete?.());
        }
      };

      const makeRequest = <T>(executor: () => T) => {
        pending += 1;
        const req = {
          result: undefined as unknown as T,
          error: null as DOMException | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          try {
            req.result = executor();
            req.onsuccess?.();
          } catch (err) {
            req.error = err as DOMException;
            tx.error = err as DOMException;
            req.onerror?.();
            if (!finished) {
              finished = true;
              tx.onerror?.();
            }
            return;
          } finally {
            pending -= 1;
          }
          maybeComplete();
        });
        return req;
      };

      const store = {
        get: (key: IDBValidKey) => makeRequest(() => data.get(key)),
        put: (value: unknown, key: IDBValidKey) =>
          makeRequest(() => {
            if (mode !== "readwrite") {
              throw new Error("Transaction is readonly");
            }
            data.set(key, value);
            return key;
          }),
        clear: () =>
          makeRequest(() => {
            if (mode !== "readwrite") {
              throw new Error("Transaction is readonly");
            }
            data.clear();
          }),
      };

      return tx as unknown as IDBTransaction;
    },
  };

  const factory = {
    open: (name: string) => {
      assert.equal(name, DB_NAME);
      const req = {
        result: db as unknown as IDBDatabase,
        error: null as DOMException | null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (!stores.has(STORE_NAME)) {
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return { factory, stores };
}

function createFailingIndexedDB(): IDBFactory {
  return {
    open: () => {
      const req = {
        result: null,
        error: new Error("blocked") as unknown as DOMException,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        req.onerror?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

test("normalizeStoredDsl accepts non-empty strings and rejects invalid values", () => {
  assert.equal(normalizeStoredDsl("version: 1\npersons: {}\n"), "version: 1\npersons: {}\n");
  assert.equal(normalizeStoredDsl(""), undefined);
  assert.equal(normalizeStoredDsl("   \n\t "), undefined);
  assert.equal(normalizeStoredDsl(null), undefined);
  assert.equal(normalizeStoredDsl(undefined), undefined);
  assert.equal(normalizeStoredDsl(123), undefined);
});

test("normalizeStoredEditorSize validates percentage bounds and rounds to 2 decimals", () => {
  assert.equal(normalizeStoredEditorSize(42), 42);
  assert.equal(normalizeStoredEditorSize(37.456), 37.46);
  assert.equal(normalizeStoredEditorSize(0), undefined);
  assert.equal(normalizeStoredEditorSize(100), undefined);
  assert.equal(normalizeStoredEditorSize(-5), undefined);
  assert.equal(normalizeStoredEditorSize(120), undefined);
  assert.equal(normalizeStoredEditorSize(Number.NaN), undefined);
  assert.equal(normalizeStoredEditorSize(Number.POSITIVE_INFINITY), undefined);
  assert.equal(normalizeStoredEditorSize("42"), undefined);
});

test("load/save/clear round-trips DSL and editor size via IndexedDB", async () => {
  const { factory, stores } = createFakeIndexedDB();

  assert.deepEqual(await loadLocalState(factory), {});

  const dsl = "version: 1\npersons:\n  p1: { sex: F, self: true }\n";
  assert.equal(await saveStoredDsl(dsl, factory), true);
  assert.equal(await saveStoredEditorSize(55.129, factory), true);

  const loaded = await loadLocalState(factory);
  assert.deepEqual(loaded, {
    dsl,
    editorSizePercent: 55.13,
  });

  // Invalid editor size is ignored without overwriting valid saved value
  assert.equal(await saveStoredEditorSize(150, factory), false);
  assert.equal((await loadLocalState(factory)).editorSizePercent, 55.13);

  // Raw store keys match constants
  assert.equal(stores.get(STORE_NAME)?.get(DSL_KEY), dsl);
  assert.equal(stores.get(STORE_NAME)?.get(EDITOR_SIZE_KEY), 55.13);

  // Clear removes both entries
  assert.equal(await clearLocalState(factory), true);
  assert.deepEqual(await loadLocalState(factory), {});
});

test("storage operations fail gracefully when IndexedDB open fails or is absent", async () => {
  const failingFactory = createFailingIndexedDB();

  assert.deepEqual(await loadLocalState(failingFactory), {});
  assert.equal(await saveStoredDsl("version: 1", failingFactory), false);
  assert.equal(await saveStoredEditorSize(40, failingFactory), false);
  assert.equal(await clearLocalState(failingFactory), false);

  // When no global indexedDB exists in Node
  assert.deepEqual(await loadLocalState(), {});
  assert.equal(await saveStoredDsl("version: 1"), false);
  assert.equal(await saveStoredEditorSize(40), false);
  assert.equal(await clearLocalState(), false);
});
