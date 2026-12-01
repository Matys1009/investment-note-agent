import { Logger } from "@nestjs/common";
import { WebSocket, type RawData } from "ws";
import { AppConfigService } from "../config/app-config.service";
import {
  bindLogContext,
  setLogSessionId,
} from "../common/logging/log-context";
import type { AsrConfig } from "../config/types";

export interface AsrSession {
  id: string;
  clientSocket?: WebSocket;
  aliyunSocket?: WebSocket;
  transcript: string;
  partial: string;
  status: "created" | "streaming" | "completed" | "error";
  createdAt: Date;
  updatedAt: Date;
  error?: string;
  aliyunTaskStarted: boolean;
  pendingAudioFrames: Buffer[];
  stopping: boolean;
  stopTimer?: ReturnType<typeof setTimeout>;
}

export interface AsrServerMessage {
  type: "partial" | "final" | "completed" | "error";
  text?: string;
  sessionId: string;
}

interface AliyunAsrMessage {
  header?: {
    name?: string;
    event?: string;
    status?: number;
    message?: string;
    error_message?: string;
    error_code?: string;
    task_id?: string;
  };
  payload?: {
    output?: {
      sentence?: {
        text?: string;
        sentence_end?: boolean;
      };
    };
    result?: string;
    sentence?: {
      text?: string;
      sentence_end?: boolean;
    };
    message?: string;
  };
}

export class AsrService {
  private readonly logger = new Logger(AsrService.name);
  private readonly sessions = new Map<string, AsrSession>();

  constructor(private readonly config: AppConfigService) {}

