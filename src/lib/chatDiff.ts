/* A prepared diff is a document, not decoration.
 *
 * The parser keeps every source line and adds only the facts the viewer needs
 * to draw it: whether the line is a header, hunk, addition, removal, or shared
 * context, plus the old and new line numbers. The signs remain in the text so
 * added and removed lines never depend on colour alone.
 */

export type DiffLineKind = 'header' | 'hunk' | 'added' | 'removed' | 'context';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

function hunkStart(line: string): { oldLine: number; newLine: number } | null {
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
  if (!match) return null;
  return { oldLine: Number(match[1]), newLine: Number(match[2]) };
}

function isHeader(line: string): boolean {
  return line.startsWith('diff ')
    || line.startsWith('index ')
    || line.startsWith('--- ')
    || line.startsWith('+++ ')
    || line.startsWith('rename from ')
    || line.startsWith('rename to ')
    || line.startsWith('new file mode ')
    || line.startsWith('deleted file mode ')
    || line === '\\ No newline at end of file';
}

function sourceLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

/** Parse unified text without normalising its content. LF and CRLF are line
 * boundaries rather than visible content; every line between them remains. */
export function parseUnifiedDiff(text: string): DiffLine[] {
  let oldLine: number | undefined;
  let newLine: number | undefined;
  return sourceLines(text).map((line) => {
    const hunk = hunkStart(line);
    if (hunk) {
      oldLine = hunk.oldLine;
      newLine = hunk.newLine;
      return { kind: 'hunk', text: line };
    }
    if (isHeader(line)) return { kind: 'header', text: line };
    if (line.startsWith('+')) {
      const held = newLine;
      if (newLine !== undefined) newLine += 1;
      return { kind: 'added', text: line, ...(held !== undefined ? { newLine: held } : {}) };
    }
    if (line.startsWith('-')) {
      const held = oldLine;
      if (oldLine !== undefined) oldLine += 1;
      return { kind: 'removed', text: line, ...(held !== undefined ? { oldLine: held } : {}) };
    }
    const heldOld = oldLine;
    const heldNew = newLine;
    if (oldLine !== undefined) oldLine += 1;
    if (newLine !== undefined) newLine += 1;
    return {
      kind: 'context',
      text: line,
      ...(heldOld !== undefined ? { oldLine: heldOld } : {}),
      ...(heldNew !== undefined ? { newLine: heldNew } : {}),
    };
  });
}

type Edit = { kind: 'same' | 'added' | 'removed'; text: string };

/** Build one honest unified hunk for a path pair. The bounded LCS keeps
 * ordinary prepared files readable. Very large pairs fall back to a complete
 * removal and addition, which remains correct and avoids locking the window. */
export function unifiedDiffFromPair(
  before: string,
  after: string,
  beforePath: string,
  afterPath: string,
): string {
  const oldLines = sourceLines(before);
  const newLines = sourceLines(after);
  const cells = (oldLines.length + 1) * (newLines.length + 1);
  const edits: Edit[] = [];

  if (cells > 2_000_000) {
    oldLines.forEach((text) => edits.push({ kind: 'removed', text }));
    newLines.forEach((text) => edits.push({ kind: 'added', text }));
  } else {
    const width = newLines.length + 1;
    const table = new Uint32Array(cells);
    for (let oldAt = 1; oldAt <= oldLines.length; oldAt += 1) {
      for (let newAt = 1; newAt <= newLines.length; newAt += 1) {
        const at = oldAt * width + newAt;
        table[at] = oldLines[oldAt - 1] === newLines[newAt - 1]
          ? table[(oldAt - 1) * width + newAt - 1] + 1
          : Math.max(table[(oldAt - 1) * width + newAt], table[oldAt * width + newAt - 1]);
      }
    }
    let oldAt = oldLines.length;
    let newAt = newLines.length;
    while (oldAt > 0 || newAt > 0) {
      if (oldAt > 0 && newAt > 0 && oldLines[oldAt - 1] === newLines[newAt - 1]) {
        edits.push({ kind: 'same', text: oldLines[oldAt - 1] });
        oldAt -= 1;
        newAt -= 1;
      } else if (newAt > 0 && (oldAt === 0
        || table[oldAt * width + newAt - 1] > table[(oldAt - 1) * width + newAt])) {
        edits.push({ kind: 'added', text: newLines[newAt - 1] });
        newAt -= 1;
      } else {
        edits.push({ kind: 'removed', text: oldLines[oldAt - 1] });
        oldAt -= 1;
      }
    }
    edits.reverse();
  }

  const oldStart = oldLines.length > 0 ? 1 : 0;
  const newStart = newLines.length > 0 ? 1 : 0;
  const body = edits.map((edit) => `${edit.kind === 'same' ? ' ' : edit.kind === 'added' ? '+' : '-'}${edit.text}`);
  return [
    `--- ${beforePath}`,
    `+++ ${afterPath}`,
    `@@ -${oldStart},${oldLines.length} +${newStart},${newLines.length} @@`,
    ...body,
  ].join('\n');
}
