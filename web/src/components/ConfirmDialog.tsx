import React, { ReactNode } from 'react';
import { usePageScrollLock } from '../utils/page-scroll-lock';

type Props = {
  open: boolean;
  children: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({ open, children, onConfirm, onCancel }: Props) {
  usePageScrollLock(open);
  if (!open) return null;

  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div className="confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <p className="confirm-message">{children}</p>
        <div className="confirm-actions">
          <button className="confirm-btn cancel" onClick={onCancel}>取消</button>
          <button className="confirm-btn danger" onClick={onConfirm}>删除</button>
        </div>
      </div>
    </div>
  );
}
