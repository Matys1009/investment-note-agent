import { Logger } from "@nestjs/common";
import { AppConfigService } from "../config/app-config.service";

export interface RerankDocument {
  id: string;
  text: string;
}

export interface RerankResult {
  id: string;
  index: number;
  score: number;
  text: string;
}

interface RerankerResponse {
  results?: Array<{
    index: number;
    relevance_score?: number;
    score?: number;
  }>;
}

export class RerankerService {
  private readonly logger = new Logger(RerankerService.name);

  constructor(private readonly config: AppConfigService) {}

  async rerank(
    query: string,
    documents: RerankDocument[],
  ): Promise<RerankResult[]> {
    const config = this.config.getRerankerConfig();

    if (documents.length === 0) {
      return [];
    }

    const startedAt = Date.now();

    if (config.provider === "mock") {
      const results = this.mockRerank(query, documents, config.topN);
      this.logger.log(
        JSON.stringify({
          event: "rerank_completed",
          provider: config.provider,
          model: config.model,
          documentCount: documents.length,
          resultCount: results.length,
          durationMs: Date.now() - startedAt,
        }),
      );
      return results;
    }

    try {
      const bodyStr = JSON.stringify({
        model: config.model,
        query,
        documents: documents.map((doc) => doc.text),
        top_n: config.topN,
      });

      this.logger.log(
        JSON.stringify({
          event: "rerank_start",
          query: query,
          documents: documents,
        }),
      );

      const response = await fetch(config.baseUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: bodyStr,
        signal: AbortSignal.timeout(config.timeoutMs),
      });

      const text = await response.text();
      if (!response.ok) {
        throw new RerankerRequestError(
          `Reranker request failed: ${response.status} ${this.summarize(text)}`,
          response.status,
          text,
        );
      }

      const json = JSON.parse(text || "{}") as RerankerResponse;
      const results = (json.results ?? [])
        .slice(0, config.topN)
        .map((result) => {
          const doc = documents[result.index];
          return {
            id: doc.id,
            index: result.index,
            score: result.relevance_score ?? result.score ?? 0,
            text: doc.text,
          };
        });

      this.logger.log(
        JSON.stringify({
          event: "rerank_completed",
          provider: config.provider,
          model: config.model,
          url: config.baseUrl,
          queryLength: query.length,
          documentCount: documents.length,
          topN: config.topN,
          results: results,
          durationMs: Date.now() - startedAt,
        }),
      );

      return results;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        JSON.stringify({
          event: "rerank_failed",
          provider: config.provider,
          model: config.model,
          url: config.baseUrl,
          queryLength: query.length,
          documentCount: documents.length,
          topN: config.topN,
          status: error instanceof RerankerRequestError ? error.status : null,
          responseBody:
            error instanceof RerankerRequestError
              ? this.summarize(error.body)
              : null,
          message,
          durationMs: Date.now() - startedAt,
        }),
      );
      throw error;
    }
  }

  private summarize(value: string, limit = 300): string {
    return value.replace(/\s+/g, " ").trim().slice(0, limit);
  }

  private mockRerank(
    query: string,
    documents: RerankDocument[],
    topN: number,
  ): RerankResult[] {
    const queryWords = new Set(query.toLowerCase().split(/\s+/));
    return documents
      .map((doc, index) => {
        const docWords = new Set(doc.text.toLowerCase().split(/\s+/));
        let overlap = 0;
        for (const word of queryWords) {
          if (docWords.has(word)) overlap++;
        }
        return {
          id: doc.id,
          index,
          score: overlap / Math.max(queryWords.size, 1),
          text: doc.text,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, topN);
  }
}

class RerankerRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
  }
}
