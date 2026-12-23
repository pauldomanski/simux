# BROWSER_SPEC — the Project Browser surface

The Phase 6 UI contract. Every state below is drawn in `DMUX Browser.dc.html`.
Class names in `code` are master's own (`dmux.css`); anything else is new furniture
described in words and numbers so it can be written without the page.

---

## 1. Where it lives

`ProjectSurfaceHost` renders it in the middle band, replacing `Console`, never over it:

```
tb-bar                          (unchanged, 46px)
app-middle
  rail-rail                     (unchanged, 296px)
  con-console  ->  ProjectBrowser
  ins-inspector                 (optional, unchanged)
```

The browser surface owns the whole console column INCLUDING the band the dock occupies.
**The composer dock does not mount on the browser surface.** The dock writes to a seat's
runtime; there is no seat here. The browser's own status bar takes that band, at the dock's
own height (`--dock-hold`, 89px, computed — never typed), so switching surfaces does not
move the window's furniture by a pixel.

**DECISION D3:** whether the inspector stays open on the browser surface. Recommendation:
yes, and it shows the PROFILE rather than the seat — profile name, runtime, tab count,
grants in force, last audit line.

---

## 2. Anatomy

```
+-------------------------------------------------------------------------+
| toolbar   36px                                                          |
|  < > ⟳ | address ................................ | profile | driving   |
+-------------------------------------------------------------------------+
| tab strip 30px   (ts-* geometry, project-scoped)                        |
+-------------------------------------------------------------------------+
|                                                                         |
| viewport                                                                |
|                                                                         |
+-------------------------------------------------------------------------+
| status band  89px  (the dock's own height)                              |
+-------------------------------------------------------------------------+
```

### 2.1 Toolbar (36px)

| Item | Rules |
|---|---|
| BACK / FORWARD | Disabled from the observed history of the ACTIVE target. Never optimistic: a fresh target has both off. |
| RELOAD | Becomes STOP while the target reports loading. One control, two states, never two controls. |
| ADDRESS | Mono, 12.5px. Shows the observed URL of the active target, not the last thing typed. Typing enters edit mode; Escape restores the observed value; Enter navigates. A navigation that has not landed shows the typed value in `--t-mute` with the observed one on the tip. |
| PROFILE CHIP | `cd-count` dress: the project's plate at 12px + the profile name. It is a door to Project Settings → Browser. Its presence is the answer to "whose cookies are these". |
| DRIVING INDICATOR | Absent unless an actor is driving. See §5. |

Address bar security: never render the URL as rich text, never strip the scheme, and mark a
non-https origin in `--t-tone-red` at the scheme only. A page's own title never appears in
the address bar.

### 2.2 Tab strip (30px)

Reuse `ts-strip`, `ts-tabs`, `ts-tabRun`, `ts-tab`, `ts-tabActive`, `ts-tabLabel`,
`ts-close`, `ts-add` — the terminal tabs' own geometry, so the two surfaces read as one
window. Differences, all additive:

- a tab whose DMUX identity has no live target draws its label in `--t-mute-2` with a
  1px dashed underline: **durable tab, no target**. That is the browser's version of a
  seat that is registered and not present, and it is the state after a Chromium restart.
- a tab being driven by an actor wears a 2px clay bottom edge.
- `ts-add` opens a new tab in the profile. It never opens a chooser.
- the strip scrolls; it does not wrap. A wrapping strip changes the viewport's height.

### 2.3 Viewport

Whatever the H5 decision produces. The spec is written so both answers fit:

- **Managed window:** the viewport draws a placeholder card in the pane's own frame
  (`tp-pane` dress, `data-closed-card`) carrying the active tab's screenshot, the words
  `CHROMIUM WINDOW · MANAGED BY DMUX`, and a `BRING TO FRONT` control. The screenshot is
  a still, stamped with its age, and it says so; it is never presented as live.
- **Embedded:** the same frame, with the real content in it, and no stamp.

The frame is identical either way, so the H5 decision does not redraw the surface.

### 2.4 Status band (89px, two rows, the dock's grammar)

Row 1, the runtime read, in `cd-stripUpper` grammar:

