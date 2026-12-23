import { loadConfig } from './config.ts';
import { createApp } from './context.ts';
import { startWorker } from './jobs/runner.ts';
import { migrate } from './migrations.ts';
import { MIGRATIONS_DIR } from './paths.ts';

const loaded = loadConfig();
if ('problems' in loaded) {
  for (const p of loaded.problems) console.error(`${p.name}: ${p.problem}`);
  process.exit(1);
}
const { config } = loaded;
const app = createApp(config);
if (config.AUTO_MIGRATE) await migrate(app.sql, MIGRATIONS_DIR);
const worker = startWorker(app);

const shutdown = async () => {
  await worker.stop();
  await app.sql.end({ timeout: 5 });
  process.exit(0);
};
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => void shutdown());
