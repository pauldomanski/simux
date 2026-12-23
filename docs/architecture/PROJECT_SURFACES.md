# Surface switching: the project row cluster

## 1. The cluster

The project header (`pm-head`) gains a surface cluster to the LEFT of `pm-count`, after
`pm-name`. It reuses the chat chip's own box (`pm-chat`: 21x21, 6px radius, transparent
at rest, `--t-mute-2` mark, clay on hover, `pm-chatOn` when its surface is the active one).

```
▾  [plate]  Vandelay        [chat] [browser]        2
```

**THE CLUSTER IS TWO CHIPS, AND THAT IS A MEASUREMENT.** Order is fixed: chat, then
browser. Chat first because it is the project's front door.

Three chips do not fit and it was measured rather than judged: at the rail's real 296px the
head is 264px, three 21px chips with 3px gaps take 69px, and the name track collapses to
73px, which ellipsises "Vandelay", the longest seeded project name, and every real
client name longer than it. Two chips leave the name ~100px, which carries it.

So **tasks lives in the project row menu** (right-click), at every density, until the rail
earns more width or the chip box shrinks below 21px, and it must not shrink below 21px,
because that is the app's own hit-target floor for this row.

### Rules, each one a defect avoided

1. Every chip calls `stopPropagation` on click AND on pointerdown, so it cannot collapse
   the module or arm the reorder gesture. The `HostFault` control is the precedent.
2. Each chip has its own accessible name (`Open project chat`, `Open project browser`,
   `Open project tasks`) and its own tip.
3. A chip is `aria-pressed` when its surface is active FOR THAT PROJECT. Two projects'
   browsers cannot both read active.
4. Pressing a chip sets `proj` and the surface, and leaves `agent` alone. Returning to
   the agent surface returns to the seat the operator left, with its session intact.
5. The browser chip is DISABLED, with the reason on its tip, only when the runtime is
   missing. "No profile yet" is not a disabled state: that press is how a profile is made.
6. The cluster never appears on an ARCHIVED module.
7. The name is never ellipsised by the cluster. This is the rule the count above serves:
   a cluster that clips a client's name is worse than a cluster of two, at every density.
   A test should assert `scrollWidth <= clientWidth` on `.pm-name` for the longest name in
   the estate, with the cluster drawn.

**DECISION D4:** where tasks lives. The measurement above says not in the cluster.
Recommendation: the project row menu, with activity as a filter inside the tasks surface
rather than a fourth door.

## 2. Selection model

Exactly as the plan's §4.2. Restated as the invariants a test can hold:

```
click agent row     -> proj = owner, agent = clicked, surface = {agent, proj, agentId}
click chat chip     -> proj = project, agent UNCHANGED, surface = {chat, proj}
click browser chip  -> proj = project, agent UNCHANGED, surface = {browser, proj}
click a seat again  -> surface = {agent, ...} with the SAME session
```

- `surface` is persisted per project as a preference, so reopening a project returns to the
  surface last used there. `agent` is remembered independently.
- The top bar does not change with the surface. The tab strip does: the terminal's tabs and
  the browser's tabs are two strips, never one, and switching surfaces switches strips.
- The rail's seat rows stay live on the browser surface: their presence dots keep updating,
  because the estate does not stop existing because the operator is looking at a web page.

### 2.1 The workspace door, which replaced the two chips

The two chips became one door on 2026-08-25 (`DMUX Workspace Door.dc.html`), because the
chat and the browser are one workspace. Its law is Operator's, the same morning, 10:48:

> "Over here I've attached my chat but it is not showing the selector buttons indented as
> they should be because I've selected it... And now it's automatically opening as detached,
> which I don't want either. It must open as attached. While the chat is open anywhere,
> whether it's attached or detached, that button selector should be selected."

```
door FILLED     <- this project's workspace is OPEN: surface is {chat|browser, proj}
                   here, OR its detached window is standing. Either one, on its own.
press, closed   -> surface = {chat, proj}, ATTACHED here, and the unseen count clears
press, attached -> surface = {agent, proj, seat}: the workspace goes away, count kept
press, standing -> the window is destroyed, surface = {chat, proj}, and the count clears
```

- The door NEVER detaches. Detaching is the chat header's DETACH control, and the way back
  is the detached window's own RE-ATTACH; the door's standing press runs that same act.
- The head's clay ring is a DIFFERENT question and answers "is this project's chat what I
  am looking at": chat attached here, or the window standing. A browser attached lights the
  door and not the ring.
- The waiting count is drawn on any door except one whose CHAT is attached here, which is a
  seen door. A browser attached is not seen: those answers are behind the other half.

**The standing fact is `useChatStore.standingByProject`, not a component's flag.**
`DetachedChat` keeps its own set of open windows and notes it false at the first step of a
re-attach, which is not the moment the window goes. A re-attach with work to hand back
leaves the window standing with that flag already down, so a door reading the flag alone
goes dark over a window still on screen. `useWorkspaceStanding(projectId, windowStanding)`
takes either fact as standing, and whoever owns the window keeps the store map true for as
long as the window stands. `workspaceDoorReading(activeSurface, standing)` is the whole
reading, in one place, and the head draws it.

**The cycle is the test, not the state.** `tests/workspaceDoor.test.tsx` walks attach,
close, attach, detach from the chat header, re-attach from the door, detach again, and
re-attach from the detached window, reading the door after every step, and proves a turn in
flight is untouched by every press.

## 3. What the middle band mounts

```
ProjectSurfaceHost
  surface.kind === 'agent'   -> <Console />        (unchanged, dock mounts)
  surface.kind === 'chat'    -> <ProjectChat />    (no dock)
  surface.kind === 'browser' -> <ProjectBrowser /> (no dock, own status band)
  surface.kind === 'tasks'   -> <ProjectTasks />   (no dock)
```

`Console` keeps its own presence gate. The host must not unmount `Console` in a way that
tears down PTYs: switching surfaces is a VIEW change, and the plan's §39.2 is explicit that
sessions stay logically available. Implementation note for the builder: keep `Console`
mounted and hidden, or hoist session ownership above the host. Do not remount it per
surface switch and hope.
