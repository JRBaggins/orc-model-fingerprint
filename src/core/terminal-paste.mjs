// Safe PTY sanitization and bracketed-paste formatting for Orca terminal.sendText.
// Adapted from orc-spellbook with strict non-submitting guarantees for challenge pushes.

export const PASTE_START = '\x1b[200~';
export const PASTE_END = '\x1b[201~';
export const MAX_TERMINAL_TEXT_CHARS = 4096;

const OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ESC_2_RE = /\x1b[@-Z\\-_]/g;
const C1_CSI_RE = /\x9b[0-?]*[ -/]*[@-~]/g;
const C1_OSC_RE = /\x9d[^\x07\x9c]*(?:\x07|\x9c)/g;

export function sanitizeTerminalText(rawText) {
  let s = String(rawText ?? '');
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  s = s.replace(OSC_RE, '');
  s = s.replace(CSI_RE, '');
  s = s.replace(ESC_2_RE, '');
  s = s.replace(C1_OSC_RE, '');
  s = s.replace(C1_CSI_RE, '');
  s = s.replace(/\x1b/g, '');
  s = s.replace(/\t/g, '  ');
  s = s.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');
  return s;
}

function flattenMultiline(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
}

export function formatTerminalPayload(
  rawText,
  { pasteMode = 'auto', supportsBracketedPaste = false, maxLength = MAX_TERMINAL_TEXT_CHARS } = {}
) {
  const clean = sanitizeTerminalText(rawText).trimEnd();
  if (!clean) {
    return {
      text: '',
      mode: 'empty',
      enter: false,
      charsSent: 0,
      exceedsLimit: false,
      limit: maxLength,
    };
  }

  const isMultiLine = clean.includes('\n');
  let finalText = clean;
  let mode = 'raw';

  if (isMultiLine) {
    if (pasteMode === 'single-line' || !supportsBracketedPaste) {
      finalText = flattenMultiline(clean);
      mode = 'single-line';
    } else {
      finalText = `${PASTE_START}${clean}${PASTE_END}`;
      mode = 'bracketed';
    }
  } else if (pasteMode === 'bracketed' && supportsBracketedPaste) {
    finalText = `${PASTE_START}${clean}${PASTE_END}`;
    mode = 'bracketed';
  }

  return {
    text: finalText,
    mode,
    enter: false, // Always insert without auto-submit for safety.
    charsSent: finalText.length,
    exceedsLimit: finalText.length > maxLength,
    limit: maxLength,
  };
}
