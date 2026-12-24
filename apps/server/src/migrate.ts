import { connect } from './db.ts';
import { migrate } from './migrations.ts';
import { MIGRATIONS_DIR } from './paths.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const sql = connect(url, { ssl: !['false', '0'].includes(process.env.DATABASE_SSL ?? 'true'), max: 1 });
const applied = await migrate(sql, MIGRATIONS_DIR);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'The database is already up to date.');
await sql.end();
