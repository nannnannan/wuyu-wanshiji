import { DatabaseSync, constants } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';
import { inTransaction } from './transaction.ts';
import type { Db, DbReader, ReadonlyDb, ReadonlyStatement } from './types.ts';

const rebuild = Symbol('schema rebuild');
type RebuildDb = Db & { [rebuild]<T>(perform: () => T): T };

/** Private to the DB module. The app-facing exec/run authorizer cannot disable foreign keys. */
export function inSchemaRebuild<T>(db: Db, perform: () => T): T {
  return (db as RebuildDb)[rebuild](perform);
}

const options = {
  timeout: 5_000,
  enableForeignKeyConstraints: true,
  enableDoubleQuotedStringLiterals: false,
  allowExtension: false,
} as const;

function enableDefense(connection: DatabaseSync): void {
  // Present in the pinned Node runtime, not yet declared by the installed Node 24 type snapshot.
  if (!('enableDefensive' in connection) || typeof connection.enableDefensive !== 'function') {
    throw new Error('The installed Node SQLite adapter does not support defensive mode');
  }
  connection.enableDefensive(true);
}

function readStatement(statement: StatementSync): ReadonlyStatement {
  return { get: statement.get.bind(statement), all: statement.all.bind(statement) };
}

function readerMethods(connection: DatabaseSync): DbReader {
  return {
    prepare: (sql) => Object.freeze(readStatement(connection.prepare(sql))),
    get: (sql, ...params) => connection.prepare(sql).get(...params),
    all: (sql, ...params) => connection.prepare(sql).all(...params),
    close: () => connection.close(),
  };
}

export function openReadonlyDb(file: string): ReadonlyDb {
  if (file === ':memory:') throw new Error('A read-only database must already exist on disk');
  const connection = new DatabaseSync(file, { ...options, readOnly: true });
  try {
    enableDefense(connection);
    connection.exec('PRAGMA recursive_triggers = ON; PRAGMA query_only = ON;');
    const allowedPragmas = new Set([
      'data_version', // FTS5 reads this internally when checking its index.
      'foreign_keys', 'journal_mode', 'user_version', 'query_only', 'recursive_triggers',
      'foreign_key_check', 'quick_check',
    ]);
    connection.setAuthorizer((action, arg1, arg2) => {
      if (action === constants.SQLITE_SELECT || action === constants.SQLITE_READ
        || action === constants.SQLITE_FUNCTION || action === constants.SQLITE_RECURSIVE) return constants.SQLITE_OK;
      if (action === constants.SQLITE_PRAGMA && arg2 === null && arg1 !== null
        && allowedPragmas.has(arg1.toLowerCase())) return constants.SQLITE_OK;
      return constants.SQLITE_DENY;
    });
    return Object.freeze({ access: 'read', ...readerMethods(connection) });
  } catch (error) {
    connection.close();
    throw error;
  }
}

export function openWritableDb(file: string): Db {
  const connection = new DatabaseSync(file, options);
  try {
    enableDefense(connection);
    connection.exec('PRAGMA recursive_triggers = ON;');
    const mode = connection.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode;
    if (mode !== 'wal' && file !== ':memory:') throw new Error('Could not enable WAL on writable database');
    // A caller using the write capability must not turn off the constraints used by the ledgers.
    const protectedPragmas = new Set(['foreign_keys', 'recursive_triggers', 'journal_mode']);
    let togglingForeignKeys = false;
    connection.setAuthorizer((action, arg1, arg2) =>
      action === constants.SQLITE_PRAGMA && arg2 !== null && arg1 !== null && protectedPragmas.has(arg1.toLowerCase())
        && !(togglingForeignKeys && arg1.toLowerCase() === 'foreign_keys')
        ? constants.SQLITE_DENY : constants.SQLITE_OK);
    const foreignKeys = (enabled: boolean) => {
      togglingForeignKeys = true;
      try { connection.exec(enabled ? 'PRAGMA foreign_keys = ON' : 'PRAGMA foreign_keys = OFF'); }
      finally { togglingForeignKeys = false; }
    };
    const db: RebuildDb = {
      access: 'write',
      ...readerMethods(connection),
      get isTransaction() { return connection.isTransaction; },
      prepare: (sql) => {
        const statement = connection.prepare(sql);
        return Object.freeze({ ...readStatement(statement), run: statement.run.bind(statement) });
      },
      run: (sql, ...params) => connection.prepare(sql).run(...params),
      exec: (sql) => connection.exec(sql),
      transaction: (perform) => inTransaction(db, perform),
      [rebuild]: (perform) => {
        if (connection.isTransaction) throw new Error('World schema rebuild must start outside a transaction');
        foreignKeys(false);
        try {
          return db.transaction(() => {
            const result = perform();
            if (db.get('PRAGMA foreign_key_check')) throw new Error('World rebuild violates a foreign key');
            return result;
          });
        } finally { foreignKeys(true); }
      },
    };
    return Object.freeze(db);
  } catch (error) {
    connection.close();
    throw error;
  }
}
