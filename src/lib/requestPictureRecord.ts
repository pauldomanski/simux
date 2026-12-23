


export interface RequestPictureRecord {
  /** The project the picture was set on. */
  project: string;
  /** The saved image path the estate held for `proj:<project>` when the request set it. */
  path: string;
  /** The name of the file that named the picture (`<id>.json` or `<id>.picture.json`). */
  file: string;
  /** That file's stamp when the picture was set or last found the same. */
  stamp: string;
}

const text = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 4096;

/** Read the record out of estate.json: only whole rows survive, and a mangled row costs that row, never the read. */
export function readRequestPictures(raw: unknown): Record<string, RequestPictureRecord> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, RequestPictureRecord> = {};
  for (const [id, row] of Object.entries(raw as Record<string, unknown>)) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (text(r.project) && text(r.path) && text(r.file) && text(r.stamp)) {
      out[id] = { project: r.project, path: r.path, file: r.file, stamp: r.stamp };
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}
