

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useModalFocus } from '../../lib/modalFocus';
import {
  CANONICAL_TREES, childFolders, closeProjectDrive, DRIVE_KIND_WORDS, DRIVE_KINDS, DRIVE_RULES, DRIVE_SORTS, DRIVE_WORDS, driveDay,
  driveItems, driveKeptWhen, driveMoment, driveSize, driveView, folderById, folderCount, folderTrail, folderWords, itemsIn,
  itemsUnder, kindCounts, latestItems, ofKind, PROJECT_KIND_WORDS, sealedFolder, searchDrive, setDriveView, shownAt,
  sortItems, useDriveView, useProjectDrive, waitsOnShelf, type DriveFiling, type DriveFolder, type DriveItem, type DriveKind,
  type DriveView, type ProjectDrive,
} from '../../lib/projectDrive';
import { FOLDER_WORDS, folderReadLine, readProjectFolder, useFolderRead } from '../../lib/projectFolder';
import { keptOf, type KeptEntry } from '../../lib/laneSaved';
import { macZone } from '../../lib/macClock';
import { hostKey } from '../../lib/presence';
import { openExternal } from '../../lib/reveal';
import { reportFailure } from '../../lib/alert';
import { useTip } from '../../lib/tips';
import { useStore } from '../../store/useStore';
import type { Project } from '../../types/estate';
import SetGlyph from '../avatar/SetGlyph';
import KeptKindMark from '../laneFiles/KeptKindMark';
import { openKept } from '../laneFiles/LaneFiles';
import { ProjectMark } from '../rail/RailMarks';
import { DriveGlyph, DriveKindMark } from './DriveGlyph';
import DrivePreview from './DrivePreview';
import {
  downloadFormat, downloadFormats, driveLaneName, openAsPrototype, openFiledNote, openInLaneBrowser, openOnDesignStage, opensAsPrototype, opensIn,
} from './driveOpen';
import PagePicture, { hasNoPicture, markNoPicture, useNoPictureStamp } from './PagePicture';
import css from './ProjectDrive.module.css';

/* ------------------------------------------------------------------------------------------------ thumbnails */

const thumbs = new Map<string, string | null>();
/** A picture asked for: its address or null (none to give), or undefined when it could not be had this time. */
const thumbAsks = new Map<string, Promise<string | null | undefined>>();

/** A thing's picture, loaded the first time it is drawn and kept; null until then, or when it has none. A picture that
 *  could not be had this time (still being made past its patience, a failure that may pass) is not kept: the kind's mark
 *  stands in its well, and it is asked for again the next time it is drawn. */
function useThumb(drive: ProjectDrive, key: string | undefined): string | null {
  const id = key === undefined ? '' : `${drive.projectId}\u0000${key}`;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (key === undefined || thumbs.has(id) || drive.thumb === undefined) return undefined;
    let here = true;
    let ask = thumbAsks.get(id);
    if (ask === undefined) {
      ask = drive.thumb(key).then((src) => src, () => undefined);
      thumbAsks.set(id, ask);
    }
    void ask.then((src) => {
      if (src === undefined) { thumbAsks.delete(id); return; }
      thumbs.set(id, src);
      /* No picture to give: its tile stands as words, as the prototype drew such a thing. */
      if (src === null) markNoPicture(drive, key);
      if (here) redraw((n) => n + 1);
    });
    return () => { here = false; };
  }, [drive, key, id]);
  return key === undefined ? null : thumbs.get(id) ?? null;
}

/* ------------------------------------------------------------------------------------------------ the mount */

/** THE FOLDER, while one is open: nothing at all otherwise. */
export default function ProjectDriveSheet(): JSX.Element | null {
  const view = useDriveView();
  const drive = useProjectDrive(view?.projectId ?? '');
  if (view === null || drive === null) return null;
  return <DriveSheet drive={drive} view={view} />;
}

/** How a thing's place reads: "Brand and logo, Logo master files", or the folder's own name at its top. From inside a
 *  folder (`from`), the path below it ("Logo master files, Horizontal"), and null for a thing right in it. */
function placeWords(drive: ProjectDrive, folder: string, from: string | null = null): string | null {
  const above = from === null ? 0 : folderTrail(drive, from).length;
  const words = folderWords(drive, folder).slice(above);
  if (words.length === 0) return from === null ? drive.name : null;
  return words.join(', ');
}

 
function kindWordOf(filing: DriveFiling): string {
  return filing.what ?? DRIVE_KIND_WORDS[filing.kind].one;
}

/** The line under a thing's name: what it is, its date and the lane that filed it, on the reader's own clock. */
function metaLine(filing: DriveFiling, now: number, lane: string, zone: string): string {
  return [kindWordOf(filing), driveDay(shownAt(filing), now, zone), lane].join(' · ');
}

/** The things he can move through with the arrows, in the order drawn. */
const NAV = '[data-drive-nav]';

