import { Schema } from '@milkdown/prose/model';
import { EditorState, TextSelection } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';
import { describe, expect, it } from 'vitest';
import { createDoubleEnterExitCodeBlockCommand } from '@/utils/code-block-exit';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'text*', group: 'block' },
    code_block: { content: 'text*', group: 'block', code: true },
    text: { group: 'inline' },
  },
});

function codeBlockState(value: string) {
  const codeBlock = schema.node('code_block', null, value ? schema.text(value) : undefined);
  const doc = schema.node('doc', null, [codeBlock]);
  return EditorState.create({
    schema,
    doc,
    selection: TextSelection.atEnd(doc),
  });
}

describe('createDoubleEnterExitCodeBlockCommand', () => {
  it('exits after two consecutive Enters at the end of a code block', () => {
    let state = codeBlockState('const value = 1;');
    const view = {} as EditorView;
    const dispatch = (transaction: Parameters<NonNullable<Parameters<typeof command>[1]>>[0]) => {
      state = state.apply(transaction);
    };
    let command = createDoubleEnterExitCodeBlockCommand(schema.nodes.paragraph);

    expect(command(state, dispatch, view)).toBe(false);

    const firstEnter = state.tr.insertText('\n');
    state = state.apply(firstEnter);

    // Milkdown invokes the keymap factory again for the next key press.
    command = createDoubleEnterExitCodeBlockCommand(schema.nodes.paragraph);
    expect(command(state, dispatch, view)).toBe(true);
    expect(state.doc.toJSON()).toEqual({
      type: 'doc',
      content: [
        {
          type: 'code_block',
          content: [{ type: 'text', text: 'const value = 1;' }],
        },
        { type: 'paragraph' },
      ],
    });
    expect(state.selection.$from.parent.type).toBe(schema.nodes.paragraph);
  });

  it('does not treat an existing trailing newline as the first Enter', () => {
    let state = codeBlockState('line\n');
    const view = {} as EditorView;
    const command = createDoubleEnterExitCodeBlockCommand(schema.nodes.paragraph);
    const dispatch = (transaction: Parameters<NonNullable<Parameters<typeof command>[1]>>[0]) => {
      state = state.apply(transaction);
    };

    expect(command(state, dispatch, view)).toBe(false);
    expect(state.doc.childCount).toBe(1);
  });
});
