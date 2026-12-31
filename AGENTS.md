# AGENTS.md — tC Mobile

The canonical contributor guide. Read this before changing anything.

## Purpose

tC Mobile is an offline-first PWA for oral Bible translation: record a passage,
edit the waveform, manage the segments of a chapter, and share a chapter as an
MP3 or a book as a zip of chapter MP3s through the OS share sheet. It targets
Android and iOS phones, frequently offline, used by people who may not read.

The driving deadline is the **training in the first week of October 2026**,
with production readiness targeted for **end of September 2026**.

## The pivot — read this before the rest of the file

Tim's hand-drawn screen mockups (22 Aug 2026) are the first principles for the
UI, and the domain model moves with them:

```
was:  Project -> Chapter -> Section -> Segment -> Take
now:  Book    -> Chapter ->            Segment  (-> Take, hidden, 1:1)
```

A segment is the unit of work: one recording per segment, edited in place. The
pre-pivot UI is **replaced, not evolved**.

[`docs/design/pivot-plan.md`](docs/design/pivot-plan.md) is the plan of record.
[#25](https://github.com/unfoldingWord/tc-mobile/issues/25) is the umbrella issue,
and the work is nine batches, B0–B8 (#26–#34).

**B0–B6 and B8 have landed, and B7's Share half; B7's Template Library has
not.** `Section` is gone from the model — a `Segment` hangs off a `Chapter`
directly and is the unit of work — and the three pivot screens (Books, Segments,
Recorder) exist; `Project` is now `Book`. Share Chapter / Share Book (B7) and
transcode-on-Finished with the encoder in a Web Worker (B8, ADR 0009) are in.
What B0 (#26) removed is still **gone** — the timing seam, the
reference-audio/narration path, and the OBS media cache's accessor code
(`hooks/obs-media.ts`, `lib/storage/media.ts`). Parts of the file below still
describe pre-pivot scaffolding (the OBS section browser, the old `use-chapter`
loader); do not read every description here as the target.

## Tech stack

|         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime | Node `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` (22.22.2 is lint-staged 17.5.1's declared floor, `>=22.22.1`, already installed via #503; 23.x and 25.x unsupported — 23.x because jsdom 27's own engine range excludes it too, #577, and 24.0.0-24.14.x plus 25.x because jsdom 30.1.1 and its transitives (@asamuzakjp/css-color, dom-selector, w3c-xmlserializer, undici) require `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`, unblocking Dependabot PR #990; DRI 2026-09-26: "Raise to ^22.22.2 (Recommended)", then same day: "Drop 24.0–24.14 and 25 (Recommended)") |
| Build   | Vite 8, `@vitejs/plugin-react`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| UI      | React 19, Tailwind CSS 4, hand-rolled SVG icons                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PWA     | `vite-plugin-pwa` 1.3 (Workbox `generateSW`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Storage | IndexedDB via `idb` 8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Audio   | Web Audio + MediaRecorder; `@breezystack/lamejs` for MP3 (in a Web Worker)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Tests   | Vitest 5, `fake-indexeddb`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Lint    | ESLint 9 flat config, `typescript-eslint` 8, Prettier 3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Deploy  | Cloudflare Workers static assets, Wrangler 4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Commands

```bash
npm run dev            # dev server
npm run dev:lan        # bind 0.0.0.0 for phone testing (see HTTPS caveat below)
npm run build          # production build
npm run preview        # preview the build
npm run build:templates # a build into dist-templates/ that bakes provisional template packages (e2e only, #1450)
npm run lint           # ESLint, zero warnings allowed
npm run typecheck      # tsc -b (project references)
npm run typecheck:lib  # lib/ + types/ compiled with NO DOM lib — see below
npm run knip           # unused files, deps, exports and exported types
npm test               # vitest run — the build-artifact suites always skip here
npm run test:prepush   # what .husky/pre-push runs: the suite with --maxWorkers=6 (#2054); verify does not run it
npm run test:dist      # the build-artifact suites, run for real; needs a prior build
npm run format         # prettier --write
npm run verify         # everything above, in one command (test:dist last, after the build)
npm run deploy:staging # wrangler deploy --env staging
npm run deploy         # wrangler deploy (production)
npm run check:deploy      # confirm a develop -> staging deploy; see "Confirming a deploy" below
npm run check:deploy:prod # confirm a staging -> main deploy; checks both production origins, each named explicitly
npm run check:prepush  # review-bench findings on this branch's commits and added lines; runs in pre-push. Checklist: .claude/skills/tc-prepush
npm run check:pr-body  # the PR-body gate on a draft: -- --body-file <path>; CI runs it as the PR Body check
npm run check:redispatch -- --lane <apk|play|testflight> --sha <oid>  # did a native lane build it, and may it be dispatched again? Read-only, never dispatches; runbook §3a step 7
npm run collateral     # pre-fill the seven Collateral surfaces from origin/develop...HEAD; a hint, not a verdict
```

## Architecture — onion layers

```
types → lib → hooks → components → app
```

Styling is layered separately, in `src/app/styles/`:

```
1-primitives.css   raw values, no meaning        (colour primitives: reachable only through layer 2)
2-semantic.css     roles + themes                (the only layer that knows about themes)
3-components.css   component tokens and parts    (colour via layer 2 roles; structural primitives direct)
```

The component layer also has a per-area folder, `src/app/styles/3-components/`
(one stylesheet per screen area, wired in by its `index.css`), beside
`3-components.css`, which stays where it is.

`@layer primitives, semantic, components, utilities` fixes the cascade order
once, so Tailwind utilities always win and a one-off utility stays a safe
escape hatch rather than a specificity fight. Using a _colour_ primitive
directly in a component is the leak this exists to prevent — it is what makes a
theme unswitchable later. Structural primitives (spacing, radius, type, motion)
carry no theme meaning, so component **and app-level** rules read them directly;
only colour, surface and ink must come through layer 2's roles. That is the
rule the files have always followed rather than the one their headers used to
claim (#146); `3-components.css`'s header states it in full, names the one
app-level rule that exercises it (`globals.css`'s `body`), and records that no
linter reads CSS, so it is a convention that is read, not enforced.

No _linter_ reads CSS — there is no stylelint, and knip's project globs are
`ts`/`tsx`/`mjs` only — but the test suite does. **Treat the list below as
examples, not as a set this file keeps current: `grep -rln "\.css\"" tests` is
the source of truth.** It over-matches by one —
`tests/smoke-path-filter.test.ts` lists stylesheet _paths_ as fixtures for a CI
path filter and never reads their contents. Among the readers:
`tests/touch-policy.test.ts`, `tests/notice-bridge.test.ts`,
`tests/share-progress.test.ts` and `tests/guided-ring.test.ts` all read
`3-components.css` — the last two by SLICING a rule block out of it, which is
the trap the paragraph below is about;
`tests/contrast.test.ts` and `tests/theme.test.ts` read layers 1 and 2
(theme.test.ts pins a `--p-cool-950` hex);
`tests/style-bridge.test.ts` reads `globals.css` and `2-semantic.css`; and
`tests/dist-css.test.ts` reads the **built** `dist/assets/*.css`, not a source
layer at all.

So a CSS check is buildable today. **For a CSS rule, read it through `cssRule`
and `declarationValue` in `tests/support.ts`** rather than a local regex:
`cssRule` strips block comments and throws on a missing, ambiguous or empty
rule, and `declarationValue` anchors a property on a declaration boundary, so
the value can be asserted with `toBe` (`tests/take-cap-warn-style.test.ts` is a
short worked example, colour boundary included). A whole-file reader must ignore
comments and match `var(…)` declarations rather than the bare identifier:
`3-components.css`'s own header names the five colour-primitive families in
prose in order to ban them, so an unstripped
`not.toMatch(/--p-(amber|cool|green|red|warn)/)` fails on the header — and the
natural repair is to weaken the pattern until it can no longer catch a real
leak in a rule.

**A comment can move a source-reading test in either direction, and both are
observed, not theoretical.**

- **Red — a comment captures the test.** Round 3 of #529 wrote the share-scrim
  selector into `3-components.css`'s header, and `share-progress.test.ts` —
  which then located its block with a raw `indexOf` over the whole file —
  sliced the comment instead of the rule and went red. Its
  `expect(declarations.length).toBeGreaterThanOrEqual(8)` floor is the only
  reason that surfaced as a failure rather than as an assertion looping over
  nothing. That test now strips comments before it searches (#533).
- **Green — a comment satisfies the test.** This is the quiet one, because
  nothing goes red and review reads the test as guarding the code. #822
  records it by mutation: the recorder-menu erase pin stayed green with a
  decoy comment carrying the arming statements ahead of a live handler that
  erased with no confirmation, and the zoom-gate pin stayed green with
  `windowControlsInert={false} // windowControlsInert={stage.windowControlsInert}`.
  A negated assertion fails safe here; a positive `toContain` or `toMatch`
  does not.

What closes both, learned on that pin family one hole at a time:

- **Strip before you search, with the shared helper for the file's language**,
  never a local regex: `stripComments` / `blankComments` in
  `tests/support.ts` for TS and JS (string-blind — the caller checks the file
  holds no `//` or `/*` in a string), `stripCodeComments` in
  `tests/strip-code-comments.ts` where the file does (it parses first),
  `stripCssComments`, `stripYamlComments`, `stripHtmlComments` and
  `blankGradleSwiftComments`. Bounding a slice fixes where the region ends,
  not prose inside it; a strip anchored to line start misses a `//` that
  trails live code. Each local repair on #822 closed only the form just used
  against it.
- **Where the code is a presentational component, render it instead.** A node
  read through `tests/render.ts` cannot be satisfied by a comment at all —
  `tests/notice-bridge.test.ts`'s `Notice` half and
  `tests/guided-ring.test.ts`'s toolbar half are the examples. A strip is for
  code that cannot be rendered.
- **Keep a non-emptiness floor** on any sliced region — `region` and
  `uniqueIndexOf` in `tests/support.ts` throw on a missing, duplicated or
  empty anchor, which is what turned #529's capture into a visible failure.

Imports never go upward. This is enforced by ESLint `no-restricted-imports` in
`eslint.config.mjs`, not by convention.

**The rule that matters most:** `lib/` must stay free of DOM, Web Audio, and
MediaRecorder. All browser APIs live in `hooks/` (`hooks/audio-io.ts` is the
single audio boundary). That is what keeps the audio core unit-testable in
plain Node, and it is why the test suite can cover cut/paste/insert/export
without a browser or a microphone.

If you find yourself wanting `window` in `lib/`, the code belongs in `hooks/`.

**`lib/` also holds the one string table**, `lib/strings.ts`. It is neither audio
nor storage, and it is down there because imports never go upward: while it sat
in `components/` it was unreachable from `hooks/`, so every sentence a hook
raises was a literal beside the code that raised it (#169). It is pure data and
pure functions, so it compiles under `tsconfig.lib.json` with the rest of the
layer.

**A sentence a hook produces gets out of that one of two ways, and which one
depends on whether the failure is a domain value.** When `lib/` also reasons
about it, the hook emits a **code** and a component words it —
`lib/audio/capture-failure.ts` -> `components/capture-failure-copy.ts` is the
worked example (#700), with a `switch` and a `never` default so a new code
cannot reach a screen wordless, and `lib/takes/close-plan.ts` carries the code
rather than prose. When the sentence simply **is** the state the hook holds — a
`playbackError`, the recorder's mic-refusal `error` — there is no value to
route and no second reader to keep honest, so the hook reads the table
directly. Reach for a code first where a `lib/` module is already in the path;
reach for the table where adding one would mean inventing a union with a single
consumer.

`tests/strings-one-table.test.ts` keeps the literals from coming back: no
fixed sentence in the table may appear again in `app/`, `components/` or
`hooks/`. `lib/`'s own `Error` messages are deliberately outside that check —
they are for whoever reads the failure log, not for the screen, and that test's
docblock names the one pair where the two wordings overlap on purpose. The
second check is the stronger one and the reason a base merge cannot quietly
undo this: every punctuated, non-composed literal in `app/` and `hooks/` must
be one the table holds, so a brand-new sentence of that shape fails as loudly
as a re-typed one. Short labels and parameterised entries are outside both of
those; a third check pins them by exact whole-literal match, for the
save-failed and take-recovery arms and every multi-word fixed label, and says
in its docblock what it still cannot see (#805).
`tests/capture-failure-copy.test.ts` sweeps `hooks/` and `lib/` for the three
capture sentences, skipping the table's own file — holding a sentence is what a
table is for; minting one beside the code that raises it is the defect.

Two more slices of #169 have landed beside these, both in `lib/` and both for
this same reason. `lib/locale.ts` puts `<html lang>`, `dir` and the manifest
language behind one entry, so a second locale is an entry there rather than an
edit in three files. `lib/plural.ts` makes count-varying wording a CLDR table
keyed by category (`Intl.PluralRules`) instead of an English `n === 1` ternary,
with each form a whole phrase carrying `{n}` — so a language with three count
forms, or one that puts its numeral last, adds keys rather than rewriting call
sites.

## Testing

- `tests/` at the repo root, `*.test.ts`, run in the Node environment.
- The audio core and the storage layer are covered. Browser-only paths
  (MediaRecorder, `decodeAudioData`) are **not** covered by automated tests and
  can only be verified on-device. **First on-device run: 2026-08-24, Seth,
  iPhone / iOS 27 beta 6 / Safari** — capture continued while Safari was
  backgrounded and while the phone was locked, and the audio from that period
  was present in the take. That is one device on one pre-release build, and
  **iOS 27 beta 6 is not a shipping release.** **Android has been run.** The
  runs are recorded in `docs/progress_tracker.md`; they are not a finished #245
  sheet, and this file does not say which of them confirmed a defect — read the
  tracker and the issue. The cases in `docs/progress_tracker.md` — a take shorter
  than one 250 ms timeslice, and backgrounding immediately after Stop — are
  still open. Say so honestly rather than claiming coverage that does not exist.
- **Second on-device run: 2026-08-25, Seth, iPhone / Safari (staging pivot
  build).** Record → playback works. Backgrounding mid-take still records, and an
  incoming call mid-take (dialed in via Google Voice) stopped capture but **saved
  the partial take as a playable segment** — the #59 interruption fix, verified
  on iOS. **Backgrounding and interruption are still iOS Safari only** — no Android pass has
  reached interruption or background capture (#245), so #59 and #58 (pagehide)
  remain open for Android. The two cases above (sub-timeslice take,
  background right after Stop) are also still unrun. iOS version not recorded.
- **Background capture is no longer the intended behaviour (#836).** The
  requirements owner decided on 2026-09-24 that switching apps ends the
  recording, so the page becoming hidden (an app switch, a lock) now seals an
  open take the way an interruption does, and nothing restarts on return. The
  two runs above describe earlier builds, where capture continued. The seal on
  hidden has not been run on a device (#245).
- **The export path exists (B7) and the encoder runs in a Web Worker (B8).**
  Share Chapter / Share Book, the worker round-trip (`hooks/mp3.worker.ts`,
  `hooks/mp3-codec.ts`), `decodeAudioData` of a stored MP3, and the
  transcode-on-Finished sweep are browser-boundary code: the gather → encode and
  encode → commit paths are unit-tested in Node through the injected
  `AudioCodec`, but the worker, the share sheet and the decode are verified only
  in a browser or on a device. **Neither has been run on a phone as of
  2026-09-02.**
- **There is a render harness now, and it is narrow on purpose (#197).**
  `tests/render.ts` runs one component through `renderToStaticMarkup` and parses
  the result with `jsdom`, so a test can read the attributes a component's JSX
  actually emits. The Vitest environment stays `node` — the harness brings its
  own document rather than swapping the global one, so `lib/`'s DOM ban and
  `typecheck:lib` are untouched. What it gives is **one render, no effects, no
  `act()`, no events, no layout and no cascade**: enough for a props → attribute
  guarantee (`tests/recorder-status.test.ts`, `tests/control-render.test.ts`),
  and nothing else. Where the CASCADE or the real build is what is under test,
  the answer is still the Playwright suite against `dist/`
  (`e2e/theme-toggle.spec.ts`); where a HOOK's effects or focus are, it is still
  on-device. Existing claims in `src/` and `tests/` still need individual
  review (#549): hook, focus and cascade limitations survive this harness,
  but statements that jsdom or a renderer is absent are now stale. The local
  corrections in this PR do not complete that sweep.
- `fake-indexeddb` backs the storage tests. Reset between cases by **clearing
  every object store**, not by `deleteDatabase`: deletion blocks indefinitely
  while any connection is open, and a harness that resolves on `onblocked`
  silently carries the previous test's data forward.

## Engineering bar

Small rules, each of which has already caught something real here.

**Red first.** A test that has never been observed failing is not a test — it
is a comment that costs CI time. Write it against the broken code and watch it
fail before you fix. Where the code already exists, get the same signal by
mutation.

**Mutation is how coverage is proved.** For any T1 change: break the guard, run
the suite, confirm a test dies. This is not theory — a review found one line
added to `settle()` that left the winning clip permanently unstoppable (issue
#2's exact symptom) while all eleven tests still passed. Line coverage would
have read 100%.

**A gate is tested in both states.** A CI step, a guard script or a smoke
assertion makes two claims: it goes red on the state it exists to catch, and
it stays green on every state the surrounding docs call legitimate, including
the documented _next_ one. Proving only the first half is not a gate. Three
tooling PRs in one week (#215, #232, #256; #270 has the details) each shipped
the first half only: a deploy check whose default origin is staging, so a
production promotion can PASS without production being fetched, and whose
entry guard exits 0 with no output on a path containing a space; a CI grep that
bans `obs/thumbs` in `dist/sw.js` unconditionally while the same PR's test says
jpg must be restored once a reader lands; a smoke assertion comparing
`fitToFrames(...).length` to the count `fitToFrames` guarantees by
construction. Every PR body had a red-first section. The rigor landed on the
pure core and skipped the boundary. So, for any gate: enumerate the legitimate
states and run the gate on each; mutate the thing the assertion claims to catch,
not a helper, and watch the gate itself die; test a gate script's entry path
and defaults, not just its exported function; derive a CI path filter from what
the suite imports, never from issue prose. And a review posted from the
author's own session is an author self-check — never "independent", never
"clean" (#215 carried one that missed all three P2s).

**Never claim verification you did not perform.** No docblock, comment or PR
body may state that something is tested, verified, or checked on-device unless
it was. This has been the single most recurrent defect class in this repo's
review history — three separate passes wrote a false "verified" claim. A test
file's name is a claim too: a file named for a bug, covering only a string
classifier, invites a triage reader to mark a P1 fixed.

**A run's output belongs in a PR comment or the progress tracker, never in a
docblock, a CSS comment or a test name.** Those three cannot be re-stamped at a
new head, and whoever opens the file next reads them as current. A docblock may
link that comment's URL; it may not restate its output. `docs/progress_tracker.md`
**is** the run record, and a dated observation a file needs in order to explain
itself is a reason rather than a run report. This rule binds prose you write or
edit; the sweep of what already violated it finished on 2026-11-05 (#575,
closed), so an instance found now is fixed in the file you are already
editing. Counts go in an assertion, not in prose: a CSS comment quoting its own grep named a count the tree no
longer returns, having counted four comment lines as declarations — one of them
the sentence's own grep string. Do not name an environment: a docblock credited
a pinned Chromium that resolved to a path with nothing at it, so the run it
described used Playwright's own cached browser. Five such sentences shipped
across three PRs in one day — those two, a docblock claiming both assertions
were observed red when the first `expect` throws and the second never
evaluates, and two PR-body tallies a fresh checkout does not reproduce. Where
such a claim must change, **prefer deleting it to restating it**: of ten
repairs attempted that day, the only one that never needed re-correcting was
the one that removed a claim.

**"At the head this docblock ships on" is unverifiable by construction.** The
head moves with the commit that carries the sentence, so there is no head at
which the sentence can be checked. It reads as maximally precise and cannot be
falsified.

**A known-stale claim is worse than an unknown one, because it is being relied
on while it waits.** This file said Android had never been run; the staleness
was logged and deferred to the issue that would rewrite it "once the protocol
runs"; that sheet was never finished, the deferral was never revisited, and the
false sentence went on propagating into every agent's context, because that is
what AGENTS.md does. Correct a false claim where you find it, and prefer
deleting it to restating it. Deferring is available only when the claim is
quoted at several sites that have to move together and the deferral names the
issue that moves them — #525 is the standing example (#575 was another, now
finished). A single false sentence does not qualify.

This applies to **living instructions** — this file, `CONTRIBUTING.md`, the
runbooks, docblocks, CSS comments. It does **not** apply to a dated entry in
`docs/progress_tracker.md`: that file is append-only and newest-first, so a
sentence inside an entry is judged as of that entry's date and is superseded
by a later one, never edited in place. "Android has still never run" in a
2026-09-12 entry was true on 2026-09-12; rewriting it would destroy the reason
that session's next step was the first Android pass.

**Recordings belong to the language community that made them.** Any future
use of recordings beyond that community's own work, such as training a
language model or other data collection, is opt-in and clearly explained to the
people recording. The wording and the author's reading of its consequences are
in [ADR 0012](docs/decisions/0012-recordings-belong-to-the-community.md), which
the requirements owner marked Accepted on 2026-10-19 (S15). The owner has
defined "the community" as the team that made the recording and has said the
principle stays internal for now (the ADR records both); read it before scoping
such a feature. The acceptance covers the principle's wording, not the author's
reading of its consequences, which stays a reading.

**Idempotency is a property, not a policy.** Every write is safely re-runnable
or documented as to why not. In practice that means: get-or-create in **one**
transaction, never two; append-only migrations. `ensureObsChapter` is the
counter-example currently in the tree.

**An async re-read never overwrites a known value with a stale or unknown
one.** For each async read that writes state, ask what happens when the result
is stale, unknown or a no-op; keep the known or landed value. #1012: a quota
retry whose free-space re-read came back unknown erased a known baseline and
held the segment out for the rest of the page.

**A control goes busy before the first `await` in its handler, not after.**
Otherwise a second tap, a second pointer or another control acts on
half-finished state. #1013: the phone check's Close and Start stayed live
while it awaited `transcodeSweepSettled()`, so a closed screen's run could
still start measuring.

**Errors have a channel before they have copy.** An unhandled rejection must
reach an error boundary and a single sink — `console.error` is not a channel on
a phone in a village. The channel itself is now built end to end: the boundary
and the funnel (`hooks/report-failure.ts`, #188), and the funnel's durable
destination (#205) — a bounded log in the same IndexedDB the recordings live
in, marked state-in-place on the Books `≡` control and carried off the phone
through the OS share sheet. `console.error` is kept beside it, not replaced by
it: it is still the fastest read on a maintainer's desk, and the only one left
if the durable write is what failed.

**The channel being built is not the same as the app being wired into it, and
this file will not blur the two.** What reaches the funnel today is: uncaught
errors and unhandled rejections (`app/install-failure-listeners.ts`,
`"uncaught-error"` and `"unhandled-rejection"`), render
throws (`components/error-boundary.tsx`), encoder health and recovery
(`hooks/mp3-codec.ts`, `"encoder-health"` and `"encoder-recover"`), the
transcode sweep (`hooks/finish-transcode.ts`, `"transcode-sweep"`, the
per-segment `"transcode-segment"`, a segment the speech compressor refused
`"transcode-compressor"` (#1873, which lights ≡ by the default: the segment
stays unfinished as PCM and is refused again on every sweep, and only a defect
can cause it), and the stall accounting
`"transcode-stall-accounting"`), share _prepare_ (`hooks/share-flow.ts`,
`"share-prepare"`), a share's zip spool that could not
be deleted afterwards (`hooks/archive-spool.ts`, `"share-spool-release"`,
#1003), a book's Scripture Bundle build that failed on a read, write or zip
error (`hooks/use-book-export.ts`, `"book-export-bundle"`, #1457), the
recorder's own guards and bounds
(`hooks/use-recorder.ts`: `cancel()`'s native `stop()` guard
`"recorder-cancel-stop"` #474, `start()`'s resume rejection
`"recorder-start-resume"` #470 and its 1000 ms bound firing
`"recorder-start-resume-timeout"` #475, an interruption that leaves the native
recorder still active `"recorder-interrupted-active"` #478, and a native
`stop()` throwing inside `stop()`'s own flush `"recorder-stop-flush"` #485 —
which seals the slices already in hand and rides the `StopResult`, so it
never reaches the backstop below — and a track `stop()` that throws while the
mic stream is released `"recorder-release-track"` #479, and a take sealed at
the 20-minute cap `"recorder-take-cap"` #1005 — written at the seal, before
the recorder sheet's commit saves the take, like the capture-stalled row
below; not a failure, but the one durable record that a take was cut, so it goes out with the report
and does not by itself mark the Books `≡` (`lib/failure-marker.ts`; DRI on
#1076: "Log it, don't light ≡ (Recommended)"), and a take sealed because
the level tap read exact silence on a moving clock with no track or recorder
event `"recorder-capture-stalled"` #1294 — written at the seal, before the
recorder sheet's commit saves the take, so a save that then fails has its own
`"save-take"` row; the alarm case,
requirements owner on R13: "A visible “recording stopped” state that saves
what was captured"; this one does light ≡), the level tap's clone
track throwing on its own `stop()` (`hooks/audio-io.ts`,
`"recorder-tap-clone-stop"`, #479), `stopRecording`'s commit-path backstop
(`hooks/use-audio-session.ts`, `"recorder-stop-backstop"`, #480), a failed
save (`hooks/use-save-take.ts`, `"save-take"`, #456), a failed write or
delete of the held take's pending row, or a hold that found another take's
row and so kept no safety copy (same file, `"pending-take-write"`,
`"pending-take-delete"`, #38), a save refused because the take was already
discarded, or a replayed take refused and its audio dropped, the row naming
the refusal, the verdict and the recorded length (same file and
`hooks/replay-pending-takes.ts`, `"pending-take-refused"`, #38, #1562),
a waiting take the
launch replay saved (same file, `"pending-take-replayed"`, #38) — not a
failure, but the one durable record that a waiting take existed and was
saved, written only when the replay's commit saved its audio, so like the
take-cap row it goes out with the report and does not light `≡` (the DRI's
pick on PR #1706,
<https://github.com/unfoldingWord/tc-mobile/pull/1706#issuecomment-6425490363>:
"A: one text round + log row (Recommended)"), a failed book delete
(`hooks/use-books.ts`, `"book-delete"`, #456), a failed erase
(`hooks/use-erase-segment.ts`, `"erase-segment"`, #456), a failed
segment rename (`hooks/use-chapter-segments.ts`, `"segment-rename"`, #591), a
failed chapter reorder (`hooks/use-books.ts`, `"chapter-reorder"`, #953), a
failed book reorder (`hooks/use-books.ts`, `"book-reorder"`, #338), a
failed segment reorder (`hooks/use-chapter-segments.ts`, `"segment-reorder"`,
#953), a failed segment delete, through the store's own `deleteSegment`
(`hooks/use-chapter-segments.ts`'s optimistic list delete, called from
`segments-screen.tsx`'s row menu — the chapter view, #1104's placement)
(`"segment-delete"`, #590 — this briefly had a second call site,
`hooks/use-delete-segment.ts`'s recorder-menu delete, PR2 of #590/#1080; #1104
(the requirements owner's 2026-09-26 decision, "the menu inside the segment
editor (recorder) shows Erase only") pulled Delete back out of the recorder's
≡ menu entirely, so that hook and its call site are gone, and this context is
back to one caller), a failed book
cover-colour write
(`hooks/use-book-cover-colour.ts`, `"book-cover-colour"`, #957),
the Export project language ask's failed write and failed list load
(`hooks/use-language-ask.ts`, `"book-language"` and `"language-list"`, #1492), a failed licence write from Share Book's ask (`hooks/use-licence-ask.ts`, `"book-licence"`, #1455),
the book menu's failed provenance read (`components/books-screen.tsx`,
`"book-provenance-read"`, #1747, logged and not lighting `≡`: the Licence
tile stays hidden and the next open reads again),
playback's own
resume bound in `playSamples` (`hooks/audio-io.ts`: a `resume()` rejection
`"playback-resume"`, and the fail-closed gate that still finds the context
unusable after the resume await — `"playback-resume-timeout"` when the
1000 ms bound was what ended it, `"playback-resume-unusable"` when an
earlier rejection did or a fresh interruption arrived during the post-fill
yield, #469; and, when such a Play drops the shared context so the next
Play gets a fresh one, a failed `close()` of it, `"playback-context-close"`,
#1213), the catch sites around it in `hooks/use-audio-session.ts`
(`"playback-take"`, `"playback-buffer"`, and a segment whose audio is
missing, `"playback-dangling"`, #1213; each skips the #469 error, whose row
`playSamples` already wrote), chapter play (`hooks/chapter-player.ts` and
`hooks/use-chapter-play.ts`, `"chapter-play"`: its playlist read, its hand-offs
and its in-tap `resumeAudioContext()` rejection, #1468, #1559; the hide-path
pause is wrapped so a throw is reported under the same context and the context
drop still runs), a take Play's own in-tap `resumeAudioContext()` rejection
(`hooks/use-audio-session.ts`, `"playback-tap-resume"`, #1559), the same in-tap
resume on a buffer Play (`"playback-buffer-tap-resume"`) and on sheet open
(`"sheet-open-resume"`) — both logged but **not** lighting the Books `≡` marker
(the DRI's pick, verbatim, "Log only, no ≡ (Recommended)",
<https://github.com/unfoldingWord/tc-mobile/pull/1692#issuecomment-6421765458>:
a routine iOS event;
`RESUME_FAILURES_LIGHT_MARKER` in `lib/failure-marker.ts`) —
`startRecording`'s catch (`"recorder-start"`, which does light it), a share
whose send failed (`hooks/share-flow.ts`, `"share-send"`), the recorder
sheet's commit and exit nets and recovery panel (`components/recorder.tsx`: the
Stop-commit net `"recorder-commit-stop"`, the close-commit net
`"recorder-commit-close"`, the no-capture tail net `"recorder-close-tail"`, a
failed save of a recovered take `"recorder-recovered-save"` and a recovered
take's share refused `"recorder-recovered-share"` — all five light `≡`,
because a recording could be lost or stranded; and a refused Finished change
`"recorder-finished-flag"`, which is logged but does **not** light it: the sheet
says so in place and nothing is lost), the editor's dropped edit
(`hooks/use-segment-editor.ts`, `"recorder-edit-apply"`, logged and not
lighting `≡`: the edit is dropped, the saved audio and history are unchanged),
a system Back whose `requestClose()` rejected (`hooks/use-nav-stack.ts`,
`"recorder-close-rejected"`, which lights it), a Back that found the recorder
screen with no recorder handle (same file, `"recorder-back-no-handle"`, which
lights it: the Back did nothing and whether the take was committed is not known
from there; the row carries an `Error` built at the site, there being no cause),
the resume fired by a load panel's "Try again" tap being refused
(`hooks/use-recorder-segment.ts`, `"recorder-segment-resume-retry"`, logged and
not lighting `≡`: the re-read goes ahead regardless and a refused resume is a
routine iOS event), a shared context that reports `"running"`
while its clock stands still (#1251, `hooks/audio-io.ts`: a Play whose
clock did not move within 1000 ms of starting, `"playback-clock-stalled"` —
that Play fails and drops the context, and the catch sites above skip its
error the same way; the level tap seeing it during a take,
`"recorder-tap-clock-stalled"`; and the page becoming visible again with the
clock still stopped, `"audio-clock-stalled-on-return"`), the tester-only phone check (`hooks/phone-check-probes.ts`,
`"phone-check"`, #1009: a probe that throws, and a `sessionStorage`
breadcrumb or saved result that cannot be read or written — a failed memory-ceiling
allocation is the measurement, not a failure, and is not reported), a
licence text in Menu → About & licenses that fails to load or comes back as
HTML (`components/about-panel.tsx`, `"about-licence-text"`, #823), a lazy
chunk that would not load after an update (`hooks/stale-chunk-reload.ts`,
#1421 O1: `"stale-chunk-reload"` when the page reloads once for it — not a
failure, so it does not light ≡ — and `"stale-chunk"` when no reload is
allowed: already reloaded once for this build, or audio held only in memory),
the load and write paths the Books and chapter screens run through
(`hooks/use-books.ts`: `"books-load"`, `"books-create"`, `"books-add-chapter"`,
`"books-rename"`; `hooks/use-chapter-segments.ts`: `"chapter-load"`,
`"chapter-add-segment"`, `"chapter-rename"`, `"chapter-set-finished"`), the
template library (`hooks/use-template-library.ts`: `"template-load"`,
`"template-create"`), the recorder screen's segment read
(`hooks/use-recorder-segment.ts`: `"recorder-segment-load"` and
`"recorder-segment-reload"`), the launch replay's read of the waiting-take
store (`hooks/replay-pending-takes.ts`, `"pending-take-read"`), the Android
Back-button bridge (`hooks/use-nav-stack.ts`: `"native-back-handler"`,
`"native-back-exit"`, `"native-back-remove"`, `"native-back-listener"`), the
native shell's service-worker cleanup (`hooks/register-service-worker.ts`:
`"native-sw-unregister"` and `"native-sw-cache-cleanup"`), a storage-pressure
listener that threw (`hooks/use-storage-pressure.ts`,
`"storage-pressure-bump"`), a preference that could not be saved
(`hooks/use-settings.ts`, `"use-settings: persist"`; `hooks/use-theme.ts`,
`"use-theme: persist"`), the native shell's system bars not taking the
theme's style (`hooks/system-bars.ts`, `"system-bars-style"`, #1973, written
once per page and not lighting `≡`: the bars keep their previous style and
nothing is lost), and the log's own share and clear paths
(`hooks/use-failure-log-share.ts`: `"failure-log-share-prepare"` and
`"failure-log-share-send"`; `hooks/failure-log.ts`: `"failure-log-clear"`). Each of the contexts added to this paragraph on
2026-11-02 lights ≡, since none is in `lib/failure-marker.ts`'s lists, and no
issue is cited for them here. `SaveFailed` now
carries the same `SendLogControl` the crash screen does (#456, moved into
its own module, `components/send-log-control.tsx`, so both screens share one
implementation) — `DatabasePanel` still does not: #456 itself calls that a
design call, since an unreachable database cannot read its own log either,
and that is different work from wiring the funnel. **`SaveFailed` pauses the
module-scoped transcode sweep while mounted** (#514), then resumes it on
unmount. Requests made during the pause are held in `requestedDuringPause`,
so a successful Finished retry still gets its conversion after recovery.
This pause is reversible; the crash screen's `quiesceTranscodeSweep()` remains
one-way because that screen exits through reload. An encoder turn already
in flight can still finish and write one failure entry before the pause takes
effect; pausing is not cancellation of that turn.
The last `console.error`-only sinks in `hooks/use-recorder.ts` now write a
row too: the microphone not opening
in `start()`'s catch (`"recorder-mic-refused"` for a `NotAllowedError`,
`"recorder-mic-start"` for anything else, the cause as thrown so the row
names the DOMException), the level meter failing to open
(`"recorder-tap-open"`), the foreground resume mid-take
(`"recorder-foreground-resume"`) and `retryDecode()`'s resume
(`"recorder-decode-retry-resume"`). The last three keep their existing
`console.error` beside the row; the start row logs only through
`reportFailure`'s own console line. Which of them light ≡ is
`lib/failure-marker.ts`'s, on the in-tap resume pick's rule above: the refusal and the two
resumes are logged only; `"recorder-mic-start"` and `"recorder-tap-open"`
light it. What is still **never written down** is the recorder sheet's own
Stop notice (`captureFailureText` in `components/recorder.tsx`), which calls
neither `console.error` nor `reportFailure`: it only sets the on-screen
copy, and `start()`'s "recording is not supported" line, which is a
capability check with no cause. So do not describe the log as holding
"anything that went wrong":
`docs/training/facilitator-runbook.md` §5 names both halves for facilitators
and this paragraph is the engineering copy of the same list.

The _presentation_ stays deliberately thin, and that is the standing rule, not
a gap: this UI is for people who may not read, so a text toast is close to
useless and raw browser exception text on screen is a defect (#172). Prefer
state-in-place — the control itself shows the condition — over a message
bubble, and let a log's entries LEAVE the phone rather than be rendered on it.

**No sprawl, no duplicates, no stubs.** Nothing shipped that nothing uses;
nothing stubbed "for later."

`knip` enforces the mechanical half, in `npm run verify` and in CI, scoped to
**files, dependencies, unlisted imports, exports and exported types**. Exports
were added 2026-08-24; before that the gate had never checked them and nineteen
dead ones were passing.

An export that is genuinely dead now but that a named pivot batch wires up
carries a `@pivotpending` JSDoc tag, which knip honours.

**The tag must name a tracking issue, and the batch when a batch owns it.** A
tag need not cite a B-batch — a bare issue or open question is allowed (the OBS
media cache, tagged against #1 and Q4, was that example until B0 deleted it;
every remaining tag is now batch-owned). An export with **no** issue behind it
does not get a tag; it gets deleted. An
untagged unused export fails CI, and a tag without a reason is worse than the
export it hides.

**The tag is one alphabetic token on purpose.** knip parses tags with
`/[a-zA-Z]+/` and keeps only the first run, so a hyphenated `@pivot-pending`
is stored as `@pivot` — which would silently ignore _any_ future export tagged
`@pivot`-anything. Do not reintroduce a hyphen here.

**Blind spots remain. Do not read a green knip as "no dead code."**

1. **A `src/` module imported only by a test looks used.** `tests/**` is a knip
   entry point, so a test import satisfies the `files` check. This is how 372
   lines of timing seam plus 494 lines of its tests survived to be deleted by
   hand. knip cannot tell that from `lib/audio/edit.ts`, which is the engine
   B5 will consume — so the judgement stays human.
2. **No linter or dead-code check reads CSS.** knip excludes it
   (`.css — Compiled extension excluded by project`) and there is no stylelint.
   An orphaned custom property or component token is invisible to both; only
   the tests that read the stylesheets (see "Architecture — onion layers")
   can catch one, and only for what they pin.
3. **A module whose namespace object is used as a whole has no checkable
   exports.** A namespace object passed as a value, spread, or kept from an
   `await import()`, in `src/` as well as in tests, makes knip treat every
   export of that module as used, so a dead export there passes. Property
   access (`ns.name`) does not: knip still reports the unused export.
   `tests/pending-interleave.test.ts` was the incident that found it (#1863):
   an export used only inside its own file went unreported. Prefer named
   imports, or property access, for a module whose exports knip should check.
   Where the caller needs the module value itself, keep the namespace object
   and treat that module's exports as unchecked: a green knip says nothing
   about them. Named imports do not close blind spot 1 either; the module
   still looks used.

What it does catch, on its first run: an unused `zustand`, an unused
`lucide-react` that this document itself claimed was the icon library, and three
dead barrel files.

**The onion rule and the DOM ban are enforced, as of 2026-08-24.** Both were
prose until then. `no-restricted-imports` now matches relative specifiers as
well as `@/`-aliased ones, and `no-restricted-globals` bans the browser globals
from `src/lib/**` — a probe file in `src/lib/audio/` using `AudioContext`,
`document`, `window` and `navigator` previously produced zero ESLint and zero
`tsc` diagnostics. The ban catches value references; a type-position reference
is caught by `npm run typecheck:lib`, which compiles `src/lib` and `src/types`
against `tsconfig.lib.json` with no DOM lib — in `verify` and in CI. **That gate
has a named residual:** `"types": ["node"]` brings Node's own web globals, so
`Navigator` and `Storage` type-check inside `lib/`. Deliberate — both run in
plain Node and in a Worker, which is the property this rule protects — and
`tests/lib-boundary.test.ts` asserts what fires and what does not, so the line
cannot drift silently. Note `.husky/pre-commit` runs only `npm run typecheck`;
the DOM-free pass is `verify` and CI. `scripts/**/*.mjs`
are linted too — they matched no config block and ran with zero rules while
fetching over the network and writing 598 files into `public/`.

**`react-hooks/refs` has a named blind spot too (#212).** ANY nested function
defined inside a `catch (cause) { ... }` block that references `cause` —
a `setState` updater is the shape found so far, but nothing about `setState`
specifically is required — anywhere in a hook's body makes
eslint-plugin-react-hooks 7.1.1's analysis bail out on that hook, silencing
every rule that depends on it, `refs` included, for that hook only (a second
hook in the same file is unaffected). This is how `src/hooks/use-save-take.ts`
carried a real render-time `ref.current = x` write clean through
`npm run lint` until PR #180 simplified `commit` and the write started
failing. `tests/react-hooks-refs-gate.test.ts` pins both halves: a plain ref
write fires, and the bail-out shape stays silent — so a plugin upgrade that
fixes it fails that test instead of the gate quietly narrowing again. **That
test lints only synthetic probes, never `src/`** — it does not sweep the tree
for a live occurrence. It has needed a manual sweep twice, not once:
`use-save-take.ts` (closed by #213) and `src/hooks/use-books.ts`'s load
effect (found by George round 3 on #433, closed there by the same hoist). Do
not treat a green `npm run verify` as proof the tree is clean of this shape.

**Do not ramp up before it is needed.** Every rule above pays for itself now.
A rule that will pay off after October can wait until after October.

## Branches and deployment

```
feature  ->  develop  ->  staging  ->  main
             (default)    (staging)    (production)
```

| Branch      | Purpose                                              | Cloudflare deploys       |
| ----------- | ---------------------------------------------------- | ------------------------ |
| `feature/*` | one change                                           | preview version, own URL |
| `develop`   | **default.** Local and dev testing; where work lands | preview version, own URL |
| `staging`   | what testers and facilitators use                    | `tc-mobile-staging`      |
| `main`      | production                                           | `tc-mobile`              |

Work is cut from `develop` and merged back by PR. Promotion is `develop` ->
`staging` -> `main`, each by PR. **The `staging` -> `main` PR is the production
gate.**

Merge a promotion PR with a merge commit and GitHub's subject left as is. The
APK and TestFlight lanes build on push only when the tip is `Merge pull request
#N from unfoldingWord/<head>`, with `develop` or `release/*` onto `staging`,
`staging` or `release/*` onto `main`. A squash or rebase merge, an edited
subject, or a hotfix branch not named `release/*` merged straight to `main`
gets a preflight notice and **no native build**; the DRI dispatches the lane by
hand (`docs/native/README.md` §4a, §5a).

### Versions and milestones

`package.json`'s `version` is the build number, and it moves in exactly one
place. Decided 2026-09-02, when the repo stopped being solo.

- **A feature or fix PR never touches the version.** With several contributors
  and three to six PRs a day, a bump in every PR is a guaranteed conflict on
  `package.json` and records nothing the merge commit does not.
- **One `chore(release): vX.Y.Z` PR per `develop -> staging` promotion bumps
  the patch** — daily, whenever there is something to promote. Its body lists
  the PRs it carries (#131 is the shape). Patch numbers are not capped;
  `0.1.30` is fine. **After the merge deploys, run `npm run check:deploy` and
  paste the PASS line into `docs/progress_tracker.md`** — v0.2.10 (#775)
  promoted without this and went unrecorded until a 2026-09-24 PR audit
  caught it (#839, #840 R7); the confirmation belongs in the tracker at
  promotion time, not reconstructed after the fact.
- **Sprints are two weeks, Monday 00:00 → Sunday 23:59 UTC**, numbered from
  project day 1 (the initial commit, Sat 2026-08-22). Sprint 1 ran 08-22 →
  09-06 (16 days, the only odd one); Sprint 2 = 09-07 → 09-20, Sprint 3 =
  09-21 → 10-04, Sprint 4 = 10-05 → 10-18, Sprint 5 = 10-19 → 11-01. Decided
  2026-10-05 by the DRI (`docs/progress_tracker.md`, that day's "Sprints").
- **A minor is cut for testers at one sprint's end and goes to production at
  the next sprint's end.** 1.2 is the worked example: cut from `develop` at
  Sprint 5's end (DRI, 2026-10-28: "Cut 1.2 from develop"), promoted
  `staging -> main` at Sprint 6's end (DRI, 2026-10-28: "11-15, Sprint 6 end
  (Recommended)"). The `staging -> main` promotion goes to the DRI as a
  go/no-go and tags `main` with the version it ships. A production hotfix
  between sprint ends is a patch on the shipped minor.
- **A no-go carries the minor forward** (DRI, 2026-10-30: "Carry it forward
  (Recommended)"). Production stays on its current version. The held version
  `X.Y.Z` is promoted at the next go as `X.Y.(Z+1)` on a new release branch,
  even when no fixes landed (DRI, 2026-11-02: "Always cut a patch bump"); the
  held branch is never reused. No extra minor is cut for it. The sprint
  milestone closes as normal, and its description records the no-go and the
  held version.
- **One GitHub milestone per sprint, due on its last day; sprint milestones
  replace version milestones.** Titles read
  `Sprint N (YYYY-MM-DD → YYYY-MM-DD) — vX.Y.0`, for example
  `Sprint 6 (2026-11-02 → 2026-11-15) — v1.3.0` (DRI, 2026-10-30: "Always
  YYYY-MM-DD"). The version is the minor cut for testers at that sprint's end
  (DRI, 2026-10-30: "Staging-cut rule, shift all"); a closed sprint that cut
  nothing carries no version. **Every closed issue and merged PR goes in the
  milestone of the sprint it closed or merged in.** Each sprint milestone's
  description records what shipped in it. Tags and GitHub Releases are the
  version record.
- **Every open issue carries a milestone:** the current sprint if it was
  pulled in, **Backlog** otherwise. File new issues into one. An issue is
  pulled in when it was planned into that sprint or work on it has started:
  a scope comment, a branch or a PR (DRI, 2026-10-30: "Planned or started
  (Recommended)"). At sprint end, anything still open in the sprint moves to
  the next sprint or Backlog explicitly, never silently.
- **A tester build is a GitHub pre-release tagged `tester-build-vX.Y.Z`**
  (the 1.0.0 release candidates were `tester-build-v1.0.0-rc.N`), with the
  APK and its QR code (`docs/native/README.md`, #629). The older
  `android-release-v*` tags stay as published.

### Cloudflare Workers Builds owns deployment

No Actions workflow deploys the **PWA**. The four web-deploy workflows were
deleted to remove a real collision: Cloudflare and Actions would otherwise both
deploy on the same triggers, to different targets — two preview deploys per PR
and two deployments per merge. The only deploy workflows in `.github/` are the
three **native** lanes — the iOS TestFlight lane (`ios-testflight.yml`, a
native build to App Store Connect, `docs/native/README.md` §4a), the Android
APK lane (`android-apk.yml`, a signed release APK attached as a run artifact,
§5a), and the Google Play lane (`android-play.yml`, a signed .aab uploaded to
a Play testing track, `docs/native/play-store.md`). All three fire on push,
to `staging` and `main` only — the APK and TestFlight lanes build only when
the pushed tip is a promotion merge, and keep `workflow_dispatch` for a manual
rebuild from one of those two branches (#1281; they were
`workflow_dispatch`-only under #262 and #318). Each ships a native bundle,
never the PWA, and holds no Cloudflare credentials, so none can collide with
Workers Builds. Do not add a push/PR job that deploys the **PWA**.

Workers Builds is configured **per Worker**, so the same repository is
connected twice:

| Worker              | Production branch | Deploy command                      | Non-production builds |
| ------------------- | ----------------- | ----------------------------------- | --------------------- |
| `tc-mobile`         | `main`            | `npx wrangler deploy`               | **off**               |
| `tc-mobile-staging` | `staging`         | `npx wrangler deploy --env staging` | **on**                |

Non-production builds are enabled on **one** Worker only. With both on, every
push to `develop` triggers two preview builds of the same commit.

**Production serves on two origins, and both are deliberate** (#1295, decided
2026-10-02): <https://tcmobile.app>, the custom domain — the address the store
listings and new browser users get — and
<https://tc-mobile.unfoldingword.workers.dev>, the `tc-mobile` Worker's own
URL, which stays live with **no redirect**. The DRI first connected the
domain through the Cloudflare dashboard; `wrangler.jsonc` now declares it
too, as `routes: [{ pattern: "tcmobile.app", custom_domain: true }]` on the
top-level (production) block, so a deploy from the file alone carries it. The
route reaches production at the next `staging -> main` promotion, when
Workers Builds deploys `main`; a PR deploys nothing. Three lines in that file
are load-bearing, and each has a comment saying why:

- `workers_dev: true` stays **explicit** on the production block. Wrangler's
  default for it flips to `false` as soon as `routes` is non-empty, so
  deleting the line would silently turn the workers.dev origin off.
- `env.staging` sets `routes: []`. `routes` **is** inherited by named
  environments (unlike `assets`), and wrangler's own config validation warns
  that deploying an environment that inherits a custom domain "will reassign
  these custom domains away from the top-level Worker" — a staging deploy
  would steal tcmobile.app. The empty array is the override that warning
  recommends.
- Nothing redirects workers.dev to tcmobile.app, and nothing should. Browser
  storage is per origin: recordings made at the workers.dev URL — in a tab or
  an installed PWA — exist only in that origin's IndexedDB, tcmobile.app opens
  empty, and the app has no import. A redirect would hide people's
  recordings, not move them. The native apps bundle their assets and are
  unaffected.

`www.tcmobile.app` is **not** a route. A second custom domain would be a third
storage origin with the same split, for no gain; Cloudflare's own custom-domain
doc says a Worker on the apex "will not receive requests sent to
`www.example.com`" and points at a redirect rule instead. So www is a
dashboard redirect rule (www → apex, 301) that the DRI owns, like the DNS; it
is not in this file.

Add `docs/**` and `*.md` to Cloudflare's **Exclude paths** on both, or every
documentation commit burns a build.

Cloudflare account **unfoldingWord**. The
API token lives in Cloudflare's build settings, **not** in a GitHub secret —
Actions does not deploy the PWA, so it needs no Cloudflare credentials (the
TestFlight lane authenticates to App Store Connect with its own secrets, and
the Android lane signs with its own keystore secrets — neither is Cloudflare's).
Besides `ci.yml` and `dependabot.yml`, `.github/` holds the three native
lanes, `ios-testflight.yml`, `android-apk.yml` and `android-play.yml`, and
`pr-body.yml`, which runs the PR-body gate (`scripts/check-pr-body.mjs`, see
"Issue pipeline") on every pull request. It deploys nothing, holds
`contents: read` only, and is its own workflow so that a body or title edit
re-runs it without cancelling `ci.yml`.

### Confirming a deploy and rolling one back

A merged promotion PR is not a deployed build (#143 was exactly that: green on
GitHub, never deployed). This is the machine-checkable version signal and the
runbook for undoing a bad one.

**The version signal.** Every build emits `dist/version.json` (a small Vite
plugin in `vite.config.ts`, `generateBundle`, reusing the same `pkg.version`
and `buildSha` the build stamp in About uses) —
`{ "version": "0.1.x", "sha": "<short sha>", "builtAt": "<ISO timestamp>" }`.
It is deliberately not a build asset the PWA precaches (`.json` is outside
`workbox.globPatterns` in `vite.config.ts`), so fetching it always reaches the
origin, never a cached copy. `navigateFallbackDenylist` in the same Workbox
config (round-3 George #2) keeps that true for a browser _navigation_ to
`/version.json` too, not just `check:deploy`'s script-side fetch — without it,
Workbox's SPA-shell fallback would intercept a navigation there on an
installed PWA even though `.json` was never precached.

Each promotion type has its own explicit command — **the two are not
interchangeable**, and the production one is deliberately not just "the same
command with a different URL pasted in" (round-1 George G2: a bare
`check:deploy` run from a checkout still pointed at staging silently PASSed
for what should have been checking production, because the default origin is
always staging and nothing forced a promoter to say otherwise):

```bash
# develop -> staging: bare command, defaults to the staging Worker.
npm run check:deploy                        # expected sha from origin/staging
node scripts/check-deploy.mjs <origin> --sha=<short-sha> --version=<x.y.z>

# staging -> main (production, the highest-stakes gate in the repo):
# --require-origin makes the script itself refuse to run without an explicit
# origin, so this can never silently fall back to checking staging instead.
npm run check:deploy:prod                   # expected sha from origin/main
node scripts/check-deploy.mjs --require-origin --origin=<url> --sha=<short-sha> --version=<x.y.z>
```

**Which sha is compared, and how the check keeps it fresh itself.** Cloudflare
Workers Builds deploys the promoted branch's tip — for this repo's merge-PR
promotion flow, that tip is a **merge commit**, not the feature/develop
branch tip a promoter's local checkout usually has `HEAD` on (round-3
George #1: `docs/progress_tracker.md`'s append-only, newest-first log means a
line-number citation drifts as soon as a newer entry is prepended above it
(#443 item 2), so cite by heading instead — its **"2026-09-03 (evening) —
v0.1.12 promoted and verified on staging; the microphone report resolved
outside the app"** entry recorded the v0.1.12 `develop -> staging` promotion
(#202) as merge commit `afdfa6e`, not develop's pre-merge tip `7152289`). So
the bare commands above do **not**
compare against local `HEAD` by default: for the staging and production
default origins, `resolveExpectedSha()`/`resolveExpectedVersion()`
(`scripts/check-deploy.mjs`) read the corresponding **remote-tracking ref**
instead — `origin/staging` for `check:deploy`, `origin/main` for
`check:deploy:prod`. Falling back to local `HEAD`/this checkout's
`package.json` (and printing why) only ever happens for an origin that
**isn't** one of the three known origins — staging, and production on
either `workers.dev` or `tcmobile.app` — (a hand-typed preview-Worker
URL) — there is no promoted branch to be stale there. For a known origin,
see the fail-closed behavior below: nothing falls back.

Earlier drafts of this section said to run `git fetch origin` yourself
before either bare command — a **documented** prerequisite the gate itself
did nothing to enforce, and a promoter who forgot it (merging the promotion
PR on GitHub without ever fetching locally) on a checkout where Cloudflare
_also_ failed to deploy got a **false PASS**: the stale local ref and the
also-stale deployed build happened to agree, and neither reflected the new
promotion (the exact #143 failure mode this check exists to catch — found
in this PR's takeover round of dual review, Frank P1). The check now runs
that fetch itself, scoped to the one branch it's about to read
(`git fetch origin staging` / `git fetch origin main`, with an explicit
destination refspec so it updates the remote-tracking ref even on a
`--single-branch` clone), before resolving either half — and **fails
closed** if the fetch itself fails, if the ref still can't be resolved
after a successful fetch, or if the ref's `package.json` can't be read,
rather than silently falling back to whatever the local ref or working
tree already had. The fetch is skipped only when **both**
`--sha=<short-sha>` and `--version=<x.y.z>` are given explicitly — there is
then nothing left to resolve from the ref. Giving only one of the two still
triggers the fetch, to resolve the other half.

**The fetch also refuses to trust a non-canonical `origin`** (round-2
George P2). A fork's `origin` copies `staging`/`main` at fork time, and an
unrepointed pre-transfer clone's `origin` may not track this repo at all
(see "The transfer broke Cloudflare Workers Builds" below) — either way,
the fetch above would otherwise succeed against that stale branch and let
a stale deployed build coincidentally match it, the exact #143 false PASS
this check exists to close, just moved one level up the trust chain.
Before fetching, the check runs `git remote get-url origin` and fails
closed unless it resolves to `https://github.com/unfoldingWord/tc-mobile`
(https or ssh, with or without `.git`). Repoint `origin` (see the transfer
section) if this check fails on a clone that should be trusted.

`check:deploy:prod` is `node scripts/check-deploy-prod.mjs` (`package.json`),
a wrapper that runs the checker once per production origin, each with
`--require-origin` and the origin fixed —
`https://tc-mobile.unfoldingword.workers.dev`, the `tc-mobile` Worker's own
URL, then `https://tcmobile.app`, the custom domain (#1295) — and **forwards
the promoter's arguments to every run**. It is a script and not a shell
`&&` chain because `npm run … -- <args>` appends `<args>` to the end of the
script text, so in `a && b` only `b` sees them: `-- --sha=<previous>
--version=<previous>`, the rollback-confirmation form, would have bound only
to the custom-domain run while the workers.dev run compared against
`origin/main` and PASSed on the build just rolled away from. The first run
proves the Worker deployed; the second proves the route in `wrangler.jsonc`
still reaches it. `remoteRefForOrigin` maps both origins to `origin/main`
(`PROD_ORIGIN`, `PROD_DOMAIN_ORIGIN`), so neither falls into the local-`HEAD`
fallback. The checker also **refuses a redirect to another origin**: a
`version.json` that 301s from one production origin to the other fails even
when the body it lands on is the expected build, because the run exists to
prove that the origin asked about serves the Worker itself (a same-origin
redirect still passes). `check:deploy`'s (staging's) origin is
`https://tc-mobile-staging.unfoldingword.workers.dev`, also used in "Device
testing" below.

Either command fetches `<origin>/version.json?t=<timestamp>` (the query
string busts any intermediate cache), compares `sha` and `version` against
what was expected, prints a pass/fail line, and exits non-zero on a mismatch
or a fetch failure — so it can gate a promoter's next step without anyone
reading a diff by eye.

**Rolling back.** Two ways to move the deployed Worker back to a prior build,
independent of the version check above:

- **Cloudflare dashboard** — the Worker's **Deployments** tab offers rolling
  back to a previous deployment; see the Cloudflare Workers docs for the
  current steps, which are not reproduced here to avoid drifting from what the
  dashboard actually shows.
- **`npx wrangler rollback`** — run against the `tc-mobile` Worker for
  production, or `npx wrangler rollback --env staging` for
  `tc-mobile-staging`. This targets the Worker directly, without going through
  a build.

**What rollback does not do.** Either path moves the deployed Worker only — it
does not touch `staging` or `main`. The branch still points at the bad commit,
so a rollback must be followed by a revert PR against the affected branch, or
the next promotion will simply redeploy the same regression. And a PWA client
already installed keeps running its current service worker until it next
checks for an update (`registerType: "autoUpdate"` in `vite.config.ts` checks
on its own schedule, not instantly) — so a rollback is not immediately visible
on a phone that already has the app open or installed, and `check:deploy`
confirming the origin has rolled back is not the same claim as confirming a
given device has.

**A rollback is not free once a phone has opened a build with a newer database
schema.** `DB_VERSION` in `src/lib/storage/db.ts` only goes up, and IndexedDB
refuses to open a database at a version lower than the one it already holds.
So a device that has opened the newer build cannot run older code against its
own data again, whether the older code arrives by a Worker rollback, by a
stale service worker, or by an older native build if one ever runs. The
recordings are not deleted: the older code's `getDb()` rejects with
`DatabaseDowngradeError` before any read or write through the database. They are
unreachable until a build at that schema or later is served or installed
again. A refused open calls `coordinator?.onYielded()`,
`use-database-status.ts` maps that to `reloadNeeded`, and `database-panel.tsx`
shows `dbOutOfDate` and `dbOutOfDateTeach` ("This copy is out of date." and
"Restart to use the new version."); Restart leads back to the same screen
(inference). All of this was read from the code, not seen on a device.
v1.1.0 moved the schema from 9 to 11 (v10 and v11 in #1346 and #1367), and
v1.2.0 moves it from 11 to 14 (v12, v13 and v14 in #1462, #38 and #1433).
v15 (#1925, a clip's card location and the card release record) is held out
of v1.3.0; a phone that opens it can no longer run any 1.3.x or older build,
including a 1.3.x patch cut after that phone took the newer build. **Roll forward with a fix rather than
back when the build to undo raised the schema, and never uninstall to clear the
screen: uninstalling deletes the recordings.**
This paragraph is the one statement of the condition; `docs/release/promotion-v1.0.0.md`
§5 has the procedure and `docs/training/facilitator-runbook.md` the facilitator
instruction, and both point here.

## Device testing — the HTTPS caveat

`getUserMedia` requires a secure context. `localhost` qualifies;
`http://192.168.x.x` does **not**. So `npm run dev:lan` alone will _not_ let a
phone record. Use a tunnel (`cloudflared tunnel --url http://localhost:5173`),
a per-PR Worker, or staging:

**<https://tc-mobile-staging.unfoldingword.workers.dev>**

**Test on real iOS at least once per meaningful audio change.** iOS Safari is
the platform most likely to break here: it produces mp4/aac rather than
webm/opus, caps AudioContext creation, and starts contexts suspended until a
user gesture. All three are handled in `hooks/audio-io.ts` — and all three are
easy to regress.

## Conventions

- **Branches:** `<type>/<short-description>` — `feat/waveform-selection`, cut
  from `develop` and merged back by PR. Never commit directly to `staging` or
  `main`; they are promoted to, not worked on.
- **Commits:** Conventional Commits. Subject _and_ body, neither blank.
- **Pre-commit** (fast): lint-staged, typecheck. **Pre-push** (slow):
  `check:prepush`, tests, build.
- **Never** `--no-verify`. Never suppress a lint rule or add a type suppression
  without asking first.
- **Never** swallow an error silently. If a `catch` is genuinely empty, the
  comment must say why.
- **Tester feedback is tagged by kind and source** (decided 2026-09-15).
  Field testers and facilitators are asked for _bug reports_; those go into
  the queue as `bug` with `source: tester`, and the body records who (by
  role, never by name), when, and on which build. _Feature requests_ from
  testers are documented, never dropped: they are filed as `enhancement` with
  `source: tester` into the **Backlog** milestone, with the source and the
  rationale in the body, and are scheduled only when pulled into a sprint.
  Where a tester ask matches an issue already open, it lands as an evidence
  comment on that issue, not as a new one. `v1-required`, `v1-desired` and
  `post-v1` were retired on 2026-10-08, after v1.0.0 shipped; they remain only
  on closed issues, as history.
- **Every issue carries one type, one `area:` label, and the `a11y:` labels
  that apply** (decided 2026-10-08). The type is one of `bug`, `enhancement`,
  `documentation`, `chore` or `question`. The area is the feature family,
  which is what an issue count is broken down by. The `a11y:` labels
  (`low-vision`, `non-reader`, `motor`, `hearing`), alongside `accessibility`,
  say which need an issue touches. They classify; they are not a commitment
  to build for every need.

## Review — every PR, both reviewers

Two independent reviewers run on every code PR: **Frank** (Codex, diff-local)
and **George** (Grok, deep-tree). They are two lenses, never a primary and a
fallback — a PR is review-clean only when **both** are clean.

**The uwreview bench runs both lenses on the review VM and posts its rounds on
the PR.** Nobody runs a reviewer locally: lanes and authors do not run codex or
grok, and the local `scripts/review/*` harness was retired (#1343, 2026-10-08).
A lane builds, runs `npm run verify` and `npm run check:prepush`, marks the PR
ready, and stops. A push voids the round for both lenses.

**A triage comment is mandatory every round**, including clean rounds. It is
written by hand on the PR (the bench posts the reviews, not the dispositions).
Every finding gets an explicit disposition — FIXED with a commit, REFUTED with
file:line evidence, or DEFERRED with a tracking issue — attributed to the
reviewer that raised it and stamped with the head SHA. A finding that was
"addressed" with nothing posted is not verifiable later.

P1 and P2 block merge. P3 is deferred to an issue unless the fix is trivial.

**The round cap is 4.** At round 4, say which shape the round has — a _chain_
(one finding, each a refinement of the last fix: converging, often worth one
more) or _siblings_ (new instances of one defect class: the fix approach is
wrong, and more rounds will not help) — and **ask the DRI whether to run
again**. The cap prompts a decision; it is not a gate the loop closes on its
own. Hitting it with findings open is an **escalation, not an approval**: name
the residual findings on the PR and have them explicitly accepted.

**The freeze budget has expired.** It was decided 2026-09-21 to run until
2026-10-04, the v1.0.0 handoff; that date has passed, so the reduced-round
tiers no longer apply and every tier takes the bar in `docs/review/dual-review.md`
("Merge policy"). A new freeze needs a new DRI decision with its own dates.

**Decompose before any post-cap round (decided 2026-09-18).** The DRI's pick
at the cap is made from a _judgment sheet_, not from the round narrative:
break "is this PR right?" into atomic yes/no and choice judgments, answer each
from the strongest evidence reachable — the tree at the head SHA, the primary
spec, a device log, an issue thread — with a file:line or a URL per answer, and
include a "cannot tell" outcome. Then compose the options as explicit rules
over the answers and post the sheet on the PR with the pick. The discriminating
question is usually one nobody named in four rounds: for #474 it was whether
each guard's correctness depended on an _unobservable_ recorder state (one did,
one did not), and forcing a primary-source check per judgment is what caught a
spec claim in both docblocks that the current spec contradicts. Chain versus
siblings still gets stated; the sheet is what the pick is made from. The shape
is in `docs/review/dual-review.md` ("Decompose before the DRI picks").

**Merging.** Frank and George _are_ the review: once both are clean at the
current head SHA and CI is green, the DRI merges with `--admin` (the ruleset
requires it). Documentation and content merge on green alone. Process/meta
artifacts — `ci.yml`, `AGENTS.md`, `docs/review/**`, deploy config — normally need both
reviewers because they are _executed as instructions_; exempting them is
allowed, but **the decision is recorded on the PR**, never skipped silently.

**With several lanes in flight, merge one at a time and pre-flight each.** A
clean statement names a head SHA, so merging one lane moves the next lane's
base and staleness its sign-offs. After every merge, rebase and re-check the
remaining lanes.

Full process, and the traps that make a failed run look like a clean pass, in
[`docs/review/dual-review.md`](docs/review/dual-review.md).

## Risk tiers

| Tier   | Examples here                                        | Bar                                                                                                               |
| ------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **T1** | `lib/audio/*`, `lib/storage/*`, the IndexedDB schema | Tests required. Data loss or corrupted audio is unrecoverable in the field. Schema changes need a migration path. |
| **T2** | `hooks/*`, `lib/export/*`, export/share paths        | Tests where possible + on-device check on both Android and iOS.                                                   |
| **T3** | `components/*`, `app/*`, copy, styling               | Review only. This layer is expected to churn.                                                                     |

**This table is total over `src/`: every path resolves to exactly one tier,**
by an explicit row above or a default below (#864, closing a residual from
#852 where an unlisted path — `lib/nav/*`, `lib/view/*`, `types/*` — got no
tier at all). `lib/export/*` (the MP3-building logic behind Share Chapter and
Share Book, `lib/export/chapter.ts` / `lib/export/book.ts`) is added to T2
above as a restatement of what "export/share paths" already meant, not a new
policy call. Where one path matches two rows, the strictest wins (T1 over T2
over T3).

For everything else under `src/lib/` this table doesn't name by row — as of
this writing that's `lib/a11y/*`, `lib/nav/*`, `lib/obs/*`, `lib/takes/*`,
`lib/view/*`, and the flat files directly under `lib/` (`locale.ts`,
`plural.ts`, `theme.ts`, `utils.ts`, `failure-text.ts`,
`restart-after-flush.ts`) — **the default is T1.**
**Assumption, and a policy call for the DRI to revisit, not a claim these
carry `lib/audio`'s data-loss stakes (#864):** `lib/` is where the onion
architecture keeps the browser-free, unit-testable logic (see "Architecture —
onion layers" above), so an unlisted `lib/*` path reads as T1-adjacent by
default until someone deliberately narrows it — the conservative reading, not
an assertion that e.g. a `lib/nav/*` regression is unrecoverable data loss the
way a `lib/audio/*` one is.

`src/types/*`, any ambient `*.d.ts` under `src/` (e.g. `src/globals.d.ts`),
and `src/data/*` carry no behavior of their own, so each **takes the
strictest tier (T1 over T2 over T3) among the non-test surfaces that import
it** — the same strictest-wins rule `docs/review/dual-review.md` already
applies when one test covers two tiers. Where that importer set can't be
determined, it is T1.

Any other `src/**` path this table doesn't name by row is T1, the same
conservative default as unlisted `lib/*` above.

A test-only PR is tiered by what it covers, and a gate test is its own tier
(Harness); the tier sets which reviewers run and how many rounds, not this
table's on-device check — a test-only PR never gets the device check, only
code changes do — see `docs/review/dual-review.md` ("Merge policy").

## Issue pipeline (dev1–dev7)

Every issue moves through seven stages: **dev1 Scope** (a scope contract on the
issue), **dev2 Plan** (tasks, each with a done-when and a test-first pair),
**dev3 Build** (a branch from `develop`, red test first), **dev4 Check** (the
quality gate), **dev5 Ship** (open the PR), **dev6 Validate** (a second agent
checks the merged base), **dev7 Close** (issues, learnings, tracker). Each stage
is a skill that says how it ends: `.claude/skills/dev1-scope`,
`.claude/skills/dev2-plan`, `.claude/skills/dev3-build`,
`.claude/skills/dev4-check`, `.claude/skills/dev5-ship`,
`.claude/skills/dev6-validate` and `.claude/skills/dev7-close`.

**dev4 is a gate, not a review.** It runs `npm run verify` and
`npm run check:prepush`, confirms each done-when with evidence, and walks the
seven Collateral surfaces. It blocks the PR if anything fails. The review is
the uwreview bench's (Frank and George, see "Review"); no stage reviews its own
diff, and a stage's own report is never "independent" or "clean".

**The PR-body gate runs in CI as the `PR Body` check** (`.github/workflows/pr-body.yml`).
It reads the body from the event payload on disk, never from a shell
interpolation, and re-runs when a body or title is edited, so fixing a body
turns it green without a new push. The same script runs locally as
`npm run check:pr-body -- --body-file <draft>`. Whether `PR Body` is a
required status check is the repo ruleset's, the DRI's call; until it is
added there the check is advisory.

## Known open items

1. **MP3 encoding is off the main thread** since B8 (ADR 0009): one Web Worker,
   warmed at launch and reused across encodes (#182, ADR 0009 amended),
   terminated on abort or a worker error — re-warmed on abort, rebuilt on the
   next encode after an error. Every worker is built from a blob **snapshot** of
   the worker chunk taken at warmup, so no rebuild depends on a URL a
   service-worker update has purged (#192, ADR 0009 amended again). The blob
   worker is exercised in real Chromium by the #251 smoke, which simulates the
   purge and fails without the fix; the real purge chain, and any non-Chromium
   engine, are still unverified, so it carries a fallback to the direct chunk
   URL. The ADR 0003 notice and attribution work (#36) ships in-app under
   **Menu → About & licenses**, precached under `public/licenses/`. Not yet run
   on a phone.
2. **PCM storage is ~5.3 MB/minute** for segments still being worked on. **D3 is
   built** (B8, ADR 0009): a segment marked Finished is transcoded to 64 kbps
   MP3 and its PCM dropped in the same transaction, ~660 MB to ~66 MB for all 50
   OBS stories once finished. Of ADR 0002's other two mitigations,
   `navigator.storage.persist()` **shipped** — #214 closed #12 (merged
   2026-09-16) with the persist request and a not-persisted state-in-place
   marker on Books. The separate nearly-full marker came later, under #247
   (#537 the core, #542 the Books wiring). The 22 050 Hz-for-speech mitigation
   was explicitly **deferred** on #12 (2026-09-04 decision, once D3 covered the
   storage risk for the gate); #12's 2026-09-15 triage comment found no
   separate tracking issue for it.
3. **lamejs is LGPL-3.0** in an MIT repo. **Decided: keep it** — ADR 0003. The
   notice and attribution work (#36) ships in-app (**Menu → About & licenses**)
   with the verbatim licence texts precached under `public/licenses/`; the
   in-app notice covers the web bundle, and on a native build it also lists
   that shell's own notice (#477). Not a product call.
4. **The division-scheme question.** **Decided 2026-08-22 by Tim: no** to the
   broad half — one generic taxonomy, ADR 0004.
5. **Project export in Scripture Bundle format is in v2, export only** —
   decided by the requirements owner on 2026-10-19 (D3-export in
   [`docs/design/v2-plan.md`](docs/design/v2-plan.md);
   [ADR 0011](docs/decisions/0011-v2-storage-and-export.md)). Scripture Bundle
   is the format formerly called Scripture Burrito. Import comes later, and
   none of it is built. A4's share shape is unchanged: Share Chapter is one
   concatenated MP3 to the OS share sheet, Share Book is a zip of chapter MP3s.
   The background is still `docs/research/prior-art.md` §4.
6. **Shema Studio source access: superseded for v2.** The requirements owner
   asked us to read its source, and there is no public repo. R9 (2026-10-19),
   `bundle-only`, "Scripture Bundle only in v2", carries the note: "Shema Studio
   import/export will be v3-required." So import and export with Shema Studio
   are a v3 item; what R9 says does not cover any other reason to read its
   source.
7. **No OBS frame timing exists**, so record-along is not possible — ADR 0007.
   Reference audio is out of Phase 1 (D5). B0 (#26) **removed** the timing seam
   and the narration path and superseded ADR 0007 — both are gone from `src/`.
   The ask itself is still open: someone needs to ask uW to publish timing
   files — #13.
8. **OBS-derived recordings are CC BY-SA** — settled, #15 closed. What is
   still open is the _implementation_: the data model cannot tell an
   OBS-derived recording from a user-authored one, and the export path carries
   none of it — ADR 0006. That is engineering work, not another question for
   Tim.

## DRI

**Seth Stoll** is building this. **Tim** owns the requirements.
**Birch** is the project manager — and demoed translationCore4, so the
tC Mobile / tC4 convergence question runs through the same person.

Route questions accordingly: requirements to Tim, scheduling and tC4 to Birch,
Scripture Burrito and the event journal to **Benjamin**, OBS content and
audio to **Rich**, Shema Studio to **Han** (via Birch, who is already
helping him add OBS support).

**The repository lives at `unfoldingWord/tc-mobile`, public since 2026-09-13,**
transferred there by Seth from `sethstoll3/tc-mobile` on 2026-09-02. GitHub redirects the
old name, so existing clones keep working — but repoint them
(`git remote set-url origin https://github.com/unfoldingWord/tc-mobile.git`)
and use `--repo unfoldingWord/tc-mobile` with `gh` rather than relying on the
redirect. Issue and PR numbers carried over unchanged.

**The transfer broke Cloudflare Workers Builds** (#143): the connection was
bound to the repo under its old owner, and the first promotion after the move
(#142, staging v0.1.11) merged green on GitHub without ever deploying. Until
both Workers are re-linked to the org repo, **a merged promotion PR is not a
deployed build** — confirm the served bundle's version string with
`npm run check:deploy` / `npm run check:deploy:prod` (see "Confirming a
deploy and rolling one back" above), not the merge. The AGENTS.md rule that
the Cloudflare account is unfoldingWord was already true; only the GitHub
side moved.

Other contributors now push here (Jesse, `jag3773`, from 2026-09-02),
which is what the version/milestone scheme above and the reviewer/author split
in the review section exist for.