function DriveSheet({ drive, view }: { drive: ProjectDrive; view: DriveView }): JSX.Element {
  const tip = useTip();
  const projects = useStore((s) => s.projects);
  const project = useMemo(() => projects.find((p) => p.id === drive.projectId) ?? null, [projects, drive.projectId]);
  const laneName = useCallback((lane: string) => driveLaneName(projects, drive, lane), [projects, drive]);
  const panel = useModalFocus(true);
  const find = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);
  previewRef.current = preview;
  const [saved, setSaved] = useState<{ path: string; line: string; ok: boolean } | null>(null);
  const now = Date.now();
  /* EVERY TIME IN THE READER'S OWN ZONE (the Mac's, lib/macClock), the zone in brackets. */
  const zone = macZone();
  /* WHERE THE READ STANDS (lib/projectFolder): one quiet line while it reads, is slow or missed a lane, the listing on
   * screen kept with its age; the line's seconds follow the clock while it reads, and the next good read clears it. */
  const read = useFolderRead(drive.projectId);
  const [, tick] = useState(0);
  useEffect(() => {
    if (read.kind !== 'reading') return undefined;
    const every = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(every);
  }, [read.kind]);
  const status = folderReadLine(read, now, zone);
  const retry = useCallback((): void => { if (project !== null) void readProjectFolder(project); }, [project]);

  const items = driveItems(drive);
  const query = view.query.trim();
  const searching = query !== '';
  const found = useMemo(() => (searching ? searchDrive(drive, query, laneName) : null), [searching, drive, query, laneName]);
  const sealed = view.folder !== null && sealedFolder(drive, view.folder);
  const scope = useMemo(
    () => (found !== null ? found.items : itemsUnder(drive, view.folder)),
    [found, drive, view.folder],
  );
  const kinds = useMemo(() => kindCounts(scope), [scope]);
  const kind = view.kind !== null && kinds.some((k) => k.kind === view.kind) ? view.kind : null;
  const flat = searching || kind !== null;
  const shownFolders: DriveFolder[] = kind !== null ? [] : found !== null ? found.folders : childFolders(drive, view.folder);
  const shownItems: DriveItem[] = useMemo(() => {
    if (found !== null) return ofKind(found.items, kind);
    if (kind !== null) return sortItems(ofKind(scope, kind), view.sort);
    return sortItems(itemsIn(drive, view.folder), view.sort);
  }, [found, kind, scope, view.sort, drive, view.folder]);
  /* THE FOLDER'S TOP (the first screen): Latest, Saved by you, the folders and the kept line, with no bar over them
   * unless things are filed right at the top. Inside a folder, in a search or on a kind, the bar is back. */
  const top = found === null && kind === null && view.folder === null;
  const latest: DriveItem[] = useMemo(() => (top ? latestItems(drive) : []), [top, drive]);
  const showBar = !top || shownItems.length > 0;
  /* A FOLDER WITH PICTURES draws each thing's picture on its tile; one with none draws the tile's quiet square, never an
   * empty picture well. */
  const pictures = drive.thumb !== undefined;
  const picked = view.pick === null ? null : items.find((item) => item.id === view.pick) ?? null;
  const here = folderById(drive, view.folder);
  const trail = folderTrail(drive, view.folder);

  /* ---- moving about ---- */
  const goTo = useCallback((folder: string | null): void => {
    setDriveView({ folder, query: '', kind: null, pick: null, versions: false });
    if (main.current !== null) main.current.scrollTop = 0;
  }, []);
  const up = useCallback((): void => {
    const v = driveView();
    if (v === null || v.folder === null) return;
    goTo(folderById(drive, v.folder)?.parent ?? null);
  }, [drive, goTo]);
  const pick = useCallback((item: DriveItem | null, versions = false): void => {
    setDriveView({ pick: item?.id ?? null, versions, rules: false });
  }, []);

  /* ---- opening, by the door that opens each thing everywhere else (./driveOpen) ---- */
  const download = useCallback(async (path: string, label: string): Promise<void> => {
    setSaved({ path, line: DRIVE_WORDS.saving, ok: true });
    const done = await downloadFormat(drive, { path, label });
    setSaved({ path, line: done.ok ? DRIVE_WORDS.saved(done.name) : DRIVE_WORDS.notSaved, ok: done.ok });
  }, [drive]);
  const open = useCallback((item: DriveItem): void => {
    const where = opensIn(item.current);
    const from = driveView()?.from ?? null;
    if (where === 'reader') { setPreview(item.id); return; }
    if (where === 'note') { openFiledNote(drive, item.current, from); return; }
    if (where === 'stage') { void openOnDesignStage(drive, item.current, from); return; }
    if (where === 'browser') { openInLaneBrowser(drive, item.current, from); return; }
    if (where === 'download') {
      /* A file SIMUX has no reader for goes to his Downloads; its details stand open to say where it landed. */
      const format = downloadFormats(item.current)[0];
      if (format === undefined) return;
      pick(item);
      void download(format.path, format.label);
    }
  }, [drive, pick, download]);
  const asPrototype = useCallback((item: DriveItem): void => {
    void openAsPrototype(drive, item.current, driveView()?.from ?? null, () => open(item));
  }, [drive, open]);
  const openMirror = useCallback((): void => {
    if (drive.mirror === undefined) return;
    const href = drive.mirror.href;
    closeProjectDrive();
    void openExternal(href).catch(() => reportFailure('SIMUX could not open the shared Drive.'));
  }, [drive]);

  /* ---- the keyboard ---- */
  useEffect(() => armEscapeLayer(() => {
    if (previewRef.current !== null) { setPreview(null); return; }
    const field = find.current;
    if (field !== null && document.activeElement === field && field.value !== '') { setDriveView({ query: '' }); return; }
    closeProjectDrive();
  }), []);
  /* THE KEYBOARD STARTS ON THE FOLDER ITSELF, so nothing wears a ring before he has pressed a key; a letter typed
   * anywhere goes to the search field and starts a search, as in the lane's folder. Taken before the modal trap's own
   * first step (a layout effect runs before its effect), so the trap finds the folder already holding the keyboard and
   * remembers the folder, not the search field, as what to give it back to when a lane behind takes it for a moment. */
  useLayoutEffect(() => { panel.current?.focus({ preventScroll: true }); }, [panel]);
  /* The details stand for a thing he can see: a search or a folder that no longer shows it lets them go. */
  useEffect(() => {
    if (view.pick !== null && picked === null) setDriveView({ pick: null, versions: false });
  }, [view.pick, picked]);
  useEffect(() => { setSaved(null); }, [view.pick]);
  /* THE THING HE PICKED STAYS IN VIEW: its details narrow the folder, and on a smaller window its tile can move down a
   * row; the folder scrolls just enough to keep the whole tile on screen, at once. */
  useEffect(() => {
    if (view.pick === null || main.current === null) return;
    const tile = [...main.current.querySelectorAll<HTMLElement>('[data-drive-tile]')]
      .find((el) => el.getAttribute('data-drive-tile') === view.pick);
    if (tile !== undefined && typeof tile.scrollIntoView === 'function') tile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view.pick]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (preview !== null || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
    if ((event.key === 'f' && (event.metaKey || event.ctrlKey)) || (!typing && event.key === '/')) {
      event.preventDefault();
      find.current?.focus();
      find.current?.select();
      return;
    }
    if (!typing && event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey
      && !event.nativeEvent.isComposing) {
      event.preventDefault();
      setDriveView({ query: `${driveView()?.query ?? ''}${event.key}`, kind: null, pick: null, versions: false });
      find.current?.focus({ preventScroll: true });
      return;
    }
    if (typing) {
      if (event.key === 'ArrowDown') {
        const first = main.current?.querySelector<HTMLElement>(NAV);
        if (first) { event.preventDefault(); first.focus(); }
      }
      return;
    }
    if (event.key === 'Backspace' || (event.key === 'ArrowUp' && (event.metaKey || event.ctrlKey))) {
      event.preventDefault();
      up();
      return;
    }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && target.matches(NAV)) {
      const next = nearest(target, event.key, [...(main.current?.querySelectorAll<HTMLElement>(NAV) ?? [])]);
      if (next !== null) { event.preventDefault(); next.focus(); }
    }
  };

  const projectName = project?.name ?? drive.name;
  const keeper = laneName(drive.keptBy);
  const head = (
    <header className={css.head}>
      <div className={css.ident}>
        {project !== null && <span className={css.identMark}><ProjectMark project={project} size={30} /></span>}
        <div className={css.titles}>
          <h2 className={css.title} data-drive-title="">{drive.name}</h2>
        </div>
      </div>
      <label className={css.find} data-drive-find="">
        <SetGlyph name="top-search" size={14} className={css.findMark} />
        <input
          ref={find}
          type="text"
          role="searchbox"
          className={css.findField}
          placeholder={DRIVE_WORDS.find}
          aria-label={`${DRIVE_WORDS.find}, ${projectName}`}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="search"
          value={view.query}
          onChange={(event) => setDriveView({ query: event.target.value, kind: null, pick: null, versions: false })}
        />
        {view.query !== '' && (
          <button type="button" className={css.findClear} aria-label={DRIVE_WORDS.findClear} data-tip={tip(DRIVE_WORDS.findClear)}
            onClick={() => { setDriveView({ query: '' }); find.current?.focus(); }}>
            <SetGlyph name="ctl-close" size={12} />
          </button>
        )}
      </label>
      <div className={css.headEnd}>
        {drive.mirror !== undefined && (
          <p className={css.mirror} data-drive-mirror="">
            <span>{DRIVE_WORDS.mirrors(drive.mirror.label)}</span>
            <button type="button" className={css.mirrorKey} onClick={openMirror} data-tip={tip(drive.mirror.href)}>
              {DRIVE_WORDS.openMirror}
              <DriveGlyph name="open" size={12} />
            </button>
          </p>
        )}
        <button type="button" className={css.close} onClick={() => closeProjectDrive()} aria-label={DRIVE_WORDS.closeSay} data-drive-close="">
          <kbd className={css.kbd}>esc</kbd>
          <span>{DRIVE_WORDS.close}</span>
          <SetGlyph name="ctl-close" size={12} />
        </button>
      </div>
    </header>
  );

  const paneOpen = picked !== null || view.rules;
  return (
    <div
      ref={panel}
      className={css.sheet}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label={drive.name}
      data-drive-sheet={drive.projectId}
      data-drive-folder={view.folder ?? ''}
      data-drive-look={view.look}
      onKeyDown={onKeyDown}
    >
      {head}
      <div className={`${css.body} ${paneOpen ? css.bodyPane : ''}`}>
        <DriveTree drive={drive} view={view} project={project} goTo={goTo} />
        <div ref={main} className={css.main} data-drive-main="" data-drive-top={top ? '' : undefined}>
          {status !== null && (
            <p className={css.readLine} role="status" data-drive-read={read.kind}>
              <span>{status.line}</span>
              {status.retry && (
                <button type="button" className={css.readRetry} onClick={retry} data-drive-retry="">{FOLDER_WORDS.retry}</button>
              )}
            </p>
          )}
          {showBar && <div className={css.bar}>
            <div className={css.barRow}>
              {searching ? (
                <p className={css.results} role="status" data-drive-results={shownItems.length + shownFolders.length}>
                  {DRIVE_WORDS.results(shownItems.length + shownFolders.length, query)}
                </p>
              ) : (
                <nav className={css.crumbs} aria-label={DRIVE_WORDS.whereYouAre} data-drive-crumbs="">
                  {view.folder !== null && (
                    <button type="button" className={css.upKey} onClick={up} aria-label={DRIVE_WORDS.up} data-tip={tip(DRIVE_WORDS.up)} data-drive-up="">
                      <DriveGlyph name="back" size={16} />
                    </button>
                  )}
                  <button type="button" className={css.crumb} aria-current={view.folder === null ? 'page' : undefined} onClick={() => goTo(null)}>
                    {drive.name}
                  </button>
                  {trail.map((f) => (
                    <span key={f.id} className={css.crumbStep}>
                      <DriveGlyph name="next" size={12} className={css.crumbSep} />
                      <button type="button" className={css.crumb} aria-current={f.id === view.folder ? 'page' : undefined} onClick={() => goTo(f.id)}>
                        {f.name}
                      </button>
                    </span>
                  ))}
                </nav>
              )}
              <div className={css.tools}>
                <div className={css.seg} role="group" aria-label={DRIVE_WORDS.sortSay}>
                  {DRIVE_SORTS.map((each) => (
                    <button key={each} type="button" className={css.segKey} aria-pressed={each === view.sort} data-drive-sort={each}
                      onClick={() => setDriveView({ sort: each })}>{DRIVE_WORDS.sorts[each]}</button>
                  ))}
                </div>
                <div className={css.seg} role="group" aria-label={DRIVE_WORDS.viewSay}>
                  {(['grid', 'list'] as const).map((each) => (
                    <button key={each} type="button" className={`${css.segKey} ${css.segIcon}`} aria-pressed={each === view.look}
                      aria-label={each === 'grid' ? DRIVE_WORDS.grid : DRIVE_WORDS.list} data-tip={tip(each === 'grid' ? DRIVE_WORDS.grid : DRIVE_WORDS.list)}
                      data-drive-look-key={each} onClick={() => setDriveView({ look: each })}>
                      <DriveGlyph name={each} size={16} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {!sealed && scope.length > 0 && (
              <div className={css.kinds} role="group" aria-label={DRIVE_WORDS.kindsSay} data-drive-kinds="">
                <button type="button" className={css.kind} aria-pressed={kind === null} onClick={() => setDriveView({ kind: null, pick: null })}>
                  {DRIVE_WORDS.all}
                  <span className={css.count}>{scope.length}</span>
                </button>
                {kinds.map(({ kind: each, count }) => (
                  <button key={each} type="button" className={css.kind} aria-pressed={each === kind} data-drive-kind-key={each}
                    onClick={() => setDriveView({ kind: each === kind ? null : each, pick: null })}>
                    <DriveKindMark kind={each} plate={false} size={14} className={css.kindMark} />
                    {DRIVE_KIND_WORDS[each].many}
                    <span className={css.count}>{count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>}
          <div className={`${css.content} ${showBar ? '' : css.contentTop}`}>
            {sealed ? (
              <div className={css.empty} data-drive-sealed="">
                <DriveKindMark kind="sealed" size={44} />
                <p className={css.emptyHead}>{DRIVE_WORDS.sealedTitle}</p>
                <p className={css.emptyLine}>{DRIVE_WORDS.sealed}</p>
              </div>
            ) : shownFolders.length === 0 && shownItems.length === 0 && latest.length === 0 ? (
              <div className={css.empty} data-drive-empty="">
                <DriveKindMark kind="folder" size={44} />
                <p className={css.emptyHead}>
                  {searching ? DRIVE_WORDS.noResults(query) : kind !== null ? DRIVE_WORDS.emptyKind(DRIVE_KIND_WORDS[kind].many) : DRIVE_WORDS.empty}
                </p>
                {!searching && here?.about !== undefined && <p className={css.emptyLine}>{here.about}</p>}
              </div>
            ) : (
              <>
                {/* LATEST FIRST, at the folder's top: one tile per living thing, its current version only, newest change
                    first, whatever the folder's sort. */}
                {latest.length > 0 && (
                  <section className={css.section} aria-label={DRIVE_WORDS.latest} data-drive-latest-shelf="">
                    <h3 className={css.eyebrow} data-tip={tip(DRIVE_WORDS.latestSay)}>{DRIVE_WORDS.latest}</h3>
                    <div className={`${css.shelf} ${css.latest}`}>
                      {latest.map((item) => (
                        <ThingTile key={item.id} drive={drive} pictures={pictures} item={item} now={now} zone={zone}
                          lane={laneName(item.current.lane)} place={waitsOnShelf(item) ? DRIVE_WORDS.toFile : null}
                          picked={item.id === view.pick} latest onPick={() => pick(item)} onOpen={() => open(item)} />
                      ))}
                    </div>
                  </section>
                )}
                {top && <SavedShelf drive={drive} pictures={pictures} project={project} now={now} zone={zone} laneName={(lane) => laneName(lane)}
                  from={view.from} onOpenFiled={open} />}
                {shownFolders.length > 0 && (
                  <section className={css.section} aria-label={DRIVE_WORDS.folders}>
                    <h3 className={css.eyebrow}>{DRIVE_WORDS.folders}</h3>
                    <div className={css.folderGrid}>
                      {shownFolders.map((f) => (
                        <FolderTile key={f.id} drive={drive} folder={f} place={searching ? placeWords(drive, f.parent ?? '') : null}
                          onOpen={() => goTo(f.id)} />
                      ))}
                    </div>
                  </section>
                )}
                {shownItems.length > 0 && (
                  <section className={css.section} aria-label={DRIVE_WORDS.files}>
                    <h3 className={css.eyebrow}>{DRIVE_WORDS.files}</h3>
                    {view.look === 'grid' ? (
                      <div className={css.shelf} data-drive-grid="">
                        {shownItems.map((item) => (
                          <ThingTile key={item.id} drive={drive} pictures={pictures} item={item} now={now} zone={zone}
                            lane={laneName(item.current.lane)}
                            place={!flat ? null : placeWords(drive, item.current.folder, searching ? null : view.folder)}
                            picked={item.id === view.pick} onPick={() => pick(item)} onOpen={() => open(item)} />
                        ))}
                      </div>
                    ) : (
                      <FileList drive={drive} items={shownItems} now={now} zone={zone} laneName={laneName} flat={flat} view={view}
                        from={searching ? null : view.folder} onPick={pick} onOpen={open} />
                    )}
                  </section>
                )}
                {/* WHO KEEPS IT AND WHEN, one quiet line at the foot of the top, in the reader's own zone. */}
                {top && (
                  <p className={css.kept} data-drive-kept="">
                    {drive.tidiedAt !== undefined
                      ? DRIVE_WORDS.keptLine(keeper, driveKeptWhen(drive.tidiedAt, now, zone))
                      : DRIVE_WORDS.keptBy(keeper)}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
        {picked !== null && !view.rules && (
          <DetailsPane drive={drive} item={picked} view={view} now={now} zone={zone} laneName={laneName}
            onOpen={() => open(picked)} onPrototype={() => asPrototype(picked)} onDownload={download} saved={saved}
            onGo={goTo} onClose={() => pick(null)} />
        )}
        {view.rules && <RulesPane drive={drive} onClose={() => setDriveView({ rules: false })} />}
      </div>
      {preview !== null && (() => {
        const item = items.find((each) => each.id === preview) ?? null;
        if (item === null) return null;
        const readable = (top ? latest : shownItems).filter((each) => opensIn(each.current) === 'reader');
        const at = readable.findIndex((each) => each.id === preview);
        return (
          <DrivePreview
            drive={drive}
            filing={item.current}
            meta={metaLine(item.current, now, laneName(item.current.lane), zone)}
            onBack={() => setPreview(null)}
            onPrototype={opensAsPrototype(item.current) ? () => asPrototype(item) : null}
            onDownload={downloadFormats(item.current).length > 0 ? () => { const f = downloadFormats(item.current)[0]!; void download(f.path, f.label); } : null}
            saved={saved !== null && downloadFormats(item.current).some((f) => f.path === saved.path) ? saved.line : null}
            onStep={at < 0 || readable.length < 2 ? null : (by) => {
              const next = readable[(at + by + readable.length) % readable.length]!;
              setPreview(next.id);
              pick(next);
            }}
          />
        );
      })()}
    </div>
  );
}

/** The tile in the direction of an arrow key: the next or the one before in reading order, or the nearest one in the row
 *  above or below. */
function nearest(from: HTMLElement, key: string, all: HTMLElement[]): HTMLElement | null {
  const at = all.indexOf(from);
  if (at < 0) return all[0] ?? null;
  if (key === 'ArrowLeft') return all[at - 1] ?? null;
  if (key === 'ArrowRight') return all[at + 1] ?? null;
  const here = from.getBoundingClientRect();
  const down = key === 'ArrowDown';
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of all) {
    if (el === from) continue;
    const r = el.getBoundingClientRect();
    const dy = down ? r.top - here.top : here.top - r.top;
    if (dy <= 4) continue;
    const score = dy * 4 + Math.abs(r.left - here.left);
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

/* ------------------------------------------------------------------------------------------------ the tree */

function DriveTree({ drive, view, project, goTo }: {
  drive: ProjectDrive; view: DriveView; project: Project | null; goTo: (folder: string | null) => void;
}): JSX.Element {
  const tip = useTip();
  const path = useMemo(() => new Set(folderTrail(drive, view.folder).map((f) => f.id)), [drive, view.folder]);
  /* HIS FOLDS: a folder he opened or shut by its arrow; the path he is in is always open. */
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const toggle = (id: string, isOpen: boolean): void => setFolds((was) => new Map(was).set(id, !isOpen));
  const row = (f: DriveFolder, depth: number): JSX.Element => {
    const kids = f.sealed ? [] : childFolders(drive, f.id);
    const isOpen = folds.get(f.id) ?? path.has(f.id);
    const current = f.id === view.folder;
    return (
      <li key={f.id} className={css.treeItem}>
        <div className={`${css.treeRow} ${current ? css.treeRowOn : ''}`} style={{ paddingLeft: 8 + depth * 14 }} data-drive-tree-row={f.id}>
          {kids.length > 0 ? (
            <button type="button" className={`${css.treeFold} ${isOpen ? css.treeFoldOpen : ''}`} aria-label={isOpen ? DRIVE_WORDS.fold(f.name) : DRIVE_WORDS.unfold(f.name)}
              aria-expanded={isOpen} onClick={() => toggle(f.id, isOpen)}>
              <DriveGlyph name="next" size={12} />
            </button>
          ) : <span className={css.treeFoldNone} />}
          <button type="button" className={css.treeName} aria-current={current ? 'page' : undefined} onClick={() => goTo(f.id)}
            data-tip={tip(f.about)}>
            {current && <span className={css.treeBar} aria-hidden="true" />}
            <DriveKindMark kind={f.sealed ? 'sealed' : 'folder'} plate={false} size={16} className={css.treeMark} />
            <span className={css.treeWord}>{f.name}</span>
          </button>
        </div>
        {kids.length > 0 && isOpen && <ul className={css.treeList}>{kids.map((k) => row(k, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <nav className={css.tree} aria-label={DRIVE_WORDS.treeSay} data-drive-tree="">
      <div className={css.treeScroll}>
        <div className={`${css.treeRow} ${css.treeRoot} ${view.folder === null ? css.treeRowOn : ''}`}>
          <button type="button" className={css.treeName} aria-current={view.folder === null ? 'page' : undefined} onClick={() => goTo(null)}>
            {view.folder === null && <span className={css.treeBar} aria-hidden="true" />}
            {project !== null && <ProjectMark project={project} size={18} />}
            <span className={`${css.treeWord} ${css.treeRootWord}`}>{drive.name}</span>
          </button>
        </div>
        <ul className={css.treeList}>{childFolders(drive, null).map((f) => row(f, 0))}</ul>
      </div>
      <button type="button" className={css.rulesKey} aria-pressed={view.rules} onClick={() => setDriveView({ rules: !view.rules, pick: null })}
        data-drive-rules-key="">
        <DriveGlyph name="about" size={16} />
        <span>{DRIVE_WORDS.rulesKey}</span>
      </button>
    </nav>
  );
}

/* ------------------------------------------------------------------------------------------------ folders and files */

function FolderTile({ drive, folder, place, onOpen }: {
  drive: ProjectDrive; folder: DriveFolder; place: string | null; onOpen: () => void;
}): JSX.Element {
  const count = folder.sealed ? null : folderCount(drive, folder.id);
  const line = folder.sealed ? DRIVE_WORDS.sealedTitle : place !== null ? DRIVE_WORDS.inPlace(place) : count === 0 ? DRIVE_WORDS.empty.replace(/\.$/, '') : DRIVE_WORDS.items(count ?? 0);
  return (
    <button type="button" className={`${css.folderTile} ${folder.sealed ? css.folderSealed : ''}`} onClick={onOpen} data-drive-nav=""
      data-drive-folder-tile={folder.id} aria-label={`${folder.name}, ${line}`}>
      <DriveKindMark kind={folder.sealed ? 'sealed' : 'folder'} size={32} className={css.folderMark} />
      <span className={css.folderWords}>
        <span className={css.folderName} data-drive-folder-name="">{folder.name}</span>
        <span className={css.folderLine}>{line}</span>
      </span>
    </button>
  );
}

/** A THING'S PICTURE: a page's own first screen (./PagePicture), else its file's picture by the app's picture road. */
function Thumb({ drive, filing, className }: { drive: ProjectDrive; filing: DriveFiling; className: string }): JSX.Element {
  const open = filing.open;
  if (drive.page !== undefined && filing.thumb !== undefined && open !== null && open.kind === 'doc' && /\.html?$/i.test(open.path)) {
    return <PagePicture drive={drive} path={open.path} kind={filing.kind} className={className} />;
  }
  return <FileThumb drive={drive} filing={filing} className={className} />;
}

function FileThumb({ drive, filing, className }: { drive: ProjectDrive; filing: DriveFiling; className: string }): JSX.Element {
  const src = useThumb(drive, filing.thumb);
  const cover = filing.kind === 'picture' || filing.kind === 'prototype' || filing.kind === 'link';
  const page = filing.kind === 'pdf' || filing.kind === 'deck' || filing.kind === 'document' || filing.kind === 'page';
  return (
    <span className={className} data-drive-thumb={src === null ? 'mark' : 'picture'}>
      {src === null ? (
        <DriveKindMark kind={filing.kind} size={40} />
      ) : (
        <img src={src} alt="" draggable={false} className={`${css.thumbImg} ${cover ? css.thumbCover : page ? css.thumbPage : css.thumbFit}`} />
      )}
    </span>
  );
}

/** ONE THING'S TILE (the files design, "The first screen, in words"): its current version's picture where the folder has
 *  pictures (a page's first screen, a PDF's first page, a photo; its kind's mark until it loads), else the kind's square
 *  beside the words; its name, what it is and its date, and who filed it with how many earlier versions fold under it
 *  ("Lead · 3 earlier"). A THING WITH NO PICTURE TO SHOW, where the folder has pictures (one whose picture would show a
 *  name kept off his screen, or one with none to give), stands as a calm tile of words, the same size as its neighbours:
 *  what it is and its name where the picture would be, and under them its date and who filed it; it opens like any
 *  other, and nothing on it says why. One press opens its details; two, or Enter, open it. Its words wrap and are never
 *  cut. The Latest shelf and every folder draw their things with it. */
function ThingTile({ drive, pictures, item, now, zone, lane, place, picked, latest = false, onPick, onOpen }: {
  drive: ProjectDrive; pictures: boolean; item: DriveItem; now: number; zone: string; lane: string; place: string | null;
  picked: boolean; latest?: boolean; onPick: () => void; onOpen: () => void;
}): JSX.Element {
  const c = item.current;
  const earlier = item.earlier.length;
  const what = kindWordOf(c);
  const day = driveDay(shownAt(c), now, zone);
  /* A thing named for its kind ("Report") says its date alone, never "Report · Report". */
  const named = what.toLowerCase() === c.name.trim().toLowerCase();
  const meta = named ? day : `${what} · ${day}`;
  useNoPictureStamp();
  const words = pictures && (c.thumb === undefined || hasNoPicture(drive, c.thumb));
  const foot = (
    <span className={css.thingFoot}>
      <span>{lane}</span>
      {earlier > 0 && <span className={css.thingEarlier} data-drive-earlier={earlier}>{DRIVE_WORDS.earlierShort(earlier)}</span>}
    </span>
  );
  return (
    <button
      type="button"
      className={`${css.thing} ${words ? css.thingText : pictures ? css.thingPictured : ''} ${picked ? css.thingPicked : ''}`}
      data-drive-nav=""
      data-drive-tile={item.id}
      data-drive-kind={c.kind}
      data-drive-words={words ? '' : undefined}
      data-drive-latest={latest ? '' : undefined}
      aria-pressed={picked}
      aria-label={[c.name, `${what}, ${day}`, lane, earlier > 0 ? DRIVE_WORDS.earlier(earlier) : '',
        place !== null ? DRIVE_WORDS.inPlace(place) : ''].filter(Boolean).join('. ')}
      onClick={onPick}
      onDoubleClick={onOpen}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onOpen(); } }}
    >
      {words ? (
        <>
          {/* Where the picture would be: what it is and its name. A thing named for its kind says its format there. */}
          <span className={css.thingCover} data-drive-cover="">
            <span className={css.thingCoverKind}>
              <DriveKindMark kind={c.kind} plate={false} size={14} className={css.thingCoverMark} />
              <span>{named ? DRIVE_KIND_WORDS[c.kind].one : what}</span>
            </span>
            <span className={css.thingCoverName}>{c.name}</span>
          </span>
          <span className={css.thingWords}>
            <span className={css.thingMeta}>{day}</span>
            {place !== null && <span className={css.thingPlace}>{DRIVE_WORDS.inPlace(place)}</span>}
            {foot}
          </span>
        </>
      ) : (
        <>
          {pictures ? <Thumb drive={drive} filing={c} className={css.thingThumb} />
            : <DriveKindMark kind={c.kind} size={34} className={css.thingMark} />}
          <span className={css.thingWords}>
            <span className={css.thingName}>
              {pictures && <DriveKindMark kind={c.kind} plate={false} size={14} className={css.thingNameMark} />}
              <span>{c.name}</span>
            </span>
            <span className={css.thingMeta}>{meta}</span>
            {place !== null && <span className={css.thingPlace}>{DRIVE_WORDS.inPlace(place)}</span>}
            {foot}
          </span>
        </>
      )}
    </button>
  );
}

/** SAVED BY YOU (the files design, section 1: "his own saves, unchanged"): what he kept with Save to folder in any of the
 *  project's lanes (lib/laneSaved), newest kept first, folded to its count until he opens it. A saved thing that is also a
 *  filed thing opens as the folder opens it (its reader, over the folder); any other opens exactly as it opened, by the
 *  lane folder's own act (components/laneFiles `openKept`), the folder stepping away first. */
function SavedShelf({ drive, pictures, project, now, zone, laneName, from, onOpenFiled }: {
  drive: ProjectDrive; pictures: boolean; project: Project | null; now: number; zone: string; laneName: (lane: string) => string;
  /** The lane he opened the folder from, by its address: its saves stand first, unfolded (the browser and files audit of
   *  16 Nov 2026, fix 8: "opens the project folder on that lane's part of Saved by you"). */
  from: string | null;
  onOpenFiled: (item: DriveItem) => void;
}): JSX.Element | null {
  useNoPictureStamp();
  const kept = useStore((s) => s.laneKept);
  const saved = useMemo(() => {
    if (project === null) return [];
    const host = hostKey(project);
    const out: Array<{ entry: KeptEntry; lane: string; seat: string }> = [];
    for (const a of project.agents) {
      for (const entry of keptOf(kept, { host, lane: a.workspace })) out.push({ entry, lane: a.workspace, seat: a.id });
    }
    return out.sort((x, y) => (Number(y.lane === from) - Number(x.lane === from)) || (y.entry.savedAt - x.entry.savedAt));
  }, [kept, project, from]);
  const [open, setOpen] = useState(() => from !== null && saved.some((s) => s.lane === from));
  /* A SAVED THING THAT IS ALSO A FILED THING wears the filed thing's picture: its file, by its path. */
  const filed = useMemo(() => {
    const byPath = new Map<string, DriveItem>();
    for (const item of driveItems(drive)) {
      const open = item.current.open;
      if (open !== null && open.kind === 'doc') byPath.set(open.path, item);
    }
    return byPath;
  }, [drive]);
  if (project === null) return null;
  const said = open ? DRIVE_WORDS.savedFold : DRIVE_WORDS.savedUnfold;
  return (
    <section className={css.section} aria-label={DRIVE_WORDS.savedByYou} data-drive-saved={saved.length}>
      <button type="button" className={css.savedKey} aria-expanded={open} aria-label={`${said}, ${saved.length}`}
        onClick={() => setOpen(!open)} data-drive-saved-key="">
        <span className={css.eyebrowWord}>{DRIVE_WORDS.savedByYou}</span>
        {saved.length > 0 && <span className={css.savedCount}>{saved.length}</span>}
        <DriveGlyph name="next" size={12} className={`${css.savedFold} ${open ? css.foldOpen : ''}`} />
      </button>
      {open && (saved.length === 0 ? (
        <p className={css.savedNone}>{DRIVE_WORDS.savedNone}</p>
      ) : (
        <div className={css.shelf}>
          {saved.map(({ entry, lane, seat }) => {
            const day = driveDay(entry.savedAt, now, zone);
            const ref = entry.ref;
            const match = ref.kind === 'doc' ? filed.get(ref.location.path) : undefined;
            const kind = (DRIVE_KINDS as readonly string[]).includes(entry.kind) ? entry.kind as DriveKind : null;
            /* A saved thing with no picture to show stands as a tile of words, as a filed one does. */
            const words = pictures && (match === undefined || match.current.thumb === undefined || hasNoPicture(drive, match.current.thumb));
            const open = (): void => {
              if (match !== undefined && match.current.open !== null) { onOpenFiled(match); return; }
              closeProjectDrive();
              openKept(entry, seat);
            };
            if (words) {
              return (
                <button key={entry.id} type="button" className={`${css.thing} ${css.thingText}`} data-drive-nav=""
                  data-drive-saved-thing={entry.id} data-drive-words="" aria-label={`${entry.title}. ${DRIVE_WORDS.savedOn(day)}. ${laneName(lane)}`}
                  onClick={open}>
                  <span className={css.thingCover} data-drive-cover="">
                    <span className={css.thingCoverKind}>
                      <KeptKindMark kind={entry.kind} size={14} className={css.thingCoverMark} />
                      <span>{kind !== null ? DRIVE_KIND_WORDS[kind].one : DRIVE_KIND_WORDS.file.one}</span>
                    </span>
                    <span className={css.thingCoverName}>{entry.title}</span>
                  </span>
                  <span className={css.thingWords}>
                    <span className={css.thingMeta}>{DRIVE_WORDS.savedOn(day)}</span>
                    <span className={css.thingFoot}><span>{laneName(lane)}</span></span>
                  </span>
                </button>
              );
            }
            return (
              <button key={entry.id} type="button" className={`${css.thing} ${pictures ? css.thingPictured : ''}`} data-drive-nav=""
                data-drive-saved-thing={entry.id} aria-label={`${entry.title}. ${DRIVE_WORDS.savedOn(day)}. ${laneName(lane)}`}
                onClick={open}>
                {!pictures ? <KeptKindMark kind={entry.kind} size={34} className={css.thingMark} />
                  : <Thumb drive={drive} filing={match!.current} className={css.thingThumb} />}
                <span className={css.thingWords}>
                  <span className={css.thingName}>
                    {pictures && (DRIVE_KINDS as readonly string[]).includes(entry.kind) && (
                      <DriveKindMark kind={entry.kind as DriveKind} plate={false} size={14} className={css.thingNameMark} />
                    )}
                    <span>{entry.title}</span>
                  </span>
                  <span className={css.thingMeta}>{DRIVE_WORDS.savedOn(day)}</span>
                  <span className={css.thingFoot}><span>{laneName(lane)}</span></span>
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </section>
  );
}

/** THE LIST: one row per thing, its current version only. A thing with earlier versions says how many, and that press
 *  opens its details with them unfolded: older versions never stand in a list. */
function FileList({ drive, items, now, zone, laneName, flat, view, from, onPick, onOpen }: {
  drive: ProjectDrive; items: DriveItem[]; now: number; zone: string; laneName: (lane: string) => string; flat: boolean;
  view: DriveView; from: string | null;
  onPick: (item: DriveItem | null, versions?: boolean) => void; onOpen: (item: DriveItem) => void;
}): JSX.Element {
  return (
    <div className={css.list} role="table" aria-label={DRIVE_WORDS.files} data-drive-list="">
      <div className={`${css.listRow} ${css.listHead}`} role="row">
        <span role="columnheader">{DRIVE_WORDS.columns.name}</span>
        <span role="columnheader">{DRIVE_WORDS.columns.kind}</span>
        <span role="columnheader">{DRIVE_WORDS.columns.date}</span>
        <span role="columnheader">{DRIVE_WORDS.columns.lane}</span>
      </div>
      {items.map((item) => {
        const c = item.current;
        const picked = item.id === view.pick;
        return (
          <div key={item.id} className={css.listGroup} data-drive-row={item.id}>
            <div
              className={`${css.listRow} ${css.listItem} ${picked ? css.listPicked : ''}`}
              role="row"
              tabIndex={0}
              data-drive-nav=""
              aria-selected={picked}
              onClick={() => onPick(item, false)}
              onDoubleClick={() => onOpen(item)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onOpen(item); } }}
            >
              <span className={css.listName} role="cell">
                <DriveKindMark kind={c.kind} size={26} />
                <span className={css.listWords}>
                  <span className={css.listTitle}>{c.name}</span>
                  {flat && placeWords(drive, c.folder, from) !== null && (
                    <span className={css.listPlace}>{DRIVE_WORDS.inPlace(placeWords(drive, c.folder, from)!)}</span>
                  )}
                  {item.earlier.length > 0 && (
                    <button type="button" className={css.listEarlier}
                      onClick={(event: ReactMouseEvent) => { event.stopPropagation(); onPick(item, true); }}>
                      {DRIVE_WORDS.earlierShort(item.earlier.length)}
                    </button>
                  )}
                </span>
              </span>
              <span role="cell" className={css.listCell}>{kindWordOf(c)}</span>
              <span role="cell" className={css.listCell}>{driveDay(shownAt(c), now, zone)}</span>
              <span role="cell" className={css.listCell}>{laneName(c.lane)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ the details */

function DetailsPane({ drive, item, view, now, zone, laneName, onOpen, onPrototype, onDownload, saved, onGo, onClose }: {
  drive: ProjectDrive; item: DriveItem; view: DriveView; now: number; zone: string; laneName: (lane: string) => string;
  onOpen: () => void; onPrototype: () => void; onDownload: (path: string, label: string) => Promise<void>;
  saved: { path: string; line: string; ok: boolean } | null; onGo: (folder: string | null) => void; onClose: () => void;
}): JSX.Element {
  const tip = useTip();
  useNoPictureStamp();
  const c = item.current;
  const formats = downloadFormats(c);
  const where = opensIn(c);
  const size = driveSize(c.bytes);
  const trail = folderTrail(drive, c.folder);
  const [formatsOpen, setFormatsOpen] = useState(false);
  useEffect(() => { setFormatsOpen(false); }, [item.id]);
  const savedHere = saved !== null && (formats.some((f) => f.path === saved.path) || item.earlier.some((v) => v.formats?.some((f) => f.path === saved.path)));
  const earlier = item.earlier.length;
  return (
    <aside className={css.pane} aria-label={c.name} data-drive-details={item.id}>
      <div className={css.paneHead}>
        <span className={css.eyebrow}>{kindWordOf(c)}</span>
        <button type="button" className={css.paneClose} onClick={onClose} aria-label={DRIVE_WORDS.detailsClose} data-tip={tip(DRIVE_WORDS.detailsClose)}>
          <SetGlyph name="ctl-close" size={12} />
        </button>
      </div>
      <div className={css.paneScroll}>
        {drive.thumb !== undefined && c.thumb !== undefined && !hasNoPicture(drive, c.thumb) ? (
          <Thumb drive={drive} filing={c} className={css.paneThumb} />
        ) : (
          <DriveKindMark kind={c.kind} size={44} className={css.paneMark} />
        )}
        <h3 className={css.paneName}>{c.name}</h3>
        {c.said !== undefined && c.said !== c.name && <p className={css.paneSaid}>{c.said}</p>}
        {((where !== null && where !== 'download') || formats.length > 0 || opensAsPrototype(c)) && <div className={css.paneActs}>
          {where !== null && where !== 'download' && (
            <button type="button" className={`${css.act} ${css.actMain}`} onClick={onOpen} data-drive-act="open">
              {where === 'browser' ? DRIVE_WORDS.openLink : DRIVE_WORDS.open}
              <DriveGlyph name="open" size={13} />
            </button>
          )}
          {formats.length > 0 && (
            <button type="button" className={css.act} onClick={() => { void onDownload(formats[0]!.path, formats[0]!.label); }} data-drive-act="download"
              data-tip={tip(DRIVE_WORDS.downloadAs(formats[0]!.label))}>
              {DRIVE_WORDS.download}
              <DriveGlyph name="download" size={13} />
            </button>
          )}
          {opensAsPrototype(c) && (
            <button type="button" className={`${css.act} ${css.actWide}`} onClick={onPrototype} data-drive-act="prototype"
              data-tip={tip(DRIVE_WORDS.openPrototypeSay)}>
              <DriveKindMark kind="prototype" plate={false} size={14} />
              {DRIVE_WORDS.openPrototype}
            </button>
          )}
        </div>}
        {savedHere && <p className={`${css.savedLine} ${saved!.ok ? '' : css.savedMiss}`} role="status">{saved!.line}</p>}
        {formats.length > 1 && (
          <div className={css.paneBlock}>
            <button type="button" className={css.paneFold} aria-expanded={formatsOpen} onClick={() => setFormatsOpen(!formatsOpen)} data-drive-formats={formats.length}>
              <DriveGlyph name="next" size={12} className={formatsOpen ? css.foldOpen : undefined} />
              {`${DRIVE_WORDS.formats}, ${formats.length}`}
            </button>
            {formatsOpen && (
              <ul className={css.formats}>
                {formats.map((f) => (
                  <li key={f.path}>
                    <button type="button" className={css.format} onClick={() => { void onDownload(f.path, f.label); }}>
                      <span>{f.label}</span>
                      <DriveGlyph name="download" size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <dl className={css.facts}>
          <dt>{DRIVE_WORDS.details.date}</dt>
          <dd>{driveDay(shownAt(c), now, zone)}</dd>
          <dt>{DRIVE_WORDS.details.filed}</dt>
          <dd>{DRIVE_WORDS.filedBy(driveMoment(c.at, now, zone), laneName(c.lane))}</dd>
          <dt>{DRIVE_WORDS.details.where}</dt>
          <dd>
            <span className={css.wherePath}>
              <button type="button" className={css.whereStep} onClick={() => onGo(null)}>{drive.name}</button>
              {trail.map((f) => (
                <span key={f.id} className={css.whereLink}>
                  <DriveGlyph name="next" size={10} className={css.crumbSep} />
                  <button type="button" className={css.whereStep} onClick={() => onGo(f.id)}>{f.name}</button>
                </span>
              ))}
            </span>
          </dd>
          {size !== null && (
            <>
              <dt>{DRIVE_WORDS.details.size}</dt>
              <dd>{size}</dd>
            </>
          )}
        </dl>
        {c.simuxOnly === true && <p className={css.paneNote}>{DRIVE_WORDS.simuxOnly}</p>}
        {/* EARLIER VERSIONS, CLOSED UNTIL ASKED (the files design, section 3): each its moment (the day and the time, in
            the reader's own zone, so three versions on one day read apart), who filed it and one line of what changed,
            newest first. The thing itself is its current version, above. */}
        {earlier > 0 && (
          <div className={css.paneBlock} data-drive-versions={earlier}>
            <button type="button" className={css.paneFold} aria-expanded={view.versions}
              aria-label={`${view.versions ? DRIVE_WORDS.earlierHide : DRIVE_WORDS.earlierShow}, ${earlier}`}
              onClick={() => setDriveView({ versions: !view.versions })} data-drive-earlier-key="">
              <DriveGlyph name="next" size={12} className={view.versions ? css.foldOpen : undefined} />
              <span>{DRIVE_WORDS.earlierVersions}</span>
              <span className={css.count}>{earlier}</span>
            </button>
            {view.versions && (
              <ol className={css.versions}>
                {item.earlier.map((v, i) => (
                  <li key={`${v.at}-${i}`} className={css.version} data-drive-version="earlier">
                    <span className={css.versionDot} aria-hidden="true" />
                    <span className={css.versionWords}>
                      <span className={css.versionHead}>{`${driveMoment(v.at, now, zone)} · ${laneName(v.lane)}`}</span>
                      {v.said !== undefined && <span className={css.versionSaid}>{v.said}</span>}
                    </span>
                    {v.formats !== undefined && v.formats.length > 0 && (
                      <button type="button" className={css.versionDownload} aria-label={`${DRIVE_WORDS.download}, ${driveMoment(v.at, now, zone)}`}
                        data-tip={tip(DRIVE_WORDS.download)} onClick={() => { const f = v.formats![0]!; void onDownload(f.path, f.label); }}>
                        <DriveGlyph name="download" size={14} />
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------------------------------------ how it is kept */

function RulesPane({ drive, onClose }: { drive: ProjectDrive; onClose: () => void }): JSX.Element {
  const tip = useTip();
  /* A project nobody has filed into a tree yet draws no kind's tree: the folders it has, said plainly. */
  const tree = drive.kind === null
    ? childFolders(drive, null).filter((f) => f.sealed !== true).map((f) => ({ name: f.name, holds: f.about ?? '' }))
    : CANONICAL_TREES[drive.kind];
  const apart = childFolders(drive, null).filter((f) => f.sealed === true);
  return (
    <aside className={css.pane} aria-label={DRIVE_WORDS.rulesTitle} data-drive-rules="">
      <div className={css.paneHead}>
        <span className={css.eyebrow}>{DRIVE_WORDS.rulesTitle}</span>
        <button type="button" className={css.paneClose} onClick={onClose} aria-label={DRIVE_WORDS.rulesClose} data-tip={tip(DRIVE_WORDS.rulesClose)}>
          <SetGlyph name="ctl-close" size={12} />
        </button>
      </div>
      <div className={css.paneScroll}>
        <p className={css.rulesLead}>
          {drive.kind === null ? DRIVE_WORDS.rulesNoKind(drive.name) : DRIVE_WORDS.rulesKind(drive.name, PROJECT_KIND_WORDS[drive.kind])}
        </p>
        <h4 className={css.eyebrow}>{DRIVE_WORDS.rulesTree}</h4>
        <ol className={css.canon}>
          {tree.map((f) => (
            <li key={f.name} className={css.canonRow}>
              <DriveKindMark kind="folder" plate={false} size={14} className={css.canonMark} />
              <span className={css.canonWords}>
                <span className={css.canonName}>{f.name}</span>
                <span className={css.canonHolds}>{f.holds}</span>
              </span>
            </li>
          ))}
          {apart.map((f) => (
            <li key={f.id} className={css.canonRow}>
              <DriveKindMark kind="sealed" plate={false} size={14} className={css.canonMark} />
              <span className={css.canonWords}>
                <span className={css.canonName}>{f.name}</span>
                <span className={css.canonHolds}>{DRIVE_WORDS.rulesApart}</span>
              </span>
            </li>
          ))}
        </ol>
        <h4 className={css.eyebrow}>{DRIVE_WORDS.rulesHead}</h4>
        <ul className={css.rules}>
          {DRIVE_RULES.map((rule) => <li key={rule}>{rule}</li>)}
        </ul>
      </div>
    </aside>
  );
}
