import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
  type ReactNode,
} from "react";
import type {
  AutoApprove,
  AgentProfile,
  AttachmentInfo,
  CliAgentInfo,
  PermissionMode,
  ProviderInfo,
  ReasoningEffort,
  WorkflowTemplateInfo,
  ModelRoute,
} from "../shared/ipc";
import type { WorkflowSaveInput } from "../useCoder";
import {
  autoApproveBestEffort,
  autoApproveForMode,
  enforcesAutoApprove,
  modeForAutoApprove,
} from "../autoApprove";
import { AutoApproveMatrix } from "./AutoApproveMatrix";
import {
  PERMISSION_MODE_LABELS,
  permissionModeHonoured,
  permissionPickerModes,
  providerDisplayName,
  providerPermissionModes,
} from "../format";
import {
  buildPickerRows,
  canFavourite,
  clampHighlightIndex,
  CUSTOM_MODEL_ID,
  BEST_EFFORT_NOTE,
  buildProfileRows,
  effortDisplayLabel,
  effortHint,
  effortsForModel,
  favouriteKey,
  supportsImagesForModel,
  effortOptions,
  firstSelectableIndex,
  initialHighlightIndex,
  isRowSelected,
  lastSelectableIndex,
  modelTriggerLabel,
  planActTriggerLabel,
  readModelFavourites,
  rowKey,
  showReasoningControl,
  stepHighlightIndex,
  writeModelFavourites,
  type ModelRow,
  type ProfileRow,
} from "../modelPicker";
import { useEscapeClose } from "../useEscapeClose";
import { useModalFocus } from "../useModalFocus";
import { ProviderMark } from "./ProviderMark";
import { hintFor } from "./onboarding/installHints";
import { ArchiveToast } from "./ArchiveToast";
import type { ReplyTarget } from "../replyContext";
import { wrapReplyContext } from "../replyContext";
import {
  composePastePrompt,
  formatOverflow,
  makePasteCard,
  overflowWarn,
  payloadChars,
  shouldCollapsePaste,
  type PasteCard,
} from "../pasteCards";
import {
  popStash,
  pushStash,
  stashIsEmpty,
  undoStash,
  type StashEntry,
} from "../promptStash";
import {
  estimateTokens,
  formatWindowSize,
  oversizedPromptWarning,
  type OversizedPromptWarning,
} from "../contextRing";
import { parseDelegate } from "../delegate";
import { asBtwPrompt } from "../btw";
import {
  buildBestOfNEntries,
  providerCanPlan,
  providerVendor,
} from "../bestOfN";
import {
  getContextChips,
  getReviewComments,
  keptDrafts,
  recordSent,
  sentHistory,
  setContextChips,
  setDraftText,
  setReviewComments,
  subscribeContextChips,
  subscribeReviewComments,
} from "../composerSession";
import { formatReviewCommentsPrompt } from "../diffView";
import {
  formatContextChipsPrompt,
  loadMentionSource,
  type ContextChip,
  type ContextChipLoader,
  type MentionExtra,
  type MentionIssueApi,
  type MentionSourceApi,
} from "../contextChips";
import {
  parseJumpCommand,
  pickerVerb,
  shellCommand,
  type SlashAction,
  type SlashCommand,
} from "../slashCommands";
import { WorkflowsModal } from "./WorkflowsModal";
import {
  DROP_OVERLAY_MESSAGE,
  DROP_REJECT_MESSAGE,
  type DroppedFolder,
} from "../dropFiles";
import { scrollChildIntoNearestView } from "../scrollNearest";
import { teachPermissionAllowed } from "../teach";
import type { ThreadTeach, PromptSnippet } from "../shared/ipc";
import { useFileDrop } from "../useFileDrop";
import { applyMention } from "../mention";
import { isWebMode } from "../shared/wire";
import {
  useComposerBusyAction,
  getLastReasoningEffort,
  getPasteCardsEnabled,
  setComposerBusyAction,
  setLastReasoningEffort,
  useComposerSpellcheckEnabled,
  useEnterSendsEnabled,
  useTranscriptViewMode,
  type ComposerBusyAction,
} from "../uiPrefs";
import { applyComposerVim } from "../composerVim";
import { AttachmentChip, pdfAsTextFor } from "./composer/AttachmentChip";
import { ImageMarkup } from "./composer/ImageMarkup";
import { CommandList, MentionList } from "./composer/ComposerPopups";
import { ReplyChip } from "./composer/ReplyChip";
import { ReviewCommentChips } from "./composer/ReviewCommentChips";
import { ContextChips } from "./composer/ContextChips";
import { PasteCardList } from "./composer/PasteCardList";
import { SpeechControls } from "./composer/SpeechControls";
import { useComposerAttachments } from "./composer/useComposerAttachments";
import { useComposerSpeech } from "./composer/useComposerSpeech";
import { useComposerVim } from "./composer/useComposerVim";
import { useMentionMenu } from "./composer/useMentionMenu";
import { useOptionsPopoverPlacement } from "./composer/useOptionsPopoverPlacement";
import { useSlashMenu } from "./composer/useSlashMenu";
import { useEscapeInterrupt } from "./composer/useEscapeInterrupt";
import { useTranscriptViewShortcuts } from "./composer/useTranscriptViewShortcuts";
import { usePasteCards } from "./composer/usePasteCards";
import { bindingLabel, matchesBinding } from "../keybindings";
import { dialogOpen } from "../app/useAppShortcuts";

import styles from "./Composer.module.css";

