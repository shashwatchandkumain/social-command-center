import { z } from 'zod';

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true' || v === '1'));
const optional = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || undefined);
const url = z.url().transform((v) => v.replace(/\/+$/, ''));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),

  /** Public address of the website. OAuth redirect URIs and the CSRF origin check derive from it. */
  APP_URL: url,
  /** Only these people can use the app, whatever Supabase sign-up allows. */
  ALLOWED_EMAILS: z
    .string()
    .transform((v) => v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))
    .refine((v) => v.length > 0, 'List at least one email address.'),

  DATABASE_URL: z.string().startsWith('postgres'),
  DATABASE_SSL: bool(true),
  AUTO_MIGRATE: bool(true),

  SUPABASE_URL: url,
  SUPABASE_PUBLISHABLE_KEY: z.string().min(10),
  /** Only for older Supabase projects that still sign sessions with a shared secret. */
  SUPABASE_JWT_SECRET: optional,

  TOKEN_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'Must be 32 random bytes in base64. Run: npm run keygen'),

  S3_ENDPOINT: optional,
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(5120),

  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  INSTAGRAM_APP_ID: optional,
  INSTAGRAM_APP_SECRET: optional,
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v27.0'),

  /** `embedded` runs the scheduler inside the API process; `separate` expects a worker service. */
  WORKER_MODE: z.enum(['embedded', 'separate']).default('embedded'),
  /** Serve the built website from this process too, for single-service hosting. */
  SERVE_WEB: bool(false),

  /** Development only: sends every platform call to a local simulator instead of Google and Meta. */
  SANDBOX_PLATFORM_URL: optional,
});

export type Env = z.infer<typeof schema>;
export type Config = Env & {
  isProd: boolean;
  sandbox: boolean;
  storageMissing: string[];
  youtubeMissing: string[];
  instagramMissing: string[];
};

export interface SetupProblem {
  name: string;
  problem: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): { config: Config } | { problems: SetupProblem[] } {
  // An empty value in a .env file means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  // Render tells a service its own address, so there it only has to be set for a custom domain.
  present.APP_URL ??= present.RENDER_EXTERNAL_URL;
  const parsed = schema.safeParse(present);
  if (!parsed.success) {
    return {
      problems: parsed.error.issues.map((i) => {
        const name = String(i.path[0]);
        return { name, problem: present[name] === undefined ? 'Not set' : i.message };
      }),
    };
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && e.SANDBOX_PLATFORM_URL) {
    return { problems: [{ name: 'SANDBOX_PLATFORM_URL', problem: 'Sandbox mode is not allowed in production. Remove it.' }] };
  }
  const missing = (...names: Array<keyof Env>) => names.filter((n) => !e[n]);
  return {
    config: {
      ...e,
      isProd: e.NODE_ENV === 'production',
      sandbox: Boolean(e.SANDBOX_PLATFORM_URL),
      storageMissing: missing('S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'),
      youtubeMissing: missing('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'),
      instagramMissing: missing('INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET'),
    },
  };
}
