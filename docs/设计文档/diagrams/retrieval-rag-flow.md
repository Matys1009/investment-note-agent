# 检索与 RAG 流程图

```mermaid
%% 检索与 RAG 流程图
%% 横向 LR 布局，subgraph 内部 TB，增大字号、关闭最大宽度、提高颜色对比度
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '18px', 'fontFamily': 'arial'}, 'flowchart': {'useMaxWidth': false, 'htmlLabels': true, 'curve': 'basis'}}}%%

flowchart LR
    Start([输入: question + scope]) --> Scope{前端是否<br/>指定 scope?}

    subgraph 查询规划
        direction TB
        Scope -- 是 --> Hard[使用硬边界<br/>retrieval_query 置空]
        Scope -- 否 --> Plan[LLM 查询规划<br/>提取 title/time/tags<br/>生成 retrieval_query]
    end

    subgraph 候选过滤
        direction TB
        Hard --> Filter[按结构化条件过滤<br/>得到候选 note_id 列表]
        Plan --> Filter
    end

    subgraph 双路召回
        direction TB
        Filter --> BM25[BM25 关键词召回<br/>SQLite FTS5 Top 30]
        Filter --> HasQuery{retrieval_query<br/>是否非空?}
        HasQuery -- 是 --> Embed[Embedding 向量化]
        Embed --> VecRecall[sqlite-vec 语义召回<br/>Top 50]
        HasQuery -- 否 --> Skip[跳过语义召回]
    end

    subgraph 融合与精排
        direction TB
        BM25 --> RRF[RRF 分数融合 k=60<br/>候选去重]
        VecRecall --> RRF
        Skip --> RRF
        RRF --> Context[相邻 chunk<br/>上下文补全]
        Context --> Rerank[Qwen3-Reranker-4B<br/>Top 5-8 证据片段]
        Rerank --> Cite[按 note_id 聚合<br/>生成引用编号 1 / 1-1]
    end

    Cite --> Output([输出 ChunkHits])

    classDef startEnd fill:#e8f4f8,stroke:#2c5282,stroke-width:2px,color:#1a365d
    classDef decision fill:#fff3cd,stroke:#d69e2e,stroke-width:2px,color:#744210
    classDef process fill:#e2e8f0,stroke:#4a5568,stroke-width:2px,color:#2d3748

    class Start,Output startEnd
    class Scope,HasQuery decision
    class Hard,Plan,Filter,BM25,Embed,VecRecall,Skip,RRF,Context,Rerank,Cite process

    linkStyle default stroke:#666666,stroke-width:2px
```
