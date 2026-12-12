import React, { useEffect, useRef, useState } from 'react';

interface AudioTrack { name: string; url: string }

export function AmbientMusicToggle() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [trackIndex, setTrackIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.7);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/audio/tracks').then(r => { if (!r.ok) throw new Error('Không tải được danh sách nhạc.'); return r.json(); })
      .then(data => { if (!alive) return; const list = Array.isArray(data.tracks) ? data.tracks : []; setTracks(list); if (!list.length) setError('Không tìm thấy file nhạc trong assets/audio.'); })
      .catch(err => { if (alive) setError(err.message || 'Không tải được danh sách nhạc.'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !tracks.length) return;
    audio.src = tracks[trackIndex % tracks.length].url;
    audio.load();
    if (playing) void audio.play().catch(err => { setPlaying(false); setError(`Trình duyệt từ chối phát: ${err?.message || 'không rõ lỗi'}`); });
  }, [tracks, trackIndex]);

  const toggle = async () => {
    const audio = audioRef.current;
    setError('');
    if (!tracks.length || !audio) { setPlaying(false); setError('Không có file nhạc để phát.'); return; }
    if (playing) { audio.pause(); setPlaying(false); return; }
    try { audio.volume = volume; await audio.play(); if (audio.paused) throw new Error('Audio vẫn đang tạm dừng.'); setPlaying(true); }
    catch (err: any) { setPlaying(false); setError(`Không phát được nhạc: ${err?.message || 'lỗi đọc file hoặc trình duyệt chặn phát'}`); }
  };

  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; }, [volume]);
  useEffect(() => () => audioRef.current?.pause(), []);

  return <div className="ambient-music" title={error || tracks[trackIndex]?.name || 'Nhạc nền Trạm 09'}>
    <audio ref={audioRef} preload="metadata" loop={tracks.length <= 1} onPlay={() => { setPlaying(true); setError(''); }} onPause={() => setPlaying(false)} onError={() => { setPlaying(false); setError('File âm thanh không tải được hoặc định dạng không hỗ trợ.'); }} onEnded={() => setTrackIndex(i => tracks.length ? (i + 1) % tracks.length : 0)} />
    <button type="button" className={`btn ambient-toggle ${playing ? 'is-playing' : ''}`} onClick={() => void toggle()} aria-pressed={playing}>
      {playing ? '♫ Đang phát' : '♪ Nhạc: Tắt'}
    </button>
    {playing && tracks[trackIndex] && <small className="ambient-track-name">{tracks[trackIndex].name}</small>}
    <label className="ambient-volume" title="Âm lượng nhạc nền">
      <span aria-hidden="true">🔊</span><input type="range" min="0" max="100" value={Math.round(volume * 100)} onChange={e => setVolume(Number(e.target.value) / 100)} aria-label="Âm lượng nhạc nền" />
    </label>
    {error && <span className="ambient-error" role="alert">{error}</span>}
  </div>;
}
