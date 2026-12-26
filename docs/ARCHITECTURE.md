# Architecture

```
Browser ──────────────► Website (Vercel, or served by the API)
   │                        │  /api/* is passed on to
   │                        ▼
   │                    API (Express) ──► Supabase Auth
   │                        │
   │                        ▼
   │                    Supabase Postgres  ◄── Worker ──► YouTube Data / Analytics API
   │                    (posts, jobs, keys)      │   └──► Instagram API
   │  files go straight to storage               │
   └──────────────────► R2 / S3 bucket ◄─────────┘
```

The worker runs inside the API process by default. Set `WORKER_MODE=separate` to run it as its own service. Running several at once is safe.

## Decisions that differ from the brief

**The queue lives in Postgres, not Redis with BullMQ.** Scheduling a post writes the post and its job in one transaction, so there can never be a post without a job, or a job for a post that was not saved. With Redis those are two systems that can disagree after a crash, and a Redis restart without persistence loses the schedule. At four accounts the throughput advantage of Redis does not matter, and this is one service less to pay for and look after.

**The browser never talks to Supabase.** Sign-in goes through the API, which keeps the session in `httpOnly` cookies. JavaScript on the page cannot read them, and nothing is stored in `localStorage`. This is why the website and API must share one address: Vercel passes `/api/*` on, or the API serves the website itself.

**Database tables are in their own `scc` schema** with no rights for Supabase's `anon` and `authenticated` roles. Row level security is also on for every table, so a table exposed by mistake still shows each user only their own rows. The API filters every query by the signed-in user as well.

**Files go from the browser to storage in 16 MB parts** with signed links. The API never carries the video, an interrupted upload continues where it stopped, and only the server decides file names, types and size limits.

## Plans and real posts

A *plan* is a post you make yourself: a title, a time and an account, without a file. It needs no connection and no storage.

**Every sync reads what is really on the account**: all posts the first time and once a week (up to 500), otherwise the latest 50. YouTube also returns private videos with a release time, which is how videos scheduled in YouTube Studio reach the calendar. Those stay in YouTube's hands. They can be moved from here, which changes the release time on YouTube and nothing else, and they are never made private again once they are live. The next sync is set for just after the next release. Instagram offers no such list, so posts scheduled in its own app cannot be shown.

**A newly found post is matched with an open plan** on the same account, in this order:

1. the link you gave when ticking it off;
2. a similar title or caption: at least two shared words, and most of the words in the plan, within three days of it;
3. the time: from three hours before the plan to a day after it. The closest pair wins, and each post answers at most one plan.

The matched plan becomes the real post, with its title, link and numbers, and remembers what was planned. **Separate them** undoes it for good: both stand on their own afterwards.

## How a post gets published automatically

Each account in a post is its own *target* with its own caption, time, status and job. One failing never holds up another.

1. The worker looks every two seconds for jobs that are due and claims one with `FOR UPDATE SKIP LOCKED`. It holds a two-minute lease and renews it while it works.
2. If the worker dies, the lease runs out and another worker continues from the last saved step.
3. Each claim has its own token. A worker that lost its lease can no longer write results.
4. A unique index allows only one live job per target.

**Avoiding duplicates.** The upload session (YouTube) or container (Instagram) is saved before it is used. After a crash or a lost answer, the worker first asks the platform what became of that session or container, and only then continues. It never starts a second upload while the first may still have gone through.

**YouTube.** The video is uploaded as private ahead of time (60 minutes by default, adjustable in Settings) with `publishAt` set, and YouTube releases it at the exact second. The worker then confirms it is live. Unlisted and private videos, and posts scheduled at the last moment, are held until their time and then uploaded.

**Instagram.** The container is prepared about 15 minutes early, and published at the scheduled time. Meta downloads the file from storage through a signed link.

**Failures.** Temporary problems are retried with growing pauses. Permanent ones, such as a refused file, fail straight away with the reason in plain words and a Retry button. Running out of a daily allowance waits for the allowance to return. A post that could not go out within 6 hours of its time (adjustable) is marked missed and is not posted late without you knowing.

**Manual posts.** For an account that cannot publish through the API you can choose "Remind me". It then works like a plan, with the file and caption ready to copy.

**Published** means one of two things, and the post says which: the platform confirmed it, or you ticked it off yourself. The app never claims a post is live on its own.

## What works, and good times to post

