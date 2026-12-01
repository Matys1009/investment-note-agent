import React, { useState } from 'react';

interface MarkdownTableSizePickerProps {
  onSelect: (rows: number, columns: number) => void;
  onCancel?: () => void;
}

const TABLE_SIZES = Array.from({ length: 9 }, (_, index) => index + 2);

export function MarkdownTableSizePicker({ onSelect, onCancel }: MarkdownTableSizePickerProps) {
  const [rows, setRows] = useState(3);
  const [columns, setColumns] = useState(3);

  return (
    <div className="markdown-table-size-picker" role="dialog" aria-label="选择表格大小">
      <div className="markdown-table-size-picker-heading">
        <strong>表格大小</strong>
        <span>行数包含表头</span>
      </div>
      <div className="markdown-table-size-fields">
        <label>
          <span>行数</span>
          <select value={rows} onChange={(event) => setRows(Number(event.target.value))}>
            {TABLE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <span className="markdown-table-size-times" aria-hidden="true">×</span>
        <label>
          <span>列数</span>
          <select value={columns} onChange={(event) => setColumns(Number(event.target.value))}>
            {TABLE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      </div>
      <div className="markdown-table-size-actions">
        {onCancel && <button type="button" onClick={onCancel}>返回</button>}
        <button
          type="button"
          className="primary"
          onClick={() => onSelect(rows, columns)}
          aria-label={`插入 ${rows} 行 ${columns} 列表格`}
        >
          插入 {rows} × {columns}
        </button>
      </div>
    </div>
  );
}
