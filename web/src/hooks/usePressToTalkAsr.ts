import { useEffect, useRef, useState } from 'react';
import { createAsrSession } from '../api/notes';

const TARGET_SAMPLE_RATE = 16_000;
const WS_PATH = '/notes/voice/stream/';
const ASR_COMPLETION_TIMEOUT_MS = 6_000;

export type PressToTalkStatus = 'idle' | 'starting' | 'recording' | 'processing';

interface UsePressToTalkAsrOptions {
  onResult: (text: string) => void;
  onError: (message: string) => void;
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
  const output = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < output.length; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const start = input[index] ?? 0;
    const end = input[index + 1] ?? start;
    output[i] = start + (end - start) * fraction;
  }
  return output;
}

function floatTo16BitPcm(input: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}

export function usePressToTalkAsr({ onResult, onError }: UsePressToTalkAsrOptions) {
  const [status, setStatusState] = useState<PressToTalkStatus>('idle');
  const [liveText, setLiveText] = useState('');
  const statusRef = useRef<PressToTalkStatus>('idle');
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const transcriptRef = useRef('');
  const partialRef = useRef('');
  const completionResolverRef = useRef<((text: string) => void) | null>(null);
  const releaseRequestedRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const finishingRef = useRef(false);
  const operationRef = useRef(0);
  const onResultRef = useRef(onResult);
  const onErrorRef = useRef(onError);

  onResultRef.current = onResult;
  onErrorRef.current = onError;

  const setStatus = (nextStatus: PressToTalkStatus) => {
    statusRef.current = nextStatus;
    setStatusState(nextStatus);
  };

  const stopAudioCapture = () => {
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {}
      processorRef.current.onaudioprocess = null;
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
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const closeSocket = () => {
    if (!socketRef.current) return;
    socketRef.current.onmessage = null;
    socketRef.current.onerror = null;
    try {
      socketRef.current.close();
    } catch {}
    socketRef.current = null;
  };

  const resetSession = () => {
    transcriptRef.current = '';
    partialRef.current = '';
    completionResolverRef.current = null;
    releaseRequestedRef.current = false;
    cancelRequestedRef.current = false;
    finishingRef.current = false;
    setLiveText('');
  };

  const cleanup = () => {
    operationRef.current += 1;
    stopAudioCapture();
    closeSocket();
    resetSession();
    setStatus('idle');
  };

  const failSession = (message: string) => {
    operationRef.current += 1;
    stopAudioCapture();
    closeSocket();
    completionResolverRef.current?.('');
    resetSession();
    setStatus('idle');
    onErrorRef.current(message);
  };

  const waitForCompletion = () => new Promise<string>((resolve) => {
    const timeout = window.setTimeout(() => {
      completionResolverRef.current = null;
      resolve(transcriptRef.current.trim() || partialRef.current.trim());
    }, ASR_COMPLETION_TIMEOUT_MS);

    completionResolverRef.current = (text) => {
      window.clearTimeout(timeout);
      completionResolverRef.current = null;
      resolve(text);
    };
  });

  const finish = async (cancelled = false) => {
    if (cancelled) cancelRequestedRef.current = true;
    releaseRequestedRef.current = true;

    if (statusRef.current === 'starting') return;
    if (statusRef.current === 'idle' || finishingRef.current) return;

    finishingRef.current = true;
    stopAudioCapture();

    if (cancelRequestedRef.current) {
      closeSocket();
      resetSession();
      setStatus('idle');
      return;
    }

    setStatus('processing');
    const operation = operationRef.current;
    const socket = socketRef.current;
    const completed = waitForCompletion();
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'stop' }));
    } else {
      completionResolverRef.current?.(transcriptRef.current.trim() || partialRef.current.trim());
    }

    const text = (await completed).trim();
    if (operationRef.current !== operation) return;
    closeSocket();
    resetSession();
    setStatus('idle');

    if (text) {
      onResultRef.current(text);
    } else {
      onErrorRef.current('没有识别到语音，请按住后重新说一遍');
    }
  };

  const start = async () => {
    if (statusRef.current !== 'idle') return;
    const operation = operationRef.current + 1;
    operationRef.current = operation;
    resetSession();
    setStatus('starting');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前浏览器未开放录音能力，请使用 HTTPS 地址重新打开页面');
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (operationRef.current !== operation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      // The first microphone permission prompt can outlive the press gesture.
      // If the user has already released, treat it as an unstarted recording
      // instead of opening and immediately closing an ASR WebSocket.
      if (releaseRequestedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        resetSession();
        setStatus('idle');
        return;
      }
      streamRef.current = stream;

      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);
      sourceRef.current = source;
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const pcm = floatTo16BitPcm(downsampleTo16k(input, audioContext.sampleRate));
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          socketRef.current.send(pcm);
        }
      };
      source.connect(processor);
      processor.connect(audioContext.destination);

      const { sessionId } = await createAsrSession();
      if (operationRef.current !== operation) return;

      const socket = new WebSocket(`${getWsBaseUrl()}${WS_PATH}${sessionId}`);
      socket.binaryType = 'arraybuffer';
      socketRef.current = socket;
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as {
            type: 'partial' | 'final' | 'completed' | 'error';
            text?: string;
          };
          if (data.type === 'partial') {
            partialRef.current = data.text ?? '';
            setLiveText([transcriptRef.current, partialRef.current].filter(Boolean).join(' '));
          } else if (data.type === 'final') {
            partialRef.current = '';
            const finalText = data.text?.trim() ?? '';
            transcriptRef.current = [transcriptRef.current, finalText].filter(Boolean).join(' ');
            setLiveText(transcriptRef.current);
          } else if (data.type === 'completed') {
            partialRef.current = '';
            transcriptRef.current = data.text?.trim() || transcriptRef.current;
            setLiveText(transcriptRef.current);
            completionResolverRef.current?.(transcriptRef.current);
          } else if (data.type === 'error') {
            failSession(`ASR 错误：${data.text ?? '未知错误'}`);
          }
        } catch {
          // Ignore non-JSON WebSocket messages.
        }
      };
      socket.onerror = () => {
        failSession('语音识别连接失败，请稍后重试');
      };

      setStatus('recording');
      if (releaseRequestedRef.current) {
        void finish(cancelRequestedRef.current);
      }
    } catch (error) {
      if (operationRef.current !== operation) return;
      failSession(error instanceof Error ? error.message : '无法启动录音');
    }
  };

  useEffect(() => () => {
    operationRef.current += 1;
    stopAudioCapture();
    closeSocket();
  }, []);

  return {
    status,
    liveText,
    start,
    finish,
    cleanup,
  };
}
