# 检索范围决策流程图

```mermaid
%% 检索范围决策流程图
%% 与其他流程图统一风格：横向 LR、18px、关闭最大宽度、浅蓝/浅黄/浅灰高对比配色
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '18px', 'fontFamily': 'arial'}, 'flowchart': {'useMaxWidth': false, 'htmlLabels': true, 'curve': 'basis'}}}%%

flowchart LR
    Start([用户输入问题]) --> Scope{前端是否<br/>指定 scope?}

    subgraph 范围确定
        direction TB
        Scope -- 是 --> HardScope[硬边界过滤<br/>similar_title / created_at / tags<br/>retrieval_query 置空]
        Scope -- 否 --> LLMPlan[LLM 查询规划<br/>提取 similar_title / created_at / tags<br/>生成 retrieval_query]
    end

    subgraph 候选过滤
        direction TB
        HardScope --> Filter[结构化过滤<br/>候选 note_id]
        LLMPlan --> Filter
    end

    subgraph 召回方式选择
        direction TB
        Filter --> QueryCheck{retrieval_query<br/>非空?}
        QueryCheck -- 是 --> Hybrid[BM25 + 向量<br/>混合召回]
        QueryCheck -- 否 --> KeywordOnly[BM25<br/>关键词召回]
    end

    Hybrid --> Output([返回候选<br/>note_id + chunks])
    KeywordOnly --> Output

    classDef startEnd fill:#e8f4f8,stroke:#2c5282,stroke-width:2px,color:#1a365d
    classDef decision fill:#fff3cd,stroke:#d69e2e,stroke-width:2px,color:#744210
    classDef process fill:#e2e8f0,stroke:#4a5568,stroke-width:2px,color:#2d3748

    class Start,Output startEnd
    class Scope,QueryCheck decision
    class HardScope,LLMPlan,Filter,Hybrid,KeywordOnly process

    linkStyle default stroke:#666666,stroke-width:2px
```
