import type { NodeType } from '@milkdown/prose/model';
import { Selection, type Command } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';

interface PendingExit {
  position: number;
  docSize: number;
}

// Milkdown recreates the command from its keymap factory for every key press.
// Keep pending state outside the command closure so the second Enter can see
// the first one, while still isolating state between editor instances.
const pendingByView = new WeakMap<EditorView, PendingExit>();

/**
 * Lets a plain second Enter at the end of a code block create a paragraph
 * below it. The first Enter is left to ProseMirror's normal code-block
 * handler, so existing Mod-Enter behaviour remains unchanged.
 */
export function createDoubleEnterExitCodeBlockCommand(paragraphType: NodeType): Command {
  return (state, dispatch, view) => {
    if (!view || !dispatch || !state.selection.empty) return false;

    const { $from, $to } = state.selection;
    const inCodeBlock = $from.sameParent($to) && Boolean($from.parent.type.spec.code);
    const atCodeBlockEnd = $from.parentOffset === $from.parent.content.size;

    if (!inCodeBlock || !atCodeBlockEnd) {
      pendingByView.delete(view);
      return false;
    }

    const pending = pendingByView.get(view);
    const hasTrailingNewline = $from.pos > 0
      && state.doc.textBetween($from.pos - 1, $from.pos) === '\n';

    if (
      pending?.position !== $from.pos
      || pending.docSize !== state.doc.content.size
      || !hasTrailingNewline
    ) {
      pendingByView.set(view, {
        position: $from.pos + 1,
        docSize: state.doc.content.size + 1,
      });
      return false;
    }

    const parent = $from.node(-1);
    const indexAfterCodeBlock = $from.indexAfter(-1);
    if (!parent.canReplaceWith(indexAfterCodeBlock, indexAfterCodeBlock, paragraphType)) {
      pendingByView.delete(view);
      return false;
    }

    pendingByView.delete(view);
    const newlineFrom = $from.pos - 1;
    const paragraphPosition = $from.after() - 1;
    const paragraph = paragraphType.createAndFill();
    if (!paragraph) return false;

    const transaction = state.tr
      .delete(newlineFrom, $from.pos)
      .insert(paragraphPosition, paragraph);
    transaction.setSelection(Selection.near(transaction.doc.resolve(paragraphPosition), 1));
    dispatch(transaction.scrollIntoView());
    return true;
  };
}
