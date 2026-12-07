/**
 * Download file names: the video's own title (in its own script, e.g. Nepali stays Nepali), the
 * revision, the render date and a short checksum, so every saved file is recognisable and unique:
 * "why-do-cats-purr-rev3-20261207-1a2b3c4d.mp4".
 */

/** "Why Cats Purr?" → "why-cats-purr"; letters of any script are kept; never empty. */
export function fileSlug(text: string): string {
  const slug = [
    ...text
      .normalize('NFKC')
      .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '-'),
  ]
    .slice(0, 60)
    .join('')
    .replace(/^-+|-+$/g, '');
  return slug || 'video';
}

export interface FileNameVideo {
  id: string;
  revision: number;
  checksum: string | null;
  createdAt: Date;
}

/** The MP4's download name for one revision of a video. */
export function videoFileName(title: string | null | undefined, v: FileNameVideo): string {
  const day = v.createdAt.toISOString().slice(0, 10).replace(/-/g, '');
  // The render's checksum identifies its exact bytes; the id stands in before there is one.
  const key =
    (v.checksum ?? '')
      .replace(/^[a-z0-9]+:/i, '')
      .replace(/[^a-f0-9]/gi, '')
      .slice(0, 8) || v.id.slice(-8);
  return `${fileSlug(title?.trim() || 'video')}-rev${v.revision}-${day}-${key.toLowerCase()}.mp4`;
}
