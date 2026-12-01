import { Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AppConfigService } from "../config/app-config.service";
import type { LlmConfig } from "../config/types";

export interface LlmMessageContent {
  type: "text";
  text: string;
}

export interface LlmMessage {
  role: "user" | "assistant";
  content: LlmMessageContent[] | string;
}

export interface LlmCompleteOptions {
  config?: LlmConfig;
  purpose?: string;
}

export interface LlmStreamRequest {
  purpose?: string;
  model?: string;
  messages: LlmMessage[];
  system?: LlmMessageContent[];
  maxTokens?: number;
  temperature?: number;
  stream?: boolean;
  deepThink?: boolean;
}

export interface LlmStreamDelta {
  type: "delta";
  delta: string;
  index: number;
  contentType?: "text" | "thinking";
}

export interface LlmStreamUsage {
  type: "usage";
  inputTokens: number;
  outputTokens: number;
}

export interface LlmStreamDone {
  type: "done";
  stopReason?: string;
}

export interface LlmStreamError {
  type: "error";
  error: string;
}

export interface Metadata {
  userId?: string;
}

export type LlmStreamEvent =
  | LlmStreamDelta
  | LlmStreamUsage
  | LlmStreamDone
  | LlmStreamError;

interface MessagesRequestBody {
  model: string;
  messages: Array<{
    role: "user" | "assistant";
    content: LlmMessageContent[];
  }>;
  system?: LlmMessageContent[];
  max_tokens: number;
  temperature?: number;
  stream: boolean;
  metadata: Metadata;
  thinking?:
    | {
        type: "enabled";
        budget_tokens: number;
      }
    | {
        type: "disabled";
      };
}

interface MessagesResponseBody {
  content?: Array<{ type?: string; text?: string }>;
}

