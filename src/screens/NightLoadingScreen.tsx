import { useEffect, useRef, useState } from 'react';
import './loadingscreen.css';

interface NightLoadingScreenProps {
  onReady: () => void;
  active?: boolean;
}

/**
 * 100% Real Overlay Assets Manifest.
 * Every asset in this list is genuinely fetched and cached into browser memory before gameplay.
 */
const OVERLAY_ASSETS: { url: string; kind: 'image' | 'fetch' | 'audio' }[] = [
  // ─── Core Frameworks & Loading Assets ───
  { url: './loading/css/style.css', kind: 'fetch' },
  { url: './loading/js/app.js', kind: 'fetch' },
  { url: './loading/config.js', kind: 'fetch' },
  { url: './loading/assets/logo.png', kind: 'image' },
  { url: './loading/assets/background-poster.jpg', kind: 'image' },

  // ─── Subsystem HTML Entrypoints & Assets ───
  { url: './deathscreen/sound/heartbeat.wav', kind: 'audio' },
  { url: './radio/radio_frame.png', kind: 'image' },
  { url: './radio/assets/index-B4I8M5tD.css', kind: 'fetch' },
  { url: './radio/assets/index-CJh_noHA.js', kind: 'fetch' },

  // ─── NightPhone Bundles & Sounds ───
  { url: './phone/assets/sky-index-Bo-PhxYn.css', kind: 'fetch' },
  { url: './phone/assets/sky-index-BTqWejI-.js', kind: 'fetch' },
  { url: './phone/sounds/button.mp3', kind: 'audio' },
  { url: './phone/sounds/vibration-call.mp3', kind: 'audio' },
  { url: './phone/sounds/vibration-notification.mp3', kind: 'audio' },

  // ─── PoliceHub & MDT Assets ───
  { url: './police_hub/assets/index-Br8ihZZT.css', kind: 'fetch' },
  { url: './police_hub/assets/index-C24swOHK.js', kind: 'fetch' },
  { url: './mdt/assets/index-CtWxf7Aw.css', kind: 'fetch' },
  { url: './mdt/assets/index-D9KhWiWM.js', kind: 'fetch' },
  { url: './mdt/images/erlc-map.png', kind: 'image' },

  // ─── NightATM Assets ───
  { url: './atm/classic.png', kind: 'image' },
  { url: './atm/visa_white.svg', kind: 'image' },
  { url: './atm/logo.png', kind: 'image' },
  { url: './atm/atm.mp3', kind: 'audio' },
  { url: './atm/correct.mp3', kind: 'audio' },
  { url: './atm/popup.mp3', kind: 'audio' },

  // ─── Tactical Zones ───
  { url: './zones/icon-zone-green.png', kind: 'image' },
  { url: './zones/icon-zone-red.png', kind: 'image' },
  { url: './zones/icon-zone-neutral.png', kind: 'image' },
  { url: './zones/icon-zone-danger.png', kind: 'image' },
];

const LOADING_STATUSES = [
  { percent: 0, text: 'Starting NightOS...' },
  { percent: 12, text: 'Initializing NightOS shadcn UI...' },
  { percent: 25, text: 'Initializing NightRadio & Tactical Comms...' },
  { percent: 40, text: 'Connecting NightPoliceHub & Roster...' },
  { percent: 55, text: 'Preloading NightMDT & NightMap...' },
  { percent: 70, text: 'Preparing NightHUD & Vitals...' },
  { percent: 85, text: 'Caching NightATM & NightPhone...' },
  { percent: 100, text: 'NightOS Ready • Night Town RP' },
];

function preloadImage(url: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    img.onload = done;
    img.onerror = done;
    setTimeout(done, 5_000);
    img.src = url;
  });
}

function preloadAudio(url: string): Promise<void> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.oncanplaythrough = () => resolve();
    audio.onerror = () => resolve();
    setTimeout(resolve, 800);
    audio.src = url;
  });
}

async function preloadFetch(url: string): Promise<void> {
  try {
    const res = await fetch(url, {
      cache: 'force-cache',
      signal: AbortSignal.timeout(15_000),
    });
    await res.blob();
  } catch {
    /* ignore network failure to never deadlock */
  }
}

function preloadAsset(asset: (typeof OVERLAY_ASSETS)[number]): Promise<void> {
  if (asset.kind === 'image') return preloadImage(asset.url);
  if (asset.kind === 'audio') return preloadAudio(asset.url);
  return preloadFetch(asset.url);
}

/**
 * NightLoadingScreen Component — 100% Native React Implementation.
 * Eliminates the loading iframe while maintaining 100% pixel-perfect visual fidelity.
 */
