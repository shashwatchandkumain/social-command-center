import postgres, { type ISql, type Sql, type TransactionSql } from 'postgres';

/** The pool, a transaction, or a reserved connection. */
export type Db = ISql;
export type { Sql, TransactionSql };

export function connect(url: string, options: { ssl: boolean; max?: number }): Sql {
  return postgres(url, {
    // A free Supabase project takes 15 connections, and during an update the old and the new server overlap.
    max: options.max ?? 7,
    ssl: options.ssl ? 'require' : false,
    // Prepared statements halve the trips to the database. Supabase's transaction pooler (port 6543) does not support them.
    prepare: !/:6543\b/.test(url),
    // Opening a connection takes several trips, so an open one is worth keeping for a while.
    idle_timeout: 15 * 60,
    connect_timeout: 20,
    onnotice: () => {},
    transform: { column: { from: postgres.toCamel, to: postgres.fromCamel }, undefined: null },
    // Sizes and counts in this schema are far below 2^53.
    types: { bigint: { to: 20, from: [20], serialize: (n: number) => String(n), parse: (s: string) => Number(s) } },
  });
}