```
● profile plate  DMUX·dmux   ⟨ chromium 141.0.7390 ⟩ | CONNECTED  loopback 51942 | 4 tabs
```

- the state word is one of `NO PROFILE` · `CREATING` · `LAUNCH REQUESTED` ·
  `CONNECTING` · `CONNECTED` · `RECONNECTING` · `GONE` · `REFUSED`. These are the
  browser's seat stages and they are drawn with the same honesty: `LAUNCH REQUESTED` is
  not `CONNECTED`.
- the port is shown because it is the operator's proof it is loopback. It is NOT persisted.

Row 2, the authority read, in `cd-stripLower` grammar:

```
[ CHAT observe navigate interact ]  [ 2 agents granted ]  [ 0 pending ]     ask on sensitive
```

Each is a `cd-count` pill opening its own sheet (`cd-taskCard`): who holds what, and the
last ten audited actions with their actor, time and verdict.

---

## 3. States, and what each one says

| State | Panel | Controls |
|---|---|---|
| NO PROFILE | "This project has no browser yet." + one line naming isolation | `SET UP BROWSER` |
| CREATING | the four named steps, ticking | `CANCEL` |
| RUNTIME MISSING | "No Chromium on this Mac." + the paths looked in | `CHOOSE…`, `HELP` |
| LAUNCH REQUESTED | "Chromium was asked to start." + elapsed | `CANCEL` |
| CONNECTING | "Connected to the process, opening the control channel." | `CANCEL` |
| CONNECTED | the browser | all |
| RECONNECTING | tabs stay drawn, dashed; band says which attempt | `RETRY NOW`, `STOP` |
| GONE | "Chromium is not running. Your session is on disk and will come back." | `START AGAIN` |
| REFUSED | the crate's own sentence, verbatim | `TRY AGAIN`, `SETTINGS` |

No state is a spinner alone, and no state is empty. Every failure carries the sentence the
Rust side returned; the UI never rewrites it into "something went wrong".

---

## 4. Tab identity across restarts

DMUX tab identity is durable; a CDP target is evidence. On reconnect:

1. list targets;
2. match to durable tabs by `(url, title)` then by url alone;
3. an unmatched durable tab stays drawn as **no target** and its press re-opens its url;
4. an unmatched target is ADOPTED as a new tab at the end of the strip, never dropped
   silently — Chromium restoring its own session is a fact, not noise;
5. adoption and orphaning both write one activity event each.

---

## 5. The driving band

When an actor holds the browser, a 26px band sits between the toolbar and the tab strip,
clay hairline, not a modal:

```
◆ FORGE IS DRIVING   clicked "Merge pull request" · 2s ago              [ STOP ]  [ WATCH ]
```

- appears on the FIRST action, not on the grant;
- names the actor, its last action in the estate's own words, and the age;
- `STOP` revokes the in-flight action and suspends that actor's grant until the operator
  restores it. It is a kill switch and it never asks;
- `WATCH` follows the driven tab (auto-activates whichever tab the actor touches);
- it never covers the address bar, and it never blocks the human's own input. Two hands on
  one browser is the point; the band says whose hand moved last.

---

## 6. Keyboard

| Key | Action |
|---|---|
| ⌘L | focus address, select all |
| ⌘T / ⌘W | new tab / close tab |
| ⌘R / ⌘⇧R | reload / hard reload |
| ⌘[ / ⌘] | back / forward |
| ⌘1..9 | nth tab |
| Escape | in address: restore observed url. In viewport with a driving actor: STOP. |

⌘K stays the palette's and never the browser's; the browser adds no global chord.

---

## 7. The marks, and where each one comes from

Master's law is that a mark is a TRANSCRIBED drawing, never a typed character:
`Glyph.tsx`'s header says every coordinate came off a sheet and none was chosen, and
`ComposerDock.module.css`'s `.rule` measures a typed `|` at 1.47:1 and calls it an
unconditional `audit:contrast` exit 1. Typed chevrons in a toolbar are the same defect.
So every mark below is a drawing, and each names its parent.