  createSession(): string {
    const id = `asr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const session: AsrSession = {
      id,
      transcript: "",
      partial: "",
      status: "created",
      aliyunTaskStarted: false,
      pendingAudioFrames: [],
      stopping: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.sessions.set(id, session);
    setLogSessionId(id);
    this.logger.log(`ASR session created: ${id}`);
    return id;
  }

  getSession(id: string): AsrSession | undefined {
    return this.sessions.get(id);
  }

  async connectClient(
    sessionId: string,
    clientSocket: WebSocket,
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      clientSocket.close(4001, "session not found");
      return;
    }

    if (session.clientSocket) {
      clientSocket.close(4002, "session already connected");
      return;
    }

    session.clientSocket = clientSocket;
    session.status = "streaming";
    session.updatedAt = new Date();

    const config = this.config.getAsrConfig();

    clientSocket.on("message", bindLogContext((data, isBinary) => {
      this.handleClientMessage(sessionId, data, isBinary);
    }));

    clientSocket.on("close", bindLogContext(() => {
      this.handleClientClose(sessionId);
    }));

    clientSocket.on("error", bindLogContext((error) => {
      this.logger.error(
        `Client WebSocket error for session ${sessionId}: ${error.message}`,
      );
    }));

    if (config.provider === "mock") {
      this.setupMockAsr(session);
      return;
    }

    await this.connectAliyun(session, config);
  }

  private setupMockAsr(session: AsrSession): void {
    const client = session.clientSocket;
    if (!client) return;

    let byteCount = 0;

    client.on("message", bindLogContext((data) => {
      if (data instanceof Buffer) {
        byteCount += data.length;
        session.partial = `已接收 ${byteCount} 字节音频数据`;
        this.sendToClient(session, { type: "partial", text: session.partial });
      }
    }));

    client.on("close", bindLogContext(() => {
      session.status = "completed";
      session.transcript = "mock 语音转写结果";
      this.sendToClient(session, {
        type: "completed",
        text: session.transcript,
      });
      this.sessions.delete(session.id);
    }));
  }

  private async connectAliyun(
    session: AsrSession,
    config: AsrConfig,
  ): Promise<void> {
    try {
      const aliyun = new WebSocket(config.baseUrl, {
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
        },
      });
      session.aliyunSocket = aliyun;

      aliyun.on("open", bindLogContext(() => {
        this.logger.log(`Aliyun ASR connected for session ${session.id}`);
        aliyun.send(
          JSON.stringify({
            header: {
              action: "run-task",
              task_id: session.id,
              streaming: "duplex",
            },
            payload: {
              task_group: "audio",
              task: "asr",
              function: "recognition",
              model: config.model,
              parameters: {
                format: config.audioFormat,
                sample_rate: config.sampleRate,
              },
              input: {},
            },
          }),
        );
      }));

      aliyun.on("message", bindLogContext((data) => {
        try {
          const message = JSON.parse(data.toString()) as AliyunAsrMessage;
          this.handleAliyunMessage(session, message);
        } catch (error) {
          this.logger.error(
            `Failed to parse Aliyun ASR message for session ${session.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }));

      aliyun.on("error", bindLogContext((error) => {
        this.logger.error(
          `Aliyun ASR error for session ${session.id}: ${error.message}`,
        );
        session.error = error.message;
        session.status = "error";
        this.sendToClient(session, {
          type: "error",
          text: error.message,
        });
      }));

      aliyun.on("close", bindLogContext(() => {
        this.logger.log(`Aliyun ASR closed for session ${session.id}`);
        if (!session.stopping && session.status === "streaming") {
          this.completeSession(session);
        }
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to connect Aliyun ASR for session ${session.id}: ${message}`,
      );
      session.error = message;
      session.status = "error";
      this.sendToClient(session, { type: "error", text: message });
    }
  }

  private handleAliyunMessage(
    session: AsrSession,
    message: AliyunAsrMessage,
  ): void {
    const name = message.header?.event ?? message.header?.name;
    const payload = message.payload ?? {};

    if (name === "task-started") {
      this.logger.log(
        `Aliyun ASR transcription started for session ${session.id}`,
      );
      session.aliyunTaskStarted = true;
      this.flushPendingAudio(session);
      return;
    }

    if (name === "task-failed") {
      session.status = "error";
      session.error =
        message.header?.error_message ??
        message.header?.message ??
        payload.message ??
        "unknown";
      this.sendToClient(session, { type: "error", text: session.error });
      this.cleanupSession(session);
      return;
    }

    if (name === "task-finished") {
      this.completeSession(session);
      return;
    }

    const sentence = payload.output?.sentence ?? payload.sentence;
    const text = sentence?.text ?? payload.result ?? "";
    if (!text) return;

    session.updatedAt = new Date();
    if (sentence?.sentence_end) {
      session.partial = "";
      if (!session.transcript.endsWith(text)) {
        session.transcript += (session.transcript ? " " : "") + text;
      }
      this.sendToClient(session, { type: "final", text });
    } else {
      session.partial = text;
      this.sendToClient(session, { type: "partial", text });
    }
  }

  private handleClientMessage(
    sessionId: string,
    data: RawData,
    isBinary: boolean,
  ): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== "streaming") return;

    if (!isBinary) {
      this.handleClientControlMessage(sessionId, data);
      return;
    }

    const config = this.config.getAsrConfig();
    const elapsedSeconds = (Date.now() - session.createdAt.getTime()) / 1000;
    if (elapsedSeconds > config.maxSessionSeconds) {
      this.sendToClient(session, {
        type: "error",
        text: `session exceeded max duration of ${config.maxSessionSeconds}s`,
      });
      this.stopSession(sessionId);
      return;
    }

    session.updatedAt = new Date();

    const audioFrame = this.toAudioFrame(data);
    this.sendAudioFrame(session, audioFrame);
  }

  private handleClientClose(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    this.stopSession(sessionId).catch((error) => {
      this.logger.error(
        `Error stopping session ${sessionId}: ${error.message}`,
      );
    });
  }

  async stopSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || session.stopping || session.status === "completed") return;

    session.stopping = true;
    session.updatedAt = new Date();

    if (session.aliyunSocket?.readyState === 1) {
      session.aliyunSocket.send(
        JSON.stringify({
          header: {
            action: "finish-task",
            task_id: sessionId,
            streaming: "duplex",
          },
          payload: {
            input: {},
          },
        }),
      );
      session.stopTimer = setTimeout(() => {
        this.logger.warn(`ASR session finish timed out: ${sessionId}`);
        this.completeSession(session);
      }, 5000);
      return;
    }

    this.completeSession(session);
  }

  private toAudioFrame(data: RawData): Buffer {
    if (Buffer.isBuffer(data)) return data;
    if (Array.isArray(data)) return Buffer.concat(data);
    return Buffer.from(data);
  }

  private handleClientControlMessage(sessionId: string, data: RawData): void {
    try {
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString()
        : data.toString();
      const message = JSON.parse(text) as { type?: string };
      if (message.type === "stop") {
        void this.stopSession(sessionId);
      }
    } catch {
      this.logger.warn(
        `Ignored invalid ASR control message for session ${sessionId}`,
      );
    }
  }

  private sendAudioFrame(session: AsrSession, data: Buffer): void {
    if (!session.aliyunTaskStarted) {
      session.pendingAudioFrames.push(data);
      return;
    }

    if (session.aliyunSocket?.readyState === 1) {
      session.aliyunSocket.send(data);
    }
  }

  private flushPendingAudio(session: AsrSession): void {
    if (session.aliyunSocket?.readyState !== 1) return;

    for (const frame of session.pendingAudioFrames) {
      session.aliyunSocket.send(frame);
    }
    session.pendingAudioFrames = [];
  }

  private completeSession(session: AsrSession): void {
    if (session.stopTimer) {
      clearTimeout(session.stopTimer);
      session.stopTimer = undefined;
    }

    if (session.partial && !session.transcript.endsWith(session.partial)) {
      session.transcript += (session.transcript ? " " : "") + session.partial;
      session.partial = "";
    }

    session.status = "completed";
    this.sendToClient(session, { type: "completed", text: session.transcript });
    this.cleanupSession(session);
  }

  private cleanupSession(session: AsrSession): void {
    if (session.stopTimer) {
      clearTimeout(session.stopTimer);
      session.stopTimer = undefined;
    }

    session.pendingAudioFrames = [];
    if (session.clientSocket?.readyState === 1) {
      session.clientSocket.close();
    }
    if (session.aliyunSocket?.readyState === 1) {
      session.aliyunSocket.close();
    }
    this.sessions.delete(session.id);
    this.logger.log(`ASR session stopped: ${session.id}`);
  }

  private sendToClient(
    session: AsrSession,
    message: Omit<AsrServerMessage, "sessionId">,
  ): void {
    if (session.clientSocket?.readyState === 1) {
      session.clientSocket.send(
        JSON.stringify({ ...message, sessionId: session.id }),
      );
    }
  }
}
