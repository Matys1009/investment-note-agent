# RAG 问答数据流

```mermaid
%% RAG 问答数据流时序图
%% 基于 materials/workflow.png 与 prd.md 3.8，按技术选型加入 BM25 + 向量 + RRF + Reranker
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '20px', 'fontFamily': 'arial'}, 'sequence': {'useMaxWidth': false}}}%%

sequenceDiagram
    participant U as 用户
    participant H5 as H5 前端
    participant BFF as Node.js BFF
    participant LLM as LLM（GPT-5.5 / DeepSeek-V4-Pro）
    participant DB as SQLite
    participant FTS as SQLite FTS5
    participant Embed as Qwen3-Embedding-4B
    participant Vec as sqlite-vec
    participant Rank as Qwen3-Reranker-4B

    U->>H5: 输入问题，可选 Skill/检索范围
    H5->>BFF: POST /chat/messages<br/>{question, scope, skill_id}

    alt 前端指定了检索范围
        Note over BFF: 使用前端 scope 作为硬边界<br/>retrieval_query 置为空
    else 前端未指定检索范围
        BFF->>LLM: 查询规划：提取 title/time/tags + 生成 retrieval_query
        LLM-->>BFF: structured_filters + retrieval_query
    end

    BFF->>DB: 按 structured_filters 过滤候选笔记
    DB-->>BFF: candidate_note_ids

    par BM25 关键词召回
        BFF->>FTS: 在 candidate_note_ids 内关键词召回 Top 30
        FTS-->>BFF: keyword_chunks
    and 向量语义召回
        alt retrieval_query 非空
            BFF->>Embed: Embed(retrieval_query)
            Embed-->>BFF: query_vector
            BFF->>Vec: 在 candidate_note_ids 内语义 Top-K
            Vec-->>BFF: vector_chunks
        else retrieval_query 为空
            Note over BFF: 跳过语义召回
        end
    end

    BFF->>BFF: RRF 分数融合（k=60）<br/>候选去重，保留来源与分数
    BFF->>BFF: 相邻 chunk 上下文补全

    BFF->>Rank: Rerank(question, 候选 chunks)
    Rank-->>BFF: Top 5-8 证据片段

    BFF->>BFF: 按 note_id 聚合 chunk<br/>生成引用编号 [1] / [1-1]

    alt 用户选择了 Skill
        BFF->>BFF: 加载 skill prompt 注入 QA system prompt
    end

    BFF->>LLM: 流式 QA：question + history + chunks + skill
    loop SSE 流式返回
        LLM-->>BFF: token
        BFF-->>H5: SSE chunk
        H5->>U: 逐步展示回答
    end

    H5->>U: 展示回答 + 引用 [1] / [1-1]

    U->>H5: 点击引用
    H5->>BFF: GET /notes/:id?chunk=1
    BFF->>DB: 读取笔记 + char_start/char_end
    DB-->>BFF: 笔记详情
    BFF-->>H5: 返回详情
    H5->>U: 跳转原文位置并高亮
```
