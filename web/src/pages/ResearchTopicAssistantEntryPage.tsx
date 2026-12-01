import { AudioLines, ChevronDown, Maximize2, Plus, Send, X, Zap } from 'lucide-react';
import { ResearchTopicPicker } from '../components/ResearchTopicPicker';
import type { ResearchTopic } from '../api/research-topics';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { clampSheetHeight, useMobileViewportHeight } from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';

interface ResearchTopicAssistantEntryPageProps {
  fullscreen: boolean;
  allowFullscreen?: boolean;
  continuingFlow?: boolean;
  onExpandFullscreen: () => void;
  onClose: () => void;
  onSelectTopic: (topic: ResearchTopic) => void;
}

export function ResearchTopicAssistantEntryPage({
  fullscreen,
  allowFullscreen = true,
  continuingFlow = false,
  onExpandFullscreen,
  onClose,
  onSelectTopic,
}: ResearchTopicAssistantEntryPageProps) {
  const viewportHeight = useMobileViewportHeight(true);
  const sheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.88,
    preferredMin: 420,
    hardMin: 320,
    topGap: 12,
  });
  usePageScrollLock(true);

  return (
    <div className="investment-assistant-overlay research-topic-sheet-overlay" onClick={onClose}>
      <section
        className={`investment-assistant-sheet research-topic-half-sheet research-topic-assistant-entry${fullscreen ? ' is-fullscreen' : ''}${continuingFlow ? ' is-flow-transition' : ''}`}
        style={{ bottom: 0, height: fullscreen ? 'var(--app-viewport-height)' : sheetHeight }}
        onClick={(event) => event.stopPropagation()}
        aria-label="专题研究问答"
      >
        <header className="investment-assistant-header research-topic-sheet-header">
          <div className="investment-assistant-profile">
            <img className="investment-assistant-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
            <div className="investment-assistant-titles">
              <ResearchTopicPicker
                ariaLabel="选择研究专题"
                onSelect={onSelectTopic}
              />
              <span className="investment-assistant-subtitle">专题研究 · 多角色研报</span>
            </div>
          </div>
          <div className="investment-assistant-actions">
            {!fullscreen && allowFullscreen && (
              <button className="investment-assistant-icon-button" type="button" onClick={onExpandFullscreen} aria-label="扩展到全屏">
                <Maximize2 size={20} strokeWidth={2.5} />
              </button>
            )}
            <button className="investment-assistant-icon-button" type="button" onClick={onClose} aria-label="关闭">
              <X size={22} strokeWidth={2.5} />
            </button>
          </div>
        </header>

        <div className="investment-assistant-body research-topic-assistant-entry-body">
          <p className="investment-assistant-greeting">Hi，我是您的专题研究助手。</p>
        </div>

        <div className="investment-assistant-input-bar research-topic-assistant-entry-input" aria-disabled="true">
          <div className="investment-assistant-input-row">
            <button className="investment-assistant-tool investment-assistant-circle" type="button" aria-label="切换到语音输入" disabled>
              <AudioLines size={18} strokeWidth={2.4} />
            </button>
            <textarea className="investment-assistant-input" placeholder="请先选择研究专题" disabled />
          </div>
          <div className="investment-assistant-toolbar">
            <button className="investment-assistant-tool investment-assistant-deep-think" type="button" disabled>
              <Zap size={14} strokeWidth={2.5} />
              <span>深度思考</span>
            </button>
            <button className="investment-assistant-tool investment-assistant-dropdown" type="button" disabled>
              <span>投资技能</span>
              <ChevronDown size={14} strokeWidth={2.5} />
            </button>
            <button className="investment-assistant-tool investment-assistant-circle" type="button" aria-label="选择问答范围" disabled>
              <Plus size={18} strokeWidth={2.5} />
            </button>
            <button className="investment-assistant-send" type="button" aria-label="请先选择研究专题" disabled>
              <Send size={18} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
