import { AsyncLocalStorage } from 'node:async_hooks';

// A proof never survives the serialized job that obtained it.
export const browserReadScope = new AsyncLocalStorage<WeakSet<object>>();
