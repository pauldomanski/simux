# Permissions, approval and audit

## 1. Grant shape

The plan's `BrowserCapabilityGrant`, unchanged, with the presets this design uses:

```ts
type SensitivePolicy = 'deny' | 'ask' | 'allow';

interface BrowserCapabilityGrant {
  profileId: string;
  targetType: 'project-chat' | 'agent';
  targetId: string;
  permissions: {
    observe: boolean;
    navigate: boolean;
    interact: boolean;
    openTabs: boolean;
    closeTabs: boolean;
    download: boolean;
    upload: boolean;
    clipboard: boolean;
    sensitiveActions: SensitivePolicy;
  };
  grantedAt: string;
  grantedBy: 'human';
  suspendedAt?: string;   // set by STOP, cleared only by the human
}
```

`grantedBy` is a literal because there is exactly one lawful grantor. A model may not
widen a grant, and the type says so.

### Presets

| Preset | observe | navigate | interact | openTabs | closeTabs | download | upload | clipboard | sensitive |
|---|---|---|---|---|---|---|---|---|---|
| Project Chat (default) | ✓ | ✓ | ✓ | ✓ | ✗ | ask | ask | ✗ | ask |
| Agent OBSERVE | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | deny |
| Agent NAVIGATE | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | deny |
| Agent INTERACT | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ask |
| No grant | (no row) |

`download: 'ask'` is expressed as `download: true` + a sensitive class; the boolean says
whether the door exists, the policy says whether it opens quietly. Keep the two apart.

## 2. Where the policy runs

```
actor -> BrowserTools (frontend service)
      -> Tauri command (thin)
      -> dmux-browser::policy   <-- THE GATE, in Rust
      -> cdp
```

The gate is in the crate, below the model and below the UI, per plan §23. A frontend check
is a courtesy that keeps the UI honest; it is not the enforcement. Tests must prove the
crate refuses an ungranted action even when the frontend asks nicely.

## 3. Sensitive classes

`purchase`, `transfer`, `publish`, `deploy`, `account-settings`, `delete-resource`,
`send-message`, `grant-permission`, `credential`.

Classification happens in the crate from the action + the target's semantics (button text,
aria label, form action, origin), never from the model's own say-so. A model asserting
"this is not sensitive" changes nothing.

**DECISION D6:** the classifier's source of truth. Recommendation: start with an explicit
rule table over (origin pattern × accessible name pattern), shipped in the crate and
readable in Settings, so a wrong classification is a visible line someone can fix rather
than a mystery.

## 4. The approval dialog

Modal, `ov-overlay` + `ov-panel` dress, and it is the one dialog in DMUX that must be
unmistakable:

```
// APPROVE A SENSITIVE ACTION                                    dmux · browser

  FORGE wants to        publish
  on                    vercel.example/team/app
  by clicking           "Promote to Production"

  Page                  Deployment 88d5d4d · Preview
  Profile               DMUX · dmux   (signed in as user@example.com)

  This is a production deploy. It cannot be undone from here.

  [ screenshot of the element, 2s old, with the target outlined in clay ]

                          DENY        APPROVE ONCE      APPROVE FOR 10 MIN
```

Rules:

- three answers, and the third is time-boxed rather than permanent. There is no
  "always allow" in this dialog — that lives in Agent Settings where it reads as policy.
- the element screenshot is REQUIRED. If one cannot be captured the dialog says so and the
  only answers are DENY and APPROVE ONCE.
- DENY is the default focus. Enter denies. This is the one dialog in the app where the
  destructive answer is not the easy one.
- a timeout (60s) denies and says it denied by timeout.
- the actor's own words for what it is doing are quoted, never paraphrased.

## 5. STOP

`STOP` in the driving band: cancels the in-flight action, sets `suspendedAt`, writes an
audit line, and shows the actor as suspended in the authority read. Restoring is an
explicit press in the authority sheet or Agent Settings. STOP never asks and never has a
confirm; a kill switch with a modal in front of it is not a kill switch.

## 6. Audit

Every browser action, granted or refused, writes one line to
`projects/<id>/activity/events.jsonl`:

```json
{"id":"…","projectId":"dmux","at":"2026-08-22T11:31:02.441Z",
 "source":{"kind":"agent","agentId":"forge"},
 "type":"browser.click",
 "summary":"clicked \"Merge pull request\" on github.com",
 "detail":{"tabId":"tab_3","origin":"https://github.com","sensitive":"publish",
           "verdict":"approved-once","approvedBy":"human","window":"main",
           "targetRef":{"kind":"aria","role":"button","name":"Merge pull request"}}}
```

Never logged: passwords, cookie values, tokens, form field values on a password or
credential-classified input, full page HTML. A redacted field is written as
`"<redacted>"` so the shape of what happened survives.

The Activity surface answers, in the plan's own words: what did DMUX do, when, and under
whose authority.
