import { routes } from '../routes';
import React, { useEffect, useRef, useState } from 'react';
import { X, Mic, Pause, RotateCcw, Check, Loader2 } from 'lucide-react';
import {
  createAsrSession,
  createNote,
  uploadAudio,
} from '../api/notes';
import {
  getDefaultMaxSessionSeconds,
  loadVoiceConfig,
} from '../config/voice-config';
import { clampSheetHeight, useMobileViewportHeight } from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';

const TARGET_SAMPLE_RATE = 16000;
const WS_PATH = '/notes/voice/stream/';
const DEFAULT_MAX_RECORD_SECONDS = getDefaultMaxSessionSeconds();

interface RecordSheetProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0');
  const s = (totalSeconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function getWsBaseUrl(): string {
  const apiBase = (() => {
    try {
      return __API_BASE_URL__;
    } catch {
      return `http://${window.location.hostname}:3000`;
    }
  })();

  if (apiBase.startsWith('/')) {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${window.location.host}${apiBase}`;
  }

  return apiBase.replace(/^http/, 'ws');
}

function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE) return input;
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLen = Math.floor(input.length / ratio);
  const output = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const index = Math.floor(pos);
    const frac = pos - index;
    const a = input[index] ?? 0;
    const b = input[index + 1] ?? a;
    output[i] = a + (b - a) * frac;
  }
  return output;
}

function floatTo16BitPcm(input: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i++) {
    let s = Math.max(-1, Math.min(1, input[i]));
    s = s < 0 ? s * 0x8000 : s * 0x7fff;
    view.setInt16(i * 2, s, true);
  }
  return buffer;
}

function buildWavBlob(pcmChunks: ArrayBuffer[]): Blob {
  const totalBytes = pcmChunks.reduce((sum, c) => sum + c.byteLength, 0);
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + totalBytes, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, totalBytes, true);
  return new Blob([header, ...pcmChunks], { type: 'audio/wav' });
}

export function RecordSheet({ open, onClose, onCreated }: RecordSheetProps) {
  const [status, setStatus] = useState<'idle' | 'recording' | 'paused' | 'processing'>('idle');
  const [transcript, setTranscript] = useState('');
  const [partial, setPartial] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [maxSeconds, setMaxSeconds] = useState(DEFAULT_MAX_RECORD_SECONDS);
  const viewportHeight = useMobileViewportHeight(open);
  usePageScrollLock(open);

  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const pcmChunksRef = useRef<ArrayBuffer[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sessionIdRef = useRef<string>('');
  const pausedRef = useRef(false);
  const transcriptRef = useRef('');
  const partialRef = useRef('');
  const completedResolverRef = useRef<((text: string) => void) | null>(null);
  const finishingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      resetAll();
    }
    return () => {
      if (!open) cleanupResources();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const stopAudioCapture = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch {}
      sourceRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        void audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const cleanupResources = () => {
    stopAudioCapture();
    if (socketRef.current) {
      try {
        socketRef.current.close();
      } catch {}
      socketRef.current = null;
    }
  };

  const resetAll = () => {
    cleanupResources();
    setStatus('idle');
    setTranscript('');
    setPartial('');
    transcriptRef.current = '';
    partialRef.current = '';
    completedResolverRef.current = null;
    setSeconds(0);
    setError(null);
    pcmChunksRef.current = [];
    sessionIdRef.current = '';
    pausedRef.current = false;
    finishingRef.current = false;
    setMaxSeconds(DEFAULT_MAX_RECORD_SECONDS);
  };

  const startTimer = (limitSeconds: number) => {
    if (timerRef.current) return;
    timerRef.current = setInterval(() => {
      setSeconds((s) => {
        const next = s + 1;
        if (next >= limitSeconds) {
          clearInterval(timerRef.current ?? undefined);
          timerRef.current = null;
          void finishRecording('timeout');
        }
        return next;
      });
    }, 1000);
  };

  const startRecording = async () => {
    setError(null);
    try {
      const voiceConfig = await loadVoiceConfig();
      const limitSeconds = voiceConfig.maxSessionSeconds;
      setMaxSeconds(limitSeconds);

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前浏览器未开放录音能力，请使用 HTTPS 地址重新打开页面');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);
      sourceRef.current = source;
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        if (pausedRef.current) return;
        const input = e.inputBuffer.getChannelData(0);
        const downsampled = downsampleTo16k(input, audioContext.sampleRate);
        const pcm = floatTo16BitPcm(downsampled);
        pcmChunksRef.current.push(pcm);
        const socket = socketRef.current;
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(pcm);
        }
      };

      source.connect(processor);
      processor.connect(audioContext.destination);

      const { sessionId } = await createAsrSession();
      sessionIdRef.current = sessionId;

      const socket = new WebSocket(`${getWsBaseUrl()}${WS_PATH}${sessionId}`);
      socketRef.current = socket;
      socket.binaryType = 'arraybuffer';

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as {
            type: 'partial' | 'final' | 'completed' | 'error';
            text?: string;
            sessionId?: string;
          };
          if (data.type === 'partial') {
            partialRef.current = data.text ?? '';
            setPartial(partialRef.current);
          } else if (data.type === 'final') {
            partialRef.current = '';
            setPartial('');
            const text = data.text ?? '';
            transcriptRef.current = transcriptRef.current ? `${transcriptRef.current} ${text}` : text;
            setTranscript(transcriptRef.current);
          } else if (data.type === 'completed') {
            partialRef.current = '';
            setPartial('');
            transcriptRef.current = data.text ?? transcriptRef.current;
            setTranscript(transcriptRef.current);
            completedResolverRef.current?.(transcriptRef.current);
            completedResolverRef.current = null;
          } else if (data.type === 'error') {
            setError(`ASR 错误：${data.text ?? '未知错误'}`);
          }
        } catch {
          // ignore non-JSON messages
        }
      };

      socket.onerror = () => {
        setError('ASR 连接失败');
      };

      startTimer(limitSeconds);

      setStatus('recording');
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法启动录音');
    }
  };

  const togglePause = () => {
    if (status === 'recording') {
      pausedRef.current = true;
      setStatus('paused');
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    } else if (status === 'paused') {
      pausedRef.current = false;
      setStatus('recording');
      startTimer(maxSeconds);
    }
  };

  const handleRetake = () => {
    resetAll();
  };

  const waitForAsrCompleted = () =>
    new Promise<string>((resolve) => {
      const fallback = window.setTimeout(() => {
        completedResolverRef.current = null;
        resolve(transcriptRef.current.trim() || partialRef.current.trim());
      }, 6000);

      completedResolverRef.current = (text) => {
        window.clearTimeout(fallback);
        resolve(text);
      };
    });

  const closeSocket = () => {
    if (socketRef.current) {
      try {
        socketRef.current.close();
      } catch {}
      socketRef.current = null;
    }
  };

  const finishRecording = async (reason: 'manual' | 'timeout' = 'manual') => {
    if (finishingRef.current || !sessionIdRef.current) return;
    finishingRef.current = true;
    setStatus('processing');
    stopAudioCapture();
    if (reason === 'timeout') {
      const limitText =
        maxSeconds >= 3600
          ? `${Math.floor(maxSeconds / 3600)} 小时`
          : `${Math.floor(maxSeconds / 60)} 分钟`;
      setError(`已到达单次录音 ${limitText} 上限，正在为您生成笔记...`);
    }

    try {
      const socket = socketRef.current;
      const completedPromise = waitForAsrCompleted();
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'stop' }));
      } else {
        completedResolverRef.current?.(transcriptRef.current.trim() || partialRef.current.trim());
      }
      const completedTranscript = await completedPromise;
      closeSocket();

      const wavBlob = buildWavBlob(pcmChunksRef.current);
      const { audioPath } = await uploadAudio(wavBlob, 'recording.wav');
      const finalTranscript = completedTranscript.trim();

      const note = await createNote({
        noteType: 'voice',
        sourceType: 'user',
        title: '语音笔记',
        tags: [],
        contentMarkdown: '',
        audioPath,
        audioLength: seconds,
        transcript: finalTranscript,
        status: 'polishing',
      });

      onCreated();
      onClose();
      window.location.href = routes.noteDetail(note.id);
    } catch (err) {
      closeSocket();
      finishingRef.current = false;
      setError(err instanceof Error ? err.message : '生成笔记失败');
      setStatus('idle');
    }
  };

  const handleClose = () => {
    if (status === 'processing') return;
    onClose();
  };

  if (!open) return null;

  const sheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.62,
    preferredMin: 360,
    hardMin: 280,
    topGap: 12,
  });

  return (
    <div className="record-sheet-overlay" onClick={handleClose}>
      <div
        className="record-sheet"
        style={{ bottom: 0, height: sheetHeight, maxHeight: sheetHeight }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="record-sheet-header">
          <button
            className="record-sheet-close"
            onClick={handleClose}
            aria-label="关闭"
            disabled={status === 'processing'}
            type="button"
          >
            <X size={24} strokeWidth={2.5} />
          </button>
        </header>

        <div className="record-sheet-body">
          {status === 'idle' && (
            <div className="record-idle">
              <button
                className="record-mic-button"
                onClick={startRecording}
                aria-label="开始录音"
                type="button"
              >
                <Mic size={48} strokeWidth={2} />
              </button>
              <p className="record-hint">点击开始录音</p>
            </div>
          )}

          {(status === 'recording' || status === 'paused') && (
            <div className="record-active">
              <div className="record-timer-row">
                <span className={`record-indicator ${status === 'recording' ? 'pulsing' : ''}`} />
                <span className="record-timer">
                  {status === 'paused' ? '已暂停' : '正在录音中...'} {formatDuration(seconds)}
                </span>
              </div>

              <div className="record-transcript-box">
                {transcript || partial ? (
                  <p className="record-transcript">
                    {transcript}
                    {partial && <span className="record-partial"> {partial}</span>}
                  </p>
                ) : (
                  <p className="record-transcript-placeholder">正在聆听，请说话...</p>
                )}
              </div>
            </div>
          )}

          {status === 'processing' && (
            <div className="record-processing">
              <Loader2 className="spin record-processing-icon" size={48} />
              <p className="record-processing-title">生成笔记中...</p>
              <p className="record-processing-sub">AI 正在处理，请稍候</p>
            </div>
          )}

          {error && <div className="record-sheet-error">{error}</div>}
        </div>

        {(status === 'recording' || status === 'paused') && (
          <div className="record-sheet-toolbar">
            <button
              className="record-tool retake"
              onClick={handleRetake}
              type="button"
            >
              <RotateCcw size={18} strokeWidth={2.5} />
              <span>重录</span>
            </button>
            <button
              className={`record-tool pause ${status === 'paused' ? 'active' : ''}`}
              onClick={togglePause}
              type="button"
            >
              {status === 'paused' ? <Mic size={18} strokeWidth={2.5} /> : <Pause size={18} strokeWidth={2.5} />}
              <span>{status === 'paused' ? '继续' : '暂停'}</span>
            </button>
            <button
              className="record-tool finish"
              onClick={() => finishRecording('manual')}
              type="button"
            >
              <Check size={18} strokeWidth={2.5} />
              <span>完成</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
