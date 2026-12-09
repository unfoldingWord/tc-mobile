import { useRef, useState, type ReactNode } from "react";

import { Control } from "./control";
import { confirmControlAffordance } from "./control-affordance";
import { strings } from "@/lib/strings";

interface NameEditProps {
  /** The name to seed the field with — the current name, the default a new
   *  chapter (#609) would get, or "" to type a fresh one (New Book, #2000). */
  initialValue: string;
  /** Select the offered default once, so initial typing replaces it. */
  selectInitialValue?: boolean;
  /** The field's accessible name, and its placeholder unless `placeholder` is given. */
  fieldLabel: string;
  /**
   * The hint an empty field shows, when it should differ from `fieldLabel`.
   * Only New Book passes it (#2000): its field starts empty and hints the
   * localized word "Book", while the accessible name stays the field label.
   */
  placeholder?: string;
  /**
   * Accessible name of the commit control. Defaults to the rename wording; the
   * two creation prompts pass their own, because "Save name" would not tell a
   * screen-reader user that this activation is what creates the book (#314) or
   * the chapter (#609).
   */
  saveLabel?: string;
  /** Commit the typed name. The store normalises it (trim, blank handling). */
  onSave: (value: string) => void;
  /** Abandon the edit, leaving the name unchanged — or, on New Book, creating
   *  nothing at all. */
  onCancel: () => void;
  /**
   * The commit is in flight. Passed straight through to the save Control's OWN
   * `busy` (never `disabled`): `Control`'s docblock is explicit that `busy`
   * exists so a committing control can swallow activation and announce
   * `aria-busy` WITHOUT dropping out of the tab order the way a native
   * `disabled` would — Frank R4 P2 caught exactly that on the first pass here,
   * a focused "Create book" going natively disabled mid-commit and stranding
   * a keyboard/switch user with no focused control left in the still-open
   * dialog. `disabled` is the wrong half of `EraseConfirm` to imitate; `busy`
   * is the one Control ships for this. Optional and defaulted false.
   *
   * The glyph/label swap while busy, and the Escape/re-tap guards below, come
   * from the SAME table Share's `ready` state uses (`control-affordance.ts`,
   * #383/#354): a busy Confirm never reads as idle for the length of the
   * write, on either caller.
   */
  busy?: boolean;
  /**
   * The commit control's OWN label while `busy` is true — and, on New Book,
   * the SAME string its in-panel busy `Notice` shows (#395 item 2), so a
   * screen reader hears one consistent answer whether it is focused on
   * Confirm or reading the panel's own live region. Defaults to the shared
   * `strings.savingName` ("Saving…"), which fits every rename call site and
   * New Chapter; New Book passes its own (`strings.creatingBook`) because
   * nothing exists yet for "Saving…" to describe.
   */
  busyLabel?: string;
  /**
   * The commit control is the next required action in the guided chain (#604).
   * Only New Book passes it: Confirm on the empty field creates an unnamed
   * book (#314, #2000), so the typing is the optional part. The rename call
   * sites are not steps in the chain.
   */
  guided?: boolean;
  /**
   * Extra content on its own row beneath the field and the commit control, kept
   * INSIDE the form (#1190). The form's mousedown guard keeps focus in the field
   * through a press (#1099); a control outside it would blur the field, and the
   * sheet docks only while `.name-edit:focus-within` holds. Only New Book
   * passes it (the cover-colour row).
   */
  children?: ReactNode;
}

/**
 * The app's ONE naming field: rename a book or a chapter in place (#264), and
 * name a book (#314) or a chapter (#609) at creation. One text field and a
 * commit control, shared by the Books and Segments ⋮ menus and both creation
 * prompts, so the affordance, the strings and the validation are written once.
 *
 * Enter commits, Escape abandons — the two keys a facilitator on a hardware
 * keyboard expects, alongside the tappable check for touch. The field
 * auto-focuses because it is only ever REVEALED by a deliberate tap ("Rename",
 * or either `+`), never shown unbidden, so opening the soft keyboard is the
 * intent, not a surprise.
 *
 * This field never validates and never disables its own commit: it passes the
 * raw value straight through, and what a blank one MEANS belongs to the caller's
 * store, which is the only place that knows. The four are deliberately
 * different — `renameBook` keeps the current value (a name, or no name at
 * all), `renameChapter` clears the label back to the "Chapter N" default,
 * `createBook` stores the book unnamed so its placeholder stays rendered
 * (#169), `addChapter` stores no label at all — so do not read any one of them
 * as this component's contract (George R1 P3-5).
 */
