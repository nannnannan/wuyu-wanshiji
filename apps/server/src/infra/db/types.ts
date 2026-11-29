export type DbValue = null | string | number | bigint | Uint8Array;
export type DbRow = Readonly<Record<string, DbValue>>;
export type DbNamedBindings = Readonly<Record<string, DbValue>>;
export type DbRunResult = { changes: number | bigint; lastInsertRowid: number | bigint };

export interface ReadonlyStatement {
  get(...params: DbValue[]): DbRow | undefined;
  get(named: DbNamedBindings, ...params: DbValue[]): DbRow | undefined;
  all(...params: DbValue[]): DbRow[];
  all(named: DbNamedBindings, ...params: DbValue[]): DbRow[];
}

export interface DbStatement extends ReadonlyStatement {
  run(...params: DbValue[]): DbRunResult;
  run(named: DbNamedBindings, ...params: DbValue[]): DbRunResult;
}

export interface DbReader {
  prepare(sql: string): ReadonlyStatement;
  get(sql: string, ...params: DbValue[]): DbRow | undefined;
  all(sql: string, ...params: DbValue[]): DbRow[];
  close(): void;
}

export interface ReadonlyDb extends DbReader {
  readonly access: 'read';
}

export interface Db extends DbReader {
  readonly access: 'write';
  readonly isTransaction: boolean;
  prepare(sql: string): DbStatement;
  run(sql: string, ...params: DbValue[]): DbRunResult;
  exec(sql: string): void;
  transaction<T>(perform: () => T): T;
}
