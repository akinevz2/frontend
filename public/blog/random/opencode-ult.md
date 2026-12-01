# watch out i'm ulting

> ![overpowered prompt feature](/images/opencode-ult.png)

<details>
<summary>the structured-spec plugin, file by file</summary>

the @rigorize procedure comes from my structured-spec opencode plugin (source lives at [opencode/.config/opencode/structured-spec](https://github.com/akinevz2/doftiles/tree/main/opencode/.config/opencode/structured-spec) on github). below is its entire src/ tree, one file per section.

<details>
<summary>`src/index.ts`</summary>

the plugin entrypoint. on setup it builds the store, resolves the project's AGENTS.md path, and registers the three spec tools, the sync tool and the prompt/context hooks. everything else hangs off these four lines of wiring.

```ts
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";
import { registerHooks } from "./shell/hooks.ts";
import { makeStore } from "./shell/store.ts";
import { registerTools } from "./shell/tools.ts";
import { registerSyncTool } from "./shell/sync.ts";

export default Plugin.define({
  id: "structured-spec",
  setup: async (ctx) => {
    const store = makeStore();
    const agentsPath = join(ctx.location.project.canonical, "AGENTS.md");
    await registerTools(ctx, store);
    await registerSyncTool({ ctx, store, agentsPath });
    await registerHooks(ctx, store);
  },
});
```

</details>

<details>
<summary>`src/core/result.ts`</summary>

the error-handling backbone: a Result type with ok, err and fold, so no function in the plugin ever throws or returns null. every failure is a value the caller must handle.

```ts
export type Result<E, A> =
  | { readonly tag: "err"; readonly error: E }
  | { readonly tag: "ok"; readonly value: A };

export const ok = <A>(value: A): Result<never, A> => ({ tag: "ok", value });

export const err = <E>(error: E): Result<E, never> => ({ tag: "err", error });

export const fold =
  <E, A, B>(onError: (error: E) => B) =>
  (onOk: (value: A) => B) =>
  (result: Result<E, A>): B =>
    result.tag === "err" ? onError(result.error) : onOk(result.value);
```

</details>

<details>
<summary>`src/core/fn.ts`</summary>

two function-level utilities: pipe for left-to-right composition, and absurd — the only throw in the entire codebase, used to prove a branch unreachable.

```ts
type Fn<A, B> = (a: A) => B;

export function pipe<A, B>(value: A, ab: Fn<A, B>): B;
export function pipe<A, B, C>(value: A, ab: Fn<A, B>, bc: Fn<B, C>): C;
export function pipe<A, B, C, D>(
  value: A,
  ab: Fn<A, B>,
  bc: Fn<B, C>,
  cd: Fn<C, D>,
): D;
export function pipe(
  value: unknown,
  ...fns: readonly Fn<unknown, unknown>[]
): unknown {
  return fns.reduce((step, fn) => fn(step), value);
}

export const absurd = (never: never): never => {
  throw new Error(`absurd: ${String(never)}`);
};
```

</details>

<details>
<summary>`src/core/decode.ts`</summary>

hand-rolled runtime decoders for the three tools' inputs. no zod, no schema library — just functions from unknown to Result. malformed input becomes a typed rejection, never an exception.

```ts
import { err, ok } from "./result.ts";
import type { Result } from "./result.ts";

export type DecodeError = { readonly tag: "notStringArray" };

const isString = (value: unknown): value is string => typeof value === "string";

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isString);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value instanceof Object && !Array.isArray(value);

export const decodeNotesInput = (
  input: unknown,
): Result<DecodeError, readonly string[]> => {
  const notes = isRecord(input) ? input["notes"] : undefined;
  return isStringArray(notes) ? ok(notes) : err({ tag: "notStringArray" });
};

export type DecodeAmendError = { readonly tag: "malformed" };
export type AmendInput = {
  readonly notes: readonly string[];
  readonly drop: readonly string[];
  readonly overrule: readonly string[];
};
const optionalStrings = (value: unknown): readonly string[] | undefined =>
  value === undefined ? [] : isStringArray(value) ? value : undefined;
export const decodeAmendInput = (
  input: unknown,
): Result<DecodeAmendError, AmendInput> => {
  if (!isRecord(input)) return err({ tag: "malformed" });
  const notes = optionalStrings(input["notes"]);
  const drop = optionalStrings(input["drop"]);
  const overrule = optionalStrings(input["overrule"]);
  if (notes === undefined || drop === undefined || overrule === undefined)
    return err({ tag: "malformed" });
  const empty =
    notes.length === 0 && drop.length === 0 && overrule.length === 0;
  return empty ? err({ tag: "malformed" }) : ok({ notes, drop, overrule });
};

export type SyncDirection = "push" | "pull";
export type DecodeSyncError = { readonly tag: "badDirection" };

export const decodeSyncInput = (
  input: unknown,
): Result<DecodeSyncError, SyncDirection> => {
  const direction = isRecord(input) ? input["direction"] : undefined;
  return direction === "push" || direction === "pull"
    ? ok(direction)
    : err({ tag: "badDirection" });
};
```

</details>

<details>
<summary>`src/core/notes.ts`</summary>

the pure domain core. note validation (normalise, 96-char cap with word-boundary overflow splitting), atomic add with dedupe and re-activation of overruled texts, drop/overrule semantics, absorb for merging the file store into the session list, and parsing of ```notes fenced blocks out of prompts.

````ts
import { err, ok, fold } from "./result.ts";
import type { Result } from "./result.ts";
export type Note = { readonly text: string; readonly active: boolean };
export type Notes = readonly Note[];
export const maxNoteLength = 96;
export type NoteError =
  | { readonly tag: "empty" }
  | {
      readonly tag: "tooLong";
      readonly note: string;
      readonly overflow: string;
    };
export const emptyNotes: Notes = [];
export const normalise = (note: string): string =>
  note.trim().replace(/\s+/g, " ");
type Split = {
  readonly head: readonly string[];
  readonly overflow: readonly string[];
};
const nextSplit = (state: Split, word: string): Split => {
  const candidate =
    state.head.length === 0 ? word : `${state.head.join(" ")} ${word}`;
  const take = state.overflow.length === 0 && candidate.length <= maxNoteLength;
  const head = take ? [...state.head, word] : state.head;
  const overflow = take ? state.overflow : [...state.overflow, word];
  return { head, overflow };
};
export const splitOverflow = (
  note: string,
): { head: string; overflow: string } => {
  const split = note
    .split(" ")
    .reduce<Split>(nextSplit, { head: [], overflow: [] });
  return { head: split.head.join(" "), overflow: split.overflow.join(" ") };
};
const emptyFailure = (note: string): Result<NoteError, string> | undefined =>
  note.length === 0 ? err({ tag: "empty" }) : undefined;
const wideFailure = (note: string): Result<NoteError, string> | undefined =>
  note.length > maxNoteLength
    ? err({ tag: "tooLong", note, overflow: splitOverflow(note).overflow })
    : undefined;
export const validate = (raw: string): Result<NoteError, string> => {
  const note = normalise(raw);
  return emptyFailure(note) ?? wideFailure(note) ?? ok(note);
};
const firstFailure = (
  validated: readonly Result<NoteError, string>[],
): NoteError | undefined =>
  validated
    .map((result) =>
      fold((error: NoteError): NoteError | undefined => error)(
        (): undefined => undefined,
      )(result),
    )
    .find((error) => error !== undefined);
const okResults = (
  validated: readonly Result<NoteError, string>[],
): readonly string[] =>
  validated.flatMap(
    fold<NoteError, string, readonly string[]>(() => [])((value) => [value]),
  );
const errorResults = (
  validated: readonly Result<NoteError, string>[],
): readonly NoteError[] =>
  validated.flatMap(
    fold<NoteError, string, readonly NoteError[]>((error) => [error])(() => []),
  );
const dedupeStrings = (texts: readonly string[]): readonly string[] =>
  texts.reduce<readonly string[]>(
    (kept, text) => (kept.includes(text) ? kept : [...kept, text]),
    [],
  );

const merge = (notes: Notes, text: string): Notes => {
  const index = notes.findIndex((note) => note.text === text);
  if (index < 0) return [...notes, { text, active: true }];
  return notes.map((note, at) =>
    at === index ? { ...note, active: true } : note,
  );
};
const mergeAll = (notes: Notes, texts: readonly string[]): Notes =>
  texts.reduce(merge, notes);
export const addNotes =
  (notes: Notes) =>
  (raw: readonly string[]): Result<NoteError, Notes> => {
    const validated = raw.map(validate);
    const failure = firstFailure(validated);
    return failure === undefined
      ? ok(mergeAll(notes, okResults(validated)))
      : err(failure);
  };
export const addEach =
  (notes: Notes) =>
  (raw: readonly string[]): { notes: Notes; errors: readonly NoteError[] } => {
    const validated = raw.map(validate);
    return {
      notes: mergeAll(notes, okResults(validated)),
      errors: errorResults(validated),
    };
  };
export type DropOutcome = {
  readonly notes: Notes;
  readonly dropped: number;
  readonly missing: readonly string[];
};
export type OverruleOutcome = {
  readonly notes: Notes;
  readonly overruled: number;
  readonly missing: readonly string[];
};
export const dropNotes =
  (notes: Notes) =>
  (raw: readonly string[]): DropOutcome => {
    const queries = dedupeStrings(raw.map(normalise));
    const kept = notes.filter((note) => !queries.includes(note.text));
    const missing = queries.filter(
      (query) => !notes.some((note) => note.text === query),
    );
    return { notes: kept, dropped: notes.length - kept.length, missing };
  };
export const overruleNotes =
  (notes: Notes) =>
  (raw: readonly string[]): OverruleOutcome => {
    const queries = dedupeStrings(raw.map(normalise));
    let overruled = 0;
    const next = notes.map((note) => {
      if (!note.active || !queries.includes(note.text)) return note;
      overruled += 1;
      return { ...note, active: false };
    });
    const missing = queries.filter(
      (query) => !notes.some((note) => note.text === query),
    );
    return { notes: next, overruled, missing };
  };
export const countActive = (notes: Notes): number =>
  notes.filter((note) => note.active).length;
export const countInactive = (notes: Notes): number =>
  notes.length - countActive(notes);
export const absorbNotes =
  (file: Notes) =>
  (session: Notes): Notes => {
    const stored = (note: Note): Note => {
      const match = file.find((other) => other.text === note.text);
      return match === undefined
        ? note
        : { text: note.text, active: match.active };
    };
    const unseen = file.filter(
      (note) => !session.some((other) => other.text === note.text),
    );
    return [...session.map(stored), ...unseen];
  };
const blockPattern = /```notes[ \t]*\n([\s\S]*?)```/g;
const bulletPattern = /^[ \t]*[-*][ \t](.*)$/gm;
export const parseBlocks = (text: string): readonly string[] =>
  [...text.matchAll(blockPattern)].flatMap((block) =>
    [...(block.at(1) ?? "").matchAll(bulletPattern)].flatMap((bullet) => [
      bullet.at(1) ?? "",
    ]),
  );
````

</details>

<details>
<summary>`src/core/section.ts`</summary>

the AGENTS.md persistence format: a start/end marker pair around a checkbox list. parseSection reads it (unterminated spans are a typed error), renderSection writes it, spliceSection replaces the span in place or appends one.

```ts
import { normalise, emptyNotes } from "./notes.ts";
import type { Note, Notes } from "./notes.ts";
import { err, ok } from "./result.ts";
import type { Result } from "./result.ts";

export const startMarker = "<!-- structured-spec:start -->";
export const endMarker = "<!-- structured-spec:end -->";
export const sectionHeading = "## Rigorous reminders (structured-spec)";

export type SectionError = { readonly tag: "unterminated" };

const markerRow =
  (marker: string) =>
  (row: string): boolean =>
    row.trim() === marker;
const bulletRow = /^[ \t]*[-*][ \t]+(?:\[([ xX])\][ \t]+)?(.*)$/;

const parseRow = (row: string): readonly Note[] => {
  const match = bulletRow.exec(row);
  const mark = match?.at(1);
  const text = normalise(match?.at(2) ?? "");
  return text.length === 0
    ? []
    : [{ text, active: mark === undefined || mark === " " }];
};

export const parseSection = (document: string): Result<SectionError, Notes> => {
  const rows = document.split("\n");
  const start = rows.findIndex(markerRow(startMarker));
  if (start < 0) return ok(emptyNotes);
  const end = rows.slice(start + 1).findIndex(markerRow(endMarker));
  return end < 0
    ? err({ tag: "unterminated" })
    : ok(rows.slice(start + 1, start + 1 + end).flatMap(parseRow));
};

export const renderSection = (notes: Notes): string =>
  [
    startMarker,
    sectionHeading,
    "",
    ...notes.map((note) => `- [${note.active ? " " : "x"}] ${note.text}`),
    endMarker,
  ].join("\n");

const gapOf = (document: string): string => {
  if (document.endsWith("\n\n")) return "";
  return document.endsWith("\n") ? "\n" : "\n\n";
};

const appendSection =
  (document: string) =>
  (section: string): string =>
    document.trim().length === 0
      ? `${section}\n`
      : `${document}${gapOf(document)}${section}\n`;

const joinRows = (rows: readonly string[]): string => {
  const joined = rows.join("\n");
  return joined.length === 0 || joined.endsWith("\n") ? joined : `${joined}\n`;
};

export const spliceSection =
  (section: string) =>
  (document: string): string => {
    const rows = document.split("\n");
    const start = rows.findIndex(markerRow(startMarker));
    if (start < 0) return appendSection(document)(section);
    const end = rows.slice(start + 1).findIndex(markerRow(endMarker));
    if (end < 0) return document;
    return joinRows([
      ...rows.slice(0, start),
      section,
      ...rows.slice(start + 2 + end),
    ]);
  };
```

</details>

<details>
<summary>`src/core/render.ts`</summary>

every string the model or the console ever sees from the plugin lives here: tool result text, the consultation directive, the per-request context nudge, overflow warnings, and the sync/amend reports. one file to audit the plugin's entire user-facing surface.

```ts
import type {
  DecodeAmendError,
  DecodeError,
  DecodeSyncError,
} from "./decode.ts";
import type { NoteError, Notes } from "./notes.ts";
export const addToolName = "add-rigorously";
export const amendToolName = "invalidate-rigorously";
export const consultToolName = "consult-specification";
export const syncToolName = "sync-specification";
export const maxLineWidth = 96;
export const overflowPrefix = "overflowing spec: [";
export const overflowSuffix = "] is too damn wide";
export const rewordLine =
  "nothing was added. ask the user to reword this note, or propose a shorter rewording yourself.";
export const plain = (text: string): string => text;
export const red = (text: string): string => `\u001b[31m${text}\u001b[0m`;
export const renderOverflow =
  (paint: (text: string) => string) =>
  (overflow: string): string => {
    const budget = maxLineWidth - overflowPrefix.length - overflowSuffix.length;
    const shown =
      overflow.length > budget
        ? `${overflow.slice(0, budget - 3)}...`
        : overflow;
    return `${overflowPrefix}${paint(shown)}${overflowSuffix}`;
  };
export const renderNoteError = (error: NoteError): string =>
  error.tag === "empty"
    ? "rejected: a note must not be empty. nothing was added."
    : `${renderOverflow(plain)(error.overflow)}\n${rewordLine}`;
export const renderOverflowLines = (
  errors: readonly NoteError[],
): readonly string[] =>
  errors.flatMap((error) =>
    error.tag === "tooLong" ? [renderOverflow(plain)(error.overflow)] : [],
  );
const verifyLine =
  "for each note: verify it against the facts of this conversation and the code you have actually read. if a note is not met or cannot be verified, fix the response or say so plainly. never claim a note is satisfied without checking it.";
const overruledSuffix = (inactive: number): string =>
  inactive > 0 ? ` (${inactive} overruled)` : "";
export const renderConsultation = (notes: Notes): string =>
  notes.length === 0
    ? "specification is empty. there is nothing to verify."
    : (() => {
        const active = notes.filter((note) => note.active);
        const inactive = notes.filter((note) => !note.active);
        const lines = [
          `specification: ${active.length} active note(s). check your draft response against every note before you finish.`,
          ...active.map((note, index) => `${index + 1}. ${note.text}`),
        ];
        if (inactive.length > 0)
          lines.push(
            "",
            `overruled, kept for reference only — not binding (${inactive.length}):`,
            ...inactive.map((note) => `- ${note.text}`),
          );
        lines.push(verifyLine);
        return lines.join("\n");
      })();
const rejectionHeader =
  "rejected from the user's notes block, not added. ask the user to reword each, or suggest one:";
export const renderRejections = (lines: readonly string[]): string =>
  lines.length === 0 ? "" : ["", rejectionHeader, ...lines].join("\n");
export const renderDirective = (counts: {
  readonly notes: number;
  readonly rejected: number;
}): string | undefined => {
  const base =
    counts.notes > 0
      ? consultDirective(counts.notes)
      : rejectedOnly(counts.rejected);
  const tail =
    counts.notes > 0 && counts.rejected > 0
      ? ` ${rejectedTail(counts.rejected)}`
      : "";
  return base === undefined ? undefined : `${base}${tail}`;
};
const consultDirective = (notes: number): string =>
  `a specification list with ${notes} note(s) exists for this session. once you have fully read the user's request, and before you finalise your response, call the ${consultToolName} tool and verify your response against every note.`;
const rejectedOnly = (rejected: number): string | undefined =>
  rejected > 0
    ? `the user's notes block had ${rejected} note(s) rejected as too wide. call the ${consultToolName} tool, then ask the user to reword them or suggest rewordings, before you finalise your response.`
    : undefined;
const rejectedTail = (rejected: number): string =>
  `${rejected} note(s) from the user's notes block were rejected as too wide; the tool will say which.`;
export const renderAdded = (counts: {
  readonly added: number;
  readonly total: number;
  readonly inactive: number;
}): string =>
  `added ${counts.added} note(s). specification now holds ${counts.total}${overruledSuffix(counts.inactive)}.`;
export type AmendCounts = {
  readonly dropped: number;
  readonly overruled: number;
  readonly missing: readonly string[];
  readonly total: number;
  readonly inactive: number;
};
export const renderTotals =
  (total: number) =>
  (inactive: number): string =>
    `specification now holds ${total}${overruledSuffix(inactive)}.`;
export const renderAmend = (counts: AmendCounts): string => {
  const lines: string[] = [];
  if (counts.dropped > 0)
    lines.push(`dropped ${counts.dropped} note(s) — the text is gone.`);
  if (counts.overruled > 0)
    lines.push(
      `overruled ${counts.overruled} note(s) — kept for reference, now inactive.`,
    );
  if (counts.missing.length > 0)
    lines.push(
      `no note matched: ${counts.missing.join(" | ")}. consult-specification lists the exact texts.`,
    );
  lines.push(renderTotals(counts.total)(counts.inactive));
  return lines.join("\n");
};
export const renderDecodeError = (error: DecodeError): string =>
  `rejected: ${addToolName} expects { "notes": string[] }. nothing was added.`;
export const renderDecodeAmendError = (_error: DecodeAmendError): string =>
  `rejected: ${amendToolName} expects notes, drop or overrule, each string[];\nat least one entry overall. nothing was changed.`;
export const renderDecodeSyncError = (_error: DecodeSyncError): string =>
  `rejected: ${syncToolName} expects { "direction": "push" | "pull" }. nothing was synced.`;
```

</details>

<details>
<summary>`src/shell/ref.ts`</summary>

a one-field mutable cell — the smallest possible escape hatch from the functional core, so all impurity is visible in one type.

```ts
export type Ref<A> = { value: A };

export const newRef = <A>(initial: A): Ref<A> => ({ value: initial });

export const readRef = <A>(cell: Ref<A>): A => cell.value;

export const modifyRef =
  <A>(cell: Ref<A>) =>
  (step: (value: A) => A): void => {
    cell.value = step(cell.value);
  };
```

</details>

<details>
<summary>`src/shell/file.ts`</summary>

fs wrappers that return Results instead of throwing. a missing file is distinct from an unreadable one, because the AGENTS.md store is allowed to not exist yet.

```ts
import { readFile, writeFile } from "node:fs/promises";
import { err, ok } from "../core/result.ts";
import type { Result } from "../core/result.ts";

export type ReadError =
  | { readonly tag: "notFound" }
  | { readonly tag: "unreadable"; readonly reason: string };
export type WriteError = {
  readonly tag: "unwritable";
  readonly reason: string;
};

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);
const isMissing = (cause: unknown): boolean =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

export const readText = (path: string): Promise<Result<ReadError, string>> =>
  readFile(path, "utf8").then(
    (text): Result<ReadError, string> => ok(text),
    (cause: unknown): Result<ReadError, string> =>
      isMissing(cause)
        ? err({ tag: "notFound" })
        : err({ tag: "unreadable", reason: reasonOf(cause) }),
  );

export const writeText =
  (path: string) =>
  (text: string): Promise<Result<WriteError, undefined>> =>
    writeFile(path, text, "utf8").then(
      (): Result<WriteError, undefined> => ok(undefined),
      (cause: unknown): Result<WriteError, undefined> =>
        err({ tag: "unwritable", reason: reasonOf(cause) }),
    );
```

</details>

<details>
<summary>`src/shell/store.ts`</summary>

per-session in-memory state built on the Ref cell: a map from sessionID to notes, plus a second map of pending rejection lines that consult-specification drains. the functional core gets wrapped, not rewritten.

```ts
import { absorbNotes } from "../core/notes.ts";
import {
  addEach as addEachCore,
  addNotes,
  dropNotes,
  emptyNotes,
  overruleNotes,
} from "../core/notes.ts";
import type {
  DropOutcome,
  NoteError,
  Notes,
  OverruleOutcome,
} from "../core/notes.ts";
import type { Result } from "../core/result.ts";
import { modifyRef, newRef, readRef } from "./ref.ts";
import type { Ref } from "./ref.ts";

export type Store = {
  readonly get: (sessionID: string) => Notes;
  readonly add: (
    sessionID: string,
    raw: readonly string[],
  ) => Result<NoteError, Notes>;
  readonly addEach: (
    sessionID: string,
    raw: readonly string[],
  ) => readonly NoteError[];
  readonly drop: (sessionID: string, raw: readonly string[]) => DropOutcome;
  readonly overrule: (
    sessionID: string,
    raw: readonly string[],
  ) => OverruleOutcome;
  readonly restore: (sessionID: string, file: Notes) => Notes;
  readonly reject: (sessionID: string, lines: readonly string[]) => void;
  readonly pending: (sessionID: string) => readonly string[];
  readonly drain: (sessionID: string) => readonly string[];
};

const mapOf = <V>(entries?: Iterable<readonly [string, V]>): Map<string, V> =>
  new Map<string, V>(entries);

const setIn = <V>(
  map: ReadonlyMap<string, V>,
  key: string,
  value: V,
): ReadonlyMap<string, V> => {
  const copy = mapOf(map);
  return copy.set(key, value);
};

const getIn = <V>(map: ReadonlyMap<string, V>, key: string, fallback: V): V =>
  map.get(key) ?? fallback;

const emptyLines: readonly string[] = [];

const addTo =
  (ref: Ref<ReadonlyMap<string, Notes>>) =>
  (sessionID: string, raw: readonly string[]): Result<NoteError, Notes> => {
    const result = addNotes(getIn(readRef(ref), sessionID, emptyNotes))(raw);
    if (result.tag === "ok")
      modifyRef(ref)((map) => setIn(map, sessionID, result.value));
    return result;
  };

const addAllTo =
  (ref: Ref<ReadonlyMap<string, Notes>>) =>
  (sessionID: string, raw: readonly string[]): readonly NoteError[] => {
    const outcome = addEachCore(getIn(readRef(ref), sessionID, emptyNotes))(
      raw,
    );
    modifyRef(ref)((map) => setIn(map, sessionID, outcome.notes));
    return outcome.errors;
  };

const amendWith =
  <O extends { notes: Notes }>(
    apply: (notes: Notes) => (raw: readonly string[]) => O,
  ) =>
  (ref: Ref<ReadonlyMap<string, Notes>>) =>
  (sessionID: string, raw: readonly string[]): O => {
    const outcome = apply(getIn(readRef(ref), sessionID, emptyNotes))(raw);
    modifyRef(ref)((map) => setIn(map, sessionID, outcome.notes));
    return outcome;
  };

const restoreTo =
  (ref: Ref<ReadonlyMap<string, Notes>>) =>
  (sessionID: string, file: Notes): Notes => {
    const merged = absorbNotes(file)(
      getIn(readRef(ref), sessionID, emptyNotes),
    );
    modifyRef(ref)((map) => setIn(map, sessionID, merged));
    return merged;
  };

const appendTo =
  (ref: Ref<ReadonlyMap<string, readonly string[]>>) =>
  (sessionID: string, lines: readonly string[]): void => {
    const step = (
      map: ReadonlyMap<string, readonly string[]>,
    ): ReadonlyMap<string, readonly string[]> =>
      setIn(map, sessionID, [...getIn(map, sessionID, emptyLines), ...lines]);
    modifyRef(ref)(step);
  };

const drainFrom =
  (ref: Ref<ReadonlyMap<string, readonly string[]>>) =>
  (sessionID: string): readonly string[] => {
    const lines = getIn(readRef(ref), sessionID, emptyLines);
    modifyRef(ref)((map) => setIn(map, sessionID, []));
    return lines;
  };

export const makeStore = (): Store => {
  const notesRef = newRef<ReadonlyMap<string, Notes>>(mapOf());
  const rejectedRef = newRef<ReadonlyMap<string, readonly string[]>>(mapOf());
  return {
    get: (sessionID) => getIn(readRef(notesRef), sessionID, emptyNotes),
    add: (sessionID, raw) => addTo(notesRef)(sessionID, raw),
    addEach: (sessionID, raw) => addAllTo(notesRef)(sessionID, raw),
    drop: (sessionID, raw) => amendWith(dropNotes)(notesRef)(sessionID, raw),
    overrule: (sessionID, raw) =>
      amendWith(overruleNotes)(notesRef)(sessionID, raw),
    restore: (sessionID, file) => restoreTo(notesRef)(sessionID, file),
    reject: (sessionID, lines) => appendTo(rejectedRef)(sessionID, lines),
    pending: (sessionID) => getIn(readRef(rejectedRef), sessionID, emptyLines),
    drain: (sessionID) => drainFrom(rejectedRef)(sessionID),
  };
};
```

</details>

<details>
<summary>`src/shell/agents.ts`</summary>

push and pull between the session list and the AGENTS.md store. push refuses an empty list so the store can never be wiped by accident; released counts the notes that fell out of the file.

```ts
import { countInactive } from "../core/notes.ts";
import type { Notes } from "../core/notes.ts";
import { parseSection, renderSection, spliceSection } from "../core/section.ts";
import type { SectionError } from "../core/section.ts";
import { fold, err, ok } from "../core/result.ts";
import type { Result } from "../core/result.ts";
import { readText, writeText } from "./file.ts";
import type { ReadError, WriteError } from "./file.ts";

export type SyncError =
  | { readonly tag: "read"; readonly reason: string }
  | { readonly tag: "write"; readonly reason: string }
  | { readonly tag: "unterminated" };
export type PushOutcome = {
  readonly written: number;
  readonly inactive: number;
  readonly released: number;
};

const documentOf = (
  stored: Result<ReadError, string>,
): Result<SyncError, string> => {
  if (stored.tag === "err") {
    if (stored.error.tag === "notFound") return ok("");
    return err({ tag: "read", reason: stored.error.reason });
  }
  return ok(stored.value);
};

const sectionOf = (document: string): Result<SyncError, Notes> =>
  fold<SectionError, Notes, Result<SyncError, Notes>>(() =>
    err({ tag: "unterminated" }),
  )(ok)(parseSection(document));

const releasedFrom =
  (oldNotes: Notes) =>
  (notes: Notes): number =>
    oldNotes.filter((note) => !notes.some((other) => other.text === note.text))
      .length;

export const pushNotes =
  (path: string) =>
  async (notes: Notes): Promise<Result<SyncError, PushOutcome>> => {
    const document = await readText(path).then(documentOf);
    if (document.tag === "err") return document;
    const parsed = parseSection(document.value);
    if (parsed.tag === "err") return err({ tag: "unterminated" });
    const section = spliceSection(renderSection(notes))(document.value);
    const written = await writeText(path)(section);
    if (written.tag === "err")
      return err({ tag: "write", reason: written.error.reason });
    return ok({
      written: notes.length,
      inactive: countInactive(notes),
      released: releasedFrom(parsed.value)(notes),
    });
  };

export const pullNotes = async (
  path: string,
): Promise<Result<SyncError, Notes>> => {
  const document = await readText(path).then(documentOf);
  if (document.tag === "err") return document;
  return sectionOf(document.value);
};

export const renderSyncError = (error: SyncError): string => {
  if (error.tag === "read")
    return `sync failed: AGENTS.md could not be read (${error.reason}). nothing changed.`;
  if (error.tag === "write")
    return `sync failed: AGENTS.md could not be written (${error.reason}). the store is untouched.`;
  return "sync failed: the structured-spec section has a start marker but no end marker. fix the markers in AGENTS.md and retry. nothing changed.";
};

export const renderPushRefused = (): string =>
  "refusing to push: this session's list is empty and a push would wipe the AGENTS.md store. pull first if you meant to load the store.";

export const renderPullEmpty = (): string =>
  "the AGENTS.md store holds no notes yet; nothing was pulled. push writes this session's list into it.";

export const renderPush = (outcome: PushOutcome): string => {
  const lines = [
    `wrote ${outcome.written} note(s) (${outcome.inactive} overruled) to the AGENTS.md store.`,
  ];
  if (outcome.released > 0)
    lines.push(
      `${outcome.released} store note(s) are not in this session's list; they are no longer in the file.`,
    );
  return lines.join("\n");
};
```

</details>

<details>
<summary>`src/shell/hooks.ts`</summary>

the plugin's passive half: a prompt hook that harvests ```notes blocks from every user message, and a context hook that injects the consult directive into the system prompt while there is anything worth saying.

```ts
import type { Context } from "@opencode/plugin/promise/plugin";
import { parseBlocks } from "../core/notes.ts";
import { renderDirective, renderOverflowLines } from "../core/render.ts";
import { reportErrors } from "./report.ts";
import type { Store } from "./store.ts";

export const registerHooks = async (
  ctx: Context,
  store: Store,
): Promise<void> => {
  await ctx.session.hook("prompt", (event) => {
    const raw = parseBlocks(event.prompt.text);
    if (raw.length === 0) return;
    const errors = store.addEach(event.sessionID, raw);
    reportErrors(errors);
    store.reject(event.sessionID, renderOverflowLines(errors));
  });
  await ctx.session.hook("context", (event) => {
    const text = renderDirective({
      notes: store.get(event.sessionID).filter((note) => note.active).length,
      rejected: store.pending(event.sessionID).length,
    });
    if (text !== undefined) event.system.push({ type: "text", text });
  });
};
```

</details>

<details>
<summary>`src/shell/tools.ts`</summary>

the three tools the model sees — add-rigorously, invalidate-rigorously, consult-specification — registered through one tool transform. decode, mutate store, render: every path ends in a string for the model.

```ts
import type { Context } from "@opencode/plugin/promise/plugin";
import { decodeAmendInput, decodeNotesInput } from "../core/decode.ts";
import type { DecodeAmendError, DecodeError } from "../core/decode.ts";
import { countActive, countInactive } from "../core/notes.ts";
import type { NoteError, Notes } from "../core/notes.ts";
import { fold } from "../core/result.ts";
import {
  addToolName,
  amendToolName,
  consultToolName,
  renderAdded,
  renderAmend,
  renderConsultation,
  renderDecodeAmendError,
  renderDecodeError,
  renderNoteError,
  renderRejections,
} from "../core/render.ts";
import { reportErrors } from "./report.ts";
import type { Store } from "./store.ts";

export const registerTools = async (
  ctx: Context,
  store: Store,
): Promise<void> => {
  await ctx.tool.transform((editor) => {
    editor.add({
      name: addToolName,
      description:
        "add atomic reminders to this session's specification list. each note must be one short, self-contained, checkable statement (at most 96 characters). use when the user asks you to remember, enforce, or keep in mind specific requirements. re-adding an overruled note's text re-activates it.",
      input: {
        type: "object",
        properties: {
          notes: {
            type: "array",
            items: { type: "string" },
            description: "atomic reminders, one statement each",
          },
        },
        required: ["notes"],
        additionalProperties: false,
      },
      execute: async (input, context) => ({
        content: fold<DecodeError, readonly string[], string>(
          renderDecodeError,
        )(addContent(store)(context.sessionID))(decodeNotesInput(input)),
      }),
    });
    editor.add({
      name: amendToolName,
      description:
        "invalidate previous reminders in this session's specification list. `drop` REMOVES the matching note text (the fact was wrong); `overrule` deactivates the matching notes but keeps their text for reference (the fact is superseded); `notes` adds replacements in the same call. matching is by the exact note text as consult-specification shows it.",
      input: {
        type: "object",
        properties: {
          notes: {
            type: "array",
            items: { type: "string" },
            description: "replacement reminders to add in the same call",
          },
          drop: {
            type: "array",
            items: { type: "string" },
            description: "exact texts of notes to remove outright",
          },
          overrule: {
            type: "array",
            items: { type: "string" },
            description:
              "exact texts of notes to keep for reference but deactivate",
          },
        },
        additionalProperties: false,
      },
      execute: async (input, context) => ({
        content: fold<
          DecodeAmendError,
          {
            notes: readonly string[];
            drop: readonly string[];
            overrule: readonly string[];
          },
          string
        >(renderDecodeAmendError)(amendContent(store)(context.sessionID))(
          decodeAmendInput(input),
        ),
      }),
    });
    editor.add({
      name: consultToolName,
      description:
        "read this session's specification list. call it after you have received the user's complete request and before you finalise your response, then verify your response against every note.",
      input: { type: "object", properties: {}, additionalProperties: false },
      execute: async (_input, context) => {
        const lines = store.drain(context.sessionID);
        return {
          content: `${renderConsultation(store.get(context.sessionID))}${renderRejections(lines)}`,
        };
      },
    });
  });
};

const addContent =
  (store: Store) =>
  (sessionID: string) =>
  (raw: readonly string[]): string => {
    const before = countActive(store.get(sessionID));
    return fold<NoteError, Notes, string>((error: NoteError): string => {
      reportErrors([error]);
      return renderNoteError(error);
    })((kept) => addedContent(sessionID, before, kept))(
      store.add(sessionID, raw),
    );
  };

const addedContent = (sessionID: string, before: number, kept: Notes): string =>
  `${renderAdded({ added: countActive(kept) - before, total: countActive(kept), inactive: countInactive(kept) })}\n${renderConsultation(kept)}`;

const amendContent =
  (store: Store) =>
  (sessionID: string) =>
  (input: {
    notes: readonly string[];
    drop: readonly string[];
    overrule: readonly string[];
  }): string => {
    const overruled =
      input.overrule.length === 0
        ? undefined
        : store.overrule(sessionID, input.overrule);
    const dropped =
      input.drop.length === 0 ? undefined : store.drop(sessionID, input.drop);
    const added =
      input.notes.length === 0 ? undefined : store.add(sessionID, input.notes);
    if (added?.tag === "err") {
      reportErrors([added.error]);
      return renderNoteError(added.error);
    }
    const current = store.get(sessionID);
    return `${renderAmend({
      dropped: dropped?.dropped ?? 0,
      overruled: overruled?.overruled ?? 0,
      missing: [...(overruled?.missing ?? []), ...(dropped?.missing ?? [])],
      total: countActive(current),
      inactive: countInactive(current),
    })}\n${renderConsultation(current)}`;
  };
```

</details>

<details>
<summary>`src/shell/sync.ts`</summary>

the sync-specification tool: push serialises the session list into AGENTS.md, pull deserialises it back with the file's active/overruled state winning on conflicts.

```ts
import type { Context } from "@opencode/plugin/promise/plugin";
import { decodeSyncInput } from "../core/decode.ts";
import type { DecodeSyncError, SyncDirection } from "../core/decode.ts";
import {
  renderConsultation,
  renderDecodeSyncError,
  renderTotals,
  syncToolName,
} from "../core/render.ts";
import { countActive, countInactive } from "../core/notes.ts";
import { fold } from "../core/result.ts";
import type { SyncError } from "./agents.ts";
import {
  pullNotes,
  pushNotes,
  renderPullEmpty,
  renderPush,
  renderPushRefused,
  renderSyncError,
} from "./agents.ts";
import type { Notes } from "../core/notes.ts";
import type { PushOutcome } from "./agents.ts";
import type { Store } from "./store.ts";

const pushContent =
  (store: Store) =>
  (agentsPath: string) =>
  (sessionID: string): Promise<string> => {
    const notes = store.get(sessionID);
    if (notes.length === 0) return Promise.resolve(renderPushRefused());
    return pushNotes(agentsPath)(notes).then(
      fold<SyncError, PushOutcome, string>(renderSyncError)(
        (outcome) => `${renderPush(outcome)}\n${renderConsultation(notes)}`,
      ),
    );
  };

const pullContent =
  (store: Store) =>
  (agentsPath: string) =>
  (sessionID: string): Promise<string> =>
    pullNotes(agentsPath).then(
      fold<SyncError, Notes, string>(renderSyncError)((file) => {
        if (file.length === 0) return renderPullEmpty();
        const merged = store.restore(sessionID, file);
        const pulled = `pulled ${file.length} note(s) from the AGENTS.md store.`;
        return `${pulled}\n${renderTotals(countActive(merged))(countInactive(merged))}\n${renderConsultation(merged)}`;
      }),
    );

const syncContent =
  (store: Store) =>
  (agentsPath: string) =>
  (sessionID: string) =>
  (direction: SyncDirection): Promise<string> =>
    direction === "push"
      ? pushContent(store)(agentsPath)(sessionID)
      : pullContent(store)(agentsPath)(sessionID);

export const registerSyncTool = async (deps: {
  readonly ctx: Context;
  readonly store: Store;
  readonly agentsPath: string;
}): Promise<void> => {
  await deps.ctx.tool.transform((editor) => {
    editor.add({
      name: syncToolName,
      description:
        "synchronise this session's specification list with the active project's AGENTS.md store. `push` serialises the session list into the file's marked section (the section becomes an exact mirror of the list; refused while the list is empty so the store cannot be wiped). `pull` deserialises the file's section into the session list (for texts present in both, the file's active/overruled state wins; notes only the file has are added).",
      input: {
        type: "object",
        properties: {
          direction: {
            type: "string",
            enum: ["push", "pull"],
            description:
              "push: session list -> AGENTS.md. pull: AGENTS.md -> session list",
          },
        },
        required: ["direction"],
        additionalProperties: false,
      },
      execute: async (input, context) => ({
        content: await fold<DecodeSyncError, SyncDirection, Promise<string>>(
          (error) => Promise.resolve(renderDecodeSyncError(error)),
        )((direction) =>
          syncContent(deps.store)(deps.agentsPath)(context.sessionID)(
            direction,
          ),
        )(decodeSyncInput(input)),
      }),
    });
  });
};
```

</details>

<details>
<summary>`src/shell/report.ts`</summary>

the human-facing error channel: too-wide notes print as a red overflow line on the plugin console, while the model only ever gets plain text — the ansi codes never cross into the conversation.

```ts
import type { NoteError } from "../core/notes.ts";
import { red, renderOverflow } from "../core/render.ts";

const reportOne = (error: NoteError): void =>
  error.tag === "tooLong"
    ? console.error(renderOverflow(red)(error.overflow))
    : undefined;

export const reportErrors = (errors: readonly NoteError[]): void => {
  errors.map((error) => reportOne(error));
};
```

</details>
</details>
