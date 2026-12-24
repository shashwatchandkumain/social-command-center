import type { AccountDto, Platform } from '@scc/shared';

/** Colours checked for contrast and colour-vision deficiency on both surfaces. Colour follows the account, never its rank. */
export const PLATFORM_COLOR: Record<Platform, string> = { youtube: 'var(--youtube)', instagram: 'var(--instagram)' };
export const accountColor = (a: Pick<AccountDto, 'platform' | 'slot'>) => (a.slot === 1 ? PLATFORM_COLOR[a.platform] : a.slot === 2 ? `var(--second-${a.platform})` : 'var(--faint)');
export const AXIS = { fontSize: 11, fill: 'var(--faint)', fontFamily: 'inherit' } as const;
