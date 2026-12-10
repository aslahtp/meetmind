// Some open-weight reasoning models (MiniMax, Qwen and DeepSeek served locally, …) put their
// reasoning inline as a leading `<think>…</think>` block instead of a separate field. These
// helpers drop that block so only the answer reaches the notes and the live preview.

const OPEN = '<think>';
const CLOSE = '</think>';

/** Remove a leading `<think>…</think>` block (and an unterminated one) from a complete answer. */
function stripThink(text: string): string {
  const trimmed = text.replace(/^\s+/, '');
  if (!trimmed.startsWith(OPEN)) return text;
  const end = trimmed.indexOf(CLOSE);
  if (end < 0) return '';
  return trimmed.slice(end + CLOSE.length).replace(/^\s+/, '');
}

/**
 * Streaming version of `stripThink`: `push()` each delta, `end()` when the stream ends.
 * Text after the reasoning block (or all text, when there is none) goes to `emit`.
 */
function createThinkFilter(emit: (delta: string) => void) {
  let state: 'start' | 'think' | 'after' | 'pass' = 'start';
  let buffer = '';

  function push(delta: string) {
    if (state === 'pass') {
      emit(delta);
      return;
    }
    buffer += delta;
    if (state === 'start') {
      const trimmed = buffer.replace(/^\s+/, '');
      if (!trimmed || (trimmed.length < OPEN.length && OPEN.startsWith(trimmed))) return; // wait for more
      if (!trimmed.startsWith(OPEN)) {
        state = 'pass';
        const out = buffer;
        buffer = '';
        emit(out);
        return;
      }
      state = 'think';
      buffer = trimmed.slice(OPEN.length);
    }
    if (state === 'think') {
      const end = buffer.indexOf(CLOSE);
      if (end < 0) {
        buffer = buffer.slice(-(CLOSE.length - 1)); // keep a possible partial closing tag
        return;
      }
      buffer = buffer.slice(end + CLOSE.length);
      state = 'after';
    }
    if (state === 'after') {
      const rest = buffer.replace(/^\s+/, '');
      buffer = '';
      if (!rest) return; // skip whitespace between the block and the answer
      state = 'pass';
      emit(rest);
    }
  }

  function end() {
    if (state === 'start' && buffer) emit(buffer);
    buffer = '';
  }

  return { push, end };
}

export { stripThink, createThinkFilter };
