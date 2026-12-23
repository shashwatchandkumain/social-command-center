import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teaches the merger about our own font size, so it is not mistaken for a text colour.
const merge = extendTailwindMerge({ extend: { classGroups: { 'font-size': [{ text: ['2xs'] }] } } });
export const cn = (...inputs: ClassValue[]) => merge(clsx(inputs));
