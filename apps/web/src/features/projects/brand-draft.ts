import { type BrandKit, brandKitSchema, type CaptionStyle, DEFAULT_ACCENT } from '@uvs/validation';

/** The brand kit form as typed. */
export interface Draft {
  accentColor: string;
  captionStyle: CaptionStyle;
  endCard: string;
}

export const draftOf = (b: BrandKit | null | undefined): Draft => ({
  accentColor: b?.accentColor ?? DEFAULT_ACCENT,
  captionStyle: b?.captionStyle ?? 'OUTLINE',
  endCard: b?.endCard ?? '',
});

/** The brand kit to save, or the first problem with the draft. */
export function brandFromDraft(d: Draft): { brand: BrandKit } | { error: string } {
  const parsed = brandKitSchema.safeParse(d);
  if (parsed.success) return { brand: parsed.data };
  return { error: parsed.error.issues[0]?.message ?? 'Check the brand kit' };
}
