import { prepareDatabase } from './boot.ts';
import { loadConfig } from './config.ts';
import { createApp } from './context.ts';
import { startWorker } from './jobs/runner.ts';

const loaded = loadConfig();
if ('problems' in loaded) {
  for (const p of loaded.problems) console.error(`${p.name}: ${p.problem}`);
  process.exit(1);
}
const { config } = loaded;
const app = createApp(config);
await prepareDatabase(app);
const worker = startWorker(app);

const shutdown = async () => {
  await worker.stop();
  await app.sql.end({ timeout: 5 });
  process.exit(0);
};
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => void shutdown());
