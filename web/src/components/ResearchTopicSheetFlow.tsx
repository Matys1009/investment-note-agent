import { useEffect, useState } from 'react';
import { ResearchTopicAssistantEntryPage } from '../pages/ResearchTopicAssistantEntryPage';
import { ResearchTopicChatPage } from '../pages/ResearchTopicChatPage';
import { ResearchTopicCreatePage } from '../pages/ResearchTopicCreatePage';
import { ResearchTopicsPage } from '../pages/ResearchTopicsPage';
import type { ResearchTopic } from '../api/research-topics';
import {
  clearResearchTopicResumeState,
  clearLastResearchTopicId,
  setLastResearchTopicId,
  startFreshResearchTopicAssistant,
} from '../utils/research-topic-chat-state';

type ResearchTopicSheetView =
  | { name: 'assistant' }
  | { name: 'topics' }
  | { name: 'create' }
  | { name: 'edit'; topic: ResearchTopic }
  | { name: 'chat'; topicId: string; topic?: ResearchTopic };

interface ResearchTopicSheetFlowProps {
  open: boolean;
  fullscreen: boolean;
  embedded?: boolean;
  allowFullscreen?: boolean;
  initialView?: 'assistant' | 'topics';
  initialTopicId?: string;
  initialTopic?: ResearchTopic;
  invalidatedTopicId?: string;
  onExpandFullscreen: (topicId?: string) => void;
  onExitTopicMode?: () => void;
  onSelectGeneralSession?: (sessionId: string) => void;
  onClose: () => void;
}

export function ResearchTopicSheetFlow({
  open,
  fullscreen,
  embedded = false,
  allowFullscreen = true,
  initialView = 'topics',
  initialTopicId,
  initialTopic,
  invalidatedTopicId,
  onExpandFullscreen,
  onExitTopicMode,
  onSelectGeneralSession,
  onClose,
}: ResearchTopicSheetFlowProps) {
  const [view, setView] = useState<ResearchTopicSheetView>(
    initialTopicId
      ? { name: 'chat', topicId: initialTopicId, topic: initialTopic }
      : initialView === 'assistant'
        ? { name: 'assistant' }
        : { name: 'topics' },
  );
  const [continuingFlow, setContinuingFlow] = useState(Boolean(initialTopicId));
  const returnToEntry = () => {
    if (initialView === 'assistant') clearLastResearchTopicId();
    setView(initialView === 'assistant' ? { name: 'assistant' } : { name: 'topics' });
  };
  const enterAssistantTopic = (topic: ResearchTopic) => {
    startFreshResearchTopicAssistant(topic.id);
    setContinuingFlow(true);
    setView({ name: 'chat', topicId: topic.id, topic });
  };

  useEffect(() => {
    if (view.name === 'chat') setLastResearchTopicId(view.topicId);
  }, [view]);

  useEffect(() => {
    if (!invalidatedTopicId || view.name !== 'chat' || view.topicId !== invalidatedTopicId) return;
    clearResearchTopicResumeState(invalidatedTopicId);
    returnToEntry();
  }, [invalidatedTopicId, view]);

  useEffect(() => {
    if (!open) {
      setContinuingFlow(false);
      setView((current) => current.name === 'chat'
        ? current
        : initialView === 'assistant'
          ? { name: 'assistant' }
          : { name: 'topics' });
    }
  }, [initialView, open]);

  useEffect(() => {
    if (!open || !initialTopicId) return;
    setContinuingFlow(true);
    setView({ name: 'chat', topicId: initialTopicId, topic: initialTopic });
  }, [initialTopic, initialTopicId, open]);

  if (!open && view.name !== 'chat') return null;

  const commonProps = {
    fullscreen,
    continuingFlow,
    onClose,
  };

  if (view.name === 'assistant') {
    return (
      <ResearchTopicAssistantEntryPage
        {...commonProps}
        allowFullscreen={allowFullscreen}
        onExpandFullscreen={() => onExpandFullscreen()}
        onSelectTopic={enterAssistantTopic}
      />
    );
  }

  if (view.name === 'create') {
    return (
      <ResearchTopicCreatePage
        {...commonProps}
        allowFullscreen={allowFullscreen}
        onExpandFullscreen={() => onExpandFullscreen()}
        onBack={returnToEntry}
        onCreated={(topicId) => setView({ name: 'chat', topicId })}
      />
    );
  }

  if (view.name === 'edit') {
    return (
      <ResearchTopicCreatePage
        {...commonProps}
        allowFullscreen={allowFullscreen}
        onExpandFullscreen={() => onExpandFullscreen()}
        topic={view.topic}
        onBack={returnToEntry}
        onUpdated={returnToEntry}
      />
    );
  }

  if (view.name === 'chat') {
    return (
      <ResearchTopicChatPage
        key={view.topicId}
        {...commonProps}
        allowFullscreen={allowFullscreen}
        active={open}
        embedded={embedded}
        topicId={view.topicId}
        initialTopic={view.topic}
        onExpandFullscreen={() => onExpandFullscreen(view.topicId)}
        onBackToTopics={returnToEntry}
        onExitTopicMode={onExitTopicMode ?? returnToEntry}
        onSelectGeneralSession={onSelectGeneralSession}
        onSelectTopic={enterAssistantTopic}
        onTopicUnavailable={() => {
          clearResearchTopicResumeState(view.topicId);
          if (embedded && onExitTopicMode) onExitTopicMode();
          else returnToEntry();
        }}
      />
    );
  }

  return (
    <ResearchTopicsPage
      {...commonProps}
      allowFullscreen={allowFullscreen}
      onExpandFullscreen={() => onExpandFullscreen()}
      onCreate={() => {
        setContinuingFlow(true);
        setView({ name: 'create' });
      }}
      onEdit={(topic) => {
        setContinuingFlow(true);
        setView({ name: 'edit', topic });
      }}
      onSelectTopic={(topicId) => {
        startFreshResearchTopicAssistant(topicId);
        setContinuingFlow(true);
        setView({ name: 'chat', topicId });
      }}
    />
  );
}
