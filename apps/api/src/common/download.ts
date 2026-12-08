import type { Response } from 'express';

/** A safe file name from a title: letters, digits and dashes only, never empty. */
export function fileStem(title: string, fallback = 'video'): string {
  const stem = title
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
    .slice(0, 60);
  return stem || fallback;
}

/** Send text as a download with the given name. */
export function sendText(res: Response, body: string, filename: string, type: string): string {
  res.setHeader('Content-Type', `${type}; charset=utf-8`);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  return body;
}
