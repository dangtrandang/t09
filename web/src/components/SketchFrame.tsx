import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getAspectClass,
  getPrimarySketchPath,
  getSketchCandidates,
  type SketchCategory,
} from '../assets/resolver';

interface SketchFrameProps {
  category: SketchCategory;
  id: string;
  title: string;
  subtitle?: string;
  fallbackId?: string;
  className?: string;
  compact?: boolean;
  zoomable?: boolean;
}

export function SketchFrame({
  category,
  id,
  title,
  subtitle,
  fallbackId,
  className = '',
  compact = false,
  zoomable = true,
}: SketchFrameProps) {
  const candidates = getSketchCandidates(category, id, fallbackId);
  const candidateKey = candidates.join('|');
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setIndex(0);
    setLoaded(false);
  }, [candidateKey]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  const missing = index >= candidates.length;
  const aspect = getAspectClass(category);
  const pendingPath = getPrimarySketchPath(category, id);
  const canZoom = zoomable && !missing;
  const currentSrc = !missing ? candidates[index] : '';

  const openLightbox = (e: React.MouseEvent | React.KeyboardEvent) => {
    if (!canZoom) return;
    e.stopPropagation();
    setLightboxOpen(true);
  };

  return (
    <>
      <figure
        className={`sketch-frame sketch-${aspect} ${compact ? 'sketch-compact' : ''} ${canZoom ? 'is-zoomable' : ''} ${className}`}
        role={canZoom ? 'button' : undefined}
        tabIndex={canZoom ? 0 : undefined}
        title={canZoom ? `Bấm để xem phóng to: ${title}` : undefined}
        aria-label={canZoom ? `Xem phóng to ${title}` : undefined}
        onClick={canZoom ? openLightbox : undefined}
        onKeyDown={
          canZoom
            ? e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openLightbox(e);
                }
              }
            : undefined
        }
      >
        {!missing ? (
          <>
            {!loaded && (
              <div className="sketch-placeholder sketch-loading" aria-hidden="true">
                <span className="sketch-stamp">ĐANG MỞ HỒ SƠ</span>
              </div>
            )}
            <img
              src={currentSrc}
              alt={title}
              className={`sketch-img ${loaded ? 'is-loaded' : ''}`}
              loading="lazy"
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={() => {
                setLoaded(false);
                setIndex(prev => prev + 1);
              }}
            />
          </>
        ) : (
          <div className="sketch-placeholder" role="img" aria-label={`Chưa có tranh minh họa: ${title}`}>
            <span className="sketch-stamp">HỒ SƠ MINH HỌA</span>
            <strong className="sketch-title">{title}</strong>
            {!compact && (
              <>
                <span className="sketch-sub">{subtitle || 'Đang chờ tranh mực & màu nước Sepia'}</span>
                <code className="sketch-path">{pendingPath}</code>
              </>
            )}
          </div>
        )}
      </figure>

      {lightboxOpen &&
        currentSrc &&
        createPortal(
          <div
            className="sketch-lightbox-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={e => {
              e.stopPropagation();
              setLightboxOpen(false);
            }}
          >
            <div className="sketch-lightbox-sheet" onClick={e => e.stopPropagation()}>
              <div className="sketch-lightbox-head">
                <div>
                  <strong>{title}</strong>
                  {subtitle && <span className="sketch-lightbox-sub">{subtitle}</span>}
                </div>
                <button
                  type="button"
                  className="btn btn-sm sketch-lightbox-close"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Đóng xem ảnh"
                >
                  Đóng ×
                </button>
              </div>
              <div className="sketch-lightbox-media">
                <img src={currentSrc} alt={title} className="sketch-lightbox-img" />
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
