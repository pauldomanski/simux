




export const CUT_MARK = '…';





export function unmarkCut(text: string): string {
  const kept = text.trim();
  return kept.endsWith(CUT_MARK) ? kept.slice(0, -CUT_MARK.length).trimEnd() : kept;
}
