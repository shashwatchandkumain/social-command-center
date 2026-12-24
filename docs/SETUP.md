# Setup guide

From nothing to your own calendar online. Do the steps in order; each ends with values to copy into your environment. Menu names on these sites change now and then, so look for the closest match.

| Step | You get | Needed for | Cost |
| --- | --- | --- | --- |
| [1. Supabase](#1-supabase) | Database and sign-in | Everything | Free |
| [2. Run it locally](#2-run-it-on-your-computer) | The app on your computer | Optional | Free |
| [3. Hosting](#3-put-it-online) | A web address | Using it from your phone, connecting Instagram | Free |
| [4. Google Cloud](#4-youtube) | Your YouTube videos and their numbers | YouTube | Free |
| [5. Meta](#5-instagram) | Your Instagram posts and their numbers | Instagram | Free |
| [6. First plan](#6-first-plan) | A full calendar | | |
| [7. Automatic posting](#7-automatic-posting-optional) | The app uploads and publishes for you | Optional | Free up to 10 GB, but Cloudflare asks for a card |

**Steps 1 and 3 are enough to plan.** Steps 4 and 5 add your earlier posts, views, reach and likes. Step 7 is only for people who want the app to publish by itself. Nothing in this guide has to be bought. A domain of your own is optional.

Secrets belong in `.env` on your computer and in your host's environment settings. Never commit them, and never paste them into a chat or an issue.

## 1. Supabase

1. Create a project at [supabase.com](https://supabase.com). Leave the GitHub field empty: the app sets up its own tables. As the region choose **Singapore**, the same as the server in `render.yaml`, because the two talk to each other all the time. If only general regions are listed, choose **Asia-Pacific**. Save the database password. One made of letters and numbers only is the easiest.
2. **Database address.** Open **Connect → Direct** and copy the **Session pooler** URI (port `5432`) into `DATABASE_URL`. Replace `[YOUR-PASSWORD]`. If the password has characters like `@`, `#` or `/`, percent-encode them. Do not use the direct address: it works over IPv6 only on the free plan, and many hosts have no IPv6. Do not use the transaction pooler on port `6543`.
3. **Project address and key.** **Connect → Framework** also shows the project URL and the **publishable** key (`sb_publishable_…`, or the older `anon` key). All keys are under **Settings → API Keys**. Copy them into `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The app never needs the secret or `service_role` key, and refuses to start with one.
4. **Your login.** Under **Authentication → Users**, press **Add user → Create new user**. Enter your email and a password, and leave **Auto Confirm User** on. No email is needed this way.
5. **Links in emails.** The app sends a link when you forget your password. When you know the address of your app, go to **Authentication → URL Configuration**. Set **Site URL** to your `APP_URL`, and add these **Redirect URLs**:

   ```
   http://localhost:5173/auth/callback
   http://localhost:5173/auth/callback?next=reset
   https://YOUR-APP-ADDRESS/auth/callback
   https://YOUR-APP-ADDRESS/auth/callback?next=reset
   ```

6. **Email.** Supabase's built-in email only delivers to members of your Supabase organization, and only two messages an hour. That is enough if your login uses the same email as your Supabase account. Otherwise add your own SMTP sender under **Authentication → Emails**.

The tables are created the first time the server starts. To do it yourself, run `npm run db:migrate`.

You can turn off new sign-ups in Supabase. `ALLOWED_EMAILS` already keeps everyone else out.

## 2. Run it on your computer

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

## 3. Put it online

Reminders, numbers and automatic posts need a host that runs a normal server. Vercel alone cannot do that: it can serve the website, but not the background worker. Choose one:

| | **A. One service** (recommended) | **B. Vercel and a backend** |
| --- | --- | --- |
| Website | Served by the backend | Vercel |
| API and scheduler | Render or Railway | Render or Railway |
| Things to set up | 1 | 2 |

Both work the same for you. A has fewer parts that can break.

### GitHub

The code is in your repository `social-command-center`, on the branch `main`. Every push to it is put online by itself.

`.env` is ignored by Git. Before pushing changes of your own, `git status` should never list it.

### A. Render, everything in one service

You can do this without running anything on your own computer.

1. In [Render](https://render.com), choose **New → Blueprint** and pick the repository `social-command-center`.
2. Choose the branch `main` and leave **Blueprint Path** as it is.
3. Fill in the four values it asks for: `ALLOWED_EMAILS`, `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Everything else is added later, under **Environment**.
4. When it is running, copy its address, such as `https://social-command-center.onrender.com`. Wherever this guide says `YOUR-APP-ADDRESS`, use yours.
5. Add that address in Supabase (step 1.5).
6. Render created `TOKEN_ENCRYPTION_KEY` for you. Copy it from the service's **Environment** page into your password manager.
7. Open the address, sign in with the login from step 1.4, and start planning. If a value is wrong, the page says which one. Correct it under **Environment** and save.

With your own domain, add `APP_URL` with that address under **Environment**.

**Keeping a free server awake.** A free Render service sleeps after 15 minutes without visitors and needs about a minute to wake up. Your calendar is safe in the database meanwhile, and the numbers are brought up to date when you open the app. For planning you can leave it like that.

Keep it awake if you want the app to open at once, follower counts recorded every day, or automatic posting, because a sleeping server publishes nothing. It also helps against Supabase pausing a free project after a quiet week. In Supabase, run this in the **SQL Editor**, with your address in it:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule(
  'keep-social-command-center-awake',
  '*/5 * * * *',
  $$ select net.http_get(url := 'https://YOUR-APP-ADDRESS/health', timeout_milliseconds := 20000) $$
);
```

To stop it: `select cron.unschedule('keep-social-command-center-awake');`

Know the limits of the free route. Render gives 750 free hours a month, enough for one service that never sleeps, and may restart free services at any time. If the server was down at the scheduled minute, automatic posts go out when it is back, up to 6 hours late by default. The paid plan `starter` never sleeps.

**Traffic, only for automatic posting.** Videos for YouTube pass through the server, so each one counts as outbound traffic. Render's Hobby plan includes 5 GB a month and charges for more, or pauses free services when it runs out. Instagram videos do not count, because Meta collects them from storage. If you upload more than a few GB to YouTube each month, compare traffic prices before choosing a host.

### Railway, or any host that runs Docker

The `Dockerfile` contains the website, API and scheduler. On Railway: **New project → Deploy from GitHub**, add the variables from `.env.example`, set the health check path to `/health`, and generate a domain for `APP_URL`. Turn off any "sleep when idle" option.

### B. Vercel for the website, Render or Railway for the backend

1. Set up the backend as above, but with `SERVE_WEB=false`.
2. In `vercel.json`, replace `https://REPLACE-WITH-YOUR-BACKEND.invalid` with the backend's address. Commit and push.
3. In Vercel, import the repository. The settings are read from `vercel.json`. No environment variables or secrets go into Vercel.
4. Set `APP_URL` **on the backend** to the **Vercel** address, and use that address in Supabase, Google, Meta and storage as well.

The website calls `/api/…` on its own address, and Vercel passes it on. That is what keeps the sign-in cookies private to one site, so do not point the website at the backend directly. With storage other than R2 or Supabase, add its address to `media-src` and `connect-src` in `vercel.json`.

### A separate worker (optional)

One process is enough for four accounts. To split them, set `WORKER_MODE=separate` on the API and run a second service with the same variables and this command:

```bash
node apps/server/dist/worker.js
```

The app shows a warning at the top of every page if no worker has reported for a while.

## 4. YouTube

This brings in up to 500 of your latest videos with their numbers, and the videos you have scheduled in YouTube Studio.

1. In the [Google Cloud console](https://console.cloud.google.com), create a project.
2. Under **APIs & Services → Library**, enable **YouTube Data API v3**, **YouTube Analytics API** and **YouTube Reporting API**. The last one is only for impressions; everything else works without it.
3. Open **Google Auth Platform** (formerly "OAuth consent screen"). Enter an app name and your email, and choose **External** as the audience.
4. Under **Data access**, add these two scopes:

   ```
   https://www.googleapis.com/auth/youtube.force-ssl
   https://www.googleapis.com/auth/yt-analytics.readonly
   ```

5. Under **Branding**, enter `https://YOUR-APP-ADDRESS` as the home page and `https://YOUR-APP-ADDRESS/privacy` as the privacy policy. Google asks for both before it publishes an app. Then, under **Audience**, press **Publish app** so the status is **In production**. This matters: while it says *Testing*, Google ends the connection every 7 days.
6. Under **Clients**, create a client of type **Web application** and add these **Authorized redirect URIs**, exactly:

   ```
   http://localhost:5173/oauth/youtube/callback
   https://YOUR-APP-ADDRESS/oauth/youtube/callback
   ```

7. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and restart the server.
8. In the app, open **Accounts** and press **Connect** on the first YouTube slot. Google warns that the app is not verified. That is expected for an app only you use: choose **Advanced**, then continue. Pick the channel and allow both permissions.
9. Do the same for the second slot and pick the other channel.

You do not need Google's verification for your own channels, which count towards a limit of 100 users. The app asks for both permissions together, but it changes nothing on YouTube unless you move or publish a video from here.

## 5. Instagram

This brings in up to 500 of your latest posts with their numbers. Instagram does not tell other apps what you have scheduled inside its own app or in Meta Business Suite, so plan those posts here yourself.

Both accounts must be **professional** (Creator or Business: in the Instagram app, **Settings → Account type and tools**) and belong to one **business portfolio** at [business.facebook.com](https://business.facebook.com/settings). A Facebook Page is not needed.

The app signs in with Meta's **Unified Login**, the only kind Meta offers to new apps.

1. At [developers.facebook.com](https://developers.facebook.com/apps), create an app and choose the **Instagram** use case.
2. Open **Instagram → API setup with Unified login** and create a configuration with these permissions:

   ```
   instagram_basic
   instagram_content_publish
   instagram_manage_insights
   ```

   If you can choose how long the token lasts, choose **Never**. Otherwise you have to connect again when it runs out.
3. Add the redirect URL, exactly:

   ```
   https://YOUR-APP-ADDRESS/oauth/instagram/callback
   ```

   If Meta adds a slash at the end, remove it. If it refuses `http://localhost`, connect Instagram from the online address.
4. Set these three on the server and restart it:

   | Setting | Where it is |
   |---|---|
   | `META_APP_ID` | **App settings → Basic**, App ID |
   | `META_CONFIG_ID` | The configuration from step 2 |
   | `META_APP_SECRET` | **App settings → Basic**, App secret |

5. If Meta says an account has no role in the app, add it under **App roles → Roles** as an **Instagram tester**, and accept the invitation while signed in to that account, at [instagram.com/accounts/manage_access](https://www.instagram.com/accounts/manage_access/) under **Tester invites**.
6. In the app, open **Accounts** and connect each Instagram slot. **Tick both accounts on Meta's screen each time.** Each slot takes the one that is still free. Leaving one out can end the access of the slot that uses it.

**App Review.** Meta's documentation says an app that only serves accounts you own or manage needs Standard Access only, which does not require App Review. If Meta still asks for more, the app shows Meta's message on the account or post.

A connection lasts as long as the configuration says. If it ends, the account asks you to reconnect.

## 6. First plan

1. Press **Plan a post**, or click a day in the calendar. Write what it is, choose the accounts and the time, and add a caption or notes if you like.
2. Post it yourself as you always do, in YouTube Studio or the Instagram app.
3. When the account is connected, the app looks for the real post, ticks your plan off and shows its views, reach and likes in the same place. Without a connection, press **Posted**.

A post counts as the one you planned when its title or caption is similar, or when it went out close to the planned time. If it picked the wrong one, open it and choose **Separate them**.

## 7. Automatic posting (optional)

Skip this if you post by hand. With it, you upload a file once, and the app publishes it to every account at the planned time.

### Storage for your files

Videos are too big for Supabase's free storage, which allows 50 MB per file. Cloudflare R2 has 10 GB free and charges nothing for downloads, but asks for a payment card when you sign up. Any S3-compatible storage works.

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

4. Add the values on your host, under **Environment** on Render, and restart. **Upload and schedule**, **Queue**, **Drafts** and **Media Library** now appear in the menu.
5. On a free server, also do "Keeping a free server awake" in step 3.

If uploads fail straight away, the policy in point 3 is the first thing to check. Meta downloads Instagram videos from this storage, so it must be reachable from the internet. R2 is.

**Supabase Storage instead.** On a paid plan with a raised file limit, create a private bucket and S3 access keys in the Storage settings, and copy the endpoint and region shown there.

### First automatic post

1. Upload a short vertical video. Choose one YouTube account, set visibility to **Private**, and press **Publish now**. Open the link on the post to check it.
2. Schedule a post 90 minutes ahead on all four accounts and close the browser. Instagram has no private posts, so use something you are happy to show.
3. Come back after that time and look at the calendar.

Google allows 100 uploads a day through the API by default. Custom thumbnails and videos longer than 15 minutes need a channel with a verified phone number, at [youtube.com/verify](https://www.youtube.com/verify).

## When something does not work

| What you see | What to do |
| --- | --- |
| "The server needs a few settings" | Add the variables it lists and restart |
| "This request did not come from the app" | `APP_URL` is not the address you opened |
| The email link opens the wrong page | Check the redirect URLs in step 1.5 |
| Uploads fail at once | Check the storage policy in step 7 |
| Google: `redirect_uri_mismatch` | Compare the client's redirect URI with **Settings → System status**, letter by letter |
| YouTube asks to reconnect every week | The Google app is still in *Testing*: step 4.5, then reconnect both channels |
| Meta: "Invalid App ID" or an unknown configuration | `META_APP_ID` or `META_CONFIG_ID` is wrong: step 5.4 |
| Meta did not share any Instagram account | The account is not professional or not in your business portfolio, or was not ticked: step 5 |
| Instagram: the account has insufficient role | The tester invitation was not accepted: step 5.5 |
| "Media URL is not accessible to Instagram" | Storage is on a private address, such as a local server |
| The first page takes a minute | The free server was asleep: "Keeping a free server awake" in step 3 |
| Automatic posts go out late | The same |
| A new post is not on the calendar yet | Press the round arrow above the calendar |

Each post keeps a history of every step and every answer from the platform. Open the post and look under **Activity**.