interface SseEventData {
  type: string;
  index?: number;
  delta?: {
    type: string;
    text?: string;
    thinking?: string;
    stop_reason?: string;
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

const DEFAULT_MAX_TOKENS = 32_000;
const DEEP_THINK_MAX_TOKENS = 64_000;
const DEEP_THINK_BUDGET_TOKENS = 32_000;

export class LlmGatewayService {
  private readonly logger = new Logger(LlmGatewayService.name);

  constructor(private readonly config: AppConfigService) {}

  async *stream(
    request: LlmStreamRequest,
  ): AsyncGenerator<LlmStreamEvent, void, unknown> {
    const config = this.config.getLlmConfig();
    const model = request.model ?? config.model;
    const llmRequestId = randomUUID();
    const purpose = request.purpose ?? "generation";

    const startedAt = Date.now();

    if (config.provider === "mock") {
      yield* this.mockStream(request);
      this.logger.log(
        JSON.stringify({
          event: "llm_stream_completed",
          llmRequestId,
          purpose,
          provider: config.provider,
          model,
          stream: request.stream ?? true,
          durationMs: Date.now() - startedAt,
        }),
      );
      return;
    }

    const url = `${config.baseUrl}/v1/messages`;
    const messageCount = request.messages.length;
    const inputTextLength = request.messages.reduce(
      (sum, message) => sum + message.content.length,
      0,
    );
    const body: MessagesRequestBody = {
      model,
      messages: this.normalizeMessages(request.messages),
      system: request.system,
      max_tokens: request.maxTokens ?? (request.deepThink ? DEEP_THINK_MAX_TOKENS : DEFAULT_MAX_TOKENS),
      stream: request.stream ?? true,
      metadata: { userId: "investmentnotepoc" },
    };

    if (request.deepThink) {
      body.thinking = {
        type: "enabled",
        budget_tokens: Math.max(1, Math.min(
          DEEP_THINK_BUDGET_TOKENS,
          Math.floor(body.max_tokens / 2),
        )),
      };
    } else {
      body.thinking = {
        type: "disabled",
      }
      body.temperature = request.temperature ?? 0.7;
    }

    const bodyStr = JSON.stringify(body);
    this.logger.log(
      JSON.stringify({
        event: "llm_stream_started",
        llmRequestId,
        purpose,
        provider: config.provider,
        url,
        messageCount,
        inputTextLength,
        ...body,
      }),
    );

    let responseHeadersLatencyMs: number | null = null;
    let firstSseDataLatencyMs: number | null = null;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
          Accept: "text/event-stream",
        },
        body: bodyStr,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      responseHeadersLatencyMs = Date.now() - startedAt;

      if (!response.ok) {
        const text = await response.text().catch(() => "unknown");
        throw new Error(
          `LLM request failed: ${response.status} ${this.summarize(text)}`,
        );
      }

      if (!response.body) {
        throw new Error("LLM response body is empty");
      }

      if (!body.stream) {
        const parsed = (await response.json()) as MessagesResponseBody;
        const text =
          parsed.content
            ?.filter(
              (item) => item.type === "text" && typeof item.text === "string",
            )
            .map((item) => item.text)
            .join("") ?? "";
        if (text) {
          yield { type: "delta", delta: text, index: 0, contentType: "text" };
        }
        this.logger.log(
          JSON.stringify({
            text: text,
            event: "llm_stream_completed",
            llmRequestId,
            purpose,
            provider: config.provider,
            model,
            url,
            stream: body.stream,
            messageCount,
            inputTextLength,
            inputTokens: 0,
            outputTokens: 0,
            done: true,
            durationMs: Date.now() - startedAt,
          }),
        );
        return;
      }

      let inputTokens = 0;
      let outputTokens = 0;
      let done = false;
      for await (const event of this.readSseStream(response.body, () => {
        firstSseDataLatencyMs = Date.now() - startedAt;
        this.logger.log(
          JSON.stringify({
            event: "llm_stream_first_sse_data",
            llmRequestId,
            purpose,
            provider: config.provider,
            model,
            url,
            stream: body.stream,
            messageCount,
            inputTextLength,
            responseHeadersLatencyMs,
            firstSseDataLatencyMs,
          }),
        );
      })) {
        if (
          event.type === "delta" &&
          event.contentType === "thinking" &&
          !request.deepThink &&
          !config.enableThinkingForward
        ) {
          continue;
        }
        if (event.type === "usage") {
          inputTokens = event.inputTokens;
          outputTokens = event.outputTokens;
        }
        if (event.type === "done") {
          done = true;
        }
        yield event;
      }
      this.logger.log(
        JSON.stringify({
          event: "llm_stream_completed",
          llmRequestId,
          purpose,
          provider: config.provider,
          model,
          url,
          stream: body.stream,
          messageCount,
          inputTextLength,
          inputTokens,
          outputTokens,
          done,
          responseHeadersLatencyMs,
          firstSseDataLatencyMs,
          durationMs: Date.now() - startedAt,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        JSON.stringify({
          event: "llm_stream_failed",
          llmRequestId,
          purpose,
          provider: config.provider,
          model,
          url,
          messageCount,
          inputTextLength,
          message,
          responseHeadersLatencyMs,
          firstSseDataLatencyMs,
          durationMs: Date.now() - startedAt,
        }),
      );
      yield { type: "error", error: message };
    }
  }

  private summarize(value: string, limit = 300): string {
    return value.replace(/\s+/g, " ").trim().slice(0, limit);
  }

  async complete(request: LlmStreamRequest, options: LlmCompleteOptions = {}): Promise<string> {
    const config = options.config ?? this.config.getLlmConfig();
    const model = request.model ?? config.model;
    const startedAt = Date.now();

    if (config.provider === "mock") {
      let text = "";
      for await (const event of this.mockStream(request)) {
        if (event.type === "delta") text += event.delta;
      }
      return text;
    }

    const url = `${config.baseUrl}/v1/messages`;
    const messageCount = request.messages.length;
    const inputTextLength = request.messages.reduce(
      (sum, message) => sum + message.content.length,
      0,
    );
    const body: MessagesRequestBody = {
      model,
      messages: this.normalizeMessages(request.messages),
      system: request.system,
      max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
      stream: false,
      metadata: { userId: "investmentnotepoc" },
      temperature: request.temperature ?? 0.7,
      thinking: { type: "disabled" },
    };

    const bodyStr = JSON.stringify(body);
    this.logger.log(bodyStr);

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
          Accept: "application/json",
        },
        body: bodyStr,
        signal: AbortSignal.timeout(config.timeoutMs),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "unknown");
        throw new Error(
          `LLM request failed: ${response.status} ${this.summarize(text)}`,
        );
      }

