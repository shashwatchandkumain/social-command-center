import { prepareDatabase } from './boot.ts';
import { loadConfig } from './config.ts';
import { createApp } from './context.ts';
import { startWorker } from './jobs/runner.ts';
import { WEB_DIR } from './paths.ts';
import { createServer, createSetupServer } from './server.ts';

const loaded = loadConfig();
if ('problems' in loaded) {
  console.error('The server cannot start normally. Fix these settings:');
  for (const p of loaded.problems) console.error(`  ${p.name}: ${p.problem}`);
  const port = Number(process.env.PORT) || 4000;
  createSetupServer(loaded.problems, process.env.SERVE_WEB === 'true' ? WEB_DIR : undefined).listen(port, (err) => {
    if (err) throw err;
    console.error(`Setup page is being served on port ${port}.`);
  });
} else {
  const { config } = loaded;
  const app = createApp(config);
  const webDir = config.SERVE_WEB ? WEB_DIR : undefined;
  await prepareDatabase(app, { port: config.PORT, webDir });
  if (config.sandbox) app.log.warn('SANDBOX MODE: posts go to a local simulator, not to YouTube or Instagram');
  const server = createServer(app, webDir).listen(config.PORT, (err) => {
    // Express reports a taken port here instead of stopping the process.
    if (err) throw err;
    app.log.info(`API listening on port ${config.PORT}`);
  });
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
