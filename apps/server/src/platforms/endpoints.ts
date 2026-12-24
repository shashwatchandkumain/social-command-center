export interface Endpoints {
  googleAuth: string;
  googleToken: string;
  googleRevoke: string;
  youtubeApi: string;
  youtubeUpload: string;
  youtubeAnalytics: string;
  youtubeReporting: string;
  instagramAuth: string;
  instagramToken: string;
  instagramGraph: string;
}

const REAL: Endpoints = {
  googleAuth: 'https://accounts.google.com/o/oauth2/v2/auth',
  googleToken: 'https://oauth2.googleapis.com/token',
  googleRevoke: 'https://oauth2.googleapis.com/revoke',
  youtubeApi: 'https://www.googleapis.com/youtube/v3',
  youtubeUpload: 'https://www.googleapis.com/upload/youtube/v3',
  youtubeAnalytics: 'https://youtubeanalytics.googleapis.com/v2',
  youtubeReporting: 'https://youtubereporting.googleapis.com/v1',
  instagramAuth: 'https://www.instagram.com/oauth/authorize',
  instagramToken: 'https://api.instagram.com/oauth/access_token',
  instagramGraph: 'https://graph.instagram.com',
};

/** The simulator mirrors the real paths, so the same client code runs against both. */
export function endpoints(sandboxUrl?: string): Endpoints {
  if (!sandboxUrl) return REAL;
  const base = sandboxUrl.replace(/\/+$/, '');
  return {
    googleAuth: `${base}/google/auth`,
    googleToken: `${base}/google/token`,
    googleRevoke: `${base}/google/revoke`,
    youtubeApi: `${base}/youtube/v3`,
    youtubeUpload: `${base}/upload/youtube/v3`,
    youtubeAnalytics: `${base}/youtubeanalytics/v2`,
    youtubeReporting: `${base}/youtubereporting/v1`,
    instagramAuth: `${base}/instagram/oauth/authorize`,
    instagramToken: `${base}/instagram/oauth/access_token`,
    instagramGraph: `${base}/graph`,
  };
}
