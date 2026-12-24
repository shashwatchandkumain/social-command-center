import { createFakePlatforms, createFakeState } from './platforms.ts';

const port = Number(process.env.SANDBOX_PORT ?? 4999);
createFakePlatforms(createFakeState({ processingMs: 8_000, containerMs: 6_000, fetchMedia: true, failWord: '[fail]' })).listen(port, (err) => {
  if (err) throw err;
  console.log(`Sandbox YouTube and Instagram on http://localhost:${port}. Nothing here reaches the real platforms.\nPut [fail] in a title or caption to see a refused post.`);
});
