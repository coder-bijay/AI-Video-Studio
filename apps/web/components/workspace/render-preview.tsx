'use client';
import type { TemplateId, WatermarkSetting } from '@avs/shared-types';
import { useAssetUrl } from '@/lib/upload';

/**
 * A small 9:16 mock of the first scene with the chosen look and options, laid out like the renderer
 * (title strip at 15.5 % from the top, headline at 27 %, captions about 19 % from the bottom), so
 * each option can be seen before rendering. Colours follow video-core's templates.
 */
const LOOK: Record<
  TemplateId,
  { bg: string; strip: string; stripTitle: string; stripSub: string; headline: string; headlineBox: string | null; caption: string; captionBox: string | null }
> = {
  clean: {
    bg: '#111827',
    strip: 'rgba(0,0,0,.55)',
    stripTitle: '#fff',
    stripSub: '#C7D2FE',
    headline: '#fff',
    headlineBox: 'rgba(0,0,0,.45)',
    caption: '#fff',
    captionBox: 'rgba(0,0,0,.35)',
  },
  bold: {
    bg: '#0B0B0B',
    strip: 'rgba(245,158,11,.9)',
    stripTitle: '#000',
    stripSub: '#1F2937',
    headline: '#FDE68A',
    headlineBox: null,
    caption: '#FFE600',
    captionBox: null,
  },
  kids: {
    bg: '#0EA5E9',
    strip: 'rgba(30,58,138,.85)',
    stripTitle: '#fff',
    stripSub: '#FDE047',
    headline: '#fff',
    headlineBox: 'rgba(30,58,138,.9)',
    caption: '#fff',
    captionBox: '#1E3A8A',
  },
};

const outline = '0 0 3px #000, 0 0 3px #000, 0 0 3px #000';

export function RenderPreview({
  template,
  captions,
  titleCard,
  watermark = null,
  photoId,
  title,
  headline,
  narration,
}: {
  template: TemplateId;
  captions: boolean;
  titleCard: boolean;
  watermark?: WatermarkSetting | null;
  /** The first own photo/clip, shown when "Use my photos & videos" is on. */
  photoId: string | null;
  title: string;
  headline: string;
  narration: string;
}) {
  const l = LOOK[template];
  const photo = useAssetUrl(photoId, !!photoId);
  const logo = useAssetUrl(watermark?.logoAssetId, !!watermark?.logoAssetId);
  const corner = watermark?.corner === 'bottom-left' ? 'left-[4%]' : 'right-[4%]';
  const firstWords = narration.split(/\s+/).slice(0, 8).join(' ');
  return (
    <figure className="mx-auto w-44 shrink-0" aria-label="Preview of the first scene">
      <div className="relative aspect-[9/16] overflow-hidden rounded-xl shadow-md ring-1 ring-black/10" style={{ background: l.bg }}>
        {photoId && photo.data ? (
          photo.data.type === 'VIDEO' ? (
            <video src={photo.data.url} muted playsInline className="absolute inset-0 h-full w-full object-cover" aria-hidden="true" />
          ) : (
            <img src={photo.data.url} alt="" className="absolute inset-0 h-full w-full object-cover" />
          )
        ) : (
          <div
            className="absolute inset-x-0 top-[30%] h-[22%] opacity-40"
            style={{ background: template === 'bold' ? '#F59E0B' : template === 'kids' ? '#FDE047' : '#4F46E5' }}
          />
        )}
        {titleCard && (
          <div className="absolute inset-x-0 top-[15.5%] px-2 py-1" style={{ background: l.strip }}>
            <p className="truncate text-[9px] font-medium leading-tight" style={{ color: l.stripTitle }}>
              {title}
            </p>
          </div>
        )}
        {headline && (
          <p
            className="absolute inset-x-2 top-[27%] text-center text-[13px] font-bold leading-tight"
            style={{ color: l.headline, textShadow: l.headlineBox ? undefined : outline }}
          >
            <span className="box-decoration-clone px-1" style={{ background: l.headlineBox ?? undefined }}>
              {headline}
            </span>
          </p>
        )}
        {captions && firstWords && (
          <p
            className="absolute inset-x-3 bottom-[19%] text-center text-[8px] leading-snug"
            style={{ color: l.caption, textShadow: l.captionBox ? undefined : outline }}
          >
            <span className="box-decoration-clone px-0.5" style={{ background: l.captionBox ?? undefined }}>
              {firstWords}
            </span>
          </p>
        )}
        {watermark &&
          (watermark.logoAssetId ? (
            logo.data && <img src={logo.data.url} alt="" className={`absolute bottom-[2.5%] w-[16%] opacity-70 ${corner}`} />
          ) : (
            <p
              className={`absolute bottom-[2.5%] max-w-[60%] truncate text-[7px] font-bold text-white/70 ${corner}`}
              style={{ textShadow: '0 0 2px rgba(0,0,0,.6)' }}
            >
              {watermark.text}
            </p>
          ))}
      </div>
      <figcaption className="mt-1.5 text-center text-xs text-muted">First scene, roughly</figcaption>
    </figure>
  );
}
