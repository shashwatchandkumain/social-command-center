import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Finds the project root from both src/ (development) and dist/ (production). */
function findRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (!existsSync(path.join(dir, 'supabase', 'migrations'))) {
    const up = path.dirname(dir);
    if (up === dir) throw new Error('Could not find supabase/migrations next to the server');
    dir = up;
  }
  return dir;
}
const root = findRoot();
export const MIGRATIONS_DIR = path.join(root, 'supabase', 'migrations');
export const WEB_DIR = path.join(root, 'apps', 'web', 'dist');
