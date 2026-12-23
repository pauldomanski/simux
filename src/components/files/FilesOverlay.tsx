import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type Ref } from 'react';
import { useStore } from '../../store/useStore';
import { SEARCH_LIMIT, machinePhrase, searchHosts, searchMediaName, searchMediaTarget, type SearchMedia, type SearchRow } from '../../lib/answersSearch';
import { SEARCH_CATEGORIES, refreshSearchIndex, searchIndex, searchIndexState, searchIndexVersion, subscribeSearchIndex, type SearchCategory } from '../../lib/searchIndex';
import { hostLabel } from '../../lib/lanes';
import { downloadDeliveryTarget, openDeliveryOnThisMac } from '../../lib/deliveryDownload';
import { downloadMediaToDownloads } from '../../lib/mediaReveal';
import { openExternal } from '../../lib/reveal';
import { mediaCaptions, mediaCountWords, mediaExtension, mediaHasPreview, mediaKind, searchWhen } from '../../lib/searchMedia';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useModalFocus } from '../../lib/modalFocus';
import { useTip } from '../../lib/tips';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import { FileThumbnail } from './FileThumbnail';
import ov from '../dialogs/overlay.module.css';
import palette from '../palette/CommandPalette.module.css';
import { useLaneNames } from '../../lib/laneNames';
import css from './FilesOverlay.module.css';




export function SearchOverlay(): JSX.Element | null {
  const open = useStore(s => s.files);
  return open ? <SearchDialog /> : null;
}

type Preview = { row: string; index: number };

function rowKey(row: SearchRow): string {
  return `${row.host}/${row.lane}/${row.file}`;
}

function tileKey(row: string, index: number): string {
  return `${row}#${index}`;
}

