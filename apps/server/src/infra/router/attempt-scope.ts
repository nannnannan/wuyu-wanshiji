import { AsyncLocalStorage } from 'node:async_hooks';
import type { AttemptRecord } from './router.ts';

const scope = new AsyncLocalStorage<(attempt: AttemptRecord) => void>();
export function withModelAttempts<T>(receive: (attempt: AttemptRecord) => void, perform: () => T): T {
  return scope.run(receive, perform);
}
export function observeScopedAttempt(attempt: AttemptRecord): void {
  try { scope.getStore()?.(attempt); } catch { /* Telemetry cannot change routing decisions. */ }
}
