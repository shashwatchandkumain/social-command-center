import { build } from 'esbuild';

// Our own code (including the shared package) is bundled; npm packages stay in node_modules.
await build({
  entryPoints: ['src/index.ts', 'src/worker.ts', 'src/migrate.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  plugins: [
    {
      name: 'external-packages',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.startsWith('@scc/') || args.kind === 'entry-point' ? undefined : { path: args.path, external: true }));
      },
    },
  ],
});
