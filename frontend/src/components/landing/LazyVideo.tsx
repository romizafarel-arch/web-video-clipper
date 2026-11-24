import { useEffect, useRef, useState } from 'react';
import type { FC, ReactNode } from 'react';

interface LazyVideoProps {
  src: string;
  /** Play automatically while on screen. Otherwise the clip plays only on hover. */
  autoPlay?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * Mounts the <video> decoder only once the card scrolls near the viewport, and
 * pauses it when it leaves, so the landing page never runs many decoders at once.
 */
export const LazyVideo: FC<LazyVideoProps> = ({ src, autoPlay = false, className = '', children }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mounted, setMounted] = useState<boolean>(false);
  const [inView, setInView] = useState<boolean>(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting);
        if (entry.isIntersecting) setMounted(true);
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !autoPlay) return;
    if (inView) {
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, [inView, autoPlay, mounted]);

  const handleEnter = (): void => {
    if (!autoPlay) videoRef.current?.play().catch(() => undefined);
  };
  const handleLeave = (): void => {
    if (!autoPlay) videoRef.current?.pause();
  };

  return (
    <div ref={wrapRef} className={`lp-video ${className}`} onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
      {mounted && (
        <video
          ref={videoRef}
          src={`${src}#t=1`}
          muted
          loop
          playsInline
          preload="metadata"
          aria-hidden="true"
        />
      )}
      {children}
    </div>
  );
};