      const parsed = (await response.json()) as MessagesResponseBody;
      const text =
        parsed.content
          ?.filter(
            (item) => item.type === "text" && typeof item.text === "string",
          )
          .map((item) => item.text)
          .join("") ?? "";

      return text;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        JSON.stringify({
          event: "llm_complete_failed",
          purpose: options.purpose ?? "generation",
          provider: config.provider,
          model,
          url,
          messageCount,
          inputTextLength,
          message,
          durationMs: Date.now() - startedAt,
        }),
      );
      throw new Error(message);
    }
  }

  private async *readSseStream(
    body: ReadableStream<Uint8Array>,
    onFirstSseData?: () => void,
  ): AsyncGenerator<LlmStreamEvent, void, unknown> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let firstSseDataSeen = false;
    const parseLine = (line: string): LlmStreamEvent | null => {
      const trimmed = line.trim();
      if (
        !firstSseDataSeen &&
        trimmed.startsWith("data:") &&
        trimmed.slice("data:".length).trim().length > 0
      ) {
        firstSseDataSeen = true;
        onFirstSseData?.();
      }
      return this.parseSseLine(line);
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const event = parseLine(line);
          if (event) yield event;
        }
      }

      if (buffer.trim()) {
        const event = parseLine(buffer);
        if (event) yield event;
      }
    } finally {
      reader.releaseLock();
    }
  }

  private normalizeMessages(
    messages: LlmMessage[],
  ): Array<{
    role: "user" | "assistant";
    content: LlmMessageContent[];
  }> {
    return messages.map((message) => {
      if (message.role !== "user" && message.role !== "assistant") {
        throw new Error(
          "Anthropic messages only support user and assistant roles; use the top-level system field for system prompts",
        );
      }
      return {
        role: message.role,
        content: Array.isArray(message.content)
          ? message.content
          : [{ type: "text" as const, text: message.content }],
      };
    });
  }

  private parseSseLine(line: string): LlmStreamEvent | null {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) return null;

    const data = trimmed.slice("data:".length).trimStart();
    if (data === "[DONE]") {
      return { type: "done" };
    }

    try {
      const parsed = JSON.parse(data) as SseEventData;

      switch (parsed.type) {
        case "content_block_delta": {
          const delta = parsed.delta;
          if (!delta) return null;
          if (delta.type === "text_delta") {
            return {
              type: "delta",
              delta: delta.text ?? "",
              index: parsed.index ?? 0,
              contentType: "text",
            };
          }
          if (delta.type === "thinking_delta") {
            return {
              type: "delta",
              delta: delta.thinking ?? "",
              index: parsed.index ?? 0,
              contentType: "thinking",
            };
          }
          if (delta.type === "signature_delta") {
            return null;
          }
          return null;
        }
        case "message_delta": {
          const stopReason = parsed.delta?.stop_reason;
          if (stopReason) {
            return { type: "done", stopReason };
          }
          const usage = parsed.usage;
          if (usage) {
            return {
              type: "usage",
              inputTokens: usage.input_tokens ?? 0,
              outputTokens: usage.output_tokens ?? 0,
            };
          }
          return null;
        }
        case "message_stop":
          return { type: "done" };
        default:
          return null;
      }
    } catch {
      return null;
    }
  }

  private async *mockStream(
    request: LlmStreamRequest,
  ): AsyncGenerator<LlmStreamEvent, void, unknown> {
    const lastMessage = request.messages[request.messages.length - 1];
    const text = lastMessage?.content
      ? Array.isArray(lastMessage.content)
        ? (lastMessage.content[0]?.text ?? "")
        : lastMessage.content
      : "";
    const reply = `Mock reply to: ${text.slice(0, 30) || "hello"}`;

    yield { type: "delta", delta: reply, index: 0, contentType: "text" };
    yield { type: "usage", inputTokens: 10, outputTokens: reply.length };
    yield { type: "done" };
  }
}
