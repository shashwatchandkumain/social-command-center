import { loadConfig } from './config.ts';
import { createApp } from './context.ts';
import { startWorker } from './jobs/runner.ts';
import { migrate } from './migrations.ts';
import { MIGRATIONS_DIR, WEB_DIR } from './paths.ts';
import { createServer, createSetupServer } from './server.ts';

const loaded = loadConfig();
if ('problems' in loaded) {
  console.error('The server cannot start normally. Fix these settings:');
  for (const p of loaded.problems) console.error(`  ${p.name}: ${p.problem}`);
  const port = Number(process.env.PORT) || 4000;
  createSetupServer(loaded.problems, process.env.SERVE_WEB === 'true' ? WEB_DIR : undefined).listen(port, () =>
    console.error(`Setup page is being served on port ${port}.`),
  );
} else {
  const { config } = loaded;
  const app = createApp(config);
  if (config.AUTO_MIGRATE) {
    const applied = await migrate(app.sql, MIGRATIONS_DIR);
    if (applied.length) app.log.info({ applied }, 'Database updated');
  }
  if (config.sandbox) app.log.warn('SANDBOX MODE: posts go to a local simulator, not to YouTube or Instagram');
  const server = createServer(app, config.SERVE_WEB ? WEB_DIR : undefined).listen(config.PORT, () =>
    app.log.info(`API listening on port ${config.PORT}`),
  );
  const worker = config.WORKER_MODE === 'embedded' ? startWorker(app) : null;

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down');
    server.close();
    await worker?.stop();
    await app.sql.end({ timeout: 5 });
    process.exit(0);
  };
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => void shutdown(s));
}
