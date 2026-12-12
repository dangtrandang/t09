import React, { useEffect, useRef, useState } from 'react';

/** Original, asset-free ambient drone; playback starts only after an explicit user gesture. */
export function AmbientMusicToggle() {
  const contextRef = useRef<AudioContext | null>(null);
  const [playing, setPlaying] = useState(false);

  const toggle = async () => {
    const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!contextRef.current) {
      const ctx: AudioContext = new AudioContextCtor();
      const master = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      master.gain.value = 0.0001;
      master.gain.setTargetAtTime(0.028, ctx.currentTime, 1.8);
      filter.connect(master);
      master.connect(ctx.destination);
      // Soft, slow-moving minor drone to suit the field-dossier atmosphere.
      [55, 82.41, 110, 164.81].forEach((hz, index) => {
        const osc = ctx.createOscillator();
        const voice = ctx.createGain();
        osc.type = index === 0 ? 'sine' : 'triangle';
        osc.frequency.value = hz;
        voice.gain.value = index === 0 ? 0.34 : 0.12;
        osc.connect(voice);
        voice.connect(filter);
        osc.start();
      });
      const lfo = ctx.createOscillator();
      const lfoDepth = ctx.createGain();
      lfo.frequency.value = 0.07;
      lfoDepth.gain.value = 150;
      lfo.connect(lfoDepth);
      lfoDepth.connect(filter.frequency);
      lfo.start();
      contextRef.current = ctx;
    }
    const ctx = contextRef.current;
    if (ctx.state === 'suspended' || !playing) {
      await ctx.resume();
      setPlaying(true);
    } else {
      await ctx.suspend();
      setPlaying(false);
    }
  };

  useEffect(() => () => { void contextRef.current?.close(); }, []);

  return (
    <button type="button" className={`btn ambient-toggle ${playing ? 'is-playing' : ''}`} onClick={() => void toggle()} aria-pressed={playing}>
      <span aria-hidden="true">{playing ? '♫' : '♪'}</span> {playing ? 'Tắt nhạc nền' : 'Phát nhạc nền'}
    </button>
  );
}
