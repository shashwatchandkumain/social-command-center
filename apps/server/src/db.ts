import postgres, { type ISql, type Sql, type TransactionSql } from 'postgres';

/** The pool, a transaction, or a reserved connection. */
export type Db = ISql;
export type { Sql, TransactionSql };

export function connect(url: string, options: { ssl: boolean; max?: number }): Sql {
  return postgres(url, {
    max: options.max ?? 10,
    ssl: options.ssl ? 'require' : false,
    // Supabase's transaction pooler does not support prepared statements.
    prepare: false,
    idle_timeout: 60,
    connect_timeout: 20,
    onnotice: () => {},
    transform: { column: { from: postgres.toCamel, to: postgres.fromCamel }, undefined: null },
    // Sizes and counts in this schema are far below 2^53.
    types: { bigint: { to: 20, from: [20], serialize: (n: number) => String(n), parse: (s: string) => Number(s) } },
  });
}
