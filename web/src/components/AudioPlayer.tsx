import React, { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  Download,
  Gauge,
  RotateCcw,
  RotateCw,
} from 'lucide-react';

interface AudioPlayerProps {
  src: string;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function AudioPlayer({ src }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [showSpeed, setShowSpeed] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTimeUpdate = () => {
      if (!dragging) setCurrentTime(audio.currentTime);
    };
    const onLoaded = () => setDuration(audio.duration);
    const onEnded = () => setPlaying(false);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('ended', onEnded);
    };
  }, [dragging]);

  // Close popups on outside click
  useEffect(() => {
    if (!showSpeed) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (speedRef.current && speedRef.current.contains(target)) return;
      setShowSpeed(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [showSpeed]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
    } else {
      audio.play().catch(() => {});
    }
    setPlaying(!playing);
  };

  const progress = duration > 0 ? currentTime / duration : 0;

  const seekFromEvent = (e: React.MouseEvent | React.TouchEvent) => {
    const bar = barRef.current;
    if (!bar) return 0;
    const rect = bar.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setDragging(true);
    const ratio = seekFromEvent(e);
    const audio = audioRef.current;
    if (audio && duration > 0) {
      audio.currentTime = ratio * duration;
      setCurrentTime(audio.currentTime);
    }
    const onMove = (ev: MouseEvent | TouchEvent) => {
      const r = seekFromEvent(ev as unknown as React.MouseEvent);
      if (audio && duration > 0) {
        audio.currentTime = r * duration;
        setCurrentTime(audio.currentTime);
      }
    };
    const onUp = () => {
      setDragging(false);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('touchend', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('touchmove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('touchend', onUp);
  };

  const handleSpeedChange = (s: number) => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = s;
    setSpeed(s);
    setShowSpeed(false);
  };

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = src;
    a.download = src.split('/').pop() || 'recording.wav';
    a.click();
    setShowSpeed(false);
  };

  const skipBackward = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = Math.max(0, audio.currentTime - 15);
    }
  };

  const skipForward = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = Math.min(duration, audio.currentTime + 15);
    }
  };

  return (
    <div className="audio-player">
      <audio ref={audioRef} src={src} preload="metadata" />

      <div className="audio-timeline-row">
        <span className="audio-time">{formatTime(currentTime)}</span>
        <div
          ref={barRef}
          className="audio-progress-bar"
          onMouseDown={handlePointerDown}
          onTouchStart={handlePointerDown}
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={duration || 100}
          aria-valuenow={currentTime}
        >
          <div className="audio-progress-track" />
          <div className="audio-progress-fill" style={{ width: `${progress * 100}%` }} />
          <div className="audio-progress-thumb" style={{ left: `${progress * 100}%` }} />
        </div>
        <span className="audio-time">{formatTime(duration)}</span>
      </div>

      <div className="audio-control-row">
        <button
          className="audio-download-button"
          onClick={handleDownload}
          type="button"
          aria-label="下载录音"
        >
          <Download size={20} />
        </button>

        <div className="audio-center-controls">
          <button
            className="audio-skip-button"
            onClick={skipBackward}
            type="button"
            aria-label="后退15秒"
          >
            <RotateCcw size={24} />
            <span className="audio-skip-label">15</span>
          </button>

          <button
            className="audio-play-button"
            onClick={togglePlay}
            type="button"
            aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="audio-play-icon-offset" />}
          </button>

          <button
            className="audio-skip-button"
            onClick={skipForward}
            type="button"
            aria-label="快进15秒"
          >
            <RotateCw size={24} />
            <span className="audio-skip-label">15</span>
          </button>
        </div>

        <div className="audio-actions">
          <div className="audio-speed-wrap" ref={speedRef}>
            <button
              className="audio-speed-button"
              onClick={() => setShowSpeed(!showSpeed)}
              type="button"
              aria-label="播放速度"
            >
              <Gauge size={16} />
              <span>{speed.toFixed(1)}x</span>
            </button>
            {showSpeed && (
              <div className="audio-speed-popover">
                {SPEED_OPTIONS.map((s) => (
                  <button
                    key={s}
                    className={`audio-speed-chip ${s === speed ? 'active' : ''}`}
                    onClick={() => handleSpeedChange(s)}
                    type="button"
                  >
                    {s}x
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
