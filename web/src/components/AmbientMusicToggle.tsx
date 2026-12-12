import React, { useEffect, useRef, useState } from 'react';

interface AudioTrack { name: string; url: string }

const savedNumber = (key: string, fallback: number) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
};

const savedBoolean = (key: string, fallback: boolean) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
};

export function AmbientMusicToggle() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tracksRef = useRef<AudioTrack[]>([]);
  const trackIndexRef = useRef(0);
  const volumeRef = useRef(0.7);
  const loadedUrlRef = useRef('');
  const initialAutoplayTriedRef = useRef(false);

  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [trackIndex, setTrackIndex] = useState(() => Math.max(0, savedNumber('t09-audio-track-index', 0)));
  const [wantsPlay, setWantsPlay] = useState(() => savedBoolean('t09-audio-enabled', true));
  const [awaitingGesture, setAwaitingGesture] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(() => Math.max(0, Math.min(1, savedNumber('t09-audio-volume', 0.7))));
  const [error, setError] = useState('');

  tracksRef.current = tracks;
  trackIndexRef.current = trackIndex;
  volumeRef.current = volume;

  useEffect(() => {
    let alive = true;
    fetch('/api/audio/tracks')
      .then(r => {
        if (!r.ok) throw new Error('Không tải được danh sách nhạc.');
        return r.json();
      })
      .then(data => {
        if (!alive) return;
        const list: AudioTrack[] = Array.isArray(data.tracks) ? data.tracks : [];
        setTracks(list);
        if (!list.length) {
          setError('Không tìm thấy file nhạc trong assets/audio.');
        } else {
          setTrackIndex(i => Math.max(0, i % list.length));
        }
      })
      .catch(err => {
        if (alive) setError(err?.message || 'Không tải được danh sách nhạc.');
      });
    return () => { alive = false; };
  }, []);

  const ensureTrackSrc = (audio: HTMLAudioElement, list: AudioTrack[], index: number) => {
    const nextUrl = list[index % list.length]?.url ?? '';
    if (nextUrl && loadedUrlRef.current !== nextUrl) {
      loadedUrlRef.current = nextUrl;
      audio.src = nextUrl;
      audio.load();
    }
    return nextUrl;
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !tracks.length) return;
    ensureTrackSrc(audio, tracks, trackIndex);
    if (wantsPlay && !initialAutoplayTriedRef.current) {
      initialAutoplayTriedRef.current = true;
      audio.volume = volumeRef.current;
      const attempt = audio.play();
      if (attempt && typeof attempt.then === 'function') {
        attempt
          .then(() => {
            if (!audio.paused) {
              setPlaying(true);
              setAwaitingGesture(false);
              setError('');
            } else {
              setPlaying(false);
              setAwaitingGesture(true);
            }
          })
          .catch(() => {
            setPlaying(false);
            setAwaitingGesture(true);
          });
      }
    }
  }, [tracks, trackIndex, wantsPlay]);

  useEffect(() => {
    if (!awaitingGesture || !wantsPlay || playing || !tracks.length) return;
    let attempting = false;
    const isAutoplayBlocked = (err: any) =>
      err?.name === 'NotAllowedError' || /interact with the document|not allowed|user gesture/i.test(String(err?.message || ''));

    const cleanup = () => {
      window.removeEventListener('click', unlock, true);
      window.removeEventListener('touchend', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };

    const unlock = (event: Event) => {
      if (attempting) return;
      const target = event.target as Element | null;
      if (target?.closest?.('.ambient-music')) return;
      const audio = audioRef.current;
      const list = tracksRef.current;
      if (!audio || !list.length) return;
      if (!audio.paused) {
        cleanup();
        setPlaying(true);
        setAwaitingGesture(false);
        setError('');
        return;
      }
      attempting = true;
      ensureTrackSrc(audio, list, trackIndexRef.current);
      audio.volume = volumeRef.current;
      try {
        const result = audio.play();
        if (result && typeof result.then === 'function') {
          result
            .then(() => {
              attempting = false;
              if (!audio.paused) {
                cleanup();
                setPlaying(true);
                setAwaitingGesture(false);
                setError('');
              }
            })
            .catch((err: any) => {
              attempting = false;
              setPlaying(false);
              if (isAutoplayBlocked(err)) {
                // Keep listening silently until a real tap/click grants user activation (scrolls do not)
                setAwaitingGesture(true);
                return;
              }
              cleanup();
              setAwaitingGesture(false);
              setError(`Không tự phát được nhạc: ${err?.message || 'lỗi đọc file âm thanh'}`);
            });
        } else {
          attempting = false;
          if (!audio.paused) {
            cleanup();
            setPlaying(true);
            setAwaitingGesture(false);
            setError('');
          }
        }
      } catch (err: any) {
        attempting = false;
        setPlaying(false);
        if (isAutoplayBlocked(err)) {
          setAwaitingGesture(true);
          return;
        }
        cleanup();
        setAwaitingGesture(false);
        setError(`Không tự phát được nhạc: ${err?.message || 'lỗi đọc file âm thanh'}`);
      }
    };

    window.addEventListener('click', unlock, { capture: true, passive: true });
    window.addEventListener('touchend', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true });
    return cleanup;
  }, [awaitingGesture, wantsPlay, playing, tracks.length]);

  useEffect(() => {
    try { localStorage.setItem('t09-audio-track-index', String(trackIndex)); } catch { /* storage unavailable */ }
  }, [trackIndex]);

  useEffect(() => {
    try { localStorage.setItem('t09-audio-enabled', String(wantsPlay)); } catch { /* storage unavailable */ }
  }, [wantsPlay]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    try { localStorage.setItem('t09-audio-volume', String(volume)); } catch { /* storage unavailable */ }
  }, [volume]);

  useEffect(() => () => audioRef.current?.pause(), []);

  const startPlaybackSync = (audio: HTMLAudioElement, list: AudioTrack[], index: number) => {
    ensureTrackSrc(audio, list, index);
    audio.volume = volumeRef.current;
    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (audio.paused) {
              setPlaying(false);
              setError('Audio vẫn đang tạm dừng.');
            } else {
              setPlaying(true);
              setAwaitingGesture(false);
              setError('');
            }
          })
          .catch((err: any) => {
            setPlaying(false);
            setAwaitingGesture(false);
            setError(`Không phát được nhạc: ${err?.message || 'lỗi đọc file hoặc trình duyệt chặn phát'}`);
          });
      } else if (!audio.paused) {
        setPlaying(true);
        setAwaitingGesture(false);
        setError('');
      }
    } catch (err: any) {
      setPlaying(false);
      setAwaitingGesture(false);
      setError(`Không phát được nhạc: ${err?.message || 'lỗi đọc file hoặc trình duyệt chặn phát'}`);
    }
  };

  const toggle = () => {
    const audio = audioRef.current;
    setError('');
    if (!tracks.length || !audio) {
      setPlaying(false);
      setError('Không có file nhạc để phát.');
      return;
    }
    if (playing) {
      setWantsPlay(false);
      setAwaitingGesture(false);
      audio.pause();
      setPlaying(false);
      return;
    }
    setWantsPlay(true);
    setAwaitingGesture(false);
    startPlaybackSync(audio, tracks, trackIndex);
  };

  const changeTrack = (step: number) => {
    if (!tracks.length) {
      setError('Không có bài nhạc để chuyển.');
      return;
    }
    const audio = audioRef.current;
    const nextIndex = (trackIndex + step + tracks.length) % tracks.length;
    const shouldPlay = Boolean((audio && !audio.paused) || wantsPlay);
    setError('');
    setTrackIndex(nextIndex);
    if (audio) {
      ensureTrackSrc(audio, tracks, nextIndex);
      if (shouldPlay) {
        setWantsPlay(true);
        setAwaitingGesture(false);
        startPlaybackSync(audio, tracks, nextIndex);
      }
    }
  };

  const currentTrack = tracks.length ? tracks[trackIndex % tracks.length] : undefined;
  const buttonLabel = playing ? '♫ Đang phát' : awaitingGesture ? '♪ Chạm để phát' : '♪ Nhạc: Tắt';

  return (
    <div className="ambient-music" title={error || currentTrack?.name || 'Nhạc nền Trạm 09'}>
      <audio
        ref={audioRef}
        preload="auto"
        playsInline
        loop={tracks.length === 1}
        onPlay={() => { setPlaying(true); setAwaitingGesture(false); setError(''); }}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          setAwaitingGesture(false);
          setError('File âm thanh không tải được hoặc định dạng không hỗ trợ.');
        }}
        onEnded={() => {
          if (tracks.length > 1) {
            const nextIndex = (trackIndexRef.current + 1) % tracks.length;
            setTrackIndex(nextIndex);
            const audio = audioRef.current;
            if (audio) startPlaybackSync(audio, tracks, nextIndex);
          }
        }}
      />
      <button type="button" className="btn ambient-track-skip" onClick={() => changeTrack(-1)} aria-label="Bài trước" title="Bài trước">⏮</button>
      <button type="button" className={`btn ambient-toggle ${playing ? 'is-playing' : awaitingGesture ? 'is-armed' : ''}`} onClick={toggle} aria-pressed={playing}>
        {buttonLabel}
      </button>
      <button type="button" className="btn ambient-track-skip" onClick={() => changeTrack(1)} aria-label="Bài tiếp theo" title="Bài tiếp theo">⏭</button>
      {currentTrack && <small className="ambient-track-name" title={currentTrack.name}>♪ {trackIndex + 1}/{tracks.length}</small>}
      <label className="ambient-volume" title="Âm lượng nhạc nền">
        <span aria-hidden="true">🔊</span>
        <input type="range" min="0" max="100" value={Math.round(volume * 100)} onChange={e => setVolume(Number(e.target.value) / 100)} aria-label="Âm lượng nhạc nền" />
      </label>
      {error && <span className="ambient-error" role="alert">{error}</span>}
    </div>
  );
}
