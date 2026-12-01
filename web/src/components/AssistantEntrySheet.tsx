import { ChevronRight, X } from 'lucide-react';

interface AssistantEntrySheetProps {
  open: boolean;
  onClose: () => void;
  onOpenAssistant: () => void;
  onOpenResearchTopics: () => void;
}

export function AssistantEntrySheet({ open, onClose, onOpenAssistant, onOpenResearchTopics }: AssistantEntrySheetProps) {
  if (!open) return null;

  return (
    <div className="assistant-entry-overlay" onClick={onClose}>
      <section className="assistant-entry-sheet" onClick={(event) => event.stopPropagation()} aria-label="选择投资助手入口">
        <header>
          <h2>想从哪里开始?</h2>
          <button type="button" onClick={onClose} aria-label="关闭"><X size={26} /></button>
        </header>
        <button className="assistant-entry-card active" type="button" onClick={onOpenAssistant}>
          <span className="assistant-entry-copy">
            <strong>投资助手问答</strong>
            <small>灵活提问，快速获取回答与分析</small>
          </span>
          <ChevronRight size={22} />
        </button>
        <button
          className="assistant-entry-card"
          type="button"
          onClick={() => {
            onClose();
            onOpenResearchTopics();
          }}
        >
          <span className="assistant-entry-copy">
            <strong>专题研究</strong>
            <small>聚焦投资主题，持续研究并获得多视角分析</small>
          </span>
          <ChevronRight size={22} />
        </button>
      </section>
    </div>
  );
}
