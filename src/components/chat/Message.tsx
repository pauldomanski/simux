


import { createContext, useContext, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { LinkModifiers } from '../../lib/chatWorkspace';
import { copyVisibleSelectionOrText } from '../../lib/clipboard';
import { fileCardKind, fileCardName, fileCardTag } from '../../lib/fileCard';
import { chatPathName, isMacChatImage, isPastedScreenshot } from '../../lib/chatPaths';
import { displayImageSrc } from '../../lib/images';
import MarkdownBody, { type PathDoors } from './Markdown';
import TurnFlow from './TurnFlow';
import { isFlowBlock } from '../../lib/turnFlow';
import { PacedText, StreamCaret } from './typing';
import type {
  ChatArtifact, ChatContentBlock, ChatMessage, ChatReference, ChatWorkspaceNote,
  ThreadHandover,
} from '../../types/chat';
import dp from '../terminal/DocPane.module.css';
import TaskCard from './TaskCard';
import css from './ProjectChat.module.css';
import { useTip } from '../../lib/tips';
import { localFilePath } from '../../lib/htmlPage';

/* A LOCAL FILE IS CALLED BY ITS FILE NAME, not by the word `page`.
 *
 * The routing learned this on 2026-08-26: a `page` block naming
 * `file:///Users/operator/day32.html` is one of his own documents and opens as the
 * document. The CHIP still read `page` over it, with the `file:` url
 * underneath, so the thread called the same thing by a word the split had
 * stopped using. It wears the file's own kind tag and the file's own name now,
 * which is the rule `viewerTabForPath` keeps for the html tab: a label
 * somebody chose describes a page, and the file name is what it is called.
 *
 * A REAL WEB PAGE IS UNCHANGED and still says page, with its own title.
 */
function pageChipKind(url: string): string {
  const file = localFilePath(url);
  return file ? fileCardTag(file) : 'page';
}

function pageChipName(url: string, title: string): string {
  const file = localFilePath(url);
  return file ? fileCardName(file) : title;
}

/** What a block can ask of the surface around it. */
export interface BlockActions {
  /** Re-run the turn this error ended. Wired only where a retry could help. */
  onRetry?: () => void;
  /** The door a refused credential points at. */
  onOpenSettings: () => void;
  /** Open the account door when no automatic seat move is lawful. */
  onMoveSeat?: () => void;
  /** The door a workspace fault points at: this project's own edit panel, on
   *  its path field. Absent where no such panel can be raised, and the bubble
   *  then draws its facts without a way out rather than a dead button. */
  onFixProjectPath?: () => void;
  /** Open a delivered object as a pane beside the chat (section 5.5 SPLIT).
   *  The FIRST ARGUMENT IS THE FILE the object names: a delivered block draws
   *  this door only when it has a path, and the surface needs that path to put
   *  an opener, a reload and the browser door on the reading. */
  onSplit: (path: string, body: string, language?: string) => void;
  /** Open a delivered object's FILE, read live off the control workspace
   *  through the context engine's transport (PR E, the D round's named
   *  IOU). A refusal opens the pane with the refusal named. */
  onOpenFile: (path: string) => void;
  /** Route a page into the project browser viewer, or outside when the
   * pressing gesture carries a modifier. */
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** Open the durable record when this settled message has one. Legacy
   * messages have no record and keep the block's existing fallback. */
  onOpenArtifact?: (artifact: ChatArtifact) => void;
  

  onArtifactMenu?: (event: ReactMouseEvent, artifact: ChatArtifact) => void;
  

  onPathMenu?: (event: ReactMouseEvent, path: string) => void;
  

  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
}

/** Present only inside the detached workspace. The attached thread keeps its
 * shipped card exactly as it was, while a card in the standalone window can
 * project its durable artifact record under its source row in THREADS. */
export interface ArtifactPinContextValue {
  pinned: ReadonlySet<string>;
  onToggle: (artifact: ChatArtifact, pinned: boolean) => void;
}

export const ArtifactPinContext = createContext<ArtifactPinContextValue | null>(null);

/** Does this error name a fault a different door fixes, rather than a retry? */
export function credentialFault(detail: string): boolean {
  return /^HTTP 40[13]\b/.test(detail) || /credential|keychain/i.test(detail);
}

/** A provider limit that needs a different account, not another retry. */
export function seatLimitFault(detail: string): boolean {
  return /no seat with headroom|every seat is spent|usage limit|rate limit|limit reached|session limit|weekly limit|out of usage credits|limit\. run \/usage-credits|^HTTP 429/i
    .test(detail);
}



export function WorkspaceCure({ detail, workspace, tone, actions, children }: {
  detail: string;
  workspace: ChatWorkspaceNote;
  tone: 'error' | 'system';
  actions: BlockActions;
  /** The tone's own extra controls, drawn beside the fix door. */
  children?: JSX.Element | false | null;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const facts: [string, string][] = [
    ['Path this project names', workspace.path.trim() || 'none'],
  ];
  /* The expanded path is only worth a row when it says something the spelled
   * one does not. `~/Documents/x` tested as `/home/operator/Documents/x`
   * is exactly the fact that explains a Mac path failing on the server; the
   * same string twice is noise. */
  if (workspace.checked && workspace.checked !== workspace.path) {
    facts.push(['Path checked on the host', workspace.checked]);
  }
  facts.push(['Host', workspace.host.trim() || 'the workspace server']);
  if (workspace.ranIn) facts.push(['This turn ran in', workspace.ranIn]);

  return (
    <div
      className={tone === 'error' ? css.errorBlock : css.workspaceLine}
      data-block-kind={tone === 'error' ? 'error' : 'workspace'}
    >
      <button
        type="button"
        className={tone === 'error' ? css.errorWordsOpen : css.workspaceSummary}
        aria-expanded={open}
        data-workspace-toggle=""
        onClick={() => setOpen(!open)}
      >
        <span data-workspace-detail="">{detail}</span>
        <span className={css.workspaceCaret} aria-hidden="true">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <dl className={css.workspaceFacts} data-workspace-facts="">
          {facts.map(([label, value]) => (
            <div key={label} className={css.workspaceFact}>
              <dt className={css.workspaceFactLabel}>{label}</dt>
              <dd className={css.workspaceFactValue}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {open && (
        <div className={css.errorRow}>
          {actions.onFixProjectPath && (
            <button
              type="button"
              className={tone === 'error' ? css.errorButton : css.workspaceButton}
              data-workspace-fix=""
              onClick={actions.onFixProjectPath}
            >
              FIX THE PROJECT PATH
            </button>
          )}
          {children}
        </div>
      )}
    </div>
  );
}



export function HandoverFold({ detail, record }: {
  detail: string;
  record: ThreadHandover;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const facts: [string, string][] = [
    ['Written by', record.method === 'seat' ? record.by : 'SIMUX itself, from the messages alone'],
    ['When', record.at],
    ['Messages covered', String(record.messages)],
    ['First covered', record.fromMessageId],
    ['Last covered', record.toMessageId],
    ['What they cost on the wire', `about ${record.estimatedTokens} tokens`],
  ];
  if (record.afterHandoverId) facts.push(['Continues the refresh at', record.afterHandoverId]);
  if (record.degraded) facts.push(['Note', 'SIMUX wrote this itself because the model pass could not']);

  return (
    <div className={css.workspaceLine} data-block-kind="handover">
      <button
        type="button"
        className={css.workspaceSummary}
        aria-expanded={open}
        data-handover-toggle=""
        onClick={() => setOpen(!open)}
      >
        <span data-handover-detail="">{detail}</span>
        <span className={css.workspaceCaret} aria-hidden="true">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <>
          <dl className={css.workspaceFacts} data-handover-facts="">
            {facts.map(([label, value]) => (
              <div key={label} className={css.workspaceFact}>
                <dt className={css.workspaceFactLabel}>{label}</dt>
                <dd className={css.workspaceFactValue}>{value}</dd>
              </div>
            ))}
          </dl>
          <pre className={css.handoverBody} data-handover-body="">{record.body}</pre>
        </>
      )}
    </div>
  );
}




/** The donor's size line for a delivered body: one decimal of KB. */
export function sizeText(body: string): string {
  return `${(new TextEncoder().encode(body).length / 1024).toFixed(1)} KB`;
}

/** The card's kind glyph: the file shape with the kind's own tag beside it,
 *  and the kind spelled on the wrapper so a test or a style can read it. An
 *  image wears the picture glyph; everything else wears the document. */
function CardGlyph({ path }: { path: string }): JSX.Element {
  const kind = fileCardKind(path);
  return (
    <span className={css.cardGlyph} data-card-glyph={kind} aria-hidden="true">
      {kind === 'image' ? (
        <svg width="13" height="13" viewBox="0 0 100 100" focusable="false" className={css.artifactGlyph}>
          <rect x="14" y="20" width="72" height="60" rx="7" style={{ fill: 'none', stroke: 'var(--t-mute-2)', strokeWidth: 8 }} />
          <circle cx="36" cy="42" r="7" style={{ fill: 'var(--clay)' }} />
          <path d="M22 74 L48 50 L62 62 L74 52 L82 60" style={{ fill: 'none', stroke: 'var(--t-mute-2)', strokeWidth: 8, strokeLinejoin: 'round' }} />
        </svg>
      ) : (
        <svg width="13" height="13" viewBox="0 0 100 100" focusable="false" className={css.artifactGlyph}>
          <path d="M26 12 H60 L78 32 V88 H26 Z" style={{ fill: 'none', stroke: 'var(--t-mute-2)', strokeWidth: 8, strokeLinejoin: 'round' }} />
          <path d="M58 12 V34 H78" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 8, strokeLinejoin: 'round' }} />
        </svg>
      )}
      <span className={`mono ${css.cardTag}`}>{fileCardTag(path)}</span>
    </span>
  );
}



function FileCard({ path, meta, artifact, actions, open, blockKind }: {
  path: string;
  /** The strip's own line: path or label, size where the bytes are carried,
   *  and the block's facts (`new file`, `not filed`). */
  meta: string;
  artifact?: ChatArtifact;
  actions: BlockActions;
  open: () => void;
  blockKind: 'wrote' | 'delivered';
}): JSX.Element {
  const tip = useTip();
  const pins = useContext(ArtifactPinContext);
  const pinned = artifact !== undefined && pins?.pinned.has(artifact.id) === true;
  return (
    <div
      className={css.objBlock}
      data-block-kind={blockKind}
      data-file-card={fileCardKind(path)}
      {...(blockKind === 'delivered' ? { 'data-delivered-card': '' } : {})}
      data-artifact-chip={artifact?.kind ?? 'file'}
      data-artifact-id={artifact?.id}
      onClick={() => { open(); }}
      onContextMenu={artifact && actions.onArtifactMenu
        ? (event) => actions.onArtifactMenu!(event, artifact)
        : undefined}
    >
      <div className={css.objBar}>
        <span className={css.objBarLabel}>{meta}</span>
        {/* THE CARD SAYS WHAT IT IS EVERYWHERE IT IS A PRESS. The doors differ
          * by surface, so the words do; the affordance does not. */}
        
        {artifact && pins && (
          <button
            type="button"
            className={`${dp.barButton} ${css.stripButton}`}
            data-artifact-pin={artifact.id}
            aria-pressed={pinned}
            aria-label={`${pinned ? 'Unpin' : 'Pin'} ${fileCardName(path)}`}
            onClick={(event) => {
              event.stopPropagation();
              pins.onToggle(artifact, !pinned);
            }}
          >
            {pinned ? 'Pinned' : 'Pin'}
          </button>
        )}
        {/* THE KEYBOARD'S WAY IN, and not a second door. IT DECLARES NO
          * onClick ON PURPOSE: the press bubbles into the card above, which
          * opens the object once and lets the same click carry on to the pane,
          * whose own click means "focus me". That is how this press leaves the
          * THREAD focused and the object resting beside it, measured on the
          * reference in both registers. */}
        <button
          type="button"
          className={`${dp.barButton} ${css.stripButton}`}
          data-block-split=""
        >
          Open
        </button>
      </div>
      <div className={css.artifactBody}>
        <CardGlyph path={path} />
        <span className={css.artifactTitle} data-card-name="" data-tip={tip(path)}>{fileCardName(path)}</span>
      </div>
    </div>
  );
}

/** The references a human turn actually carried. File references include
 *  uploads, so the thread keeps the same visible fact the composer showed
 *  before Send. */
function MessageReference({ reference, actions, shot }: {
  reference: ChatReference;
  actions: BlockActions;
  /** Which pasted screenshot of this message it is, counted from one. */
  shot?: number;
}): JSX.Element {
  

  const [lost, setLost] = useState(false);
  const preview = !lost && reference.kind === 'file' && isMacChatImage(reference.label)
    ? displayImageSrc(reference.label)
    : null;
  const label = reference.kind === 'file' && shot !== undefined
    ? `Screenshot ${shot}`
    : reference.kind === 'file' && reference.label.startsWith('/')
      ? chatPathName(reference.label)
      : reference.label;
  const open = reference.kind === 'file'
    ? () => actions.onOpenFile(reference.id)
    : reference.kind === 'browser-tab'
      ? () => actions.onOpenLink?.(reference.id)
      : null;
  const content = (
    <>
      {preview && (
        <img
          className={css.messageRefImage}
          data-message-image=""
          src={preview}
          alt=""
          onError={() => { setLost(true); }}
        />
      )}
      <span>{label}</span>
    </>
  );
  if (open) return (
    <button
      type="button"
      className={`${css.messageRef}${preview ? ` ${css.messageImageRef}` : ''}`}
      data-message-attachment={reference.kind === 'file' ? '' : undefined}
      data-message-image-lost={lost ? '' : undefined}
      data-artifact-chip={reference.kind}
      onClick={open}
    >
      {content}
    </button>
  );
  return <span className={css.messageRef}>{content}</span>;
}

function MessageReferences({ references, actions }: {
  references?: ChatReference[];
  actions: BlockActions;
}): JSX.Element | null {
  if (!references || references.length === 0) return null;
  /* NUMBERED IN THE ORDER THEY WERE PASTED, which is the order they were
   * carried, so the thread says "Screenshot 1" where the composer did. */
  let shots = 0;
  return (
    <div className={css.messageRefs} data-message-references="">
      {references.map((ref) => {
        const shot = ref.kind === 'file' && isPastedScreenshot(ref.label) ? ++shots : undefined;
        return (
          <MessageReference key={`${ref.kind}:${ref.id}`} reference={ref} actions={actions} shot={shot} />
        );
      })}
    </div>
  );
}

function UserBubble({ message, actions, queued = false, hold = null, onRemove, onEdit }: {
  message: ChatMessage;
  actions: BlockActions;
  queued?: boolean;
  /** Why this row is not going out, when something is holding it. */
  hold?: string | null;
  onRemove?: () => void;
  onEdit?: () => void;
}): JSX.Element {
  const words = message.content
    .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
    .map((b) => b.text)
    .join('\n');
  return (
    <div className={`${css.bubble} ${queued ? css.queuedBubble : ''}`}>
      <div className={css.bubbleWords}>{words}</div>
      <MessageReferences references={message.references} actions={actions} />
      {queued && (
        /* WHAT HE CAN DO TO A MESSAGE THAT HAS NOT GONE YET, said in the two
         * plainest words there are. EDIT takes it back into the box with its
         * files; REMOVE drops it. Both are the queue's own row, at the size
         * and the ink the state line already uses, because a waiting message
         * needs no chrome of its own to be understood. */
        <div className={css.queueMeta}>
          {
}
          <span data-queue-state="">{hold ?? 'Queued'}</span>
          <span className={css.queueActs}>
            <button
              type="button"
              className={css.queueDrop}
              data-queue-edit=""
              aria-label="Edit queued message"
              onClick={onEdit}
            >
              Edit
            </button>
            <button
              type="button"
              className={css.queueDrop}
              data-queue-remove=""
              aria-label="Remove queued message"
              onClick={onRemove}
            >
              Remove
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

/** A local turn waiting behind the one live run. It looks like the human
 *  turn it will become, with its waiting state and removal still explicit. */
export function QueuedMessage({ message, actions, hold = null, onRemove, onEdit }: {
  message: ChatMessage;
  actions: BlockActions;
  /** Why the thread's queue is standing still, when something is holding it. */
  hold?: string | null;
  onRemove: () => void;
  onEdit: () => void;
}): JSX.Element {
  

  if (message.origin === 'task-loop') {
    const words = message.content
      .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
      .map((b) => b.text)
      .join(' ');
    return (
      <div className={`${css.sysLine} ${css.freshTurn}`} data-msg-role="task-loop" data-msg-queued="">
        {words}
      </div>
    );
  }
  return (
    <div className={`${css.turnUser} ${css.freshTurn}`} data-msg-role="user" data-msg-queued="">
      <UserBubble
        message={message}
        actions={actions}
        queued
        hold={hold}
        onRemove={onRemove}
        onEdit={onEdit}
      />
    </div>
  );
}

/** The block sequence of one assistant or user turn. Shared by settled
 *  messages and the one live turn, so the two cannot drift. */
export function Blocks({ owner, projectId, blocks, artifacts, streaming, actions, onStreamFrame }: {
  /** A stable key prefix: the message id, or the live run's own. */
  owner: string;
  /** Whose tasks a task block names. Ids only, resolved by the card at its
   *  own render, the same rule the surface selection keeps. */
  projectId: string;
  blocks: ChatContentBlock[];
  artifacts?: ChatArtifact[];
  /** True only for the in flight turn: the last text paragraph carries the
   *  caret and a trailing thinking block streams open. */
  streaming: boolean;
  actions: BlockActions;
  /** Called after a paced text frame commits, so the thread can keep its
   *  existing near-bottom follow discipline against the visible reveal. */
  onStreamFrame?: () => void;
}): JSX.Element {
  const [copied, setCopied] = useState<number | null>(null);

  const lastIndex = blocks.length - 1;
  const out: JSX.Element[] = [];

  /* WHAT THIS TURN ALREADY DELIVERS SOME OTHER WAY.
   *
   * A seat that writes a file and then names it in its own words has delivered
   * ONE thing. The receipt is already a door onto it, so the path in the
   * sentence stays words: two doors onto one file would be two answers to
   * where it opens, and a reader would have to guess which one the surface
   * meant. `read` is deliberately not here - a file the turn only looked at is
   * not a delivery, and its receipt says `read` rather than offering it. */
  const covered = blocks.flatMap((block) => (
    (block.kind === 'wrote' || (block.kind === 'delivered' && block.path))
      ? [block.path as string]
      : []
  ));
  const paths: PathDoors = {
    open: actions.onOpenFile,
    covered,
    ...(actions.onPathMenu ? { menu: actions.onPathMenu } : {}),
  };

  /* CONSECUTIVE RECEIPTS GATHER, 5px apart inside one group, the way the
   * donor draws its READ run: the turn's own 14px gap stands between a
   * group and its neighbours, never between two receipts. */
  const seenWroteCards = new Set<string>();
  let receiptRun: JSX.Element[] = [];
  const flushReceipts = (): void => {
    if (receiptRun.length === 0) return;
    out.push(
      <div key={`${owner}:receipts:${out.length}`} className={css.receipts} data-receipt-group="">
        {receiptRun}
      </div>,
    );
    receiptRun = [];
  };

  /* CONSECUTIVE NARRATION GATHERS INTO ONE PROGRESS BLOCK, the same way
   * consecutive receipts gather into one group, and for the same reason: the
   * seat's steps are one thing that happened and not a stack of unrelated
   * frames. A word the seat SPOKE, or a file it delivered, ends the run, so
   * the reading order of the turn is exactly the order of its parts and the
   * block never claims work that came after the sentence about it. */
  let flowRun: ChatContentBlock[] = [];
  let flowAt = 0;
  const flushFlow = (): void => {
    if (flowRun.length === 0) return;
    out.push(
      <TurnFlow
        key={`${owner}:flow:${flowAt}`}
        blocks={flowRun}
        live={streaming}
        onOpenFile={actions.onOpenFile}
      />,
    );
    flowRun = [];
  };

  blocks.forEach((block, i) => {
    const key = `${owner}:${i}`;
    const artifact = artifacts?.find((held) => held.blockIndex === i);
    if (block.kind !== 'wrote') flushReceipts();
    if (isFlowBlock(block)) {
      if (flowRun.length === 0) flowAt = i;
      flowRun.push(block);
      return;
    }
    flushFlow();
    switch (block.kind) {
      case 'text': {
        const caretHere = streaming && i === lastIndex;
        if (streaming) {
          /* EVERY LIVE TEXT BLOCK types at the paint cadence. A tool receipt
           * can move a text block away from the tail before its queue is
           * empty, so non-tail text keeps its pacer and only gives up the
           * caret. The settle barrier waits for every mounted pacer. */
          out.push(
            <div key={key} data-block-kind="text">
              <PacedText text={block.text} onReveal={onStreamFrame} caret={caretHere} />
            </div>,
          );
          break;
        }
        

        out.push(
          <div key={key} data-block-kind="text">
            <MarkdownBody
              text={block.text}
              mode="final"
              onOpenFile={actions.onOpenFile}
              onOpenLink={actions.onOpenLink}
              onLinkMenu={actions.onLinkMenu}
              paths={paths}
            />
          </div>,
        );
        break;
      }
      case 'wrote':
        

        if (seenWroteCards.has(block.path) && artifact === undefined) break;
        seenWroteCards.add(block.path);
        receiptRun.push(
          <FileCard
            key={key}
            path={block.path}
            meta={`${block.path}${block.created ? ' · new file' : ''}`}
            artifact={artifact}
            actions={actions}
            blockKind="wrote"
            open={() => (artifact && actions.onOpenArtifact
              ? actions.onOpenArtifact(artifact)
              : actions.onOpenFile(block.path))}
          />,
        );
        break;
      case 'page':
        /* A PAGE THE TURN VISITED IS A DOOR AND NOT A ROW. It carries a
         * durable artifact record and opens in the project's own browser
         * viewer, so it keeps its chip; the timeline carries the work that has
         * no door of its own. */
        out.push(
          <button
            type="button"
            key={key}
            className={css.pageChip}
            data-block-kind="page"
            data-page-file={localFilePath(block.url) ?? undefined}
            data-artifact-chip={artifact?.kind ?? 'page'}
            data-artifact-id={artifact?.id}
            onClick={(event) => (artifact && actions.onOpenArtifact
              ? actions.onOpenArtifact(artifact)
              : actions.onOpenLink?.(block.url, event))}
            onContextMenu={artifact && actions.onArtifactMenu
              ? (event) => actions.onArtifactMenu!(event, artifact)
              : undefined}
          >
            <span className={css.pageChipKind}>{pageChipKind(block.url)}</span>
            <span className={css.pageChipTitle}>{pageChipName(block.url, block.title)}</span>
            <span className={css.pageChipUrl}>{localFilePath(block.url) ?? block.url}</span>
          </button>,
        );
        break;
      case 'delivered': {
        const body = block.body ?? '';
        if (block.path) {
          /* THE ARTIFACT CARD. A delivered object that names a file draws the
           * donor's card: the meta line on the strip, Open in split beside
           * it, the file glyph and the name below. `not filed` is a fact
           * about this surface: nothing in the chat files an object, and the
           * split pane's File to baton door says the same. Open in split
           * opens the object AS DELIVERED when the thread carries its body,
           * and reads the file live off the workspace when it does not. */
          const meta = [block.label, body ? sizeText(body) : null, 'not filed']
            .filter((part): part is string => part !== null)
            .join(' · ');
          /* One act for the card's press and the button's, so the two doors
           * cannot drift into meaning different things. */
          const openDelivered = (): void => {
            if (artifact && actions.onOpenArtifact) actions.onOpenArtifact(artifact);
            else if (body) actions.onSplit(block.path!, body, block.language);
            else actions.onOpenFile(block.path!);
          };
          out.push(
            /* THE SHARED CARD. A wrote block and a delivered block draw the
             * same FileCard: the meta line on the strip, the kind glyph, the
             * file's name, and the full path as a hover fact on the shared
             * tooltip route. The card's own press is the default door, and it
             * leaves the THREAD focused; see FileCard for why the press is one
             * bubbling path and not two handlers. */
            <FileCard
              key={key}
              path={block.path}
              meta={meta}
              artifact={artifact}
              actions={actions}
              blockKind="delivered"
              open={openDelivered}
            />,
          );
          break;
        }
        /* THE CODE BLOCK. Kind, size and COPY on the strip, the body in a
         * pre. The donor's one control is COPY and it swaps its word for a
         * beat when it has copied.
         *
         * WHILE THE TURN IS STILL WRITING THIS BLOCK (CHATFLOW): the face is
         * the code face from the first character, so a fence never draws as
         * prose on its way in, and the donor's steady caret rides the end of
         * the body the way it rides the end of a paragraph. COPY is withheld
         * until the turn settles, because a half arrived snippet copied is
         * half a command, and the donor's own page sidesteps the question by
         * not drawing the block until `phase === 'done'`. */
        const liveHere = streaming && i === lastIndex;
        const label = [block.label, block.language ?? null, sizeText(body)]
          .filter((part): part is string => part !== null)
          .join(' · ');
        out.push(
          <div key={key} className={css.objBlock} data-block-kind="delivered">
            <div className={css.objBar}>
              <span className={css.objBarLabel}>{label}</span>
              {!liveHere && <button
                type="button"
                className={css.copyButton}
                data-block-copy=""
                data-copied={copied === i ? 'true' : undefined}
                aria-label="Copy this block"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  void copyVisibleSelectionOrText(body, document);
                  setCopied(i);
                  window.setTimeout(() => setCopied((held) => (held === i ? null : held)), 1400);
                }}
              >
                <svg width="11" height="11" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                  <rect x="16" y="24" width="50" height="40" rx="5" style={{ fill: 'none', stroke: 'var(--t-mute-2)', strokeWidth: 7 }} />
                  <rect x="36" y="44" width="50" height="40" rx="5" style={{ fill: 'var(--t-panel)', stroke: 'currentColor', strokeWidth: 7 }} />
                </svg>
                <span>{copied === i ? 'Copied' : 'Copy'}</span>
              </button>}
            </div>
            <pre className={`${css.objBody} ${block.language ? css.objBodyCode : ''}`}>
              {body}
              {liveHere && (
                <StreamCaret text={body} />
              )}
            </pre>
          </div>,
        );
        break;
      }
      case 'task':
        /* THE CARD IS THE TASK'S OWN, LIVE. The block holds an id and
         * nothing else, so a card in an old message shows what the task is
         * NOW rather than what it was when the turn settled: the thread's
         * copy of a status would be a second source of truth, and the one
         * this app keeps is the service's. */
        out.push(<TaskCard key={key} projectId={projectId} taskId={block.taskId} />);
        break;
      case 'handover':
        /* THE CONTEXT REFRESH. Every message above it keeps its place: the
         * record is one appended line and the log still draws the whole
         * window, which is the promise the row itself makes. */
        out.push(<HandoverFold key={key} detail={block.detail} record={block.record} />);
        break;
      case 'workspace':
        /* DMUX'S OWN QUIET LINE about where this turn ran, and openable for
         * the same reason the refusal is: the thing it describes is a project
         * record, and a record is a thing to change. */
        out.push(
          <WorkspaceCure
            key={key}
            detail={block.detail}
            workspace={block.workspace}
            tone="system"
            actions={actions}
          />,
        );
        break;
      case 'error': {
        const wantsSettings = credentialFault(block.detail);
        const wantsMove = seatLimitFault(block.detail);
        const detail = wantsMove
          ? 'The current seat has no headroom for this model.'
          : block.detail;
        /* A SEAT REFUSAL IS ABOUT A WORKSPACE, so it is drawn as one: the same
         * red plate, the same words, and the facts and the door under them.
         * An error with no workspace is an adapter that posts a request, and
         * it keeps exactly the drawing it has always had. */
        if (block.workspace) {
          out.push(
            <WorkspaceCure
              key={key}
              detail={detail}
              workspace={block.workspace}
              tone="error"
              actions={actions}
            >
              {wantsMove && actions.onMoveSeat ? (
                <button type="button" className={css.errorButton} data-error-move="" onClick={actions.onMoveSeat}>
                  Move
                </button>
              ) : block.retryable && actions.onRetry ? (
                <button type="button" className={css.errorButton} data-error-retry="" onClick={actions.onRetry}>
                  RETRY
                </button>
              ) : null}
            </WorkspaceCure>,
          );
          break;
        }
        out.push(
          <div key={key} className={css.errorBlock} data-block-kind="error">
            <div className={css.errorWords}>{detail}</div>
            {(wantsMove || block.retryable || wantsSettings) && (
              <div className={css.errorRow}>
                {wantsMove && actions.onMoveSeat ? (
                  <button type="button" className={css.errorButton} data-error-move="" onClick={actions.onMoveSeat}>
                    Move
                  </button>
                ) : block.retryable && actions.onRetry ? (
                  <button type="button" className={css.errorButton} data-error-retry="" onClick={actions.onRetry}>
                    RETRY
                  </button>
                ) : null}
                {wantsSettings && (
                  <button
                    type="button"
                    className={css.errorButton}
                    data-error-settings=""
                    onClick={actions.onOpenSettings}
                  >
                    SETTINGS
                  </button>
                )}
              </div>
            )}
          </div>,
        );
        break;
      }
      default:
        break;
    }
  });
  flushReceipts();
  flushFlow();

  return <>{out}</>;
}

export default function Message({ message, actions, fresh = false }: {
  message: ChatMessage;
  actions: BlockActions;
  /** The turn appended while the thread stood open: it rises in on the
   *  donor's chatTurnIn. History renders still. */
  fresh?: boolean;
}): JSX.Element | null {
  const rise = fresh ? ` ${css.freshTurn}` : '';
  if (message.role === 'system') {
    const words = message.content
      .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
      .map((b) => b.text)
      .join(' ');
    /* A SYSTEM TURN MAY CARRY AN OBJECT, and a task created from the
     * composer is the first one that does. DMUX is the honest author of that
     * card: no provider said it and no person typed it, so it is neither an
     * assistant turn nor a human one. The one mono line stays exactly as it
     * was for the account switch, which carries text alone. */
    const objects = message.content.filter((b) => b.kind !== 'text');
    if (!words && objects.length === 0) return null;
    if (objects.length === 0) {
      return <div className={`${css.sysLine}${rise}`} data-msg-role="system">{words}</div>;
    }
    return (
      <div className={`${css.turnAssistant}${rise}`} data-msg-role="system">
        {words && <div className={css.sysLine}>{words}</div>}
        <Blocks
          owner={message.id}
          projectId={message.projectId}
          blocks={objects}
          artifacts={message.artifacts}
          streaming={false}
          actions={actions}
        />
      </div>
    );
  }

  if (message.role === 'user') {
    

    if (message.origin === 'task-loop') {
      const words = message.content
        .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
        .map((b) => b.text)
        .join(' ');
      if (!words) return null;
      return <div className={`${css.sysLine}${rise}`} data-msg-role="task-loop">{words}</div>;
    }
    /* The donor's bubble: the words on the right, the wrapper carrying the
     * full row so the bubble's 74 percent belt is measured off the thread.
     * References sit inside it because they were part of this exact turn. */
    return (
      <div className={`${css.turnUser}${rise}`} data-msg-role="user" data-msg-id={message.id}>
        <UserBubble message={message} actions={actions} />
      </div>
    );
  }

  if (message.role === 'assistant') {
    return (
      <div
        className={`${css.turnAssistant}${rise}`}
        data-msg-role="assistant"
        {...(message.replyToMessageId ? { 'data-turn-anchor': message.replyToMessageId } : {})}
      >
        <Blocks
          owner={message.id}
          projectId={message.projectId}
          blocks={message.content}
          artifacts={message.artifacts}
          streaming={false}
          actions={actions}
        />
        {message.stopped && <span className={css.stoppedMark} data-stopped-mark="">stopped</span>}
      </div>
    );
  }

  /* A tool turn has no drawn treatment yet; nothing is invented for it. */
  return null;
}
