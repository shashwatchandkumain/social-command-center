# Social Command Center

A private publishing desk for one person: two YouTube channels and two Instagram accounts, one calendar, one place to upload, schedule and see what went out.

Upload a video, pick the accounts, write a different caption for each, choose a time, press Schedule. A background worker publishes it through the official YouTube and Instagram APIs, whether or not your browser is open.

## Try it in five minutes, without real accounts

Sandbox mode runs small stand-ins for YouTube and Instagram on your computer. It is for looking around. It is refused in production, and nothing it does reaches the real platforms.

You need Node 22 or newer, a free Supabase project and an S3-compatible bucket ([steps 1 and 2 of the setup guide](docs/SETUP.md)).

```bash
cd social-command-center
npm install
cp .env.example .env        # fill in the App, Supabase and Storage parts
npm run keygen              # paste the result into TOKEN_ENCRYPTION_KEY
```

In `.env`, uncomment `SANDBOX_PLATFORM_URL` and put any text in the four `GOOGLE_…` and `INSTAGRAM_…` values. Then:

```bash
npm run sandbox             # terminal 1: the stand-in platforms
npm run dev                 # terminal 2: http://localhost:5173
```

Put `[fail]` in a title or caption to see how a refused post looks.

## Go live

Follow [docs/SETUP.md](docs/SETUP.md). It covers Supabase, storage, Google Cloud, the Meta app, hosting and GitHub, in order.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | API with the scheduler, and the website with live reload |
| `npm run build` | Builds the website and the server |
| `npm start` | Runs the built server |
| `npm run start:worker` | Runs the scheduler on its own (with `WORKER_MODE=separate`) |
| `npm run db:migrate` | Creates or updates the tables (also happens at start-up) |
| `npm run keygen` | Prints a new encryption key |
| `npm run typecheck` | Checks types in every package |
| `npm test` | Runs every test |

The server tests need a local Postgres. They use `TEST_DATABASE_URL`, or `postgres://postgres:postgres@localhost:5432/postgres`, and create and drop their own temporary databases.

## Where things are

```
apps/web          React, TypeScript, Vite, Tailwind
apps/server       Express API, scheduler, YouTube and Instagram clients
  src/jobs        queue, publisher, account sync
  src/platforms   everything that talks to YouTube and Instagram
  sandbox         the stand-in platforms
packages/shared   types, validation and platform rules used by both
supabase          database migration
docs              setup guide and architecture
```

How it works, and why the queue is Postgres and not Redis: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

This folder is independent of the IPO Capital OS app in the rest of the repository. Neither uses the other's code, build, tests or database tables.
