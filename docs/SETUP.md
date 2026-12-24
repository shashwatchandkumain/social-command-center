# Setup guide

From nothing to publishing on your own accounts. Do the steps in order; each ends with values to copy into your environment. Menu names on these sites change now and then, so look for the closest match.

| Step | You get | Needed for |
| --- | --- | --- |
| [1. Supabase](#1-supabase) | Database and sign-in | Everything |
| [2. Storage](#2-file-storage) | A place for your videos | Everything |
| [3. Run it locally](#3-run-it-on-your-computer) | The app on your computer | Optional |
| [4. Hosting](#4-put-it-online) | A web address | Instagram, and publishing while your computer is off |
| [5. Google Cloud](#5-youtube) | YouTube publishing and analytics | YouTube |
| [6. Meta](#6-instagram) | Instagram publishing and insights | Instagram |
| [7. First post](#7-first-real-post) | Proof that it works | |

Secrets belong in `.env` on your computer and in your host's environment settings. Never commit them, and never paste them into a chat or an issue.

## 1. Supabase

1. Create a project at [supabase.com](https://supabase.com). Choose a region near you, such as Mumbai, and save the database password.
2. **Database address.** Open **Connect** and copy the **Session pooler** URI (port `5432`) into `DATABASE_URL`. Replace `[YOUR-PASSWORD]`. If the password has characters like `@`, `#` or `/`, percent-encode them. Do not use the direct address: it works over IPv6 only on the free plan, and many hosts have no IPv6. Do not use the transaction pooler on port `6543`.
3. **Project address and key.** In the project settings, copy the project URL into `SUPABASE_URL` and the **publishable** key (`sb_publishable_…`, or the older `anon` key) into `SUPABASE_PUBLISHABLE_KEY`. The app never needs the secret or `service_role` key.
4. **Links in emails.** Under **Authentication → URL Configuration**, set **Site URL** to your `APP_URL`, and add these **Redirect URLs**:

   ```
   http://localhost:5173/auth/callback
   http://localhost:5173/auth/callback?next=reset
   https://YOUR-APP-ADDRESS/auth/callback
   https://YOUR-APP-ADDRESS/auth/callback?next=reset
   ```

5. **Email.** Supabase's built-in email only delivers to members of your Supabase organization, and only two messages an hour. That is enough if you sign up here with the same email you use for Supabase. Otherwise add your own SMTP sender under **Authentication → Emails**.

The tables are created the first time the server starts. To do it yourself, run `npm run db:migrate`.

After you have created your own login, you can turn off new sign-ups in Supabase. `ALLOWED_EMAILS` already keeps everyone else out.

## 2. File storage

Videos are too big for Supabase's free storage, which allows 50 MB per file. Cloudflare R2 has 10 GB free and charges nothing for downloads. Any S3-compatible storage works.

1. In Cloudflare, open **R2** and create a bucket, for example `social-media-files`. Leave it **private**. The app signs a temporary link whenever a file is needed.
2. Open **Manage API tokens** and create a token with **Object Read & Write** for this bucket only. Copy the values:

   ```
   S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   S3_REGION=auto
   S3_BUCKET=social-media-files
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   ```

3. Your browser uploads straight to the bucket, so the bucket has to allow it. In the bucket's **Settings → CORS policy**, paste this with your own address. No slash at the end.

   ```json
   [
     {
       "AllowedOrigins": ["http://localhost:5173", "https://YOUR-APP-ADDRESS"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

If uploads fail straight away, this policy is the first thing to check.

**Supabase Storage instead.** On a paid plan with a raised file limit, create a private bucket and S3 access keys in the Storage settings, and copy the endpoint and region shown there.

## 3. Run it on your computer

You need Node 22 or newer.

```bash
cd social-command-center
npm install
cp .env.example .env
npm run keygen        # paste into TOKEN_ENCRYPTION_KEY
```

Fill in `.env` with the values so far, and put your own email in `ALLOWED_EMAILS`. Then:

```bash
npm run dev
```

Open <http://localhost:5173> and create your login. If something is missing, the page tells you which setting. **Settings → System status** shows what is working.

Keep a copy of `TOKEN_ENCRYPTION_KEY` in your password manager. If it is lost or changed, the four accounts have to be connected again.

## 4. Put it online

The scheduler has to run all day, so it needs a host that runs a normal server. Vercel alone cannot do that: it can serve the website, but not the scheduler. Choose one:

| | **A. One service** (recommended) | **B. Vercel and a backend** |
| --- | --- | --- |
| Website | Served by the backend | Vercel |
| API and scheduler | Render or Railway | Render or Railway |
| Things to set up | 1 | 2 |

Both work the same for you. A has fewer parts that can break.

### GitHub

The code is in your repository, in the folder `social-command-center`. Merge its branch into `main`, or choose that branch when you connect a host. The existing workflow in `.github/workflows` only builds the IPO app at the top of the repository and does not touch this folder.

`.env` is ignored by Git. Before pushing changes of your own, `git status` should never list it.

### A. Render, everything in one service

You can do this without running anything on your own computer.

1. In [Render](https://render.com), choose **New → Blueprint** and pick the repository and branch.
2. Set **Blueprint Path** to `social-command-center/render.yaml`.
3. Fill in the values it asks for. Leave the Google and Instagram ones empty until steps 5 and 6.
4. When it is running, copy its address, such as `https://social-command-center.onrender.com`. Wherever this guide says `YOUR-APP-ADDRESS`, use yours.
5. Add that address in Supabase (step 1.4) and in the storage policy (step 2.3).
6. Render created `TOKEN_ENCRYPTION_KEY` for you. Copy it from the service's **Environment** page into your password manager.
7. `render.yaml` uses the free plan, so do the next part too. If you would rather pay for a server that never sleeps, change the plan to `starter` and skip it.

With your own domain, add `APP_URL` with that address under **Environment**.

**Keeping a free server awake.** A free Render service sleeps after 15 minutes without visitors, and a sleeping server publishes nothing. Your database can wake it. In Supabase, enable the `pg_cron` and `pg_net` extensions under **Database → Extensions**, then run this in the SQL editor:

```sql
select cron.schedule(
  'keep-social-command-center-awake',
  '*/5 * * * *',
  $$ select net.http_get(url := 'https://YOUR-APP-ADDRESS/health', timeout_milliseconds := 20000) $$
);
```

To stop it: `select cron.unschedule('keep-social-command-center-awake');`

Know the limits of the free route. Render gives 750 free hours a month, enough for one service that never sleeps, and may restart free services at any time. If the server was down at the scheduled minute, posts go out when it is back, up to 6 hours late by default.

**Traffic.** Videos for YouTube pass through the server, so each one counts as outbound traffic. Render's Hobby plan includes 5 GB a month and charges for more, or pauses free services when it runs out. Instagram videos do not count, because Meta collects them from storage. If you upload more than a few GB to YouTube each month, compare traffic prices before choosing a host.

### Railway, or any host that runs Docker

The `Dockerfile` contains the website, API and scheduler. On Railway: **New project → Deploy from GitHub**, set the service's **Root Directory** to `/social-command-center`, add the variables from `.env.example`, set the health check path to `/health`, and generate a domain for `APP_URL`. Turn off any "sleep when idle" option.

### B. Vercel for the website, Render or Railway for the backend

1. Set up the backend as above, but with `SERVE_WEB=false`.
2. In `vercel.json`, replace `https://REPLACE-WITH-YOUR-BACKEND.invalid` with the backend's address. Commit and push.
3. In Vercel, import the repository and set **Root Directory** to `social-command-center`. The rest is read from `vercel.json`. No environment variables or secrets go into Vercel.
4. Set `APP_URL` **on the backend** to the **Vercel** address, and use that address in Supabase, storage, Google and Meta as well.

The website calls `/api/…` on its own address, and Vercel passes it on. That is what keeps the sign-in cookies private to one site, so do not point the website at the backend directly. With storage other than R2 or Supabase, add its address to `media-src` and `connect-src` in `vercel.json`.

### A separate worker (optional)

One process is enough for four accounts. To split them, set `WORKER_MODE=separate` on the API and run a second service with the same variables and this command:

```bash
node apps/server/dist/worker.js
```

The app shows a warning at the top of every page if no worker has reported for a while.

## 5. YouTube

1. In the [Google Cloud console](https://console.cloud.google.com), create a project.
2. Under **APIs & Services → Library**, enable **YouTube Data API v3**, **YouTube Analytics API** and **YouTube Reporting API**. The last one is only for impressions; everything else works without it.
3. Open **Google Auth Platform** (formerly "OAuth consent screen"). Enter an app name and your email, and choose **External** as the audience.
4. Under **Data access**, add these two scopes:

   ```
   https://www.googleapis.com/auth/youtube.force-ssl
   https://www.googleapis.com/auth/yt-analytics.readonly
   ```

5. Under **Audience**, press **Publish app** so the status is **In production**. This matters: while it says *Testing*, Google ends the connection every 7 days and your scheduled posts start failing.
6. Under **Clients**, create a client of type **Web application** and add these **Authorized redirect URIs**, exactly:

   ```
   http://localhost:5173/oauth/youtube/callback
   https://YOUR-APP-ADDRESS/oauth/youtube/callback
   ```

7. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and restart the server.
8. In the app, open **Accounts** and press **Connect** on the first YouTube slot. Google warns that the app is not verified. That is expected for an app only you use: choose **Advanced**, then continue. Pick the channel and allow both permissions.
9. Do the same for the second slot and pick the other channel.

You do not need Google's verification for your own channels, which count towards a limit of 100 users. Google allows 100 uploads a day through the API by default.

Custom thumbnails and videos longer than 15 minutes need a channel with a verified phone number, at [youtube.com/verify](https://www.youtube.com/verify).

## 6. Instagram

Both accounts must be **professional** (Creator or Business). In the Instagram app: **Settings → Account type and tools**. A Facebook Page is not needed.

Meta downloads your video from storage, so storage must be reachable from the internet. R2 is.

1. At [developers.facebook.com](https://developers.facebook.com/apps), create an app and choose the **Instagram** use case.
2. Open **Instagram → API setup with Instagram login**. Copy the **Instagram app ID** and **Instagram app secret** from that page into `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`. They are different from the Meta app ID at the top of the dashboard, which is the most common mistake here.
3. Make sure these permissions are in the app:

   ```
   instagram_business_basic
   instagram_business_content_publish
   instagram_business_manage_insights
   ```

4. Under **Set up Instagram business login**, add the redirect URL, exactly:

   ```
   https://YOUR-APP-ADDRESS/oauth/instagram/callback
   ```

   If Meta adds a slash at the end, remove it. If it refuses `http://localhost`, connect Instagram from the online address.
5. Under **App roles → Roles**, add both accounts as **Instagram testers**. Then accept each invitation while signed in to that Instagram account on the web, at [instagram.com/accounts/manage_access](https://www.instagram.com/accounts/manage_access/) under **Tester invites**.
6. Restart the server. In the app, open **Accounts** and connect each Instagram slot. Instagram asks you to sign in every time, so you can choose the other account for the second slot.

**App Review.** Meta's documentation says an app that only serves accounts you own or manage needs Standard Access only, which does not require App Review. If Meta still asks for more when you publish, the app shows Meta's message on the post, and you can use **Remind me** for that account in the meantime.

Connections last 60 days and are renewed automatically while the server runs.

## 7. First real post

1. Upload a short vertical video. Choose one YouTube account, set visibility to **Private**, and press **Publish now**. Open the link on the post to check it.
2. Schedule a post 90 minutes ahead on all four accounts and close the browser. Instagram has no private posts, so use something you are happy to show.
3. Come back after that time and open **Published**.

## When something does not work

| What you see | What to do |
| --- | --- |
| "The server needs a few settings" | Add the variables it lists and restart |
| "This request did not come from the app" | `APP_URL` is not the address you opened |
| The email link opens the wrong page | Check the redirect URLs in step 1.4 |
| Uploads fail at once | Check the storage policy in step 2.3 |
| Google: `redirect_uri_mismatch` | Compare the client's redirect URI with **Settings → System status**, letter by letter |
| YouTube asks to reconnect every week | The Google app is still in *Testing*: step 5.5, then reconnect both channels |
| Instagram: "Invalid platform app" or an invalid app ID | You used the Meta app ID instead of the Instagram app ID: step 6.2 |
| Instagram: the account has insufficient role | The tester invitation was not accepted: step 6.5 |
| "Media URL is not accessible to Instagram" | Storage is on a private address, such as a local server |
| Posts go out late | The server was asleep or off: "Keeping a free server awake" |

Each post keeps a history of every step and every answer from the platform. Open the post and look under **Activity**.
