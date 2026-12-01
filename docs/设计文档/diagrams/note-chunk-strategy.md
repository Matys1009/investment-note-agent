# 语音/文本笔记切分策略

```mermaid
%% 语音/文本笔记切分策略
%% 横向 LR 布局，subgraph 内部 TB，增大字号、关闭最大宽度、提高颜色对比度
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '18px', 'fontFamily': 'arial'}, 'flowchart': {'useMaxWidth': false, 'htmlLabels': true, 'curve': 'basis'}}}%%

flowchart LR
    Start([输入 content]) --> Check{长度 <= 500 字?}

    subgraph 短文本分支
        direction TB
        Check -- 是 --> Single[整篇作为 1 个 chunk<br/>保留完整语义]
    end

    subgraph 长文本分支
        direction TB
        Check -- 否 --> Heading[按 # / ## / ### 递归切分]
        Heading --> Sentence[段落内按语义断句]
        Sentence --> Slide[滑窗切分<br/>chunk_size ≈ 500 字<br/>overlap = 50 字]
    end

    Single --> Output([输出 chunks<br/>含 char_start / char_end])
    Slide --> Output

    classDef startEnd fill:#e8f4f8,stroke:#2c5282,stroke-width:2px,color:#1a365d
    classDef decision fill:#fff3cd,stroke:#d69e2e,stroke-width:2px,color:#744210
    classDef process fill:#e2e8f0,stroke:#4a5568,stroke-width:2px,color:#2d3748

    class Start,Output startEnd
    class Check decision
    class Single,Heading,Sentence,Slide process

    linkStyle default stroke:#666666,stroke-width:2px
```