function SearchDialog(): JSX.Element {
  /* THE HOSTS AS ONE STRING, so the selector compares by value: the store
   * hands out new project objects on every refresh (every few seconds on the
   * hub), and a dialog keyed on them re-searched, blanked its results, jumped
   * to the top and closed the preview while he was pressing a tile. */
  const hosts = useStore(s => searchHosts(s.projects).join('\n'));
  const tip = useTip();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<SearchCategory>('all');
  const [lanes, setLanes] = useState<ReadonlySet<string>>(() => new Set());
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const returnTo = useRef<string | null>(null);
  const panel = useModalFocus(true);
  const close = () => useStore.getState().setFiles(false);
  const backdrop = useBackdropDismiss(close);

  useEffect(() => { input.current?.focus(); }, []);
  /* Opening Search reads each machine's changes into the index (a small read;
   * the whole archive was read after launch), so a reply filed a moment ago is
   * found too. The results on screen never wait on it. */
  useEffect(() => { void refreshSearchIndex(hosts.split('\n')); }, [hosts]);
  const version = useSyncExternalStore(subscribeSearchIndex, searchIndexVersion);
  const results = useMemo(
    () => searchIndex().query({ text: query, category, lanes, limit: SEARCH_LIMIT }),
    [version, query, category, lanes],
  );
  const machines = useMemo(() => hosts.split('\n').map(host => ({ host, state: searchIndexState(host) })), [hosts, version]);
  const loading = machines.some(machine => machine.state === 'reading');
  const failures = machines.filter(machine => machine.state === 'failed').map(machine =>
    `Messages on ${machinePhrase(machine.host, host => hostLabel(host, useStore.getState().projects))} cannot be searched right now.`);
  const namer = useLaneNames();
  const laneChoices = useMemo(() => searchIndex().lanes()
    .map(lane => ({ key: lane.key, name: namer.words(lane.lane, lane.lane, lane.host) }))
    .sort((a, b) => a.name.localeCompare(b.name)), [version, namer]);
  const laneWords = lanes.size === 0 ? 'All lanes'
    : lanes.size === 1 ? (laneChoices.find(lane => lanes.has(lane.key))?.name ?? '1 lane') : `${lanes.size} lanes`;
  const toggleLane = (key: string) => {
    setPreview(null);
    setLanes(now => {
      const next = new Set(now);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const showing = preview ? results.rows.find(row => rowKey(row) === preview.row) : undefined;
  const opened = preview !== null && showing !== undefined;
  /* The preview takes the keyboard when it opens, so the arrows and Esc reach
   * it from the press that opened it; closing it hands the keyboard back to
   * the tile he last looked at, which is where his eye already is. */
  useEffect(() => {
    if (opened) { sheet.current?.focus(); return; }
    const back = returnTo.current;
    returnTo.current = null;
    if (!back) return;
    if (list.current) list.current.scrollTop = scrolled.current;
    tiles.current.get(back)?.focus();
  }, [opened]);

  const openMessage = (row: SearchRow) => {
    const result = useStore.getState().openAnswer(row.lane, row.file, row.host);
    if (result.ok) close();
    /* THE REAL REASON, in one sentence, never the bare refusal. */
    else setNotice(`This message could not be opened, because ${result.detail}.`);
  };
  const download = async (media: SearchMedia, host: string) => {
    setNotice('');
    try {
      const target = searchMediaTarget(media, host);
      if (target) await downloadDeliveryTarget(target);
      else if (/^https?:\/\//i.test(media.path)) await downloadMediaToDownloads(searchMediaName(media), media.path);
      else throw new Error();
    } catch {
      setNotice('This file could not be downloaded.');
    }
  };
  const openFile = async (media: SearchMedia, host: string) => {
    setNotice('');
    try {
      const target = searchMediaTarget(media, host);
      if (target) await openDeliveryOnThisMac(target);
      else if (/^https?:\/\//i.test(media.path)) await openExternal(media.path);
      else throw new Error();
    } catch {
      setNotice('This file could not be opened.');
    }
  };
  const back = () => {
    if (preview) returnTo.current = tileKey(preview.row, preview.index);
    setPreview(null);
  };
  /* ESC IS ONE LAYER PER PRESS (lib/escapeLayer): while the preview is open
   * it is the top layer, so the press goes back to the grid, and the app's
   * own capture phase listener, which would close the whole dialog, stands
   * aside for it. */
  const backNow = useRef(back);
  backNow.current = back;
  useEffect(() => opened ? armEscapeLayer(() => backNow.current()) : undefined, [opened]);
  /* The lane list is a layer too: Esc folds it and leaves Search open. */
  useEffect(() => picking && !opened ? armEscapeLayer(() => setPicking(false)) : undefined, [picking, opened]);
  const step = (by: number) => {
    if (!preview || !showing) return;
    const next = Math.min(showing.media.length - 1, Math.max(0, preview.index + by));
    if (next !== preview.index) setPreview({ row: preview.row, index: next });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (opened) back(); else if (picking) setPicking(false); else close();
      return;
    }
    if (!opened || event.target instanceof HTMLInputElement) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };

  return <div className={ov.overlay} role="presentation" {...backdrop}>
    <section ref={panel} className={`${ov.panel} ${ov.clip} ${palette.panel}`} role="dialog"
      aria-modal="true" aria-label="Search" onKeyDown={onKeyDown}>
      <div className={palette.inputRow}>
        <span className={`mono ${palette.prompt}`} aria-hidden="true">›</span>
        <input ref={input} className={palette.input} aria-label="Search inboxes and archive"
          placeholder="Search inboxes and archive" value={query}
          onChange={event => { setPreview(null); setQuery(event.target.value); }} />
        <button type="button" className={palette.esc} aria-label="Close Search" onClick={close}>ESC</button>
      </div>
      <div className={css.filters} data-search-filters="">
        <div className={css.kinds} role="group" aria-label="Kind of message">
          {SEARCH_CATEGORIES.map(kind => <button type="button" key={kind.key} data-search-category={kind.key}
            className={`${ov.chip} ${category === kind.key ? ov.chipOn : ''}`} aria-pressed={category === kind.key}
            onClick={() => { setPreview(null); setCategory(kind.key); }}>{kind.label}</button>)}
        </div>
        <button type="button" className={`${ov.chip} ${lanes.size > 0 ? ov.chipOn : ''} ${css.laneButton}`}
          aria-expanded={picking} data-search-lanes="" data-tip={tip('Show messages from the agents you pick')}
          onClick={() => setPicking(value => !value)}>{laneWords} <span aria-hidden="true">▾</span></button>
      </div>
      {picking && !opened && <div className={css.lanePicker} role="group" aria-label="Lanes" data-search-lane-picker="">
        <button type="button" className={css.quiet} disabled={lanes.size === 0}
          onClick={() => { setPreview(null); setLanes(new Set()); }}>Every agent</button>
        <div className={css.laneList}>
          {laneChoices.map(lane => <label key={lane.key} className={css.laneOption} data-search-lane={lane.key}>
            <input type="checkbox" checked={lanes.has(lane.key)} onChange={() => toggleLane(lane.key)} />
            <span className={css.laneName}>{lane.name}</span>
          </label>)}
        </div>
      </div>}
      {opened && <PreviewSheet key={preview.row} sheetRef={sheet} row={showing} index={preview.index}
        onBack={back} onStep={step}
        onOpen={media => { void openFile(media, showing.host); }}
        onDownload={media => { void download(media, showing.host); }} />}
      {/* THE RESULTS STAY MOUNTED UNDER THE PREVIEW, only hidden, so going back
          finds the grid where he left it: the same scroll, the same drawn
          thumbnails, no second round of loading. */}
      <div ref={list} className={`${palette.results} ${css.results}`} aria-busy={loading} hidden={opened} data-search-results="">
        {loading && results.rows.length === 0 && failures.length === 0
          && <p className={palette.empty}>Reading your messages for Search. The first time takes a few seconds.</p>}
        {!loading && results.rows.length === 0 && failures.length === 0
          && <p className={palette.empty} data-search-empty="">{query.trim() !== ''
            ? 'No messages match your search.'
            : category === 'all' && lanes.size === 0 ? 'No messages yet.' : 'No messages match these filters.'}</p>}
        {failures.map(failure => <p key={failure} className={palette.empty} role="status">{failure}</p>)}
        {results.capped && <p className={palette.empty} role="status" data-search-capped="">
          Showing the first {SEARCH_LIMIT} matches. Add a word to narrow them.</p>}
        {results.rows.map(row => <ResultRow key={rowKey(row)} row={row}
          onMessage={() => openMessage(row)}
          onTile={index => {
            scrolled.current = list.current?.scrollTop ?? 0;
            setPreview({ row: rowKey(row), index });
          }}
          register={(index, node) => {
            const key = tileKey(rowKey(row), index);
            if (node) tiles.current.set(key, node); else tiles.current.delete(key);
          }} />)}
      </div>
      {notice && <p className={palette.empty} role="status">{notice}</p>}
    </section>
  </div>;
}

function useCaptions(row: SearchRow): string[] {
  return useMemo(() => mediaCaptions(row.media.map(searchMediaName)), [row]);
}

function ResultRow({ row, onMessage, onTile, register }: {
  row: SearchRow;
  onMessage: () => void;
  onTile: (index: number) => void;
  register: (index: number, node: HTMLButtonElement | null) => void;
}): JSX.Element {
  const tip = useTip();
  const captions = useCaptions(row);
  const count = mediaCountWords(row.media.map(media => media.path));
  const namer = useLaneNames();
  const when = searchWhen(row.asked, row.timestamp, Date.now());
  return <article className={css.result} data-search-row="">
    <button type="button" className={css.message} onClick={onMessage} data-tip={tip('Open this message')}>
      <span className={css.title}>{row.question}</span>
      <span className={css.meta}>{[namer.words(row.lane, row.lane, row.host), when, count].filter(Boolean).join(' · ')}</span>
    </button>
    {row.media.length > 0 && <div className={css.sheet} role="list" aria-label={count}>
      {row.media.map((media, index) => {
        const name = searchMediaName(media);
        return <div role="listitem" className={css.cell} key={`${media.host}/${media.path}/${index}`}>
          <button type="button" className={css.tile} data-search-tile=""
            ref={node => register(index, node)} aria-label={`Preview ${name}`} data-tip={tip(name)}
            onClick={() => onTile(index)}>
            <span className={css.frame}><MediaFace media={media} host={row.host} name={name} retry={false} /></span>
            <span className={css.caption} data-search-caption="">{captions[index]}</span>
          </button>
        </div>;
      })}
    </div>}
  </article>;
}

/** What a tile or the preview draws for one file: its thumbnail when the core
 *  can make one, a web picture as itself, and otherwise the file's kind. */
function MediaFace({ media, host, name, retry }: {
  media: SearchMedia; host: string; name: string; retry: boolean;
}): JSX.Element {
  const target = searchMediaTarget(media, host);
  const kind = mediaKind(media.path);
  const extension = mediaExtension(searchMediaName(media));
  const face = target && mediaHasPreview(media.path)
    ? <FileThumbnail location={target} label={name} mark={extension} retry={retry} />
    : !target && kind === 'picture' && /^https?:\/\//i.test(media.path)
      ? <WebPicture src={media.path} name={name} extension={extension} />
      : <FileFace extension={extension} />;
  return <>
    {face}
    {kind === 'video' && <span className={css.badge}>VIDEO</span>}
  </>;
}

function FileFace({ extension }: { extension: string }): JSX.Element {
  return <span className={css.fileFace} data-search-file=""><span className={css.extension}>{extension}</span></span>;
}

/** A picture on the web, drawn as itself. One that does not load falls back to
 *  the file's kind, the face every other unpreviewable file wears; it used to
 *  hide itself and leave an empty frame (polish item 6, 2026-09-25). */
function WebPicture({ src, name, extension }: { src: string; name: string; extension: string }): JSX.Element {
  const [failed, setFailed] = useState(false);
  if (failed) return <FileFace extension={extension} />;
  return <img className={css.image} src={src} alt={name} loading="lazy"
    referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

type PreviewProps = {
  row: SearchRow;
  index: number;
  onBack: () => void;
  onStep: (by: number) => void;
  onOpen: (media: SearchMedia) => void;
  onDownload: (media: SearchMedia) => void;
  sheetRef: Ref<HTMLDivElement>;
};

function PreviewSheet({ row, index, onBack, onStep, onOpen, onDownload, sheetRef }: PreviewProps): JSX.Element {
  const tip = useTip();
  const captions = useCaptions(row);
  const media = row.media[index]!;
  const name = searchMediaName(media);
  const total = row.media.length;
  return <div ref={sheetRef} className={css.preview} tabIndex={-1} role="group" data-search-preview=""
    aria-label={`${captions[index]}, ${index + 1} of ${total}`}>
    <div className={css.previewBar}>
      <button type="button" className={css.quiet} aria-label="Back to results"
        data-tip={tip('Back to the results (Esc)')} onClick={onBack}>‹ Back</button>
      <span className={css.previewTitle}>{captions[index]}</span>
      {total > 1 && <span className={css.counter} data-search-counter="">{index + 1} of {total}</span>}
      <button type="button" className={css.quiet} aria-label={`Open ${name}`}
        data-tip={tip('Open it in the app your Mac uses for this kind of file')} onClick={() => onOpen(media)}>Open</button>
      <button type="button" className={css.quiet} aria-label={`Download ${name}`}
        data-tip={tip('Save it to your Downloads folder')} onClick={() => onDownload(media)}>Download</button>
    </div>
    <div className={css.stage}>
      <button type="button" className={css.step} aria-label="Previous file" disabled={index === 0}
        hidden={total < 2} onClick={() => onStep(-1)}>‹</button>
      <span className={css.stageFrame} key={`${media.host}/${media.path}/${index}`}>
        <MediaFace media={media} host={row.host} name={name} retry />
      </span>
      <button type="button" className={css.step} aria-label="Next file" disabled={index === total - 1}
        hidden={total < 2} onClick={() => onStep(1)}>›</button>
    </div>
    <p className={css.fullName} data-search-name="">{name}</p>
  </div>;
}