`lib/patterns.ts` compares every post with the median of the posts from the same account around the same date, so growth over the months does not look like a good hour. A weekday, time of day, length or title word is reported only when it has at least 5 posts in it, the account has at least 12, and the difference passes a significance test (3 standard errors, 3.6 for title words because many are tried). In simulations of accounts without any pattern, between 10% and 23% still showed one, so a finding is a hint and not a proof. `packages/shared/src/timing.ts` turns the same numbers into the suggested times in the plan box. Without a clear best time it offers the usual posting hour and says so.

## The list of videos

A video is a row in `scc.ideas`. `packages/shared/src/videos.ts` reads a pasted answer entry by entry, so words around it, a missing end or one broken entry do not cost the rest. An import adds and fills in, and never deletes. The same series and part number is the same video. `scc.idea_uploads` holds only what the user said about an account. A post made from the list keeps the video in `scc.posts.idea_id`, and that link decides. Without either, `lib/same-video.ts` looks for a post with that title, or an Instagram caption that starts the same way, each time the list is read. It wants 80% of the words to agree and never mixes up part numbers. “Not uploaded” takes back what was found until then, and a later upload counts again.

## Notifications

Every notification is a row in `scc.notifications`. `services/push.ts` sends new rows to the devices that turned them on, using the Web Push standard. No account or key is needed: the server makes its own key pair at first use and stores it encrypted in `scc.server_keys`. Rows are claimed through `pushed_at`, so two workers never send one twice. Good news waits for 9 am to 9 pm local time, and reminders older than 30 minutes are dropped. Only the delivery hosts of the browser makers (`PUSH_HOSTS`) are accepted, so the server cannot be pointed at another address.

## Security

| Concern | How it is handled |
| --- | --- |
| Who can sign in | Supabase Auth, plus the `ALLOWED_EMAILS` list checked on every request |
| Platform access keys | AES-256-GCM, bound to the account row they belong to. Never sent to the browser |
| OAuth | One-time `state`, stored as a hash, valid for 15 minutes and tied to the user. PKCE for Google |
| CSRF | `SameSite=Lax` cookies and an origin check on every change |
| Account and post IDs | Looked up together with the signed-in user, never trusted alone |
| Input | Validated with Zod on the server, with the same platform rules as the form |
| Files | Type and size checked before the upload, size and first bytes checked again after it |
| Rate limits | General limit on the API, stricter on sign-in |
| Logs | Tokens, cookies and signed links are removed |

## Limits you should know about

- **YouTube allows 100 API uploads a day** per Google Cloud project by default.
- **YouTube community posts, end screens and cards** are not offered by the API.
- **Instagram needs a professional account** (Creator or Business). Personal accounts can be planned for, but not connected.
- **Instagram music, stickers, polls and links in Stories** are not offered by the API.
- **Instagram Reels** can be up to 15 minutes and 300 MB through the API. Images must be JPEG; the form says so before you schedule.
- **Published posts are edited on the platform itself**, not here.
- **Analytics** show what each platform returns, and a number it does not give is shown as missing, never as zero.
  - YouTube views, likes and comments are current. Subscribers, watch time and shares arrive two to three days later.
  - YouTube impressions come as one file per day from the Reporting API, starting a day or two after connecting. A video gets a total only when no day since it was published is missing, so older videos have none.
  - Instagram does not say how many followers a Reel brought. It does for feed photos. For a Reel, the app shows how the whole account's followers moved on the day of posting and the next, and says so.
  - Instagram has no history of follower counts either, so they are recorded from the day you connect.
  - Reach over several days is each day's reach added up. Someone reached on two days counts twice.
  - Results are collected every six hours for the 50 latest posts of each account, and once a week for up to 500. A free server that sleeps catches up when you open the app. Stories are left out, because their numbers disappear after 24 hours.

## Speed and safety nets

- **Opening the site.** The browser keeps the last answers (`lib/saved.ts`), so the next visit starts with them and refreshes in the background. No session or token is in there, and signing out empties it. This does for one person what a Redis cache would do for many, without another service.
- **Lists** come a page at a time. Actions show their result before the server has answered and are taken back if it refuses (`lib/optimistic.ts`).
- **Logs.** Every answer has an `x-request-id`. Answers slower than 1.5 seconds and errors are logged with it. **Settings → System status** shows the time within which 95 of 100 answers are ready.
- **Updates.** GitHub runs the type check, the build and every test after each push (`.github/workflows/check.yml`). Render deploys only what passed, and keeps the running version if the new one does not answer on `/health`.
