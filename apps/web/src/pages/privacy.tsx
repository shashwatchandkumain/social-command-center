import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '@/components/shell.tsx';

/** Public, because Google and Meta ask for its address before they let the app connect. */
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-14 text-sm leading-relaxed text-muted">
      <Logo className="size-9" />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-text">Privacy policy</h1>
      <p className="mt-2">Social Command Center. Last updated 25 December 2026.</p>
      <Part title="What this app is">
        <p>A private content calendar that its owner uses to plan posts and see how they did. Only people on the owner’s list can sign in.</p>
      </Part>
      <Part title="What it reads and keeps">
        <List>
          <li>The email address used to sign in. Supabase Auth handles the sign-in and stores the password in hashed form.</li>
          <li>Plans, ideas, captions, notes and files added in the app.</li>
          <li>For a connected YouTube channel: its name, picture and subscriber count, its videos with titles, descriptions, pictures and release times, and their statistics from YouTube Analytics.</li>
          <li>For a connected Instagram account: its name, picture and follower count, its posts with captions and pictures, and their insights.</li>
          <li>The access keys that YouTube and Instagram issue. They are stored encrypted and never sent to the browser.</li>
          <li>If notifications are turned on for a device: the address its browser hands out for them, until they are turned off there.</li>
        </List>
      </Part>
      <Part title="What it does with this">
        <p>It shows the calendar, the posts and their numbers to the signed-in owner. It uploads a video, publishes a post or changes a release time only when the owner asks for it.</p>
        <p>Data is not sold, not used for advertising, and not used to train AI models. There are no trackers. The only cookies are the ones that keep you signed in.</p>
      </Part>
      <Part title="Who else handles it">
        <p>The app runs on hosting providers that store and process its data on the owner’s behalf: Render for the server, Supabase for the database and sign-in, and, if file uploads are set up, a storage provider such as Cloudflare R2. Nobody else receives it.</p>
        <p>Two features go through the maker of your browser, and only if you use them. Notifications travel through its delivery service, encrypted so that only your device can read them. Speaking instead of typing uses the browser’s own speech recognition, which may send the sound to its maker to turn it into text. This app never receives or keeps the sound.</p>
      </Part>
      <Part title="Google user data">
        <p>
          The app uses YouTube API Services. By connecting a channel you agree to the <Out href="https://www.youtube.com/t/terms">YouTube Terms of Service</Out>. Google’s own handling of data is described in the <Out href="https://policies.google.com/privacy">Google Privacy Policy</Out>.
        </p>
        <p>
          Its use of information received from Google APIs follows the <Out href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</Out>, including the Limited Use requirements.
        </p>
      </Part>
      <Part title="Removing access and data">
        <List>
          <li>Disconnecting an account under Accounts deletes its keys here, and for YouTube also withdraws them at Google. Posts and numbers collected so far stay in the calendar.</li>
          <li>Access can also be withdrawn in the <Out href="https://myaccount.google.com/connections">Google Account settings</Out>, or for Instagram in Meta Business settings under Connected apps.</li>
          <li>To have everything deleted, write to the contact address below. All data goes with the user account.</li>
        </List>
      </Part>
      <Part title="Contact">
        <p>Use the support email shown on the screen where you allow the app to access your Google account.</p>
      </Part>
      <p className="mt-10">
        <Link to="/" className="font-medium text-text underline decoration-line-strong underline-offset-4">Open the app</Link>
      </p>
    </main>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-8 space-y-2.5">
    <h2 className="text-base font-semibold text-text">{title}</h2>
    {children}
  </section>
);
const List = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1.5 pl-5">{children}</ul>;
const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="text-text underline decoration-line-strong underline-offset-4">{children}</a>
);
