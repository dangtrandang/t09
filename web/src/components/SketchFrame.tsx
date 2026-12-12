import React, { useEffect, useState } from 'react';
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
}

export function SketchFrame({
  category,
  id,
  title,
  subtitle,
  fallbackId,
  className = '',
  compact = false,
}: SketchFrameProps) {
  const candidates = getSketchCandidates(category, id, fallbackId);
  const candidateKey = candidates.join('|');
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setIndex(0);
    setLoaded(false);
  }, [candidateKey]);

  const missing = index >= candidates.length;
  const aspect = getAspectClass(category);
  const pendingPath = getPrimarySketchPath(category, id);

  return (
    <figure className={`sketch-frame sketch-${aspect} ${compact ? 'sketch-compact' : ''} ${className}`}>
      {!missing ? (
        <>
          {!loaded && (
            <div className="sketch-placeholder sketch-loading" aria-hidden="true">
              <span className="sketch-stamp">ĐANG MỞ HỒ SƠ</span>
            </div>
          )}
          <img
            src={candidates[index]}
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
  );
}
