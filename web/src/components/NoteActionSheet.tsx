import { Copy, Loader2, Pencil, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';

import { routes } from '../routes';

type NoteActionSheetProps = {
  noteId: string;
  noteTitle?: string;
  deleting?: boolean;
  error?: string | null;
  variant?: 'detail' | 'list';
  listPosition?: {
    left: number;
    top: number;
    arrowTop: number;
    placement: 'left' | 'right';
  };
  onClose: () => void;
  onCopy: () => void | Promise<void>;
  onDelete: () => void;
};

export function NoteActionSheet({
  noteId,
  noteTitle,
  deleting = false,
  error,
  variant = 'detail',
  listPosition,
  onClose,
  onCopy,
  onDelete,
}: NoteActionSheetProps) {
  const actions = (
    <div className="note-action-card">
      <Link className="note-action-row" to={routes.noteEdit(noteId)} onClick={onClose}>
        <Pencil size={22} strokeWidth={2.2} />
        <span>编辑笔记</span>
      </Link>
      <button className="note-action-row" type="button" onClick={onCopy}>
        <Copy size={22} strokeWidth={2.2} />
        <span>复制笔记</span>
      </button>
      <button
        className="note-action-row danger"
        type="button"
        onClick={onDelete}
        disabled={deleting}
      >
        {deleting ? <Loader2 className="spin" size={22} /> : <Trash2 size={22} strokeWidth={2.2} />}
        <span>删除</span>
      </button>
    </div>
  );

  if (variant === 'list' && listPosition) {
    return (
      <div className="note-list-action-overlay" onClick={onClose}>
        <section
          className={`note-list-action-popover is-${listPosition.placement}`}
          role="menu"
          aria-label={noteTitle ? `${noteTitle}的操作` : '笔记操作'}
          style={{
            left: listPosition.left,
            top: listPosition.top,
            '--note-action-arrow-top': `${listPosition.arrowTop}px`,
          } as React.CSSProperties}
          onClick={(event) => event.stopPropagation()}
        >
          {actions}
          {error && <p className="note-action-error" role="alert">{error}</p>}
        </section>
      </div>
    );
  }

  return (
    <div className="note-action-sheet-overlay" onClick={onClose}>
      <section
        className={`note-action-sheet note-action-sheet--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-label="笔记操作"
        onClick={(event) => event.stopPropagation()}
      >
        {actions}
        {error && <p className="note-action-error" role="alert">{error}</p>}
        <button className="note-action-cancel" type="button" onClick={onClose}>
          取消
        </button>
      </section>
    </div>
  );
}
