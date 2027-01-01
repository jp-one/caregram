export const DB_NAME = "caregram";
export const DB_VERSION = 1;
export const STORE_NAME = "state";
export const DSL_KEY = "dsl";
export const EDITOR_SIZE_KEY = "editorSizePercent";

export interface LocalState {
  dsl?: string;
  editorSizePercent?: number;
}

const dbPromiseCache = new WeakMap<IDBFactory, Promise<IDBDatabase>>();

export function normalizeStoredDsl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }
  return value;
}

export function normalizeStoredEditorSize(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  if (value <= 0 || value >= 100) {
    return undefined;
  }
  return Math.round(value * 100) / 100;
}

function getIdbFactory(override?: IDBFactory): IDBFactory | undefined {
  if (override) return override;
  if (typeof indexedDB !== "undefined") return indexedDB;
  return undefined;
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  const cached = dbPromiseCache.get(factory);
  if (cached) return cached;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (err) {
      dbPromiseCache.delete(factory);
      reject(err);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        dbPromiseCache.delete(factory);
        db.close();
      };
      db.onclose = () => {
        dbPromiseCache.delete(factory);
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromiseCache.delete(factory);
      reject(request.error ?? new Error("ローカルデータベースを開けませんでした"));
    };

    request.onblocked = () => {
      dbPromiseCache.delete(factory);
      reject(new Error("ローカルデータベースが別タブでブロックされています"));
    };
  });

  dbPromiseCache.set(factory, promise);
  return promise;
}

function runRead<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error ?? new Error("ローカルデータベースの読み込みに失敗しました"));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("ローカルデータベースの更新に失敗しました"));
    tx.onabort = () => reject(tx.error ?? new Error("ローカルデータベースの更新が中断されました"));
  });
}

export async function loadLocalState(idbFactory?: IDBFactory): Promise<LocalState> {
  const factory = getIdbFactory(idbFactory);
  if (!factory) return {};

  try {
    const db = await openDatabase(factory);
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const [, rawDsl, rawEditorSize] = await Promise.all([
      waitForTransaction(tx),
      runRead<unknown>(store, DSL_KEY),
      runRead<unknown>(store, EDITOR_SIZE_KEY),
    ]);

    const dsl = normalizeStoredDsl(rawDsl);
    const editorSizePercent = normalizeStoredEditorSize(rawEditorSize);
    return {
      ...(dsl !== undefined ? { dsl } : {}),
      ...(editorSizePercent !== undefined ? { editorSizePercent } : {}),
    };
  } catch {
    return {};
  }
}

export async function saveStoredDsl(dsl: string, idbFactory?: IDBFactory): Promise<boolean> {
  const factory = getIdbFactory(idbFactory);
  if (!factory) return false;

  try {
    const db = await openDatabase(factory);
    const tx = db.transaction(STORE_NAME, "readwrite");
    const txDone = waitForTransaction(tx);
    tx.objectStore(STORE_NAME).put(dsl, DSL_KEY);
    await txDone;
    return true;
  } catch {
    return false;
  }
}

export async function saveStoredEditorSize(percent: number, idbFactory?: IDBFactory): Promise<boolean> {
  const normalized = normalizeStoredEditorSize(percent);
  if (normalized === undefined) return false;

  const factory = getIdbFactory(idbFactory);
  if (!factory) return false;

  try {
    const db = await openDatabase(factory);
    const tx = db.transaction(STORE_NAME, "readwrite");
    const txDone = waitForTransaction(tx);
    tx.objectStore(STORE_NAME).put(normalized, EDITOR_SIZE_KEY);
    await txDone;
    return true;
  } catch {
    return false;
  }
}

export async function clearLocalState(idbFactory?: IDBFactory): Promise<boolean> {
  const factory = getIdbFactory(idbFactory);
  if (!factory) return false;

  try {
    const db = await openDatabase(factory);
    const tx = db.transaction(STORE_NAME, "readwrite");
    const txDone = waitForTransaction(tx);
    tx.objectStore(STORE_NAME).clear();
    await txDone;
    return true;
  } catch {
    return false;
  }
}