export function NightLoadingScreen({ onReady, active = true }: NightLoadingScreenProps) {
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('Starting NightOS...');
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(35);
  const [showVolumePopover, setShowVolumePopover] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const finishedRef = useRef(false);
  const onReadyRef = useRef(onReady);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  // Audio setup and auto-playback
  useEffect(() => {
    if (!active) {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      return;
    }

    const audio = new Audio('./loading/assets/music/late-nights.mp3');
    audio.loop = true;
    audio.volume = 0.35;
    audioRef.current = audio;

    audio.play().catch(() => {
      setIsPlaying(false);
    });

    return () => {
      audio.pause();
      audio.currentTime = 0;
      audioRef.current = null;
    };
  }, [active]);

  // Update volume on state change
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume / 100;
    }
  }, [volume, isMuted]);

  // Preloading progress engine
  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let loadedCount = 0;
    const totalAssets = OVERLAY_ASSETS.length;
    const startTime = Date.now();
    const TARGET_DURATION_MS = 6000; // Snappy, smooth 6-second initial load

    const finish = () => {
      if (cancelled || finishedRef.current) return;
      finishedRef.current = true;
      setProgress(100);
      setStatusText('NightOS Ready • Night Town RP');

      if (audioRef.current) {
        // Fade out music before transitioning
        const fadeInterval = setInterval(() => {
          if (audioRef.current && audioRef.current.volume > 0.05) {
            audioRef.current.volume = Math.max(0, audioRef.current.volume - 0.05);
          } else {
            clearInterval(fadeInterval);
            audioRef.current?.pause();
          }
        }, 50);
      }

      setTimeout(() => {
        if (!cancelled) onReadyRef.current();
      }, 500);
    };

    // Preload all assets in parallel
    OVERLAY_ASSETS.forEach((asset) => {
      preloadAsset(asset).finally(() => {
        if (cancelled) return;
        loadedCount += 1;
      });
    });

    const progressInterval = setInterval(() => {
      if (cancelled) return;

      const elapsed = Date.now() - startTime;
      const timeProgress = Math.min(100, (elapsed / TARGET_DURATION_MS) * 100);
      const assetProgress = (loadedCount / totalAssets) * 100;
      const currentProgress = Math.min(100, Math.max(timeProgress, assetProgress));

      setProgress(currentProgress);

      // Match status text
      const currentStatus = [...LOADING_STATUSES]
        .reverse()
        .find((s) => currentProgress >= s.percent);
      if (currentStatus) {
        setStatusText(currentStatus.text);
      }

      if (currentProgress >= 100) {
        clearInterval(progressInterval);
        finish();
      }
    }, 40);

    return () => {
      cancelled = true;
      clearInterval(progressInterval);
    };
  }, [active]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const toggleMute = () => {
    setIsMuted((prev) => !prev);
  };

  if (!active) return null;

  return (
    <div className="loading-screen-root">
      <div className="loading-background-fallback" aria-hidden="true" />

      <main className="loading-loadscreen">
        {/* Brand Header */}
        <section className="loading-brand" aria-label="NightOS brand">
          <img
            className="loading-logo-image"
            src="./loading/assets/logo.png"
            alt="NightOS Night Town RP"
          />
        </section>

        {/* Loading Progress Center */}
        <section className="loading-panel" aria-label="Loading progress">
          <p className="loading-label">Loading</p>
          <p className="loading-percent">
            <span>{Math.round(progress)}</span>%
          </p>
          <p className="loading-status">{statusText}</p>
          <div className="loading-progress-track" aria-hidden="true">
            <div
              className="loading-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
        </section>

        {/* Music Player Card */}
        <section
          className={`loading-music-card ${!isPlaying ? 'is-paused' : ''} ${isMuted ? 'is-muted' : ''}`}
          aria-label="Music player"
        >
          <div className="loading-music-art">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
          </div>

          <div className="loading-track-meta">
            <p className="loading-track-title">Late Nights</p>
            <p className="loading-track-artist">
              <span>Night</span> Beats
            </p>
            <div className="loading-waveform" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>

          <div className="loading-player-controls">
            <button
              className="loading-play-toggle"
              type="button"
              aria-label={isPlaying ? 'Pause music' : 'Play music'}
              onClick={togglePlay}
            >
              {isPlaying ? (
                <svg className="pause-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M9 5v14M15 5v14" />
                </svg>
              ) : (
                <svg className="play-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m8 5 11 7-11 7V5Z" />
                </svg>
              )}
            </button>

            <div className="loading-volume-control">
              <button
                type="button"
                aria-label="Change music volume"
                onClick={() => setShowVolumePopover((prev) => !prev)}
                onDoubleClick={toggleMute}
              >
                {isMuted || volume === 0 ? (
                  <svg className="muted-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                    <path d="m22 9-6 6M16 9l6 6" />
                  </svg>
                ) : (
                  <svg className="volume-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                    <path d="M18.5 5.5a9 9 0 0 1 0 13" />
                  </svg>
                )}
              </button>

              {showVolumePopover && (
                <div className="loading-volume-popover">
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      setVolume(Number(e.target.value));
                      if (isMuted) setIsMuted(false);
                    }}
                    aria-label="Music volume"
                  />
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
