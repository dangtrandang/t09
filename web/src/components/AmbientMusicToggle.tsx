import React, { useEffect, useRef, useState } from 'react';

interface AudioTrack { name: string; url: string }
const savedNumber = (key: string, fallback: number) => {
  try { const raw=localStorage.getItem(key); if(raw===null)return fallback; const value=Number(raw); return Number.isFinite(value) ? value : fallback; }
  catch { return fallback; }
};

export function AmbientMusicToggle() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const autoPlayAfterChangeRef = useRef(false);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [trackIndex, setTrackIndex] = useState(() => Math.max(0, savedNumber('t09-audio-track-index', 0)));
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(() => Math.max(0, Math.min(1, savedNumber('t09-audio-volume', 0.7))));
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/audio/tracks').then(r => { if (!r.ok) throw new Error('Không tải được danh sách nhạc.'); return r.json(); })
      .then(data => {
        if (!alive) return;
        const list: AudioTrack[] = Array.isArray(data.tracks) ? data.tracks : [];
        setTracks(list);
        if (!list.length) setError('Không tìm thấy file nhạc trong assets/audio.');
        else setTrackIndex(i => Math.max(0, i % list.length));
      })
      .catch(err => { if (alive) setError(err.message || 'Không tải được danh sách nhạc.'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !tracks.length) return;
    audio.src = tracks[trackIndex % tracks.length].url;
    audio.load();
    if (autoPlayAfterChangeRef.current) {
      autoPlayAfterChangeRef.current = false;
      audio.volume = volume;
      void audio.play().catch(err => { setPlaying(false); setError(`Trình duyệt từ chối phát: ${err?.message || 'không rõ lỗi'}`); });
    }
  }, [tracks, trackIndex]);

  useEffect(() => { try { localStorage.setItem('t09-audio-track-index', String(trackIndex)); } catch { /* storage may be unavailable */ } }, [trackIndex]);
  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; try { localStorage.setItem('t09-audio-volume', String(volume)); } catch { /* storage may be unavailable */ } }, [volume]);
  useEffect(() => () => audioRef.current?.pause(), []);

  const toggle = async () => {
    const audio = audioRef.current;
    setError('');
    if (!tracks.length || !audio) { setPlaying(false); setError('Không có file nhạc để phát.'); return; }
    if (playing) { audio.pause(); setPlaying(false); return; }
    try { audio.volume = volume; await audio.play(); if (audio.paused) throw new Error('Audio vẫn đang tạm dừng.'); setPlaying(true); }
    catch (err: any) { setPlaying(false); setError(`Không phát được nhạc: ${err?.message || 'lỗi đọc file hoặc trình duyệt chặn phát'}`); }
  };

  const changeTrack = (step: number) => {
    if (!tracks.length) { setError('Không có bài nhạc để chuyển.'); return; }
    const audio = audioRef.current;
    const wasPlaying = Boolean(audio && !audio.paused);
    autoPlayAfterChangeRef.current = wasPlaying;
    setError('');
    setTrackIndex(i => (i + step + tracks.length) % tracks.length);
  };

  const currentTrack = tracks.length ? tracks[trackIndex % tracks.length] : undefined;
  return <div className="ambient-music" title={error || currentTrack?.name || 'Nhạc nền Trạm 09'}>
    <audio ref={audioRef} preload="metadata" loop={tracks.length === 1} onPlay={() => { setPlaying(true); setError(''); }} onPause={() => setPlaying(false)} onError={() => { setPlaying(false); setError('File âm thanh không tải được hoặc định dạng không hỗ trợ.'); }} onEnded={() => { if (tracks.length > 1) { autoPlayAfterChangeRef.current = true; setTrackIndex(i => (i + 1) % tracks.length); } }} />
    <button type="button" className="btn ambient-track-skip" onClick={() => changeTrack(-1)} aria-label="Bài trước" title="Bài trước">⏮</button>
    <button type="button" className={`btn ambient-toggle ${playing ? 'is-playing' : ''}`} onClick={() => void toggle()} aria-pressed={playing}>
      {playing ? '♫ Đang phát' : '♪ Nhạc: Tắt'}
    </button>
    <button type="button" className="btn ambient-track-skip" onClick={() => changeTrack(1)} aria-label="Bài tiếp theo" title="Bài tiếp theo">⏭</button>
    {currentTrack && <small className="ambient-track-name" title={currentTrack.name}>♪ {trackIndex + 1}/{tracks.length}</small>}
    <label className="ambient-volume" title="Âm lượng nhạc nền">
      <span aria-hidden="true">🔊</span><input type="range" min="0" max="100" value={Math.round(volume * 100)} onChange={e => setVolume(Number(e.target.value) / 100)} aria-label="Âm lượng nhạc nền" />
    </label>
    {error && <span className="ambient-error" role="alert">{error}</span>}
  </div>;
}
