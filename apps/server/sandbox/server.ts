import { createFakePlatforms, createFakeState } from './platforms.ts';

const port = Number(process.env.SANDBOX_PORT ?? 4999);
createFakePlatforms(createFakeState({ processingMs: 8_000, containerMs: 6_000, fetchMedia: true })).listen(port, () =>
  console.log(`Sandbox YouTube and Instagram on http://localhost:${port}. Nothing here reaches the real platforms.`),
);
