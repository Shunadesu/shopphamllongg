import { useMemo } from 'react';
import { toYoutubeEmbedUrl } from '../utils/banner';

const getEmbedUrl = (slide) =>
  slide?.type === 'youtube' ? toYoutubeEmbedUrl(slide.youtubeUrl) : null;

/**
 * Compact YouTube embed placed immediately before the global Footer.
 * Uses the link admin saved in Sliders → right banner; no extra field or API.
 */
const YoutubeVideoSection = ({ sliders }) => {
  const embedUrl = useMemo(() => {
    const candidates = [
      sliders?.rightBanner,
      ...(Array.isArray(sliders?.leftSliders) ? sliders.leftSliders : []),
    ];

    return candidates.map(getEmbedUrl).find(Boolean) || null;
  }, [sliders]);

  if (!embedUrl) return null;

  return (
    <section aria-label="Video YouTube" className="border-t border-slate-200 bg-white py-8 dark:border-slate-800 dark:bg-dark-light">
      <div className="container-custom">
        <div className="mx-auto aspect-video w-full max-w-7xl overflow-hidden rounded-xl bg-slate-950 shadow-sm">
          <iframe
            src={`${embedUrl}${embedUrl.includes('?') ? '&' : '?'}rel=0`}
            title="Video YouTube"
            loading="lazy"
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      </div>
    </section>
  );
};

export default YoutubeVideoSection;