export function NameEdit({
  initialValue,
  selectInitialValue = false,
  fieldLabel,
  placeholder = fieldLabel,
  saveLabel = strings.saveName,
  onSave,
  onCancel,
  busy = false,
  busyLabel = strings.savingName,
  guided,
  children,
}: NameEditProps) {
  const [value, setValue] = useState(initialValue);
  const selectedInitialValue = useRef(false);
  const affordance = confirmControlAffordance(busy);
  return (
    <form
      className={children ? "name-edit name-edit-with-extra" : "name-edit"}
      onSubmit={(e) => {
        e.preventDefault();
        // Enter still submits the form while busy (the input is `readOnly`,
        // not `disabled`, below — #385) — swallow it here so it cannot
        // re-invoke `onSave` behind the busy Control's own onClick guard
        // (`control.tsx`; Control does not native-disable on `busy`, by
        // design, so this form-level guard is the only thing stopping Enter).
        if (busy) return;
        onSave(value);
      }}
      // Keep focus in the form through a press on Confirm (#1099). Safari and
      // the iOS WebView do not focus a button on press; they clear focus
      // instead, unless the mousedown is cancelled. The sheet docks at the
      // top only while `.name-edit:focus-within` holds (`3-components/sheets.css`), so
      // that cleared focus dropped the sheet to the bottom mid-press, the
      // release landed on the scrim, and the click closed the sheet with
      // nothing saved. Cancelling the mousedown leaves focus where it was; the
      // click still fires. The field itself is exempt so a press there still
      // places the caret.
      onMouseDown={(e) => {
        if (e.target instanceof HTMLInputElement) return;
        e.preventDefault();
      }}
    >
      <input
        className="name-input"
        type="text"
        // The field holds a name the facilitator types, so its direction comes
        // from what is typed (#1267). The placeholder is a UI string (the
        // field's label, or New Book's hint); it follows the same direction
        // while the field is empty.
        dir="auto"
        value={value}
        aria-label={fieldLabel}
        placeholder={placeholder}
        // A label, not a document: bounded so a runaway paste cannot become the
        // stored name. Display already truncates; this keeps the data sane too.
        maxLength={80}
        autoComplete="off"
        // Revealed by an explicit tap — "Rename", or either `+` — so taking
        // focus (and the keyboard) is the intent, the one place autoFocus is
        // right outside the recovery overlay. On Add chapter the field arrives
        // pre-filled, so the caret lands on text the translator can accept as
        // it stands; New Book's starts empty under its hint (#2000).
        autoFocus
        onFocus={(event) => {
          if (selectInitialValue && !selectedInitialValue.current) {
            selectedInitialValue.current = true;
            event.currentTarget.select();
          }
        }}
        // Frozen while the write is in flight (George R1 P2, #384): `onSave`
        // already closed over the value it was called with, so a keystroke
        // typed after that tap (the field keeps focus; nothing moves it to
        // Confirm) would be visible next to a busy Confirm without ever
        // reaching disk — a live field beside a wait mark reading as "this is
        // what is being saved/created" when it is not.
        readOnly={busy}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            // One Escape must resolve to ONE cancel. Menu's own WINDOW-level
            // keydown listener DOES honour `defaultPrevented` (`menu.tsx`'s
            // Escape handler returns early when it sees it) — which is
            // exactly why calling preventDefault/stopPropagation on this
            // native event, before React's synthetic dispatch reaches Menu,
            // keeps a single Escape from firing both `onCancel` (return to
            // the action list) AND Menu's `onClose`. On the rename path that
            // second fire would also drop an armed share via `share.reset()`
            // (G1) — a double-fire is a real loss, not a cosmetic one. What
            // Cancel MEANS is the caller's decision: the rename steps back to
            // the action list, a creation prompt dismisses itself and creates
            // nothing — but either way, only on ONE keypress.
            e.stopPropagation();
            // While busy, a no-op — like EraseConfirm's Cancel while erasing —
            // NOT a call to `onCancel` (Frank r2, #384). The commit already in
            // flight cannot be aborted; calling `onCancel` would only clear the
            // busy UI and return to idle while that write kept running, so it
            // could still land moments later with nothing open to show it —
            // directly contradicting `onCancel`'s own contract. The wait this
            // leaves the field in is bounded by a single IndexedDB write, not
            // indefinite.
            if (busy) return;
            onCancel();
          }
        }}
      />
      {/* type="button" (Control's default), so Enter submits the form once via
          onSubmit rather than also firing this — one commit path, not two.
          `busy` (not `disabled`): the control stays focused and readable to
          AT through the write, and its own onClick guard (control.tsx) already
          no-ops a re-tap while busy — see `affordance`/`control-affordance.ts`
          for the glyph table (#383). */}
      <Control
        icon={affordance.icon}
        label={busy ? busyLabel : saveLabel}
        variant="default"
        busy={affordance.busy}
        // Not while the write is in flight: a busy Control stays on screen and
        // focusable but swallows activations (`control.tsx`), so a ring on it
        // would be pointing at a tap that does nothing. The recorder's Record
        // keeps its guide through the take's transient busy states instead.
        guided={guided && !busy}
        onClick={() => onSave(value)}
      />
      {children ? <div className="name-edit-extra">{children}</div> : null}
    </form>
  );
}