export interface ComposerProps {
  /** Preserve another open editor when the composer remounts. */
  focusOnOpen?: boolean;
  /** Selected thread id; used for per-thread last-used template. */
  threadId: string;
  /** Sticky permission mode for this thread. */
  permissionMode: PermissionMode;
  /** Teach-mode autonomy cap on the permission picker (issue #373). */
  teach?: ThreadTeach | null;
  /** Ask mode (issue #392): hide permission, Options, attach. */
  ask?: boolean;
  onPermissionModeChange: (mode: PermissionMode) => void | Promise<void>;
  /** Auto-approve toggles (#1721); null = none set, shown from the mode. */
  autoApprove?: AutoApprove | null;
  /** Store toggles with the coarse mode they launch the CLI in. */
  onAutoApproveChange?: (
    next: AutoApprove,
    mode: PermissionMode,
  ) => void | Promise<void>;
  /** Current thread provider id. */
  provider: string;
  /** Thread model override; null means provider default. */
  model: string | null;
  /** Thread reasoning effort; null means provider default. */
  reasoningEffort: ReasoningEffort | null;
  /** Codex live web search (`--search`). Hidden unless the provider advertises it. */
  webSearch?: boolean;
  /** Fast / priority tier (#1529). Shown only on a model whose info lists `fast`. */
  fast?: boolean;
  ultracode?: boolean;
  /** CLI custom agent (`--agent`, #172); null = CLI default. */
  agent?: string | null;
  /** Agents the provider CLI finds for this thread's checkout. */
  agents?: readonly CliAgentInfo[];
  onSetAgent?: (agent: string | null) => void | Promise<void>;
  /** Registry from providers.list(). */
  providers: ProviderInfo[];
  /**
   * Star a model in the SAME store Settings → Providers favourites use
   * (#1802), so it joins the picker's cross-provider Favorites group next
   * load. Omitted means the row still toggles the picker's own local-only
   * favouritesOnly star, just without persisting to Settings.
   */
  onToggleModelFavorite?: (providerId: string, modelId: string) => void | Promise<void>;
  /** Saved named profiles from settings. Empty hides the Profiles section. */
  agentProfiles?: AgentProfile[];
  /** thread.agentProfileId (#262): marks that profile row as selected. */
  agentProfileId?: string | null;
  /** Workflow templates from workflows.list(). */
  workflows: WorkflowTemplateInfo[];
  onSetProvider: (input: {
    provider?: string;
    model?: string | null;
  }) => void | Promise<void>;
  onSetReasoningEffort: (effort: ReasoningEffort | null) => void | Promise<void>;
  /** Apply a saved profile in one write (#262); stamps thread.agentProfileId. */
  onApplyAgentProfile: (profileId: string) => void | Promise<void>;
  onSetWebSearch?: (webSearch: boolean) => void | Promise<void>;
  onSetFast?: (fast: boolean) => void | Promise<void>;
  onSetUltracode?: (ultracode: boolean) => void | Promise<void>;
  /** Plan-mode model (#1716); null = plan on `model`. */
  planModel?: string | null;
  /** Shown only for providers with `supportsPlanModel`. */
  onSetPlanModel?: (model: string | null) => void | Promise<void>;
  /** Pending first-turn route (#246); "auto" shows the pill as Auto. */
  route?: ModelRoute | null;
  /** Absent hides the Auto row. */
  onSetRoute?: (route: ModelRoute | null) => void | Promise<void>;
  onSaveWorkflow: (template: WorkflowSaveInput) => Promise<WorkflowTemplateInfo>;
  onRemoveWorkflow: (id: string) => Promise<void>;
  onExportWorkflow?: (
    id: string,
    overwrite: boolean,
  ) => Promise<{ written: boolean; path: string }>;
  workflowListError?: string | null;
  onRetryWorkflows?: () => void | Promise<void>;
  /** Provider session id; a live session locks the provider picker. */
  sessionId: string | null;
  /**
   * Context window for the thread's model, and tokens already used
   * (issue #1797). Null/absent window never warns — an unknown denominator
   * is not a limit.
   */
  contextWindow?: number | null;
  contextUsed?: number | null;
  /** "Compact first" escape hatch on the oversized-send warning, when native compaction is available. */
  onCompactFirst?: () => void | Promise<void>;
  /**
   * Context tokens a send would re-read uncached (cold Claude resume). Set
   * means confirm before sending; null/absent sends straight away.
   */
  coldResumeTokens?: number | null;
  /** "Don't ask again" on the cold-resume confirm: persist the opt-out. */
  onDontAskColdResume?: () => void;
  /**
   * Tab under the card: editable workspace + base branch on a draft, a
   * read-only "where this runs" label once the thread has started.
   */
  workspaceStrip?: ReactNode;
  /**
   * Status lip on the composer's top edge (#1429): background agents, stalled,
   * usage limit, run errors. ThreadView decides what goes here; Composer only
   * attaches it to the card.
   */
  statusTab?: ReactNode;
  /** Keep editing the local draft while its computer is unavailable. */
  sendBlockedReason?: string | null;
  /** Hard lock (archived thread): nothing can be typed or started. */
  disabled?: boolean;
  /**
   * A run is active. The prompt stays live so the next instruction can be
   * typed and sent — the parent queues it for when the run lands (issue #92).
   * Controls that only make sense between runs stay locked.
   */
  busy?: boolean;
  /** Single session turn (send arrow + ⌘Enter). While busy, `steer: true` injects into the live turn. */
  onSend: (
    prompt: string,
    attachments?: AttachmentInfo[],
    opts?: { steer?: boolean },
  ) => void | Promise<void>;
  /**
   * "Send in background" (mod+alt+enter, issue #1778): starts a brand NEW
   * thread with the typed prompt instead of sending into this one, and
   * leaves this draft untouched apart from clearing it on success. Absent
   * hides the chord entirely — the caller only passes this on a fresh,
   * never-run draft (ThreadView.isDraftThread).
   */
  onSendInBackground?: (
    prompt: string,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  /**
   * Text and files pushed back toward the draft from outside (a cancelled
   * queued follow-up, issue #364 / #1212). Applied once, on its own thread
   * only; an in-progress draft is kept and the text appended after it.
   */
  restoreDraft?: {
    threadId: string;
    text: string;
    attachments?: AttachmentInfo[];
  } | null;
  /** The restore landed; the parent drops it so a remount cannot replay it. */
  onRestoreDraftConsumed?: () => void;
  /**
   * Alt+↑ with an empty draft (or the caret at position 0, no selection,
   * issue #1762) opens edit on the LAST queued follow-up — same editor the
   * queued strip's own Edit button opens. Absent when there is nothing to
   * edit, mirroring the Edit button's own `onEditQueued` gate.
   */
  onEditLastQueued?: () => void;
  /**
   * `!command` (#470): run it in the thread's checkout instead of sending a
   * prompt. Resolves when the command ends. Absent: `!` is plain text.
   */
  onShell?: (command: string) => Promise<unknown>;
  /** Multi-phase workflow. The Build action inside Options calls this. */
  onBuild: (prompt: string, templateId: string) => void | Promise<void>;
  /**
   * Best of N: run this prompt on each selected provider or profile as a
   * forked thread. Absent hides that section inside Options. planOnly (#241)
   * starts each fork in plan mode.
   */
  onBestOfN?: (
    selectedIds: string[],
    prompt: string,
    planOnly?: boolean,
  ) => void | Promise<void>;
  /**
   * Delegation command: a prompt whose first token is `@<installed provider>`
   * forks this thread onto that provider and runs the remainder there.
   * Absent disables the feature (tests and shells without fork).
   */
  onDelegate?: (providerId: string, task: string) => void | Promise<void>;
  /** Fired each time the model picker popover opens (provider list refresh). */
  onModelPickerOpen?: (providerId?: string) => void;
  /** Start a signed-out provider's login in a terminal (#1501). */
  onProviderSignIn?: (providerId: string) => Promise<void>;
  placeholder?: string;
  /**
   * Labs next-prompt suggestion (#1806): thread.nextPromptSuggestion, a
   * short instruction fm guessed the user might give next, cached after a
   * successful turn. Shown as the textarea's placeholder while the draft is
   * empty and the thread is idle; null/empty shows the ordinary placeholder.
   */
  nextPromptSuggestion?: string | null;
  /** Run-scope error from the parent hook (e.g. already active). */
  error?: string | null;
  onDismissError?: () => void;
  /**
   * File lookup for the @-mention popup. Absent disables the feature (tests,
   * mock shells without a repo behind them).
   */
  onListFiles?: (query: string) => Promise<string[]>;
  /**
   * Saved snippets (issue #189). `@name` lists matches above files; accepting
   * replaces the token with the snippet text.
   */
  promptSnippets?: readonly PromptSnippet[];
  mentionThreads?: ReadonlyArray<{ id: string; title: string }>;
  mentionPrs?: ReadonlyArray<{ number: number; title: string }>;
  mentionSkills?: ReadonlyArray<{ name: string; description: string }>;
  /** @url/@terminal/@problems/@git-changes/@<commit> (#1722). Absent hides those rows. */
  mentionSources?: MentionSourceApi;
  /**
   * @issue / @discussion rows (#1805), fetched lazily once per menu open
   * with a ~60s cache on the main process. Absent hides both rows.
   */
  mentionIssueApi?: MentionIssueApi;
  /**
   * Native folder picker for the mention popup's "Browse folder" row.
   * Returns a repo-relative token (trailing slash) or null if cancelled.
   */
  onPickMentionFolder?: () => Promise<string | null>;
  /** Quote one agent message as bounded context on the next send. */
  replyTo?: ReplyTarget | null;
  onClearReply?: () => void;
  /** Jump back to the quoted source message in the transcript. */
  onRevealReply?: () => void;
  /** Jump to a context chip's source (quote message, later thread). */
  onRevealContextChip?: (chip: ContextChip) => void;
  onContextChipUnavailable?: (chip: ContextChip) => boolean;
  /** Source message is missing or no longer matches the snapshot. */
  replySourceUnavailable?: boolean;
  /** Expand thread/PR/skill chips at send. Absent: those chips emit a load-error line. */
  contextChipLoader?: ContextChipLoader;
  /**
   * File/image/folder picker for attachments. Absent hides the attach button
   * (tests / shells that do not wire one). `includeImages: false` on
   * text-only models so the native dialog omits the Images filter. Web still
   * shows the paperclip for files/folders; Composer strips kind=image.
   */
  onPickAttachments?: (opts?: {
    includeImages?: boolean;
  }) => Promise<AttachmentInfo[]>;
  /** Web folder pick via showDirectoryPicker. Absent: paperclip is files-only. */
  onPickFolderAttachments?: () => Promise<AttachmentInfo[]>;
  /** Persist a pasted image; returns its attachment or null when rejected. */
  onSaveAttachmentImage?: (dataUrl: string) => Promise<AttachmentInfo | null>;
  /** Thumbnail data URL for an attached image; null when unavailable. */
  onLoadAttachmentImage?: (path: string) => Promise<string | null>;
  /**
   * Classify drag-dropped files into attachments. Absent disables drop.
   * `folders` is the webkitGetAsEntry walk (web); native ignores it.
   */
  onDropAttachmentFiles?: (
    files: File[],
    folders?: DroppedFolder[],
  ) => Promise<AttachmentInfo[]>;
  /**
   * Attachments arriving from outside the composer (Browser pane screenshot,
   * issue #155). Consumed into the pending chips, then onIncomingAttachmentsConsumed.
   * `incomingAttachmentThreadId` is the originating thread of that handoff
   * (#1206): a mismatch is consumed without pinning so a stale screenshot
   * cannot land on another draft or wait for a later switch back.
   */
  incomingAttachments?: AttachmentInfo[];
  incomingAttachmentThreadId?: string | null;
  onIncomingAttachmentsConsumed?: () => void;
  /**
   * CLI `/` verbs that live outside Composer (issue #472): rewind, usage,
   * fork, new, clear, compact. Model / effort / permissions are handled
   * here. Absent: those verbs still clear the token so they never send.
   */
  onSlashAction?: (action: SlashAction) => void;
  /** `/jump [filter]` on send opens the prompt outline instead (#487). */
  onJump?: (query: string) => void;
  /**
   * Extra `/` rows from the underlying CLI (#606): skills and custom
   * commands. Insert-only; Solenta-owned names in the static palette win.
   */
  cliCommands?: readonly SlashCommand[];
  /**
   * Live-turn interrupt (issue #478). Esc, and Ctrl+C with no selection,
   * call this while `busy`. The draft is left alone.
   */
  onStopRun?: () => void | Promise<void>;
  /**
   * Larger drop target (thread pane). When set, listeners bind there so a
   * drop on the transcript or empty state reaches the same chip list.
   */
  dropHostRef?: RefObject<HTMLElement | null>;
  /** Host overlay: true while a file drag is hovering the drop target. */
  onFileDragChange?: (dragging: boolean) => void;
  /**
   * Last-keystroke / focus / emptiness snapshot, on every change to the
   * draft text or textarea focus (issue #1789). ThreadView uses this to hold
   * back a newly-arrived question/approval card while the user is actively
   * typing, instead of letting it grab the view mid-sentence.
   */
  onComposerActivity?: (info: {
    typed: boolean;
    focused: boolean;
    empty: boolean;
  }) => void;
}

const STATIC = {
  mode: "Build",
};

const DEFAULT_TEMPLATE_ID = "standard";
const NO_PLAN_MODE = "This provider has no plan mode";

const PASTE_READ_FAILED =
  "Couldn't read the pasted image. Copy it again, or attach it from a file.";
// ponytail: mirrors EXT_BY_MEDIA / MAX_IMAGE_BYTES in electron/attachments.js,
// which returns null without a reason. Only used to explain a rejection.
const PASTE_IMAGE_TYPES = ["png", "jpeg", "gif", "webp", "bmp", "svg+xml"];
const PASTE_IMAGE_MAX_MB = 20;

/** Typing one of these over a selection wraps it instead of replacing it. */
const SURROUND_PAIRS: Record<string, string> = {
  "`": "`",
  '"': '"',
  "'": "'",
  "(": ")",
  "[": "]",
  "{": "}",
  "*": "*",
  "_": "_",
};
// Selecting everything then typing a quote usually means "replace it all",
// not "wrap the whole draft in quotes" — brackets/emphasis chars still wrap.
const SURROUND_REPLACE_ALL_KEYS = new Set(["`", '"', "'"]);

/** Why the host likely refused a pasted image, phrased as what to do next. */
function pasteRejectReason(blob: Blob): string {
  const sub = blob.type.toLowerCase().replace(/^image\//, "");
  if (!PASTE_IMAGE_TYPES.includes(sub)) {
    return `Can't attach ${sub.toUpperCase() || "this"} images. Paste a PNG, JPEG, GIF, WebP, BMP or SVG.`;
  }
  const mb = blob.size / (1024 * 1024);
  if (mb > PASTE_IMAGE_MAX_MB) {
    return `The pasted image is ${mb.toFixed(1)} MB; the limit is ${PASTE_IMAGE_MAX_MB} MB. Paste a smaller image.`;
  }
  return "Couldn't save the pasted image. Try pasting again, or attach it from a file.";
}

/**
 * Chars the attachment list actually adds to the prompt (issue #1797).
 * Mirrors attachmentPromptSection (electron/runnerHelpers.js): only a
 * "- Kind: path" line per attachment reaches the model, never file
 * content, so that line's length is all the size estimate owes them.
 */
function attachmentPromptChars(attachments: AttachmentInfo[]): number {
  return attachments.reduce(
    (sum, a) => sum + a.kind.length + a.path.length + (a.name?.length ?? 0) + 16,
    0,
  );
}

/** Capped cascade index: row 30 shouldn't wait half a second to appear. */
const rowEnterStyle = (index: number): CSSProperties =>
  ({ "--i": String(Math.min(index, 10)) }) as CSSProperties;

export const Composer = memo(function Composer({
  focusOnOpen = true,
  threadId,
  permissionMode,
  teach = null,
  onPermissionModeChange,
  autoApprove = null,
  onAutoApproveChange,
  provider,
  model,
  reasoningEffort,
  webSearch = false,
  fast = false,
  ultracode = false,
  agent = null,
  agents = [],
  onSetAgent,
  providers,
  onToggleModelFavorite,
  agentProfiles = [],
  agentProfileId = null,
  workflows,
  onSetProvider,
  onSetReasoningEffort,
  planModel = null,
  onSetPlanModel,
  onApplyAgentProfile,
  onSetWebSearch,
  onSetFast,
  onSetUltracode,
  route = null,
  onSetRoute,
  onSaveWorkflow,
  onRemoveWorkflow,
  onExportWorkflow,
  workflowListError = null,
  onRetryWorkflows,
  sessionId,
  contextWindow = null,
  contextUsed = null,
  onCompactFirst,
  coldResumeTokens = null,
  onDontAskColdResume,
  workspaceStrip,
  statusTab,
  disabled = false,
  sendBlockedReason = null,
  busy = false,
  onSend,
  onSendInBackground,
  restoreDraft = null,
  onRestoreDraftConsumed,
  onEditLastQueued,
  onShell,
  onBuild,
  onBestOfN,
  ask = false,
  onDelegate,
  onModelPickerOpen,
  onProviderSignIn,
  placeholder = "Ask anything, @ files, $ skills, / commands",
  nextPromptSuggestion = null,
  error = null,
  onDismissError,
  onListFiles,
  promptSnippets,
  mentionThreads,
  mentionPrs,
  mentionSkills,
  mentionSources,
  mentionIssueApi,
  onPickMentionFolder,
  replyTo = null,
  onClearReply,
  onRevealReply,
  onRevealContextChip,
  onContextChipUnavailable,
  replySourceUnavailable = false,
  contextChipLoader,
  onPickAttachments,
  onPickFolderAttachments,
  onSaveAttachmentImage,
  onLoadAttachmentImage,
  onDropAttachmentFiles,
  incomingAttachments,
  incomingAttachmentThreadId,
  onIncomingAttachmentsConsumed,
  onSlashAction,
  onJump,
  cliCommands,
  onStopRun,
  dropHostRef,
  onFileDragChange,
  onComposerActivity,
}: ComposerProps) {
  const currentProviderInfo = providers.find((p) => p.id === provider);
  const canAttachImages = supportsImagesForModel(currentProviderInfo, model);
  const transcriptView = useTranscriptViewMode();
  const enterSends = useEnterSendsEnabled();
  const spellcheckEnabled = useComposerSpellcheckEnabled();
  const { vimEnabled, vimMode, setVimMode, vimStateRef } =
    useComposerVim(threadId);
  const [viewOpen, setViewOpen] = useState(false);
  /**
   * Unsent drafts keyed by thread: one Composer instance serves every thread
   * (ThreadView swaps threadId), so a single string would carry text across a
   * switch. Mirrors templateByThread below.
   *
   * Held in a ref, not useState: a controlled textarea re-renders this whole
   * picker (model rows, pills, slash/mention refresh) on every letter, which
   * is the lag after a few keystrokes. The field is uncontrolled; React only
   * paints when hasPrompt flips or a popup needs to open.
   *
   * The object is the module map, so a later mount of this thread sees it.
   */
  const draftsRef = useRef(keptDrafts);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const overflowRef = useRef<HTMLDivElement>(null);
  const pasteCardsRef = useRef<PasteCard[]>([]);
  const syncOverflow = useCallback((draft: string) => {
    const el = overflowRef.current;
    if (!el) return;
    const cards = pasteCardsRef.current;
    const used = payloadChars(draft, cards);
    const show = used >= 8_000 || cards.length > 0;
    el.hidden = !show;
    el.textContent = show ? formatOverflow(used) : "";
    el.classList.toggle(styles.overflowWarn, overflowWarn(used));
  }, []);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [bang, setBang] = useState(false);
  const syncHasPrompt = useCallback((text: string) => {
    const next = text.trim().length > 0;
    setHasPrompt((prev) => (prev === next ? prev : next));
    setBang(text.startsWith("!"));
  }, []);
  const rememberDraft = useCallback(
    (text: string) => {
      setDraftText(threadId, text);
      syncHasPrompt(text);
      syncOverflow(text);
      onComposerActivity?.({
        typed: true,
        focused: true,
        empty: text.trim().length === 0,
      });
    },
    [threadId, syncHasPrompt, syncOverflow, onComposerActivity],
  );
  const writeDraft = useCallback(
    (text: string, caret?: number, persist = true) => {
      if (persist) setDraftText(threadId, text);
      const el = textareaRef.current;
      if (el) {
        el.value = text;
        if (caret != null) {
          el.focus();
          el.setSelectionRange(caret, caret);
        }
      }
      syncHasPrompt(text);
      syncOverflow(text);
    },
    [threadId, syncHasPrompt, syncOverflow],
  );
  const readDraft = useCallback(
    () => textareaRef.current?.value ?? draftsRef.current[threadId] ?? "",
    [threadId],
  );
  const liveThreadIdRef = useRef(threadId);
  liveThreadIdRef.current = threadId;
  const [sending, setSending] = useState(false);
  const busyAction = useComposerBusyAction();
  const [localError, setLocalError] = useState<string | null>(null);
  /** Oversized-send inline confirm (#1797); null hides the banner. */
  const [sizeWarning, setSizeWarning] = useState<OversizedPromptWarning | null>(
    null,
  );
  // ponytail: a ref pair, not state, because "Send anyway" needs to resume
  // the exact same action/failLabel the first call bailed with — no reason
  // to re-render for data nothing visible reads.
  const sizeConfirmedRef = useRef(false);
  /** Cold Claude resume confirm: shares pendingSendRef/sizeConfirmedRef. */
  const [coldWarning, setColdWarning] = useState(false);
  const pendingSendRef = useRef<{
    action: (prompt: string) => void | Promise<void>;
    failLabel: string;
  } | null>(null);
  const {
    hasSpeech,
    speech,
    speechConfirm,
    setSpeechConfirm,
    dictating,
    snapshotRef,
    cancelDictationRef,
    onMicClick,
    confirmSpeechDownload,
  } = useComposerSpeech({
    threadId,
    disabled,
    sending,
    draftsRef,
    textareaRef,
    liveThreadIdRef,
    readDraft,
    syncHasPrompt,
    syncOverflow,
    setLocalError,
  });
  const {
    attachments,
    addAttachments,
    removeAttachment,
    replaceAttachment,
    clearAttachments,
  } = useComposerAttachments({
      threadId,
      canAttachImages,
      incomingAttachments,
      incomingAttachmentThreadId,
      onIncomingAttachmentsConsumed,
    });
  /**
   * A cancelled queued follow-up lands here (issue #364 / #1212): its text
   * and files go back into its own thread's draft. Another thread's
   * composer leaves it pending until that thread is shown again. An
   * in-progress draft is never replaced: the text goes after it.
   */
  const appliedRestoreRef = useRef<ComposerProps["restoreDraft"]>(null);
  useEffect(() => {
    if (!restoreDraft || restoreDraft === appliedRestoreRef.current) return;
    if (restoreDraft.threadId !== threadId) return;
    appliedRestoreRef.current = restoreDraft;
    const text = [readDraft().trimEnd(), restoreDraft.text]
      .filter(Boolean)
      .join("\n\n");
    writeDraft(text, text.length);
    if (restoreDraft.attachments?.length) addAttachments(restoreDraft.attachments);
    onRestoreDraftConsumed?.();
  }, [
    restoreDraft,
    threadId,
    readDraft,
    writeDraft,
    addAttachments,
    onRestoreDraftConsumed,
  ]);
  const {
    pasteCards,
    expandedCardIds,
    setExpandedCardIds,
    addPasteCard,
    removePasteCard,
    clearPasteCards,
  } = usePasteCards({ threadId, pasteCardsRef, syncOverflow, readDraft });
  /** Diff comments from the Git pane, sent as one block with the next prompt. */
  const readReviewComments = () => getReviewComments(threadId);
  const reviewComments = useSyncExternalStore(
    subscribeReviewComments,
    readReviewComments,
    readReviewComments,
  );
  const clearReviewComments = useCallback(
    () => setReviewComments(threadId, () => []),
    [threadId],
  );
  const readContextChips = () => getContextChips(threadId);
  const contextChips = useSyncExternalStore(
    subscribeContextChips,
    readContextChips,
    readContextChips,
  );
  const clearContextChips = useCallback(
    () => setContextChips(threadId, () => []),
    [threadId],
  );
  const [stashToast, setStashToast] = useState<"stashed" | "restored" | null>(
    null,
  );
  const [modeOpen, setModeOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  /** Provider whose Custom... row was picked; null when not entering one. */
  const [customFor, setCustomFor] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState("");
  /** Index of the row under keyboard/hover focus in the model list. */
  const [highlightIndex, setHighlightIndex] = useState(0);
  /** Type-in filter across every installed provider's models (#1429). */
  const [modelQuery, setModelQuery] = useState("");
  /** Starred `${provider}:${model}` keys, persisted in localStorage. */
  const [favourites, setFavourites] = useState<string[]>(readModelFavourites);
  /** The rail's ★: show only starred models. */
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  /** Missing provider whose install hint is expanded in the list. */
  const [setupFor, setSetupFor] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  /** `/bestof` lands on the Best of N section, not Workflow. */
  const bestOfFocusRef = useRef(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [bestIds, setBestIds] = useState<string[]>([]);
  const [bestPlanOnly, setBestPlanOnly] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  // Close a stale Options or workflow editor when the thread, lock, or Ask
  // mode changes. Adjusting during render drops it before paint, so the
  // focus restore cannot run after the textarea takes the new thread.
  const [menuGuardSeen, setMenuGuardSeen] = useState(
    () => `${threadId}|${disabled || busy || sendBlockedReason ? 1 : 0}|${ask ? 1 : 0}`,
  );
  const menuGuard = `${threadId}|${disabled || busy || sendBlockedReason ? 1 : 0}|${ask ? 1 : 0}`;
  if (menuGuardSeen !== menuGuard) {
    setMenuGuardSeen(menuGuard);
    setOptionsOpen(false);
    const prevThread = menuGuardSeen.split("|")[0];
    if (prevThread !== threadId || ask) setManageOpen(false);
  }
  /** Per-thread last-used workflow template id. */
  const [templateByThread, setTemplateByThread] = useState<
    Record<string, string>
  >({});
  const modeWrapRef = useRef<HTMLDivElement>(null);
  const attachWrapRef = useRef<HTMLDivElement>(null);
  const modelWrapRef = useRef<HTMLDivElement>(null);
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const modelPopoverRef = useRef<HTMLDivElement>(null);
  const effortWrapRef = useRef<HTMLDivElement>(null);
  const modelListRef = useRef<HTMLUListElement>(null);
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const optionsWrapRef = useRef<HTMLDivElement>(null);
  const optionsPopoverRef = useRef<HTMLDivElement>(null);
  /** Set when Manage workflows opens, so close can return to Options. */
  const returnFocusToOptions = useRef(false);
  const modelListId = useId();

  /**
   * Spinner chip now, content when main answers. A chip removed meanwhile
   * stays removed; a failed load drops its chip and says why.
   */
  const acceptSource = useCallback(
    (extra: Extract<MentionExtra, { kind: "source" | "commit" }>) => {
      if (!mentionSources) return;
      const id =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `chip-${Date.now()}`;
      const source = extra.kind === "commit" ? "commit" : extra.source;
      const label = extra.kind === "commit" ? extra.short : extra.arg ?? source;
      setContextChips(threadId, (prev) => [
        ...prev,
        { id, kind: "source", source, label, text: "", pending: true },
      ]);
      const drop = () =>
        setContextChips(threadId, (prev) => prev.filter((c) => c.id !== id));
      loadMentionSource(mentionSources, extra, id).then(
        (res) => {
          if (res.cancelled) return drop();
          setContextChips(threadId, (prev) =>
            prev.map((c) =>
              c.id === id
                ? { id, kind: "source", source, label: res.label, text: res.text }
                : c,
            ),
          );
        },
        (err) => {
          const live = getContextChips(threadId).some((c) => c.id === id);
          drop();
          if (!live) return;
          const why = err instanceof Error && err.message ? err.message : "failed";
          setLocalError(`Couldn't add @${source}: ${why}`);
        },
      );
    },
    [mentionSources, threadId],
  );

  const {
    mentionFiles,
    snippetMatches,
    extraMatches,
    mentionCount,
    mentionActive,
    setMentionIndex,
    mentionOpen,
    closeMention,
    refreshMention,
    acceptMention,
    acceptSnippet,
    acceptExtra,
    browseMentionFolder,
  } = useMentionMenu({
    textareaRef,
    onListFiles,
    promptSnippets,
    mentionExtras: [
      ...(mentionThreads ?? []).map(
        (t): MentionExtra => ({ kind: "thread", id: t.id, title: t.title }),
      ),
      ...(mentionPrs ?? []).map(
        (p): MentionExtra => ({ kind: "pr", number: p.number, title: p.title }),
      ),
      ...(mentionSkills ?? []).map(
        (s): MentionExtra => ({
          kind: "skill",
          name: s.name,
          description: s.description,
        }),
      ),
    ],
    onAcceptExtra: (chip) =>
      setContextChips(threadId, (prev) => [...prev, chip]),
    mentionSources,
    onAcceptSource: acceptSource,
    mentionIssueApi,
    onPickMentionFolder,
    disabled,
    writeDraft,
    setLocalError,
  });

  // Every way of opening the picker refreshes the current provider's models.
  const openModelPicker = useCallback(
    () => onModelPickerOpen?.(provider),
    [onModelPickerOpen, provider],
  );
  const {
    commandIndex,
    setCommandIndex,
    commandDismissed,
    commandMatches,
    commandOpen,
    closeCommand,
    refreshCommand,
    acceptCommand,
  } = useSlashMenu({
    textareaRef,
    cliCommands,
    disabled,
    busy,
    writeDraft,
    setModelOpen,
    setModeOpen,
    setEffortOpen,
    setOptionsOpen,
    onModelPickerOpen: openModelPicker,
    onSlashAction,
  });
  /** Last idle Esc; a second press within DOUBLE_ESC_MS rewinds (#478). */
  const lastEscAt = useRef(0);
  /** Index into sentHistory while ↑/↓ is browsing; null when not. */
  const recallIndexRef = useRef<number | null>(null);

  useEffect(() => {
    commandDismissed.current = false;
    lastEscAt.current = 0;
    recallIndexRef.current = null;
    syncHasPrompt(draftsRef.current[threadId] ?? "");
    pendingSendRef.current = null;
    sizeConfirmedRef.current = false;
    setSizeWarning(null);
    setColdWarning(false);
    return () => {
      void cancelDictationRef.current();
    };
  }, [threadId, syncHasPrompt]);

  /**
   * Focus the input when a thread is opened (mount, or ThreadView swapping
   * threadId on the same instance) and the composer can accept text, so the
   * user can type without clicking first (issue #73). A working thread is
   * focused too — its prompt takes type-ahead (issue #92); only an archived
   * thread waits for unarchive. An already-focused thread is NOT re-focused
   * when a run finishes, so a background completion never steals focus from
   * wherever the user went.
   */
  const focusedThread = useRef<string | null>(null);
  useEffect(() => {
    if (disabled || sending || !focusOnOpen) return;
    if (focusedThread.current === threadId) return;
    const el = textareaRef.current;
    if (!el) return;
    focusedThread.current = threadId;
    el.focus();
    // Land at the end so a restored draft continues where it left off.
    el.setSelectionRange(el.value.length, el.value.length);
  }, [threadId, disabled, sending, focusOnOpen]);

  // Dead ids (deleted templates) fall through like no stored selection.
  const storedTemplateId = templateByThread[threadId];
  const storedStillExists =
    storedTemplateId != null &&
    workflows.some((w) => w.id === storedTemplateId);
  const templateId = storedStillExists
    ? storedTemplateId
    : workflows.some((w) => w.id === DEFAULT_TEMPLATE_ID)
      ? DEFAULT_TEMPLATE_ID
      : (workflows[0]?.id ?? DEFAULT_TEMPLATE_ID);
  const selectedWorkflowName =
    workflows.find((w) => w.id === templateId)?.name ?? null;

  const sendBlockedRef = useRef(sendBlockedReason);
  sendBlockedRef.current = sendBlockedReason;
  const canSend =
    !sendBlockedReason &&
    !disabled &&
    !sending &&
    (hasPrompt ||
      pasteCards.length > 0 ||
      reviewComments.length > 0 ||
      contextChips.length > 0 ||
      attachments.length > 0);
  /**
   * Everything that cannot be queued (workflow start, model, permission mode)
   * waits for the run to land; only the prompt and Send stay live while busy.
   */
  const locked = disabled || busy || Boolean(sendBlockedReason);
  // #1806: the ghost only makes sense on an idle, empty draft — typing or a
  // new turn starting (locked flips true) hides it with no extra state.
  const suggestion = (nextPromptSuggestion || "").trim();
  const ghostVisible = suggestion !== "" && !hasPrompt && !locked;
  /** Build is enabled for any provider; backend validates phase providers. */
  const canBuild = !locked && !sending && hasPrompt;
  const workflowRunTitle = hasPrompt
    ? "Build workflow"
    : "Add a prompt to run this workflow";
  const shownError = error ?? localError;
  const sessionLocked = Boolean(sessionId);
  const providerName = providerDisplayName(provider, providers);
  const canSteer = Boolean(busy && currentProviderInfo?.supportsSteer);
  const profileRows = buildProfileRows(agentProfiles, providers);
  const favouriteSet = new Set(favourites);
  const pickerRowsFor = (query: string, favOnly: boolean) =>
    buildPickerRows({
      providers,
      currentProviderId: provider,
      sessionLocked,
      currentProviderName: providerName,
      profiles: profileRows,
      query,
      favourites: favOnly ? favouriteSet : null,
      auto: Boolean(onSetRoute) && !sessionLocked,
    });
  const modelRows = pickerRowsFor(modelQuery, favouritesOnly);
  // On a named instance (#453) the pill says which account: "Opus (work)".
  const baseName = currentProviderInfo?.baseProvider
    ? providers.find((p) => p.id === currentProviderInfo.baseProvider)?.name
    : undefined;
  const instanceSuffix =
    baseName && currentProviderInfo!.name.startsWith(baseName)
      ? currentProviderInfo!.name.slice(baseName.length)
      : "";
  const triggerLabel = route
    ? route === "auto"
      ? "Auto"
      : `Auto: ${route}`
    : (planActTriggerLabel(permissionMode, planModel, model, currentProviderInfo) ??
        modelTriggerLabel(model, currentProviderInfo)) + instanceSuffix;
  const hi = clampHighlightIndex(modelRows, highlightIndex);
  // The rail's diamond follows the highlighted row's provider.
  const railActive = favouritesOnly
    ? "favourites"
    : modelRows[hi] && !modelRows[hi]!.profile
      ? modelRows[hi]!.providerId
      : null;
  // The effort pill follows the selected model: a per-model list when the
  // catalog publishes one, otherwise the provider list. It does not follow
  // the highlighted picker row.
  const efforts = effortsForModel(currentProviderInfo, model);
  const reasoningVisible = showReasoningControl(efforts);
  const ultracodeRequested = ultracode && (currentProviderInfo?.baseProvider ?? currentProviderInfo?.id) === "claude" && efforts.includes("xhigh");
  const effortUnavailable = currentProviderInfo?.available === false || ultracodeRequested;
  const effortLabel = ultracodeRequested ? "Ultracode requested (xhigh)" : effortDisplayLabel(reasoningEffort);
  const fastAvailable = Boolean(
    onSetFast &&
      currentProviderInfo?.available !== false &&
      currentProviderInfo?.modelInfo?.find((m) => m.id === model)?.fast,
  );
  const fastOn = fast && fastAvailable;
  const ultracodeAvailable = Boolean(onSetUltracode && (currentProviderInfo?.baseProvider ?? currentProviderInfo?.id) === "claude" && (currentProviderInfo?.supportsUltracode === true || ultracode) && currentProviderInfo?.available !== false && currentProviderInfo?.modelInfo?.find((m) => m.id === model)?.efforts?.includes("xhigh"));
  const honouredModes = providerPermissionModes(currentProviderInfo);
  const currentModeHonoured = permissionModeHonoured(
    permissionMode,
    currentProviderInfo,
  );
  const pickerModes = permissionPickerModes(permissionMode, honouredModes);
  const permissionName = currentProviderInfo?.name ?? "This CLI";
  const modeChoiceLocked =
    honouredModes.length <= 1 && currentModeHonoured;
  const permissionTitle = !currentModeHonoured
    ? `${permissionName} cannot honor ${PERMISSION_MODE_LABELS[permissionMode]}. Pick a mode this CLI actually sends`
    : modeChoiceLocked
      ? `${permissionName} always runs tools unprompted`
      : undefined;
  const permissionPill = autoApprove
    ? "Auto-approve"
    : PERMISSION_MODE_LABELS[permissionMode];
  const autoApproveShown = autoApprove ?? autoApproveForMode(permissionMode);
  const autoApproveNote = enforcesAutoApprove(provider)
    ? null
    : autoApproveBestEffort(permissionName, permissionMode);

  useEffect(() => {
    if (
      !modeOpen &&
      !modelOpen &&
      !effortOpen &&
      !optionsOpen &&
      !attachOpen
    )
      return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (modeOpen && !modeWrapRef.current?.contains(t)) {
        setModeOpen(false);
      }
      if (modelOpen && !modelWrapRef.current?.contains(t)) {
        setModelOpen(false);
      }
      if (effortOpen && !effortWrapRef.current?.contains(t)) {
        setEffortOpen(false);
      }
      if (optionsOpen && !optionsWrapRef.current?.contains(t)) {
        setOptionsOpen(false);
      }
      if (attachOpen && !attachWrapRef.current?.contains(t)) {
        setAttachOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [modeOpen, modelOpen, effortOpen, optionsOpen, attachOpen]);

  // When the popover opens, seed highlight on the selected model and focus the list.
  useEffect(() => {
    if (!modelOpen) return;
    // Reset the custom-entry target on every OPEN, not on close. Only the
    // commit and the field's own Cancel/Escape cleared it, so closing any
    // other way (outside click, Escape while focus sat on a button) left it
    // set: reopening then showed a text box with no sign of its target, and a
    // commit went to the provider highlighted minutes earlier.
    setCustomFor(null);
    // Same reason as customFor: reset on OPEN so every close path is covered,
    // including ones added later.
    setModelQuery("");
    setFavouritesOnly(false);
    setSetupFor(null);
    const rows = pickerRowsFor("", false);
    setHighlightIndex(initialHighlightIndex(rows, provider, model));
    // Search takes focus so typing filters at once; arrows work from there.
    const t = window.setTimeout(() => modelSearchRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
    // modelRows is rebuilt each render; the reset only needs the open edge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelOpen]);

  /**
   * Gliding highlight: one indicator that slides to the highlighted row
   * instead of each row blinking its own background on and off. Measured
   * from the DOM (offsetTop/Height) so variable row heights and scroll
   * position need no math here. The glider mounts fresh with each list, so
   * drilling never animates it across the level change.
   */
  const [glider, setGlider] = useState<{ top: number; height: number } | null>(
    null,
  );
  useEffect(() => {
    if (!modelOpen) return;
    const list = modelListRef.current;
    const hl = list?.querySelector<HTMLElement>('[data-highlighted="true"]');
    // The row sits under a heading inside its <li>, so offsetTop is relative
    // to the wrong box: measure against the list's scrolled content instead.
    setGlider(
      list && hl
        ? {
            top:
              hl.getBoundingClientRect().top -
              list.getBoundingClientRect().top +
              list.scrollTop,
            height: hl.offsetHeight,
          }
        : null,
    );
  }, [modelOpen, hi, modelRows.length, setupFor]);


  /**
   * Rail click: show every provider again and land on this one's first row
   * (its setup row when the CLI is missing, with the hint expanded).
   */
  /**
   * A new filter is a new list: land on the selected model if it still
   * matches, otherwise the first selectable hit. Seeded here, not in an
   * effect, so a rail jump that clears the filter keeps its own highlight.
   */
  const refilter = (query: string, favOnly: boolean) => {
    setModelQuery(query);
    setFavouritesOnly(favOnly);
    setHighlightIndex(
      initialHighlightIndex(pickerRowsFor(query, favOnly), provider, model),
    );
  };

  const jumpToProvider = (id: string) => {
    setFavouritesOnly(false);
    setModelQuery("");
    const rows = pickerRowsFor("", false);
    const at = rows.findIndex((r) => r.providerId === id && !r.profile);
    if (at >= 0) setHighlightIndex(at);
    if (rows[at]?.setup) setSetupFor(id);
    modelSearchRef.current?.focus();
  };

  const toggleFavourite = (row: ModelRow) => {
    const key = favouriteKey(row);
    setFavourites((prev) => {
      const next = prev.includes(key)
        ? prev.filter((k) => k !== key)
        : [...prev, key];
      writeModelFavourites(next);
      return next;
    });
    // Default (id null) has no Settings-side favourites row to join (#1802).
    if (row.id != null) void onToggleModelFavorite?.(row.providerId, row.id);
  };

  const closeModelPicker = useCallback((returnFocus: boolean) => {
    setModelOpen(false);
    if (returnFocus) {
      modelTriggerRef.current?.focus();
    }
  }, []);

  const anyMenuOpen =
    modeOpen ||
    modelOpen ||
    effortOpen ||
    optionsOpen ||
    attachOpen ||
    viewOpen;
  const closeAllMenus = useCallback(() => {
    setModeOpen(false);
    setEffortOpen(false);
    if (modelOpen) {
      closeModelPicker(true);
    } else {
      setModelOpen(false);
    }
    setOptionsOpen(false);
    setAttachOpen(false);
    setViewOpen(false);
  }, [modelOpen, closeModelPicker]);
  useEscapeClose(anyMenuOpen, closeAllMenus);
  // Popovers, not aria-modal. Listbox timeout already focuses the
  // provider/model list on open and drill; takeFocus would steal that,
  // and restore would fight closeModelPicker / Escape-back.
  useModalFocus(modelOpen, modelPopoverRef, false);
  useModalFocus(optionsOpen, optionsPopoverRef);
  useOptionsPopoverPlacement(optionsOpen, optionsPopoverRef, optionsWrapRef);
  useEffect(() => {
    if (!optionsOpen || !bestOfFocusRef.current) return;
    bestOfFocusRef.current = false;
    const first = optionsPopoverRef.current?.querySelector<HTMLInputElement>(
      "input[data-best-of-n-profile]:not(:disabled), input[data-best-of-n-provider]",
    );
    first?.scrollIntoView?.({ block: "nearest" });
    first?.focus();
  }, [optionsOpen]);

  // The editor opens after Options unmounts, so the focused Manage control is
  // gone and the dialog restores to body. Run after that restore and land on
  // the Options button, which is still mounted.
  useLayoutEffect(() => {
    if (manageOpen) return;
    if (!returnFocusToOptions.current) return;
    returnFocusToOptions.current = false;
    textareaRef.current?.focus();
  }, [manageOpen]);

  const popupOpen = anyMenuOpen || mentionOpen || commandOpen || manageOpen;
  useEscapeInterrupt({
    disabled,
    busy,
    popupOpen,
    onStopRun,
    onSlashAction,
    textareaRef,
    snapshotRef,
    cancelDictationRef,
    lastEscAt,
  });

  useTranscriptViewShortcuts();

  const composeOutgoing = useCallback(
    async (draft: string) => {
      const chipBlock = await formatContextChipsPrompt(
        contextChips,
        contextChipLoader,
      );
      let body = [
        formatReviewCommentsPrompt(reviewComments),
        chipBlock,
        composePastePrompt(draft.trim(), pasteCards),
      ]
        .filter(Boolean)
        .join("\n\n");
      if (replyTo) {
        body = wrapReplyContext(replyTo.text, body, replyTo.messageId, {
          truncated: replyTo.truncated,
        });
      }
      return body;
    },
    [contextChipLoader, contextChips, pasteCards, replyTo, reviewComments],
  );

  const shellMode = bang && Boolean(onShell);

  /**
   * `!` line (#470): no model turn, no chips or attachments consumed (they
   * wait for the next prompt). The box clears at once and stays live while
   * the command runs (main refuses a second one); a rejected start puts the
   * line back if nothing replaced it.
   */
  const runShell = async (typed: string, command: string) => {
    if (!onShell || disabled || sendBlockedRef.current) return;
    if (!command) {
      setLocalError("Type a command after !");
      return;
    }
    setLocalError(null);
    recordSent(threadId, typed);
    recallIndexRef.current = null;
    writeDraft("");
    try {
      await onShell(command);
    } catch (err) {
      if (!readDraft()) writeDraft(typed, typed.length);
      setLocalError(
        err instanceof Error && err.message ? err.message : "Command failed to start",
      );
    }
  };

  const runAction = async (
    action: (prompt: string) => void | Promise<void>,
    failLabel: string,
  ) => {
    if (sendBlockedRef.current) return;
    const typed = readDraft();
    const shellLine = onShell ? shellCommand(typed) : null;
    if (shellLine !== null) {
      await runShell(typed, shellLine);
      return;
    }
    const loading = contextChips.find((c) => c.kind === "source" && c.pending);
    if (loading?.kind === "source") {
      setLocalError(`@${loading.source} is still loading. Wait for it, or remove the chip.`);
      return;
    }
    const prompt = await composeOutgoing(typed);
    // Attachments alone are a message (#1759): the runner gives the agent
    // a stand-in prompt and the transcript shows just the images.
    if ((!prompt.trim() && attachments.length === 0) || disabled || sending || sendBlockedRef.current)
      return;
    if (!sizeConfirmedRef.current) {
      const estTokens = estimateTokens(
        prompt.length + attachmentPromptChars(attachments),
      );
      const warning = oversizedPromptWarning({
        estTokens,
        window: contextWindow,
        used: contextUsed,
      });
      if (warning) {
        pendingSendRef.current = { action, failLabel };
        setSizeWarning(warning);
        return;
      }
      // A queued/steered send while busy rides a warm session: no confirm.
      if (coldResumeTokens != null && !busy) {
        pendingSendRef.current = { action, failLabel };
        setColdWarning(true);
        return;
      }
    }
    sizeConfirmedRef.current = false;
    setSending(true);
    setLocalError(null);
    setSizeWarning(null);
    setColdWarning(false);
    try {
      await action(prompt);
      recordSent(threadId, typed);
      recallIndexRef.current = null;
      writeDraft("");
      clearAttachments();
      clearPasteCards();
      clearReviewComments();
      clearContextChips();
      onClearReply?.();
      closeMention();
      closeCommand();
    } catch (err) {
      const msg =
        err instanceof Error && err.message ? err.message : failLabel;
      setLocalError(msg);
    } finally {
      setSending(false);
    }
  };

  const confirmOversizedSend = () => {
    const pending = pendingSendRef.current;
    pendingSendRef.current = null;
    setColdWarning(false);
    setSizeWarning(null);
    if (!pending) return;
    sizeConfirmedRef.current = true;
    void runAction(pending.action, pending.failLabel);
  };
  const cancelOversizedSend = () => {
    pendingSendRef.current = null;
    setSizeWarning(null);
    setColdWarning(false);
  };
  const compactFirstForOversizedSend = () => {
    if (sendBlockedRef.current) return;
    pendingSendRef.current = null;
    setSizeWarning(null);
    setColdWarning(false);
    void onCompactFirst?.();
  };
  const sendColdAndStopAsking = () => {
    onDontAskColdResume?.();
    confirmOversizedSend();
  };

  const submitSend = (action: ComposerBusyAction = busyAction) => {
    if (!canSend) return;
    const jump = ask ? null : parseJumpCommand(readDraft());
    if (jump !== null && onJump) {
      writeDraft("", 0);
      closeCommand();
      onJump(jump);
      return;
    }
    // `/workflow …` and `/bestof …` open the picker instead of sending.
    const verb = ask ? null : pickerVerb(readDraft());
    if (verb && (verb.picker === "workflow" || onBestOfN)) {
      writeDraft(verb.tail, verb.tail.length);
      closeCommand();
      if (locked || sending) {
        setLocalError("Wait for this run to finish");
        return;
      }
      setLocalError(null);
      bestOfFocusRef.current = verb.picker === "bestof";
      setOptionsOpen(true);
      setModeOpen(false);
      setModelOpen(false);
      setEffortOpen(false);
      setAttachOpen(false);
      setViewOpen(false);
      return;
    }
    void runAction(async (prompt) => {
      // Delegation command: "@provider task" forks onto that provider instead
      // of sending to this thread (parseDelegate returns null for @file
      // mentions and unknown ids, so those keep the normal path).
      const delegation = onDelegate
        ? parseDelegate(
            prompt,
            installedProviders.map((p) => p.id),
          )
        : null;
      if (delegation && onDelegate) {
        await onDelegate(delegation.provider, delegation.task);
        return;
      }
      await onSend(
        prompt,
        attachments.length ? attachments : undefined,
        canSteer && action === "steer" ? { steer: true } : undefined,
      );
    }, "Failed to start run");
  };

  const submitBackground = () => {
    if (!canSend || !onSendInBackground) return;
    void runAction(async (prompt) => {
      await onSendInBackground(
        prompt,
        attachments.length ? attachments : undefined,
      );
    }, "Failed to start in background");
  };

  const submitBtw = () => {
    if (!canSend) return;
    void runAction(async (prompt) => {
      const body = asBtwPrompt(prompt);
      if (!body) return;
      await onSend(body);
    }, "Failed to ask");
  };

  const submitBuild = () => {
    if (!canBuild) return;
    setOptionsOpen(false);
    void runAction(
      (prompt) => onBuild(prompt, templateId),
      "Failed to start workflow",
    );
  };

  const installedProviders = providers.filter((p) => p.available);
  const canBestOfN = Boolean(onBestOfN) && !busy && canSend;
  const bestRunTitle = !canSend
    ? "Add a prompt to run this on multiple providers"
    : busy || disabled
      ? "Wait for this run to finish"
      : bestIds.length < 2
        ? "Pick at least two"
        : "Run this prompt on multiple providers at once";
  const toggleBestId = (id: string) => {
    setBestIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const submitBestOfN = () => {
    if (!canBestOfN || !onBestOfN) return;
    const availableIds = installedProviders
      .filter((p) => !bestPlanOnly || providerCanPlan(p))
      .map((p) => p.id);
    const plan = buildBestOfNEntries(availableIds, bestIds, agentProfiles);
    if (typeof plan === "string") {
      setLocalError(plan);
      return;
    }
    void runAction(async (prompt) => {
      await onBestOfN(
        plan.map((e) => e.id),
        prompt,
        bestPlanOnly,
      );
      setOptionsOpen(false);
    }, "Failed to start Best of N");
  };

  const selectTemplate = (id: string) => {
    setTemplateByThread((prev) => ({ ...prev, [threadId]: id }));
    setOptionsOpen(false);
  };

  const applyStashEntry = (entry: StashEntry) => {
    writeDraft(entry.text, entry.text.length);
    clearPasteCards();
    clearAttachments();
    if (entry.attachments.length) addAttachments(entry.attachments);
    if (entry.model !== undefined && entry.model !== model) {
      void onSetProvider({ model: entry.model });
    }
    if (
      entry.reasoningEffort !== undefined &&
      entry.reasoningEffort !== reasoningEffort
    ) {
      void onSetReasoningEffort(entry.reasoningEffort);
    }
  };

  const stashCurrent = async () => {
    const text = await composeOutgoing(readDraft());
    const entry = {
      text,
      attachments,
      model,
      reasoningEffort,
    };
    if (stashIsEmpty(entry) || disabled || sending) return;
    pushStash(provider, entry);
    writeDraft("");
    clearAttachments();
    clearPasteCards();
    clearReviewComments();
    onClearReply?.();
    setStashToast("stashed");
  };

  const restoreStash = () => {
    const entry = popStash(provider);
    if (!entry) return;
    applyStashEntry(entry);
    setStashToast("restored");
  };

  const undoLastStash = () => {
    const entry = undoStash(provider);
    setStashToast(null);
    if (!entry) return;
    applyStashEntry(entry);
  };

  /**
   * ↑ in an empty composer recalls the last prompt sent on this thread; ↑/↓
   * keep walking while the recalled text is untouched. Edits, or a caret not
   * on the first (↑) / last (↓) line, leave the arrows to the textarea.
   */
  const recallSent = (el: HTMLTextAreaElement, up: boolean): boolean => {
    const history = sentHistory[threadId] ?? [];
    const at = recallIndexRef.current;
    const browsing = at != null && el.value === history[at];
    if (!browsing) recallIndexRef.current = null;
    let next: number | null;
    if (up) {
      if (browsing) {
        const caret = el.selectionStart;
        if (at === 0 || (caret > 0 && el.value.lastIndexOf("\n", caret - 1) !== -1))
          return false;
        next = at - 1;
      } else {
        if (el.value !== "" || !history.length) return false;
        next = history.length - 1;
      }
    } else {
      if (!browsing || el.value.indexOf("\n", el.selectionEnd) !== -1)
        return false;
      next = at + 1 < history.length ? at + 1 : null;
    }
    recallIndexRef.current = next;
    const text = next == null ? "" : history[next]!;
    // Browsing sent prompts is transient until the user edits or sends one.
    writeDraft(text, text.length, false);
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matchesBinding(e, "composer.unstash")) {
      e.preventDefault();
      restoreStash();
      return;
    }
    if (matchesBinding(e, "composer.stash")) {
      e.preventDefault();
      void stashCurrent();
      return;
    }
    // #1806: Tab/→ on the empty ghost pulls the suggestion into the draft.
    // Enter is deliberately NOT one of these keys: an empty composer must
    // never send the ghost text implicitly.
    if (
      ghostVisible &&
      (e.key === "Tab" || e.key === "ArrowRight") &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey
    ) {
      e.preventDefault();
      writeDraft(suggestion, suggestion.length);
      return;
    }
    if (mentionOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex(Math.min(mentionActive + 1, mentionCount - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex(Math.max(mentionActive - 1, 0));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const sn = snippetMatches[mentionActive];
        const extra = extraMatches[mentionActive - snippetMatches.length];
        const f =
          mentionFiles[
            mentionActive - snippetMatches.length - extraMatches.length
          ];
        if (sn) acceptSnippet(sn);
        else if (extra) acceptExtra(extra);
        else if (f) acceptMention(f);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        // Keep this from the popover-level Escape handlers: only the mention
        // popup closes.
        e.stopPropagation();
        closeMention();
        return;
      }
    }
    if (commandOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setCommandIndex((i) => Math.min(i + 1, commandMatches.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setCommandIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const cmd = commandMatches[commandIndex];
        if (cmd) acceptCommand(cmd);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        // Same as mention: only this popup closes, not the pill popovers.
        e.stopPropagation();
        commandDismissed.current = true;
        closeCommand();
        return;
      }
    }
    if (
      (e.key === "ArrowUp" || e.key === "ArrowDown") &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      recallSent(e.currentTarget, e.key === "ArrowUp")
    ) {
      e.preventDefault();
      return;
    }
    // Ctrl+C interrupts a live turn when nothing is selected so copy still
    // works on a highlighted draft. Cmd+C is left to the platform copy chord.
    if (
      busy &&
      onStopRun &&
      e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      (e.key === "c" || e.key === "C")
    ) {
      const el = e.currentTarget;
      if (el.selectionStart !== el.selectionEnd) return;
      e.preventDefault();
      void onStopRun();
      return;
    }
    if (matchesBinding(e, "composer.btw")) {
      e.preventDefault();
      submitBtw();
      return;
    }
    if (matchesBinding(e, "composer.sendBackground") && onSendInBackground) {
      e.preventDefault();
      submitBackground();
      return;
    }
    if (matchesBinding(e, "composer.steer")) {
      e.preventDefault();
      submitSend(canSteer && busyAction === "queue" ? "steer" : "queue");
      return;
    }
    if (matchesBinding(e, "composer.editLastQueued") && onEditLastQueued) {
      const el = e.currentTarget;
      const atStart =
        el.value === "" ||
        (el.selectionStart === 0 && el.selectionEnd === el.selectionStart);
      if (atStart) {
        e.preventDefault();
        onEditLastQueued();
        return;
      }
    }
    // Default: ⌘/Ctrl/⇧+Enter send, bare Enter is a newline. With the
    // Enter-sends preference, bare Enter sends and ⇧Enter is the newline.
    if (
      e.key === "Enter" &&
      !e.nativeEvent.isComposing &&
      (e.metaKey || e.ctrlKey || (enterSends ? !e.shiftKey : e.shiftKey))
    ) {
      e.preventDefault();
      submitSend();
      return;
    }
    // Surround selection (#1783): typing a bracket/quote/emphasis char over
    // a selection wraps it instead of replacing it, keeping the selection on
    // the inner text. execCommand('insertText') goes through the browser's
    // own undo manager; the textarea is uncontrolled (defaultValue) and its
    // native "input" event drives onChange same as a real keystroke would.
    const surroundClose = SURROUND_PAIRS[e.key];
    if (
      surroundClose !== undefined &&
      !vimEnabled &&
      !e.nativeEvent.isComposing &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const el = e.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const replaceAll =
        SURROUND_REPLACE_ALL_KEYS.has(e.key) && start === 0 && end === el.value.length;
      if (start !== end && !replaceAll) {
        e.preventDefault();
        const inner = el.value.slice(start, end);
        const wrapped = `${e.key}${inner}${surroundClose}`;
        // execCommand fires a real "input" event (onChange handles the rest,
        // same as a keystroke) and is undo-able. Older/headless DOMs that
        // lack it (jsdom in tests) fall back to the same direct write the
        // vim mode below uses, which still works, just without that undo step.
        if (typeof document.execCommand === "function") {
          document.execCommand("insertText", false, wrapped);
        } else {
          writeDraft(`${el.value.slice(0, start)}${wrapped}${el.value.slice(end)}`);
          refreshMention();
          refreshCommand();
        }
        el.setSelectionRange(start + 1, start + 1 + inner.length);
        return;
      }
    }
    if (!vimEnabled) return;
    const el = e.currentTarget;
    const result = applyComposerVim(
      vimStateRef.current,
      { text: el.value, cursor: el.selectionStart ?? 0 },
      {
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
      },
    );
    vimStateRef.current = result.state;
    if (result.state.mode !== vimMode) setVimMode(result.state.mode);
    if (!result.handled) return;
    e.preventDefault();
    if (result.buffer.text !== el.value) {
      writeDraft(result.buffer.text, result.buffer.cursor);
      refreshMention();
      refreshCommand();
      return;
    }
    el.setSelectionRange(result.buffer.cursor, result.buffer.cursor);
  };

  const dismiss = () => {
    setLocalError(null);
    onDismissError?.();
  };

  const runAttachmentPick = (
    picker:
      | ((opts?: { includeImages?: boolean }) => Promise<AttachmentInfo[]>)
      | undefined,
  ) => {
    if (!picker || disabled || sending) return;
    picker({ includeImages: canAttachImages })
      .then(addAttachments)
      .catch((err) => {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Failed to attach";
        setLocalError(msg);
      });
  };

  const canPickWebFolderNow = () =>
    Boolean(onPickFolderAttachments) &&
    isWebMode() &&
    typeof (window as Window & { showDirectoryPicker?: unknown })
      .showDirectoryPicker === "function";

  const pickAttachments = () => {
    if (!onPickAttachments || disabled || sending) return;
    if (canPickWebFolderNow()) {
      setAttachOpen((v) => !v);
      setModeOpen(false);
      setModelOpen(false);
      setEffortOpen(false);
      setOptionsOpen(false);
      return;
    }
    runAttachmentPick(onPickAttachments);
  };

  /** Image chip open in the markup editor (#460), with its loaded bytes. */
  const [markup, setMarkup] = useState<{
    attachment: AttachmentInfo;
    src: string;
  } | null>(null);
  const openMarkup = (attachment: AttachmentInfo) => {
    void onLoadAttachmentImage?.(attachment.path)
      .then((src) => {
        if (src) setMarkup({ attachment, src });
      })
      .catch(() => {});
  };
  /** The flattened PNG replaces its chip; pin notes go into the draft. */
  const saveMarkup = (dataUrl: string, notes: string) => {
    const source = markup?.attachment;
    setMarkup(null);
    if (!source || !onSaveAttachmentImage) return;
    onSaveAttachmentImage(dataUrl)
      .then((next) => {
        if (!next) {
          setLocalError("Could not save the marked-up image");
          return;
        }
        replaceAttachment(source.path, next);
        if (notes) {
          const text = [readDraft().trimEnd(), notes]
            .filter(Boolean)
            .join("\n\n");
          writeDraft(text, text.length);
        }
      })
      .catch(() => setLocalError("Could not save the marked-up image"));
  };

  /** Clipboard images become saved attachments; large text pastes become cards. */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled || sending) return;
    const items = Array.from(e.clipboardData?.items ?? []).filter(
      (item) => item.kind === "file" && item.type.startsWith("image/"),
    );
    if (items.length > 0 && onSaveAttachmentImage) {
      // Refuse the image but do not preventDefault: a mixed clipboard
      // still pastes its text. preventDefault would swallow that too.
      if (!canAttachImages) return;
      e.preventDefault();
      // The paste is consumed, so every image must end as a chip or a
      // visible reason (#1211). addAttachments is this render's, so chips
      // land on the originating thread; its errors stay there too.
      const originThreadId = threadId;
      const failures: string[] = [];
      let pending = items.length;
      const settle = (failure?: string) => {
        if (failure) failures.push(failure);
        if (--pending > 0 || liveThreadIdRef.current !== originThreadId) return;
        if (!failures.length) return setLocalError(null);
        const reasons = [...new Set(failures)].join(" ");
        setLocalError(
          items.length > 1
            ? `${failures.length} of ${items.length} pasted images weren't attached. ${reasons}`
            : reasons,
        );
      };
      for (const item of items) {
        const blob = item.getAsFile();
        if (!blob) {
          settle(PASTE_READ_FAILED);
          continue;
        }
        const reader = new FileReader();
        reader.onerror = reader.onabort = () => settle(PASTE_READ_FAILED);
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          if (!dataUrl) return settle(PASTE_READ_FAILED);
          onSaveAttachmentImage(dataUrl)
            .then((attachment) => {
              if (!attachment) return settle(pasteRejectReason(blob));
              addAttachments([attachment]);
              settle();
            })
            .catch((err) =>
              settle(
                err instanceof Error && err.message
                  ? err.message
                  : pasteRejectReason(blob),
              ),
            );
        };
        reader.readAsDataURL(blob);
      }
      return;
    }
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text || !getPasteCardsEnabled() || !shouldCollapsePaste(text)) return;
    e.preventDefault();
    addPasteCard(makePasteCard(text));
  };

  const acceptDroppedFiles = useCallback(
    async (files: File[], folders?: DroppedFolder[]) => {
      if (!onDropAttachmentFiles || disabled || sending) return;
      try {
        const items = await onDropAttachmentFiles(files, folders);
        const accepted = canAttachImages
          ? items
          : items.filter((a) => a.kind !== "image");
        if (accepted.length) {
          addAttachments(accepted);
          setLocalError(null);
        } else {
          setLocalError(DROP_REJECT_MESSAGE);
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : DROP_REJECT_MESSAGE;
        setLocalError(msg);
      }
    },
    [onDropAttachmentFiles, disabled, sending, addAttachments, canAttachImages],
  );

  /**
   * Files-pane row dropped on the composer (#1794): insert the same `@path `
   * text acceptMention would, at the drop caret, instead of attaching it.
   */
  const insertMentionPath = useCallback(
    (path: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const caret = el.selectionStart ?? el.value.length;
      const next = applyMention(el.value, caret, caret, path);
      writeDraft(next.text, next.caret);
      closeMention();
    },
    [writeDraft, closeMention],
  );

  /**
   * Sidebar thread row dropped on the composer (#1810): add the same
   * thread context chip the @-mention menu's thread row would, skipping
   * the composer's own thread and one already chipped.
   */
  const insertThreadChip = useCallback(
    (droppedId: string) => {
      if (droppedId === threadId) return;
      if (contextChips.some((c) => c.kind === "thread" && c.threadId === droppedId)) {
        return;
      }
      const title = mentionThreads?.find((t) => t.id === droppedId)?.title ?? droppedId;
      const id =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `chip-${Date.now()}`;
      setContextChips(threadId, (prev) => [
        ...prev,
        { id, kind: "thread", threadId: droppedId, title },
      ]);
    },
    [threadId, contextChips, mentionThreads],
  );

  const composerRef = useRef<HTMLDivElement>(null);
  const dropTargetRef = dropHostRef ?? composerRef;
  const fileDrag = useFileDrop(dropTargetRef, {
    enabled:
      (Boolean(onDropAttachmentFiles) || Boolean(onListFiles)) &&
      !disabled &&
      !sending,
    onFiles: acceptDroppedFiles,
    onDraggingChange: onFileDragChange,
    onMentionPath: insertMentionPath,
    onThreadDrop: insertThreadChip,
  });

  const pickMode = async (mode: PermissionMode) => {
    setModeOpen(false);
    if (mode === permissionMode) return;
    try {
      await onPermissionModeChange(mode);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Failed to set permission mode";
      setLocalError(msg);
    }
  };

  // #1721: stays open; a toggle applies to the next tool call.
  const pickAutoApprove = async (next: AutoApprove) => {
    if (!onAutoApproveChange) return;
    try {
      await onAutoApproveChange(
        next,
        modeForAutoApprove(next, provider, honouredModes, permissionMode),
      );
    } catch (err) {
      setLocalError(
        err instanceof Error && err.message
          ? err.message
          : "Failed to set auto-approve",
      );
    }
  };

  const pickProfile = async (row: ProfileRow) => {
    if (row.disabled) return;
    closeModelPicker(true);
    try {
      await onApplyAgentProfile(row.id);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Failed to apply profile";
      setLocalError(msg);
    }
  };

  /**
   * Re-apply the remembered level after a harness switch that dropped it.
   *
   * setProvider (electron/services.js) clears an effort the new harness does
   * not advertise, so claude/Max → codex → claude used to land on Default. It
   * only fires when the OLD harness could not honour the remembered level: a
   * null effort on a harness that CAN honour it is a deliberate Default and
   * must stay one.
   */
  const restoreEffortFor = async (
    nextProviderId: string,
    nextModel: string | null,
  ) => {
    if (reasoningEffort != null || ultracodeRequested) return;
    const want = getLastReasoningEffort();
    if (want == null) return;
    const currentList = effortsForModel(currentProviderInfo, model);
    if (currentList.includes(want)) return;
    const next = providers.find((p) => p.id === nextProviderId);
    if (!effortsForModel(next, nextModel).includes(want)) return;
    await onSetReasoningEffort(want);
  };

  const pickRow = async (row: ModelRow) => {
    if (row.disabled) return;
    if (row.setup) {
      setSetupFor((cur) => (cur === row.providerId ? null : row.providerId));
      return;
    }
    if (row.profile) {
      void pickProfile(row.profile);
      return;
    }
    if (row.auto) {
      closeModelPicker(true);
      try {
        await onSetRoute?.("auto");
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : "Failed to set Auto");
      }
      return;
    }
    if (row.id === CUSTOM_MODEL_ID) {
      // Swap the popover for a free-text field rather than selecting a model.
      setCustomFor(row.providerId);
      setCustomDraft("");
      return;
    }
    closeModelPicker(true);
    const same =
      row.providerId === provider && row.id === model;
    // Under Auto, re-picking the fallback model is a manual pick: it must
    // still reach setProvider, which clears the route.
    if (same && route == null) return;
    try {
      // Always send both so a cross-provider pick switches harness and model
      // in one setProvider call (no contract change).
      await onSetProvider({ provider: row.providerId, model: row.id });
      await restoreEffortFor(row.providerId, row.id);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Failed to set model";
      setLocalError(msg);
    }
  };

  /** Commit a free-text model id for the provider whose Custom row was picked. */
  const commitCustomModel = async () => {
    const id = customDraft.trim();
    if (!id || !customFor) return;
    closeModelPicker(true);
    try {
      await onSetProvider({ provider: customFor, model: id });
      await restoreEffortFor(customFor, id);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Failed to set model";
      setLocalError(msg);
    } finally {
      setCustomFor(null);
      setCustomDraft("");
    }
  };

  const toggleFast = async () => {
    if (!onSetFast || !fastAvailable || locked) return;
    try {
      await onSetFast(!fast);
    } catch (err) {
      setLocalError(
        err instanceof Error && err.message ? err.message : "Failed to set fast mode",
      );
    }
  };

  const toggleWebSearch = async () => {
    if (!onSetWebSearch) return;
    if (locked || currentProviderInfo?.available === false) return;
    try {
      await onSetWebSearch(!webSearch);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Failed to set web search";
      setLocalError(msg);
    }
  };

  const pickEffort = async (level: ReasoningEffort | null) => {
    if (effortUnavailable) return;
    setEffortOpen(false);
    try {
      // Remember the intent even when a later harness switch cannot honour it,
      // so switching back restores the level instead of the provider default.
      setLastReasoningEffort(level);
      await onSetReasoningEffort(level);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Failed to set reasoning effort";
      setLocalError(msg);
    }
  };

  // #1806: ⌘⇧E cycles the current model's reasoning effort, ⌘⇧G toggles fast
  // mode (when the model supports it). Window-level so they fire whether the
  // textarea has focus or the user is just looking at this thread, not only
  // from the Effort/Speed menus. Mod chords still fire over a focused text
  // field, same as thread.togglePin/toggleSettle in App.tsx. No deps array:
  // efforts/reasoningEffort/locked change every turn and a stale closure
  // would cycle the wrong list.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || dialogOpen()) return;
      if (matchesBinding(e, "composer.cycleEffort")) {
        if (locked || effortUnavailable || !reasoningVisible) return;
        e.preventDefault();
        const options = effortOptions(efforts);
        const at = options.indexOf(reasoningEffort);
        const next = options[(at + 1) % options.length] ?? null;
        void pickEffort(next);
        return;
      }
      if (matchesBinding(e, "composer.toggleFast")) {
        if (!fastAvailable || locked) return;
        e.preventDefault();
        void toggleFast();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onModelListKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (handleModelNavKey(e, false)) return;
    // A printable key while the list is focused is a search, not a dead key.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      refilter(modelQuery + e.key, favouritesOnly);
      modelSearchRef.current?.focus();
    }
  };

  const onModelSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    handleModelNavKey(e, true);
  };

  /**
   * Shared by the model list and its search field so arrows, Enter, and
   * Escape stay on whichever of the two actually has focus.
   * Returns true when the key was handled (search can then skip type-ahead).
   */
  function handleModelNavKey(
    e: KeyboardEvent<HTMLInputElement | HTMLUListElement>,
    fromSearch: boolean,
  ): boolean {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((i) => stepHighlightIndex(modelRows, i, 1));
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((i) => stepHighlightIndex(modelRows, i, -1));
      return true;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const row = modelRows[clampHighlightIndex(modelRows, highlightIndex)];
      if (row && !row.disabled) void pickRow(row);
      return true;
    }
    if (e.key === "Home") {
      e.preventDefault();
      setHighlightIndex(firstSelectableIndex(modelRows));
      return true;
    }
    if (e.key === "End") {
      e.preventDefault();
      setHighlightIndex(lastSelectableIndex(modelRows));
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // Stop this reaching the document's Escape handler, so clearing the
      // query does not also close the picker.
      e.stopPropagation();
      if (fromSearch && modelQuery.trim()) {
        refilter("", favouritesOnly);
        return true;
      }
      closeModelPicker(true);
      return true;
    }
    return false;
  }

  return (
    <div className={styles.composer} ref={composerRef}>
      {fileDrag && !dropHostRef && (
        <div className={styles.dropOverlay} data-drop-overlay="" aria-hidden>
          {DROP_OVERLAY_MESSAGE}
        </div>
      )}
      {shownError && (
        <div className={styles.errorBanner} role="alert">
          <span className={styles.errorText}>{shownError}</span>
          <button
            type="button"
            className={styles.errorDismiss}
            onClick={dismiss}
            aria-label="Dismiss error"
            title="Dismiss error"
          >
            ×
          </button>
        </div>
      )}
      {coldWarning && coldResumeTokens != null && (
        <div
          className={styles.sizeWarning}
          role="alert"
          data-cold-resume-confirm=""
        >
          <span className={styles.errorText}>
            Idle over an hour: this send re-reads ≈
            {formatWindowSize(coldResumeTokens)} tokens of context without the
            prompt cache.
          </span>
          <div className={styles.sizeWarningActions}>
            {onCompactFirst && (
              <button
                type="button"
                className={styles.sizeWarningBtn}
                data-cold-resume-compact=""
                onClick={compactFirstForOversizedSend}
              >
                Compact first
              </button>
            )}
            <button
              type="button"
              className={styles.sizeWarningBtn}
              data-cold-resume-send=""
              onClick={confirmOversizedSend}
            >
              Send anyway
            </button>
            {onDontAskColdResume && (
              <button
                type="button"
                className={styles.sizeWarningBtn}
                data-cold-resume-dont-ask=""
                onClick={sendColdAndStopAsking}
              >
                Send, don't ask again
              </button>
            )}
            <button
              type="button"
              className={styles.sizeWarningBtn}
              data-cold-resume-cancel=""
              onClick={cancelOversizedSend}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {sizeWarning && (
        <div
          className={styles.sizeWarning}
          role="alert"
          data-oversized-prompt-warning=""
        >
          <span className={styles.errorText}>
            This message is about {sizeWarning.estTokens.toLocaleString("en-US")}{" "}
            tokens, more than the ~{formatWindowSize(sizeWarning.remaining)} left
            in context.
          </span>
          <div className={styles.sizeWarningActions}>
            {onCompactFirst && (
              <button
                type="button"
                className={styles.sizeWarningBtn}
                data-oversized-compact-first=""
                onClick={compactFirstForOversizedSend}
              >
                Compact first
              </button>
            )}
            <button
              type="button"
              className={styles.sizeWarningBtn}
              data-oversized-send-anyway=""
              onClick={confirmOversizedSend}
            >
              Send anyway
            </button>
            <button
              type="button"
              className={styles.sizeWarningBtn}
              data-oversized-cancel=""
              onClick={cancelOversizedSend}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {statusTab ? (
        <div className={styles.statusTab} data-composer-status="">
          {statusTab}
        </div>
      ) : null}
      <div
        className={`${styles.card}${shellMode ? ` ${styles.shellCard}` : ""}`}
        data-shell-mode={shellMode ? "" : undefined}
      >
        {shellMode && (
          <div className={styles.shellHint} data-shell-hint="">
            Shell: Enter runs this in the thread&apos;s checkout, no model
            turn. 60s limit.
          </div>
        )}
        {mentionOpen && (
          <MentionList
            snippetMatches={snippetMatches}
            acceptSnippet={acceptSnippet}
            extraMatches={extraMatches}
            acceptExtra={acceptExtra}
            mentionFiles={mentionFiles}
            mentionIndex={mentionActive}
            setMentionIndex={setMentionIndex}
            acceptMention={acceptMention}
            onPickMentionFolder={onPickMentionFolder}
            browseMentionFolder={browseMentionFolder}
          />
        )}
        {commandOpen && (
          <CommandList
            commandMatches={commandMatches}
            commandIndex={commandIndex}
            setCommandIndex={setCommandIndex}
            acceptCommand={acceptCommand}
          />
        )}
        {replyTo && (
          <ReplyChip
            replyTo={replyTo}
            replySourceUnavailable={replySourceUnavailable}
            onRevealReply={onRevealReply}
            onClearReply={onClearReply}
          />
        )}
        {pasteCards.length > 0 && (
          <PasteCardList
            pasteCards={pasteCards}
            expandedCardIds={expandedCardIds}
            setExpandedCardIds={setExpandedCardIds}
            removePasteCard={removePasteCard}
          />
        )}
        {reviewComments.length > 0 && (
          <ReviewCommentChips
            comments={reviewComments}
            onEdit={(id, text) =>
              setReviewComments(threadId, (prev) =>
                prev.map((c) => (c.id === id ? { ...c, text } : c)),
              )
            }
            onRemove={(id) =>
              setReviewComments(threadId, (prev) =>
                prev.filter((c) => c.id !== id),
              )
            }
          />
        )}
        {contextChips.length > 0 && (
          <ContextChips
            chips={contextChips}
            onEditComment={(id, comment) =>
              setContextChips(threadId, (prev) =>
                prev.map((c) =>
                  c.id === id && (c.kind === "quote" || c.kind === "element")
                    ? { ...c, comment }
                    : c,
                ),
              )
            }
            onRemove={(id) => {
              const chip = contextChips.find((c) => c.id === id);
              if (chip?.kind === "source" && chip.pending && chip.source === "problems") {
                mentionSources?.cancelProblems(id);
              }
              setContextChips(threadId, (prev) =>
                prev.filter((c) => c.id !== id),
              );
            }}
            unavailable={
              onContextChipUnavailable
                ? (chip) => onContextChipUnavailable(chip)
                : undefined
            }
            onReveal={(chip) => {
              onRevealContextChip?.(chip);
              if (chip.kind === "quote") onRevealReply?.();
            }}
          />
        )}
        {attachments.length > 0 && (
          <div className={styles.attachmentRow} aria-label="Attachments">
            {attachments.map((a) => (
              <AttachmentChip
                key={a.path}
                attachment={a}
                onRemove={() => removeAttachment(a.path)}
                onLoadImage={onLoadAttachmentImage}
                pdfAsText={pdfAsTextFor(provider)}
                onMarkup={
                  onSaveAttachmentImage && !disabled && !sending
                    ? () => openMarkup(a)
                    : undefined
                }
              />
            ))}
          </div>
        )}
        {markup && (
          <ImageMarkup
            src={markup.src}
            name={markup.attachment.name}
            onCancel={() => setMarkup(null)}
            onSave={saveMarkup}
          />
        )}
        <textarea
          key={threadId}
          ref={textareaRef}
          className={styles.textarea}
          placeholder={ghostVisible ? suggestion : placeholder}
          data-next-prompt-ghost={ghostVisible ? "" : undefined}
          rows={3}
          defaultValue={draftsRef.current[threadId] ?? ""}
          spellCheck={spellcheckEnabled && !vimEnabled}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          onChange={(e) => {
            commandDismissed.current = false;
            rememberDraft(e.target.value);
            refreshMention();
            refreshCommand();
          }}
          onSelect={() => {
            refreshMention();
            refreshCommand();
          }}
          onFocus={() =>
            onComposerActivity?.({ typed: false, focused: true, empty: !hasPrompt })
          }
          onBlur={() =>
            onComposerActivity?.({ typed: false, focused: false, empty: !hasPrompt })
          }
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          disabled={disabled || sending}
          readOnly={dictating}
          data-vim-mode={vimEnabled ? vimMode : undefined}
          data-composer-input=""
        />
        <div
          ref={overflowRef}
          className={styles.overflow}
          data-paste-overflow=""
          hidden
        />
        {/* View mode lives in the thread title menu and ⌃O (#1411); the
            current mode is mirrored here for keyboard-only callers. */}
        <div className={styles.controls} data-transcript-view-mode={transcriptView}>
          <div className={styles.pills}>
            {hasSpeech && speech && (
              <SpeechControls
                speech={speech}
                dictating={dictating}
                disabled={disabled}
                sending={sending}
                speechConfirm={speechConfirm}
                setSpeechConfirm={setSpeechConfirm}
                onMicClick={onMicClick}
                confirmSpeechDownload={confirmSpeechDownload}
              />
            )}
            {/* Model, effort and access are ghost pills split by hairlines
                (#1429); each keeps its own picker. */}
            <div
              className={styles.modelGroup}
              data-model-group=""
              data-with-effort={reasoningVisible ? "" : undefined}
            >
            <div className={styles.modeWrap} ref={modelWrapRef}>
              <button
                ref={modelTriggerRef}
                type="button"
                className={styles.pill}
                disabled={locked}
                aria-disabled={locked ? "true" : undefined}
                aria-haspopup="dialog"
                aria-expanded={modelOpen}
                aria-controls={modelOpen ? modelListId : undefined}
                aria-label={`Model: ${triggerLabel}${fastOn ? ", fast" : ""}`}
                title={`Model: ${triggerLabel}${fastOn ? " (fast)" : ""}`}
                onClick={() => {
                  if (locked) return;
                  if (modelOpen) {
                    closeModelPicker(false);
                  } else {
                    setModelOpen(true);
                    setModeOpen(false);
                    setEffortOpen(false);
                    setOptionsOpen(false);
                    // Providers were fetched once at boot; re-check so a CLI
                    // installed mid-session does not show "not installed".
                    // Also asks the current provider's API for new models.
                    onModelPickerOpen?.(provider);
                  }
                }}
              >
                <span className={styles.modelIcon} aria-hidden="true">
                  {/* Hidden legacy glyph: picker tests locate model rows by a
                      textContent prefix, so this trigger's text must not start
                      with the model label. The visible icon is the SVG. */}
                  <span className={styles.legacyGlyph}>◇</span>
                  <ProviderMark
                    providerId={provider}
                    providers={providers}
                    size={14}
                    decorative
                  />
                </span>
                {/* Keyed so a model swap (or a fast-mode flip, #1806) replays
                    the pop instead of swapping text mid-frame. */}
                <span
                  key={`${triggerLabel}|${fastOn ? 1 : 0}`}
                  className={styles.pillLabel}
                >
                  {triggerLabel}
                  {fastOn ? " · Fast" : null}
                </span>
                <span className={styles.caret}>
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2.5 3.5 5 6l2.5-2.5" />
                  </svg>
                </span>
              </button>
              {modelOpen && (
                <div
                  ref={modelPopoverRef}
                  className={styles.modelPopover}
                  role="dialog"
                  aria-label="Model picker"
                  id={modelListId}
                  tabIndex={-1}
                >
                  <div
                    className={styles.pickerRail}
                    role="group"
                    aria-label="Providers"
                  >
                    <button
                      type="button"
                      className={styles.railButton}
                      aria-label="Favourites"
                      title="Favourites"
                      aria-pressed={favouritesOnly}
                      data-active={railActive === "favourites" ? "true" : undefined}
                      onClick={() => {
                        refilter("", !favouritesOnly);
                        modelSearchRef.current?.focus();
                      }}
                    >
                      <span aria-hidden="true">★</span>
                    </button>
                    {providers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={styles.railButton}
                        aria-label={`Provider ${p.name}`}
                        title={
                          p.available === false
                            ? `${p.name}: not installed`
                            : p.auth === "signedOut"
                              ? `${p.name}: signed out`
                              : p.name
                        }
                        data-active={railActive === p.id ? "true" : undefined}
                        data-unavailable={
                          p.available === false ? "true" : undefined
                        }
                        onClick={() => jumpToProvider(p.id)}
                      >
                        <ProviderMark
                          providerId={p.id}
                          providers={providers}
                          size={16}
                          decorative
                        />
                      </button>
                    ))}
                  </div>
                  <div className={styles.pickerMain}>
                    <div className={styles.modelSearchRow}>
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="7" cy="7" r="4.5" />
                        <path d="m10.5 10.5 3 3" />
                      </svg>
                      <input
                        ref={modelSearchRef}
                        className={styles.modelSearch}
                        type="search"
                        value={modelQuery}
                        placeholder={
                          favouritesOnly ? "Search favourites…" : "Search models…"
                        }
                        aria-label="Search models"
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) =>
                          refilter(e.target.value, favouritesOnly)
                        }
                        onKeyDown={onModelSearchKeyDown}
                      />
                    </div>
                    {customFor ? (
                      <div className={styles.customModelWrap}>
                        <input
                          className={styles.customModelInput}
                          value={customDraft}
                          autoFocus
                          placeholder="Model id"
                          aria-label="Custom model id"
                          onChange={(e) => setCustomDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void commitCustomModel();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              // Do not let this reach the popover's own Escape
                              // handler, or backing out of the field closes the
                              // whole picker.
                              e.stopPropagation();
                              setCustomFor(null);
                              modelListRef.current?.focus();
                            }
                          }}
                        />
                        <div className={styles.customModelActions}>
                          <button
                            type="button"
                            className={styles.customModelBtn}
                            disabled={customDraft.trim().length === 0}
                            onClick={() => void commitCustomModel()}
                          >
                            Use model
                          </button>
                          <button
                            type="button"
                            className={styles.customModelBtn}
                            onClick={() => {
                              setCustomFor(null);
                              // Focus must go back to the list: the arrow
                              // handler is on the <ul>, so leaving focus on
                              // <body> leaves the open popover unnavigable.
                              modelListRef.current?.focus();
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <ul
                      ref={modelListRef}
                      className={styles.modelList}
                      role="listbox"
                      aria-label="Model"
                      tabIndex={0}
                      onKeyDown={onModelListKeyDown}
                    >
                      {glider && (
                        <div
                          className={styles.highlightGlider}
                          aria-hidden="true"
                          style={{
                            height: glider.height,
                            transform: `translateY(${glider.top}px)`,
                          }}
                        />
                      )}
                      {modelRows.length === 0 ? (
                        <li className={styles.pickerEmpty} role="status">
                          {favouritesOnly && !modelQuery.trim()
                            ? "No favourites yet. Star a model with ☆."
                            : "No matching models"}
                        </li>
                      ) : null}
                      {modelRows.map((row, index) => {
                        const selected = row.auto
                          ? route != null
                          : row.profile
                            ? row.profile.id === agentProfileId
                            : route == null &&
                              isRowSelected(row, provider, model);
                        const highlighted = index === hi;
                        const starrable = canFavourite(row);
                        const starred =
                          starrable && favouriteSet.has(favouriteKey(row));
                        const groupInfo = row.groupHeading
                          ? providers.find((p) => p.id === row.providerId)
                          : undefined;
                        const note =
                          groupInfo?.catalogNote ??
                          (groupInfo?.bestEffort ? BEST_EFFORT_NOTE : null);
                        const signedOut = groupInfo?.auth === "signedOut";
                        const hint =
                          row.setup && setupFor === row.providerId
                            ? hintFor(row.providerId)
                            : null;
                        const sub = row.profile || row.auto
                          ? row.vendor
                          : row.updateHint
                            ? row.updateHint
                            : row.setup
                            ? "not installed · set up"
                            : row.id === CUSTOM_MODEL_ID
                              ? "type a model id"
                              : row.id == null
                                ? "provider default"
                                : row.id === row.label
                                  ? null
                                  : row.id;
                        return (
                          <li
                            key={row.profile || row.auto ? row.id : rowKey(row)}
                            role="option"
                            aria-selected={selected}
                            aria-disabled={row.disabled ? true : undefined}
                            className={styles.rowEnter}
                            style={rowEnterStyle(index)}
                          >
                            {row.groupHeading ? (
                              <div
                                className={styles.modelGroupHeading}
                                aria-hidden="true"
                              >
                                {row.groupHeading}
                              </div>
                            ) : null}
                            {note ? (
                              <div
                                className={styles.catalogNote}
                                data-catalog-note=""
                              >
                                {note}
                              </div>
                            ) : null}
                            {signedOut ? (
                              <div
                                className={styles.signedOut}
                                data-signed-out={row.providerId}
                              >
                                <span>Signed out</span>
                                {onProviderSignIn ? (
                                  <button
                                    type="button"
                                    className={styles.customModelBtn}
                                    onClick={() => {
                                      closeModelPicker(false);
                                      void onProviderSignIn(row.providerId).catch(
                                        () => {},
                                      );
                                    }}
                                  >
                                    Sign in
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                            <div className={styles.modelRowLine}>
                              <button
                                type="button"
                                className={styles.modelRow}
                                tabIndex={-1}
                                // Scroll the list only: scrollIntoView walks up
                                // to .chatSlot and lifts the composer (#762).
                                ref={(el) => {
                                  if (highlighted && el) {
                                    scrollChildIntoNearestView(
                                      modelListRef.current,
                                      el,
                                    );
                                  }
                                }}
                                aria-label={
                                  row.profile
                                    ? `Profile ${row.label}`
                                    : row.setup
                                      ? `Set up ${row.label}`
                                      : undefined
                                }
                                data-selected={selected ? "true" : undefined}
                                data-highlighted={
                                  highlighted ? "true" : undefined
                                }
                                data-disabled={
                                  row.disabled ? "true" : undefined
                                }
                                data-setup={row.setup ? "true" : undefined}
                                data-profile={
                                  row.profile ? row.profile.id : undefined
                                }
                                disabled={row.disabled}
                                title={
                                  row.disabledReason ??
                                  (row.description || undefined)
                                }
                                onMouseEnter={() => setHighlightIndex(index)}
                                onClick={() => void pickRow(row)}
                              >
                                {row.profile ? (
                                  <ProviderMark
                                    providerId={row.profile.provider}
                                    providers={providers}
                                    size={14}
                                    decorative
                                    className={styles.providerRowMark}
                                  />
                                ) : null}
                                <span className={styles.providerRowText}>
                                  <span className={styles.modelRowLabel}>
                                    {row.label}
                                  </span>
                                  {sub ? (
                                    <span className={styles.modelRowId}>
                                      {sub}
                                    </span>
                                  ) : null}
                                </span>
                              </button>
                              {starrable ? (
                                <button
                                  type="button"
                                  className={styles.star}
                                  aria-label={`Favourite ${row.providerName} ${row.label}`}
                                  aria-pressed={starred}
                                  data-favourite={favouriteKey(row)}
                                  onClick={() => toggleFavourite(row)}
                                >
                                  {starred ? "★" : "☆"}
                                </button>
                              ) : null}
                            </div>
                            {hint ? (
                              <div
                                className={styles.setupPanel}
                                data-provider-setup={row.providerId}
                                ref={(el) =>
                                  scrollChildIntoNearestView(
                                    modelListRef.current,
                                    el,
                                  )
                                }
                              >
                                <code className={styles.setupCommand}>
                                  {hint.command}
                                </code>
                                <div className={styles.customModelActions}>
                                  <button
                                    type="button"
                                    className={styles.customModelBtn}
                                    onClick={() =>
                                      void navigator.clipboard
                                        ?.writeText(hint.command)
                                        .catch(() => {})
                                    }
                                  >
                                    Copy
                                  </button>
                                  {hint.url ? (
                                    <a
                                      className={styles.customModelBtn}
                                      href={hint.url}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      Docs
                                    </a>
                                  ) : null}
                                  <button
                                    type="button"
                                    className={styles.customModelBtn}
                                    title="Look for the CLI again"
                                    onClick={openModelPicker}
                                  >
                                    Check again
                                  </button>
                                </div>
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                    {reasoningVisible ? (
                      <div
                        className={styles.pickerEffort}
                        role="group"
                        aria-label="Effort"
                        data-picker-effort=""
                      >
                        <span className={styles.pickerEffortLabel}>{ultracode && ultracodeAvailable ? "Ultracode requested: xhigh" : "Effort"}</span>
                        {effortOptions(efforts).map((level) => (
                          <button
                            key={level ?? "auto"}
                            type="button"
                            className={styles.effortChip}
                            aria-pressed={level === (ultracode && ultracodeAvailable ? "xhigh" : reasoningEffort)}
                            data-effort-chip={level ?? "auto"}
                            disabled={effortUnavailable || (ultracode && ultracodeAvailable)}
                            title={effortHint(level) ?? undefined}
                            onClick={() => void pickEffort(level)}
                          >
                            {effortDisplayLabel(level)}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {ultracodeAvailable ? (
                      <div className={styles.pickerEffort} role="group" aria-label="Ultracode">
                        <span className={styles.pickerEffortLabel}>Workflow</span>
                        <button type="button" className={styles.effortChip} aria-pressed={ultracode} disabled={locked} title="Requests xhigh effort with dynamic workflows; CLI support is verified at launch. Requires workflows enabled in Claude. Turning off restores your selected effort." onClick={() => void onSetUltracode?.(!ultracode)}>Ultracode</button>
                      </div>
                    ) : null}
                    {fastAvailable ? (
                      <div
                        className={styles.pickerEffort}
                        role="group"
                        aria-label="Speed"
                        data-picker-fast=""
                      >
                        <span className={styles.pickerEffortLabel}>Speed</span>
                        <button
                          type="button"
                          className={styles.effortChip}
                          aria-pressed={fastOn}
                          title="Priority tier: faster replies, higher usage"
                          onClick={() => void toggleFast()}
                        >
                          Fast
                        </button>
                      </div>
                    ) : null}
                    {onSetPlanModel && currentProviderInfo?.supportsPlanModel ? (
                      <label className={styles.pickerEffort} data-picker-plan="">
                        <span className={styles.pickerEffortLabel}>Plan with…</span>
                        <select
                          value={planModel ?? ""}
                          disabled={locked}
                          title="Plan-mode turns run on this model; leaving plan mode continues the same session on the model above"
                          onChange={(e) => void onSetPlanModel(e.target.value || null)}
                        >
                          <option value="">Same model</option>
                          {planModel && !currentProviderInfo.models.includes(planModel) ? (
                            <option value={planModel}>{planModel}</option>
                          ) : null}
                          {currentProviderInfo.models.map((id) => (
                            <option key={id} value={id}>
                              {modelTriggerLabel(id, currentProviderInfo)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>
                </div>
              )}
            </div>

            {reasoningVisible && <span className={styles.sep} aria-hidden="true" />}
            {reasoningVisible && (
              <div className={styles.modeWrap} ref={effortWrapRef}>
                <button
                  type="button"
                  className={`${styles.pill} ${styles.effortSegment}`}
                  disabled={locked || effortUnavailable}
                  aria-disabled={
                    locked || effortUnavailable ? "true" : undefined
                  }
                  aria-haspopup="listbox"
                  aria-expanded={effortOpen}
                  aria-label={`Reasoning: ${effortLabel}`}
                  title={
                    effortUnavailable
                      ? "The provider CLI is not installed"
                      : `Reasoning: ${effortLabel}`
                  }
                  onClick={() => {
                    if (locked || effortUnavailable) return;
                    setEffortOpen((v) => !v);
                    setModelOpen(false);
                    setModeOpen(false);
                    setOptionsOpen(false);
                  }}
                >
                  <span className={styles.effortIcon} aria-hidden="true">
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3 12V9m5 3V5m5 7V7" />
                    </svg>
                  </span>
                  <span key={effortLabel} className={styles.pillLabel}>
                    {effortLabel}
                  </span>
                  <span className={styles.caret}>
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 10 10"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M2.5 3.5 5 6l2.5-2.5" />
                    </svg>
                  </span>
                </button>
                {effortOpen && (
                  <ul
                    className={styles.modeMenu}
                    role="listbox"
                    aria-label="Reasoning effort"
                  >
                    {effortOptions(efforts).map((level) => {
                      const hint = effortHint(level);
                      return (
                      <li
                        key={level ?? "default"}
                        role="option"
                        aria-selected={level === reasoningEffort}
                      >
                        <button
                          type="button"
                          className={styles.modeOption}
                          data-active={level === reasoningEffort}
                          aria-label={
                            hint
                              ? `Reasoning ${effortDisplayLabel(level)}: ${hint}`
                              : `Reasoning ${effortDisplayLabel(level)}`
                          }
                          onClick={() => void pickEffort(level)}
                        >
                          {effortDisplayLabel(level)}
                          {hint ? (
                            <span className={styles.optionHint}> {hint}</span>
                          ) : null}
                        </button>
                      </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
            </div>

            {currentProviderInfo?.supportsSearch && onSetWebSearch && (
              <span className={styles.sep} aria-hidden="true" />
            )}
            {currentProviderInfo?.supportsSearch && onSetWebSearch && (
              <button
                type="button"
                className={
                  webSearch
                    ? `${styles.pill} ${styles.pillAccent}`
                    : styles.pill
                }
                disabled={locked || currentProviderInfo.available === false}
                aria-disabled={
                  locked || currentProviderInfo.available === false
                    ? "true"
                    : undefined
                }
                aria-pressed={webSearch}
                aria-label={webSearch ? "Web search: on" : "Web search: off"}
                title={
                  currentProviderInfo.available === false
                    ? "The provider CLI is not installed"
                    : webSearch
                      ? "Web search on. Codex can query the live web."
                      : "Web search off. Turn on for live docs and API changes."
                }
                onClick={() => {
                  if (locked || currentProviderInfo.available === false) return;
                  setEffortOpen(false);
                  setModelOpen(false);
                  setModeOpen(false);
                  setOptionsOpen(false);
                  void toggleWebSearch();
                }}
              >
                <span className={styles.effortIcon} aria-hidden="true">
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="8" cy="8" r="5.5" />
                    <path d="M2.5 8h11" />
                    <path d="M8 2.5c1.7 1.8 2.6 3.6 2.6 5.5S9.7 11.7 8 13.5C6.3 11.7 5.4 9.9 5.4 8S6.3 4.3 8 2.5z" />
                  </svg>
                </span>
                <span className={styles.pillLabel}>Search</span>
              </button>
            )}

            {currentProviderInfo?.supportsAgents &&
              onSetAgent &&
              (agents.length > 0 || agent) && (
                <>
                  <span className={styles.sep} aria-hidden="true" />
                  {/* ponytail: native select; a listbox menu like Effort if it needs descriptions inline */}
                  <select
                    className={
                      agent
                        ? `${styles.pill} ${styles.pillAccent} ${styles.agentSelect}`
                        : `${styles.pill} ${styles.agentSelect}`
                    }
                    aria-label="Agent"
                    title={
                      agent
                        ? (agents.find((a) => a.name === agent)?.description ||
                          `Runs as --agent ${agent}`)
                        : "Run this thread as a custom CLI agent"
                    }
                    disabled={locked || currentProviderInfo.available === false}
                    value={agent ?? ""}
                    onChange={(e) => {
                      void Promise.resolve(onSetAgent(e.target.value || null)).catch(
                        (err) =>
                          setLocalError(
                            err instanceof Error && err.message
                              ? err.message
                              : "Failed to set agent",
                          ),
                      );
                    }}
                  >
                    <option value="">Default agent</option>
                    {agent && !agents.some((a) => a.name === agent) && (
                      <option value={agent}>{agent} (not found)</option>
                    )}
                    {agents.map((a) => (
                      <option key={a.name} value={a.name} title={a.description}>
                        {a.source === "user" ? `${a.name} (user)` : a.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

            {!ask && <span className={styles.sep} aria-hidden="true" />}
            {!ask && (
            <div className={styles.modeWrap} ref={modeWrapRef}>
              <button
                type="button"
                className={styles.pill}
                disabled={locked || modeChoiceLocked}
                aria-disabled={
                  locked || modeChoiceLocked ? "true" : undefined
                }
                aria-haspopup="listbox"
                aria-expanded={modeOpen}
                aria-label={`Permission: ${permissionPill}`}
                title={permissionTitle}
                onClick={() => {
                  if (!locked && !modeChoiceLocked) {
                    setModeOpen((v) => !v);
                    setModelOpen(false);
                    setEffortOpen(false);
                    setOptionsOpen(false);
                  }
                }}
              >
                {permissionPill}
                {!modeChoiceLocked && (
                <span className={styles.caret}>
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2.5 3.5 5 6l2.5-2.5" />
                  </svg>
                </span>
                )}
              </button>
              {modeOpen && !modeChoiceLocked && (
                <div className={styles.modeMenu} data-permission-menu="">
                <ul
                  className={styles.modeMenuList}
                  role="listbox"
                  aria-label="Permission mode"
                >
                  {pickerModes.map((mode) => {
                    const honoured = honouredModes.includes(mode);
                    const gated = !teachPermissionAllowed(mode, teach);
                    const blocked = gated || !honoured;
                    const title = !honoured
                      ? `${permissionName} cannot honor ${PERMISSION_MODE_LABELS[mode]}. Pick a mode this CLI actually sends`
                      : gated
                        ? `Teach mode (${teach?.autonomy ?? "hint"}) does not allow this yet`
                        : undefined;
                    return (
                      <li
                        key={mode}
                        role="option"
                        aria-selected={mode === permissionMode}
                      >
                        <button
                          type="button"
                          className={styles.modeOption}
                          data-active={mode === permissionMode}
                          data-permission-mode={mode}
                          data-teach-gated={gated ? "true" : undefined}
                          data-unhonoured={honoured ? undefined : "true"}
                          disabled={blocked}
                          title={title}
                          onClick={() => void pickMode(mode)}
                        >
                          {PERMISSION_MODE_LABELS[mode]}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {onAutoApproveChange && (
                  <AutoApproveMatrix
                    value={autoApproveShown}
                    note={autoApproveNote}
                    onChange={(next) => void pickAutoApprove(next)}
                  />
                )}
                </div>
              )}
            </div>
            )}

            {vimEnabled && (
              <span
                className={`${styles.pill}${
                  vimMode === "normal" ? ` ${styles.pillAccent}` : ""
                }`}
                data-vim-mode-chip={vimMode}
                aria-label={
                  vimMode === "insert" ? "Vim Insert" : "Vim Normal"
                }
              >
                {vimMode === "insert" ? "Vim Insert" : "Vim Normal"}
              </span>
            )}

            {!ask && (
            <div
              className={styles.modeWrap}
              ref={optionsWrapRef}
              data-composer-options-anchor=""
            >
              {optionsOpen && (
                <div
                  ref={optionsPopoverRef}
                  className={styles.optionsPopover}
                  role="dialog"
                  aria-label="Options"
                  data-composer-options-popover=""
                  data-best-of-n-popover={onBestOfN ? "" : undefined}
                  tabIndex={-1}
                >
                  <div className={styles.optionsSection}>
                    <p className={styles.bestOfNHint}>Workflow</p>
                    {selectedWorkflowName && (
                      <p
                        className={styles.optionsCurrent}
                        data-selected-workflow={templateId}
                      >
                        {selectedWorkflowName}
                      </p>
                    )}
                    {workflows.length > 0 && (
                      <ul
                        className={styles.optionsList}
                        aria-label="Workflow templates"
                      >
                        {workflows.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              className={styles.modeOption}
                              aria-pressed={t.id === templateId}
                              data-active={t.id === templateId}
                              data-workflow-template={t.id}
                              onClick={() => selectTemplate(t.id)}
                            >
                              <span className={styles.checkSlot}>
                                {t.id === templateId ? "✓" : ""}
                              </span>
                              {t.name}
                              {t.builtin && (
                                <span className={styles.optionHint}> builtin</span>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      className={styles.modeOption}
                      onClick={() => {
                        returnFocusToOptions.current = true;
                        setOptionsOpen(false);
                        setManageOpen(true);
                      }}
                    >
                      Manage workflows…
                    </button>
                    <button
                      type="button"
                      className={styles.bestOfNRun}
                      onClick={() => submitBuild()}
                      disabled={!canBuild}
                      aria-disabled={!canBuild ? "true" : undefined}
                      title={workflowRunTitle}
                      data-workflow-run=""
                    >
                      {STATIC.mode}
                    </button>
                  </div>
                  {onBestOfN && (
                    <div className={styles.optionsBest}>
                    <p className={styles.bestOfNHint}>Best of N</p>
                    <p className={styles.bestOfNHint}>
                      Each selection forks a new thread
                    </p>
                    <label
                      className={styles.bestOfNRow}
                      title="Each fork only plans; build the plan you pick from its card"
                    >
                      <input
                        type="checkbox"
                        checked={bestPlanOnly}
                        data-best-of-n-plan-only=""
                        onChange={() => setBestPlanOnly((v) => !v)}
                      />
                      <span className={styles.bestOfNRowText}>
                        <span className={styles.modelRowLabel}>Plan only</span>
                      </span>
                    </label>
                    <ul className={styles.bestOfNList}>
                      {profileRows.map((row, index) => {
                        const checked = bestIds.includes(row.id);
                        const rowProvider = providers.find(
                          (p) => p.id === row.provider,
                        );
                        const noPlan =
                          bestPlanOnly &&
                          !!rowProvider &&
                          !providerCanPlan(rowProvider);
                        return (
                          <li key={`profile:${row.id}`}>
                            {index === 0 ? (
                              <div
                                className={styles.modelGroupHeading}
                                aria-hidden="true"
                              >
                                Profiles
                              </div>
                            ) : null}
                            <label
                              className={styles.bestOfNRow}
                              title={
                                noPlan
                                  ? NO_PLAN_MODE
                                  : (row.disabledReason ?? undefined)
                              }
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={row.disabled || noPlan}
                                data-best-of-n-profile={row.id}
                                onChange={() => toggleBestId(row.id)}
                              />
                              <ProviderMark
                                providerId={row.provider}
                                providers={providers}
                                size={16}
                                decorative
                                className={styles.bestOfNRowMark}
                              />
                              <span className={styles.bestOfNRowText}>
                                <span className={styles.modelRowLabel}>
                                  {row.name}
                                </span>
                                <span className={styles.modelRowVendor}>
                                  {row.summary}
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                      {installedProviders.map((p) => {
                        const vendor = providerVendor(p);
                        const checked = bestIds.includes(p.id);
                        const noPlan = bestPlanOnly && !providerCanPlan(p);
                        return (
                          <li key={p.id}>
                            <label
                              className={styles.bestOfNRow}
                              title={noPlan ? NO_PLAN_MODE : undefined}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={noPlan}
                                data-best-of-n-provider={p.id}
                                onChange={() => toggleBestId(p.id)}
                              />
                              <ProviderMark
                                providerId={p.id}
                                providers={providers}
                                size={16}
                                decorative
                                className={styles.bestOfNRowMark}
                              />
                              <span className={styles.bestOfNRowText}>
                                <span className={styles.modelRowLabel}>
                                  {p.name}
                                </span>
                                {vendor ? (
                                  <span className={styles.modelRowVendor}>
                                    {vendor}
                                  </span>
                                ) : null}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                    <button
                      type="button"
                      className={styles.bestOfNRun}
                      disabled={!canBestOfN || bestIds.length < 2 || sending}
                      aria-disabled={
                        !canBestOfN || bestIds.length < 2 || sending
                          ? "true"
                          : undefined
                      }
                      title={bestRunTitle}
                      data-best-of-n-run=""
                      onClick={() => submitBestOfN()}
                    >
                      Run
                    </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            )}
          </div>
          <div className={styles.sendCluster}>
          {canSteer && (
            <div
              className={styles.steerToggle}
              role="group"
              aria-label="Follow-up while this run is live"
              data-steer-toggle=""
            >
              <button
                type="button"
                aria-pressed={busyAction === "queue"}
                data-steer-action="queue"
                title={`Queue for when this run lands (${bindingLabel("composer.send")})`}
                onClick={() => {
                  setComposerBusyAction("queue");
                }}
              >
                Queue
              </button>
              <button
                type="button"
                aria-pressed={busyAction === "steer"}
                data-steer-action="steer"
                title={`Steer the live turn (${bindingLabel("composer.send")}). ${bindingLabel("composer.steer")} uses the opposite action once.`}
                onClick={() => {
                  setComposerBusyAction("steer");
                }}
              >
                Steer
              </button>
            </div>
          )}
          {onPickAttachments && !ask && (
            <div className={styles.modeWrap} ref={attachWrapRef}>
              <button
                type="button"
                className={styles.pill}
                disabled={disabled || sending}
                aria-disabled={disabled || sending ? "true" : undefined}
                aria-label="Attach files or folders"
                title="Attach files or folders"
                aria-haspopup={
                  canPickWebFolderNow() ? "menu" : undefined
                }
                aria-expanded={
                  canPickWebFolderNow() ? attachOpen : undefined
                }
                onClick={pickAttachments}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m12.5 7.5-4.95 4.95a3.5 3.5 0 0 1-4.95-4.95l5.3-5.3a2.33 2.33 0 0 1 3.3 3.3l-5.3 5.3a1.17 1.17 0 0 1-1.65-1.65l4.6-4.6" />
                </svg>
              </button>
              {attachOpen && (
                <ul
                  className={styles.modeMenu}
                  role="menu"
                  aria-label="Attach"
                >
                  <li>
                    <button
                      type="button"
                      className={styles.modeOption}
                      role="menuitem"
                      onClick={() => {
                        setAttachOpen(false);
                        runAttachmentPick(onPickAttachments);
                      }}
                    >
                      Files
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      className={styles.modeOption}
                      role="menuitem"
                      onClick={() => {
                        setAttachOpen(false);
                        runAttachmentPick(onPickFolderAttachments);
                      }}
                    >
                      Folder
                    </button>
                  </li>
                </ul>
              )}
            </div>
          )}
          <button
            type="button"
            className={styles.send}
            data-composer-send=""
            data-busy={busy ? "" : undefined}
            aria-label={busy ? canSteer && busyAction === "steer" ? "Steer live turn" : "Queue follow-up" : "Send"}
            disabled={!canSend}
            data-queues={busy && !(canSteer && busyAction === "steer") ? "" : undefined}
            title={
              sendBlockedReason || (canSteer && busyAction === "steer"
                ? `Steer the live turn (${bindingLabel("composer.send")}). ${bindingLabel("composer.steer")} queues once.`
                : busy
                  ? canSteer
                    ? `Queue for when this run lands (${bindingLabel("composer.send")}). ${bindingLabel("composer.steer")} steers once. Esc stops the run.`
                    : "Queue for when this run lands (⌘Enter). ⌥Enter asks a side question. Esc stops the run."
                  : onSendInBackground
                    ? "Send (⌘Enter). ⌥Enter asks a side question. ⌘⌥Enter starts this in the background. ⌘S stashes the draft."
                    : "Send (⌘Enter). ⌥Enter asks a side question. ⌘S stashes the draft.")
            }
            onClick={() => submitSend()}
          >
            {busy && <span>{canSteer && busyAction === "steer" ? "Steer" : "Queue"}</span>}
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M8 13V3M4 7l4-4 4 4" />
            </svg>
          </button>
          </div>
        </div>
      </div>
      {workspaceStrip ? (
        <div className={styles.meta} data-composer-workspace="">
          {workspaceStrip}
        </div>
      ) : null}

      {stashToast === "stashed" && (
        <ArchiveToast
          message="Stashed"
          onUndo={undoLastStash}
          onDismiss={() => setStashToast(null)}
        />
      )}

      <WorkflowsModal
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        workflows={workflows}
        providers={providers}
        initialSelectedId={templateId}
        onSave={async (template) => {
          const saved = await onSaveWorkflow(template);
          // Rebind Build only when the save was of the currently selected
          // template (covers builtin-copy: source id matches selection, new id).
          // Editing an unrelated template must not repoint the Build button.
          if (template.id != null && template.id === templateId) {
            setTemplateByThread((prev) => ({
              ...prev,
              [threadId]: saved.id,
            }));
          }
          return saved;
        }}
        onRemove={onRemoveWorkflow}
        onExportToRepo={onExportWorkflow}
        listError={workflowListError}
        onRetryList={onRetryWorkflows}
      />
    </div>
  );
});
