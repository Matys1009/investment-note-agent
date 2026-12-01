import { useEffect } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { Skill } from '../api/skills';

export interface TopicParticipantOption {
  id: string;
  name: string;
}

interface TopicParticipantPickerProps {
  open: boolean;
  autoRecommend: boolean;
  skills: Skill[];
  roles: TopicParticipantOption[];
  selectedSkillIds: string[];
  selectedRoleIds: string[];
  allSelected: boolean;
  loading: boolean;
  error: string | null;
  onAutoRecommendChange: (enabled: boolean) => void;
  onToggleSkill: (skill: Skill) => void;
  onToggleRole: (roleId: string) => void;
  onToggleAll: () => void;
  onRetry: () => void;
  onClose: () => void;
  getSkillAvatar?: (skill: Skill) => string | undefined;
  getRoleAvatar?: (role: TopicParticipantOption) => string | undefined;
}

export function TopicParticipantPicker({
  open,
  autoRecommend,
  skills,
  roles,
  selectedSkillIds,
  selectedRoleIds,
  allSelected,
  loading,
  error,
  onAutoRecommendChange,
  onToggleSkill,
  onToggleRole,
  onToggleAll,
  onRetry,
  onClose,
  getSkillAvatar,
  getRoleAvatar,
}: TopicParticipantPickerProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const renderOption = (
    id: string,
    name: string,
    kind: 'skill' | 'role',
    selected: boolean,
    onClick: () => void,
    avatar?: string,
  ) => (
    <button
      key={`${kind}:${id}`}
      className={`topic-participant-option${selected ? ' selected' : ''}`}
      type="button"
      disabled={autoRecommend}
      aria-pressed={selected}
      onClick={onClick}
    >
      <span className="topic-participant-primary">
        {avatar && (
          <img
            className="topic-participant-avatar"
            src={avatar}
            alt=""
            aria-hidden="true"
          />
        )}
        <span className="topic-participant-name">{name}</span>
      </span>
      <span className="topic-participant-option-meta">
        <span className={`topic-participant-badge ${kind}`}>
          {kind === 'skill' ? '技能中心' : '系统内置'}
        </span>
        {!autoRecommend && (
          <span className={`topic-participant-selection${selected ? ' active' : ''}`} aria-hidden="true">
            {selected && <Check size={12} strokeWidth={3} />}
          </span>
        )}
      </span>
    </button>
  );

  return (
    <section
      className="topic-participant-popover"
      role="dialog"
      aria-labelledby="topic-participant-title"
    >
      <header className="topic-participant-header">
        <h2 id="topic-participant-title">选择投资技能</h2>
        <div className="topic-participant-auto-control">
          <span>自动推荐</span>
          <button
            className={`topic-participant-switch${autoRecommend ? ' active' : ''}`}
            type="button"
            role="switch"
            aria-checked={autoRecommend}
            aria-label="自动推荐投资技能和研究角色"
            onClick={() => onAutoRecommendChange(!autoRecommend)}
          >
            <span />
          </button>
        </div>
      </header>

      <div className={`topic-participant-list${autoRecommend ? ' disabled' : ''}`}>
        {!autoRecommend && (
          <button
            className="topic-participant-select-all"
            type="button"
            aria-pressed={allSelected}
            aria-label="全选投资技能和研究角色"
            onClick={onToggleAll}
            disabled={loading}
          >
            <span>全选</span>
            <span className={`topic-participant-selection${allSelected ? ' active' : ''}`} aria-hidden="true">
              {allSelected && <Check size={12} strokeWidth={3} />}
            </span>
          </button>
        )}
        {loading && skills.length === 0 && (
          <div className="topic-participant-state">
            <Loader2 className="spin" size={16} />
            <span>正在加载投资技能...</span>
          </div>
        )}
        {!loading && error && (
          <button className="topic-participant-state error" type="button" onClick={onRetry}>
            加载失败，点击重试
          </button>
        )}
        {!error && skills.map((skill) => renderOption(
          skill.id,
          skill.name,
          'skill',
          selectedSkillIds.includes(skill.id),
          () => onToggleSkill(skill),
          getSkillAvatar?.(skill),
        ))}
        {roles.map((role) => renderOption(
          role.id,
          role.name,
          'role',
          selectedRoleIds.includes(role.id),
          () => onToggleRole(role.id),
          getRoleAvatar?.(role),
        ))}
      </div>
    </section>
  );
}
