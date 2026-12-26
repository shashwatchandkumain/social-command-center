# Social Command Center

A private content calendar for one person: two YouTube channels and two Instagram accounts, everything planned and everything posted in one place.

- **Plan.** Click a day, write what it is, choose the accounts and the time. Drag a post to move it. No accounts, storage or payment needed.
- **Look back.** Connect the accounts, and up to 500 earlier posts of each appear with views, reach, likes and charts. Videos scheduled in YouTube Studio show up too.
- **One line is enough.** Type or say "Goa vlog kal shaam 7 baje dono insta" and the name, date, time and accounts fill themselves in. English, Hinglish and Hindi work.
- **What works.** Analytics shows your best days and hours, why a post took off or fell flat, and which hits are worth posting again on the other account. It goes by your own posts only, and stays quiet when a difference could be luck.
- **Videos.** Every series and part in four lists: Ideas, Making, Ready and Uploaded. Each account has its own state: ready, planned, uploaded or not wanted there. Videos that are already up tick themselves. One prompt gets the list from the chat where you make them, and pasting the answer updates it.
- **Plan from the list.** Choose a channel and a time, and pick from the finished videos that still have to go up there. The plan then holds the title, description, tags and caption, each with a copy button.
- **Ideas.** Write one down, or on a phone, share a Reel or a Short straight to it.
- **Notifications.** Reminders, posts that take off, new milestones and a Monday recap reach your phone or computer with the website closed.
- **Tick off by itself.** Post as you always do. The app finds the real post, matches it to your plan and shows its numbers there.
- **Automatic posting, if you want it.** Add file storage, upload once, and a background worker publishes through the official YouTube and Instagram APIs, whether or not your browser is open.

## Try it in five minutes, without real accounts

Sandbox mode runs small stand-ins for YouTube and Instagram on your computer. It is for looking around. It is refused in production, and nothing it does reaches the real platforms.

You need Node 22 or newer, and a free Supabase project ([step 1 of the setup guide](docs/SETUP.md)). An S3-compatible bucket is only needed to try uploads.

```bash
cd social-command-center
npm install
cp .env.example .env        # fill in the App and Supabase parts
npm run keygen              # paste the result into TOKEN_ENCRYPTION_KEY
```

In `.env`, uncomment `SANDBOX_PLATFORM_URL` and put any text in the `GOOGLE_…`, `META_APP_…` and `META_CONFIG_ID` values. Then:

```bash
npm run sandbox             # terminal 1: the stand-in platforms
npm run dev                 # terminal 2: http://localhost:5173
```

Put `[fail]` in a title or caption to see how a refused post looks.

## Go live

Follow [docs/SETUP.md](docs/SETUP.md). It covers Supabase, hosting, Google Cloud, the Meta app and, if you want automatic posting, storage. All of it works on free plans.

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

GitHub runs the type check, the build and all tests after every push. Render puts a version live only after they pass, so allow about two minutes for an update.

## Where things are

```
apps/web          React, TypeScript, Vite, Tailwind
apps/server       Express API, scheduler, YouTube and Instagram clients
  src/jobs        queue, publisher, account sync
  src/platforms   everything that talks to YouTube and Instagram
  sandbox         the stand-in platforms
packages/shared   types, validation and platform rules used by both
supabase          database migrations
docs              setup guide and architecture
```

How it works, and why the queue is Postgres and not Redis: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
