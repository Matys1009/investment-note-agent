# 财经长文切分策略

```mermaid
%% 财经长文切分策略
%% 横向 LR 布局，subgraph 内部 TB，增大字号、关闭最大宽度、提高颜色对比度
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '18px', 'fontFamily': 'arial'}, 'flowchart': {'useMaxWidth': false, 'htmlLabels': true, 'curve': 'basis'}}}%%

flowchart LR
    Start([输入长文 content]) --> Base[基础分段<br/>BASE_MAX = 800 字<br/>BASE_OVERLAP = 100 字]

    subgraph 主题增强
        direction TB
        Base --> Topic[LLM 生成<br/>50 字 topic + keywords]
        Topic --> Embed[topic 用于 Embedding<br/>keywords 用于关键词重叠]
    end

    subgraph 滑动窗口聚类
        direction TB
        Embed --> Window[滑动窗口取 5 个相邻段]
        Window --> Score[计算 semantic 相似度<br/>计算 keyword 重叠]
        Score --> Weighted[topic_score = 0.7 × semantic<br/>+ 0.3 × keyword]
    end

    subgraph 语义融合
        direction TB
        Weighted --> Similar{topic_score >= 阈值?}
        Similar -- 是 --> Bridge[桥接小段<br/>1 与 3 相似则融合 1+3<br/>不带入弱相关 2]
        Bridge --> Merge[融合为语义完整 chunk<br/>MERGED_MAX = 1000 字]
        Similar -- 否 --> Keep[保持独立分段]
    end

    subgraph 长度修正
        direction TB
        Merge --> OverMax{融合后长度<br/>> 1000 字?}
        OverMax -- 是 --> Recut[语义回切<br/>按标题 / 段落 / 字数]
        OverMax -- 否 --> Retain[保留融合结果]
    end

    Keep --> Output([输出 chunks<br/>含主题标签 / 位置信息])
    Recut --> Output
    Retain --> Output

    classDef startEnd fill:#e8f4f8,stroke:#2c5282,stroke-width:2px,color:#1a365d
    classDef decision fill:#fff3cd,stroke:#d69e2e,stroke-width:2px,color:#744210
    classDef process fill:#e2e8f0,stroke:#4a5568,stroke-width:2px,color:#2d3748

    class Start,Output startEnd
    class Similar,OverMax decision
    class Base,Topic,Embed,Window,Score,Weighted,Bridge,Merge,Keep,Recut,Retain process

    linkStyle default stroke:#666666,stroke-width:2px
```