| Mark | Where used | Provenance |
|---|---|---|
| `web` | the project row's browser chip, the NO PROFILE panel | **Exists in master** as an AVATAR mark: `roleGlyphArt.ts` → `web` (clay disc, two latitude bars, an equator, a meridian ellipse, a clay-deep dot at 65,31), drawn on a `Plate` in the five-token `--g-*` palette at 30px. It is NOT a band mark: a pill mark follows its wrapper's ink in `currentColor` (`Glyph.tsx`'s `ink="mark"`), and a filled clay disc cannot. **New `Glyph.tsx` entry, derived from it, same idea in the band's idiom:** `circle 50,50 r36 stroke 8` · `path M14 50 H86 stroke 7` · `ellipse 50,50 rx16 ry36 stroke 7` · `circle 66,32 r7 fill` — all `currentColor`, viewBox 100. The dot keeps the parent's off-centre placement so the two read as one family. |
| `reload` | toolbar | **Exists in master:** `Glyph.tsx` → `rotate` (`M 70 26 A 31 31 0 1 0 81 50` stroke 10 round cap, plus the filled head `M 62 8 L 88 22 L 64 40 Z`). Reused verbatim, with the tone swapped from `--t-tone-yellow` to `currentColor` so a toolbar button's own ink governs. No new geometry. |
| `back` / `forward` | toolbar | **New `Glyph.tsx` entries.** They are the `opus` mark's own chevron, rotated a quarter turn and drawn once: `M62 24 L34 50 L62 76` and `M38 24 L66 50 L38 76`, stroke 11, round cap and join, `currentColor`. Stroke 11 is `opus`'s, not a new weight. |
| `stop` | toolbar, while loading | **New**, and the smallest possible: `rect 30,30 40x40 rx4 fill currentColor`. It replaces `reload` in place; two controls for one job is the defect. |
| tasks | — | **Not drawn.** The cluster is two chips (see SURFACE_SWITCHING §1), so no tasks mark is proposed here. When it is needed, `roleGlyphArt.ts` → `plan` and `archive` are the family to derive from, not a hamburger. |

The two new entries and the derived `web` belong in `Glyph.tsx`'s table with the same
comment discipline the file already keeps: name the parent, state that the numbers were
derived and not eyeballed, and let `tests/glyph.test.tsx` hold them to `var(--…)` or
`currentColor` only.

## 8. What the browser surface must NOT do

- must not mount `ComposerDock`;
- must not render page content into the DMUX webview's own DOM;
- must not expose a devtools/raw-CDP control before the gated developer mode exists;
- must not offer a bookmark system in v1 (startup tabs in settings are the whole of it);
- must not show a download list as a browser-chrome popover — a download is a project
  file event and belongs in Activity, with the file revealed through the app's existing
  reveal command;
- must not survive a project switch: switching project switches profile, and the previous
  project's Chromium stays where it was.

---

# Setup logic: what creating a project and creating an agent now mean

This is the part of the plan that says "adapt to existing mechanics", and it is where a
mechanical implementation will otherwise guess. Nothing here replaces the current
creation paths; it states what they gain and, more importantly, what they must NOT gain.

---

## 1. The shape of the decision

A project today is: a name, a logo, a repo path on the Mac, a lane path on the host, a
branch, an ssh target, and `agents: []`. `AddProjectDialog` creates exactly that and
stops, and the plan's own words for why are worth keeping: creating a client became a
two-part act that could half-succeed, and that was removed on purpose.

**So the browser must not turn project creation back into a two-part act.**

### RULE 1 — A project is created with NO browser profile

`ADD PROJECT` writes no `browser` block, launches no Chromium, and touches no profile
directory. The project's browser config is absent, and absent means "the default profile,
not yet made".

### RULE 2 — The profile is created on FIRST OPEN of the browser surface, not at create

The first press of the project's browser door is the create. It is a visible, cancellable,
one-step act with its own state (`SETTING UP THIS PROJECT'S BROWSER`), and it is the only
moment a data directory appears on disk.

Why this way, stated so it is not "simplified" later:

- a project created for a repo that will never open a browser costs nothing;
- a Chromium user-data directory is ~40MB before a single page loads, and nine projects
  created in a morning would be ~360MB of nothing;
- creation can FAIL (no Chromium found, disk, sandbox), and a failure inside
  `ADD PROJECT` would refuse a project for a reason that has nothing to do with the
  project — which is exactly the defect the plan records for the connect check on the
  agent dialog (2026-08-19);
- it gives the operator one place to see the profile being made, once, per project.

### RULE 3 — What ADD PROJECT *does* gain: one settled sentence, no new field

The dialog's footer note already says what a project is. It gains one line in the
`ov-fields` column, under LANE HOST, as a **statement, not a control**:

```
SURFACES        Chat and Browser open per project. The browser profile is
                created the first time you open it.
```

Drawn in `ov-aside` grammar (8.5px mono, right-recessed) as the calm-fields pass does.
No chips, no toggles, no "create browser now" checkbox. A checkbox here is a decision the
operator cannot yet have an opinion about.

**DECISION D1:** whether that sentence appears at all, or whether the surfaces are simply
discovered on the project row. Recommendation: keep the sentence; it is the only place the
operator learns the profile is lazy.

---

## 2. Project settings gains a Browser section

This is where browser configuration lives, per plan §27.2. It is reachable once the
project exists, and every field has a default that means "the plain thing".

```
Project Settings — <name>

  BROWSER
    Profile            DMUX · <project-id>            [ REVEAL ]  [ RESET… ]
    Runtime            Chromium 141.0.7390 · /Applications/Chromium.app
    Startup tabs       (none)                         [ ADD TAB ]
    Downloads          <project path>/downloads       [ CHANGE ]
    Default grants     Chat: observe + navigate + interact
                       Agents: observe only
```

Rules for this panel:

- **Profile** names the directory but never shows the path inline; REVEAL opens it, which
  is the app's existing reveal command. A path here is 90 characters of furniture.
- **Runtime** is DISCOVERED, never typed. If discovery failed the row says so in the
  unknown ink and the browser door is disabled with that same sentence on its tip — never
  a silent dead control.
- **RESET…** is destructive and armed: it deletes cookies, sessions, localStorage. It
  asks with the count of what it is about to end ("this signs out of 6 sites on this
  profile") or, if that cannot be counted, says it cannot count them.
- **Default grants** are the project-level defaults NEW agents inherit. Changing them
  never rewrites a grant an existing agent already has — the same law the app keeps for
  seat homes.

---

## 3. Creating an agent: what changes

`AddAgentDialog` today asks NAME, LAUNCH LINE, LANE CWD (create only), BOOTS ON
(runtime chips + account row), TITLE, DESCRIPTION. It gains **one group, at the bottom,
after IDENTITY**:

```
  BROWSER ACCESS                                   Pick what this agent may do.
    [ OBSERVE ]  [ NAVIGATE ]  [ INTERACT ]
    Downloads and uploads stay off. Sensitive actions always ask.
```

### RULE 4 — Three chips, not eight

The grant shape in the plan has nine keys. A create dialog showing nine toggles makes the
operator design a security policy before they have a lane. So the create dialog offers the
three that describe INTENT, in ascending order, each implying the ones before it:

| Chip | Sets |
|---|---|
| OBSERVE | `observe: true` |
| NAVIGATE | `observe, navigate: true` |
| INTERACT | `observe, navigate, interact: true` |

and pins the rest to the conservative default: `openTabs: true` with INTERACT,
`closeTabs: false`, `download: false`, `upload: false`, `clipboard: false`,
`sensitiveActions: 'ask'`. The remaining six are editable in Agent Settings, which is
where a policy belongs.

### RULE 5 — The default is NONE, and none is a real state

No chip pressed = no `BrowserCapabilityGrant` row is written. Not a row of falses. An
agent with no grant cannot see the browser exists, and the absence is what the audit
reads. This matters because "granted observe and it is false" and "never granted" answer
different questions later.

### RULE 6 — The group is drawn even when the project has no profile yet

With the caption `This project's browser opens on first use.` The grant is durable
configuration; it does not need the runtime to exist. Hiding the group until a profile
exists would make the same dialog two different shapes for reasons the operator cannot see.

### RULE 7 — A PLAIN SHELL seat may still hold a grant

The runtime chips answer "what to read this seat's output as". Browser hands are a
capability, not a runtime. A shell lane driving a browser is a real thing (a script that
screenshots a deploy), so the group does not gate on the runtime choice.

---

## 4. Agent settings gains the full grant

Per plan §27.3, extend the existing Edit Agent semantics rather than inventing a second
identity page. `EditAgentDialog` gains one collapsed group below the lane group:

```
  BROWSER ACCESS                                      DMUX · <project-id>
    Observe            ON        Navigate           ON
    Interact           ON        Open tabs          ON
    Close tabs         OFF       Downloads          OFF
    Uploads            OFF       Clipboard          OFF
    Sensitive actions  ASK  ( DENY · ASK · ALLOW )
    Revoke all
```

- `ALLOW` on sensitive actions is armed: pressing it opens a confirm naming the classes it
  covers (purchases, transfers, publishing, production deploys, account settings,
  deletions, external messages, permission grants, credential actions), and the confirm
  says it can be reversed at any time. It is the one control in DMUX that removes a human
  gate, and it should read like it.
- `Revoke all` deletes the grant row rather than setting nine falses (Rule 5).
- Saving a grant does not restart anything. A grant is read at action time, not at attach.

---

## 5. What creation must never do

Stated as refusals, because these are the failure modes a mechanical implementation walks
into:

1. **Never** launch Chromium from a create dialog.
2. **Never** block project creation on browser runtime discovery.
3. **Never** copy a profile from another project, "to save the login". Cross-profile reads
   are the thing §40 is written against.
4. **Never** point two projects at one data directory, and never at the user's own Chrome
   default directory.
5. **Never** grant a new agent the project's chat grants. Chat is a surface the human
   drives; an agent is not.
6. **Never** infer a grant from a runtime ("Codex lanes get interact"). Runtime is not
   authority.
7. **Never** write a browser block into `estate.json` that contains a port, a PID, a CDP
   target or a socket path. Those are evidence, and §29 lists them as non-persistent.

---

## 6. The creation flows, drawn end to end

### 6.1 New project, then its browser

```
+ PROJECT
  -> name, branch, repo path, lane path, lane host
  -> ADD PROJECT
       writes: project row, agents: []
       writes NO browser block
  -> rail shows the module, folded open on its greyed ADD AGENT row
  -> project row shows the surface cluster: chat, browser, tasks
  -> press BROWSER
       state: NO PROFILE YET
       panel: "This project has no browser yet."
               [ SET UP BROWSER ]   Chromium 141 · isolated profile · nothing shared
  -> press SET UP BROWSER
       state: CREATING  (spinner + the four steps named, each ticking)
          1 profile directory
          2 Chromium found
          3 launch requested
          4 connected
       failure at any step: the step goes red, keeps the other three's results,
       and says the sentence the crate returned. Never "something went wrong".
  -> state: CONNECTED, one blank tab, address bar focused
```

### 6.2 New agent with browser hands

```
project row -> ADD AGENT
  -> name, launch line, lane cwd, runtime, title, description
  -> BROWSER ACCESS: press INTERACT
  -> ADD AGENT
       writes: agent row, and one BrowserCapabilityGrant
               { profileId: <project default>, targetType: 'agent',
                 targetId: <agentId>, permissions: {...INTERACT preset} }
       creates NO profile, launches nothing
  -> the rail row appears; the agent header's meta row gains a browser mark
     ONLY when a grant exists, so the grant is visible where the seat is
```

### 6.3 First browser action by that agent

```
agent asks BrowserTools.observe(tabId)
  -> policy: grant exists? observe true? profile matches project? -> yes
  -> if the project's browser is not running:
       DMUX does NOT silently launch it for an agent.
       The action returns a refusal with its reason, and the project's browser
       door wears a mark: "forge asked to look at this browser".
       DECISION D2: or auto-launch on an observe from a granted agent.
       Recommendation: refuse, and mark. A browser starting itself because a
       remote lane asked is the surface acting without the operator present.
  -> if running: observation returns, and the driving band names the actor.
```
