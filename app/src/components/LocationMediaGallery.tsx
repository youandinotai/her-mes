import { useEffect, useState } from 'react';
import { isCompleteLocationMedia, shouldShowGif } from '../locationMedia';
import type { LocationMediaItem, LoreEntry } from '../types';

interface Props {
  entry: LoreEntry;
  reducedMotion: boolean;
}

export function LocationMediaGallery({ entry, reducedMotion }: Props) {
  const media = isCompleteLocationMedia(entry.media) ? entry.media : null;
  const [showMotion, setShowMotion] = useState(false);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setShowMotion(false);
    setFailedUrls(new Set());
  }, [entry.id, media?.setId, reducedMotion]);

  if (!media) {
    return (
      <section className="location-media location-media-incomplete" aria-label={`${entry.title} location media`}>
        <p role="status">Location media incomplete: 1 motion + 3 stills required.</p>
      </section>
    );
  }

  const markFailed = (url: string) => {
    setFailedUrls((current) => {
      if (current.has(url)) return current;
      const next = new Set(current);
      next.add(url);
      return next;
    });
  };

  const stillImage = (item: LocationMediaItem, className = '') => {
    if (failedUrls.has(item.url)) return null;
    return (
      <img
        className={className}
        src={item.url}
        alt={item.alt}
        loading="lazy"
        onError={() => markFailed(item.url)}
      />
    );
  };

  const gifVisible = shouldShowGif(media.motion.mime, reducedMotion, showMotion);
  const useFirstStill = media.motion.mime === 'image/gif' && !gifVisible;
  const failedCount = failedUrls.size;

  return (
    <section className="location-media" aria-label={`${entry.title} location media`}>
      <div className="location-media-heading">
        <h4>{entry.title} in motion</h4>
        <p>{media.sourceNote}</p>
      </div>
      <div className="location-media-layout">
        <figure className="location-media-motion">
          {useFirstStill ? stillImage(media.stills[0]) : null}
          {!useFirstStill && media.motion.mime === 'image/gif' && !failedUrls.has(media.motion.url) ? (
            <img src={media.motion.url} alt={media.motion.alt} onError={() => markFailed(media.motion.url)} />
          ) : null}
          {media.motion.mime === 'video/mp4' && !failedUrls.has(media.motion.url) ? (
            <video
              src={media.motion.url}
              controls
              muted
              playsInline
              preload="metadata"
              autoPlay={!reducedMotion}
              loop
              onError={() => markFailed(media.motion.url)}
            />
          ) : null}
          <figcaption>{useFirstStill ? media.stills[0].alt : media.motion.alt}</figcaption>
        </figure>
        <div className="location-media-stills">
          {media.stills.map((item) => (
            <figure key={item.url}>
              {stillImage(item)}
              <figcaption>{item.alt}</figcaption>
            </figure>
          ))}
        </div>
      </div>
      {media.motion.mime === 'image/gif' && reducedMotion && !showMotion && !failedUrls.has(media.motion.url) ? (
        <button type="button" className="location-media-show" onClick={() => setShowMotion(true)}>
          Show motion
        </button>
      ) : null}
      {failedCount > 0 ? (
        <p className="location-media-status" role="status">
          {failedCount} media {failedCount === 1 ? 'item' : 'items'} could not be loaded. No substitute artwork is shown.
        </p>
      ) : null}
    </section>
  );
}
