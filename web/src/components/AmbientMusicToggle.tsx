import React, { useCallback, useEffect, useRef, useState } from 'react';

interface AudioTrack { name: string; url: string }

export function AmbientMusicToggle() {
  const contextRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [trackIndex, setTrackIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.7);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/audio/tracks').then(r => r.ok ? r.json() : { tracks: [] })
      .then(data => { if (alive) setTracks(Array.isArray(data.tracks) ? data.tracks : []); })
      .catch(() => { if (alive) setTracks([]); });
    return () => { alive = false; };
  }, []);

  const buildAmbientGraph = useCallback(() => {
    const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextCtor) throw new Error('Trình duyệt này không hỗ trợ Web Audio.');
    const ctx: AudioContext = new AudioContextCtor();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.03;
    compressor.release.value = 0.3;
    const master = ctx.createGain();
    master.gain.value = 0.42 * volume;
    compressor.connect(master);
    master.connect(ctx.destination);

    // Warm analog pad, deliberately placed above laptop-speaker bass roll-off.
    [146.83, 220, 293.66, 369.99, 440].forEach((hz, index) => {
      const oscillator = ctx.createOscillator();
      const voice = ctx.createGain();
      const lowpass = ctx.createBiquadFilter();
      oscillator.type = index % 2 ? 'sine' : 'triangle';
      oscillator.frequency.value = hz;
      oscillator.detune.value = index % 2 ? -4 : 3;
      voice.gain.value = [0.16, 0.11, 0.075, 0.04, 0.025][index];
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 1_100;
      oscillator.connect(lowpass);
      lowpass.connect(voice);
      voice.connect(compressor);
      oscillator.start();
    });

    // Filtered rain/wind texture.
    const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const samples = noiseBuffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * 0.35;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const wind = ctx.createBiquadFilter();
    wind.type = 'bandpass';
    wind.frequency.value = 620;
    wind.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.055;
    noise.connect(wind);
    wind.connect(windGain);
    windGain.connect(compressor);
    noise.start();

    // Distant radio pulse, softly breathing rather than sharp beeps.
    const radio = ctx.createOscillator();
    const radioGain = ctx.createGain();
    const pulse = ctx.createOscillator();
    const pulseDepth = ctx.createGain();
    radio.type = 'sine';
    radio.frequency.value = 392;
    radioGain.gain.value = 0.012;
    pulse.frequency.value = 0.16;
    pulseDepth.gain.value = 0.01;
    pulse.connect(pulseDepth);
    pulseDepth.connect(radioGain.gain);
    radio.connect(radioGain);
    radioGain.connect(compressor);
    radio.start();
    pulse.start();

    contextRef.current = ctx;
    masterRef.current = master;
    return ctx;
  }, [volume]);

  useEffect(() => {
    if (masterRef.current) masterRef.current.gain.setTargetAtTime(0.42 * volume, contextRef.current?.currentTime ?? 0, 0.04);
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || tracks.length === 0) return;
    audio.src = tracks[trackIndex % tracks.length].url;
    audio.load();
    if (playing) void audio.play().catch(() => { setPlaying(false); setError('Không phát được file nhạc; thử lại bằng nút phát.'); });
  }, [tracks, trackIndex]);

  const toggle = useCallback(async () => {
    setError('');
    try {
      if (tracks.length > 0 && audioRef.current) {
        if (playing) {
          audioRef.current.pause();
          setPlaying(false);
        } else {
          audioRef.current.volume = volume;
          await audioRef.current.play();
          setPlaying(true);
        }
        return;
      }
      const audioCtx = contextRef.current ?? buildAmbientGraph();
      if (audioCtx.state !== 'running') await audioCtx.resume();
      if (audioCtx.state !== 'running') throw new Error(`AudioContext không chạy (${audioCtx.state}).`);
      setPlaying(true);
    } catch (err: any) {
      setPlaying(false);
      setError(err?.message || 'Không thể khởi động nhạc nền.');
    }
  }, [buildAmbientGraph, playing, tracks.length, volume]);

  useEffect(() => {
    const ctx = contextRef.current;
    if (!ctx) return;
    const onState = () => setPlaying(ctx.state === 'running');
    ctx.addEventListener('statechange', onState);
    return () => ctx.removeEventListener('statechange', onState);
  }, [playing]);

  useEffect(() => () => {
    audioRef.current?.pause();
    void contextRef.current?.close();
  }, []);

  return (
    <div className="ambient-music" title={error || (tracks.length ? tracks[trackIndex % Math.max(1, tracks.length)]?.name : 'Radio Hầm Ngầm')}>
      <audio ref={audioRef} preload="none" onEnded={() => setTrackIndex(i => tracks.length ? (i + 1) % tracks.length : 0)} />
      <button type="button" className={`btn ambient-toggle ${playing ? 'is-playing' : ''}`} onClick={() => void toggle()} aria-pressed={playing}>
        <span aria-hidden="true">{playing ? '♫' : '♪'}</span> {playing ? `Đang phát · ${Math.round(volume * 100)}%` : 'Phát nhạc nền'}
      </button>
      <label className="ambient-volume" title="Âm lượng nhạc nền">
        <span>Âm lượng</span>
        <input type="range" min="0" max="100" value={Math.round(volume * 100)} onChange={e => setVolume(Number(e.target.value) / 100)} aria-label="Âm lượng nhạc nền" />
      </label>
      {error && <span className="ambient-error" role="status">{error}</span>}
    </div>
  );
}
