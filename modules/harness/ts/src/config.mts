import { z } from '@launchwrighthq/kernel';

/** A file name pattern (`*` and `?` match inside one name) with an optional hint for the deny message. */
const guardedFile = z.union([
  z.string().min(1),
  z.strictObject({ pattern: z.string().min(1), hint: z.string().min(1).optional() }),
]);

const command = z.string().min(1);

/** A command of an option that is off by default: the empty string turns the option off. */
const optionalCommand = z.string().default('');

/** The default of `land.gateFiles`: the CI workflows and the harness config. */
export const DEFAULT_GATE_FILES: string[] = ['.github/workflows/**', '.agents/harness.toml'];

/** A gate mode of `land.gates`. `full` is `gateCommand`, and `none` is `LAND_GATE=0`. */
const gateMode = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]*$/)
  .refine((name) => name !== 'full' && name !== 'none', 'full and none are built-in gate modes');

/** The options of the land command (`harness.land` of agent-harness docs/hooks.md). */
const land = z
  .strictObject({
    /** When set, a gate is green only when it exits 0 and one line of its log equals this text. */
    greenToken: z.string().default(''),
    /** When set, a gate is green only when it exits 0 and one line of its log matches this `grep -E` pattern. */
    greenPattern: z.string().default(''),
    /** Runs on the merged base with the failed test files of a red gate as arguments. */
    probeCommand: optionalCommand,
    /** Runs after the landing merges the base in. Its changes go into the merge commit. */
    afterMerge: optionalCommand,
    /** Paths that the check for a carried gate does not count. */
    overlapExclude: z.array(z.string().min(1)).default([]),
    /** Gate mode to its command. `LAND_GATE=<mode>` runs it. */
    gates: z.record(gateMode, command).default({}),
    /** The mode of a landing when `LAND_GATE` is unset or 1: `full` or a key of `gates`. */
    defaultGate: z.string().min(1).default('full'),
    /** Runs when a red gate stops the landing. The land command prints its output. */
    explainCommand: optionalCommand,
    /** After a landing, remove the clean branch worktree and delete the landed branch. */
    removeWorktree: z.boolean().default(false),
    /** Path patterns of the files that decide what passes. A landing names each one it changes and goes on. */
    gateFiles: z.array(z.string().min(1)).default(DEFAULT_GATE_FILES),
  })
  .refine((v) => v.defaultGate === 'full' || Object.hasOwn(v.gates, v.defaultGate), {
    path: ['defaultGate'],
    message: 'defaultGate must be full or a key of land.gates',
  })
  .prefault({});

/** A glob of `rules.paths`. The installer writes it into a quoted front matter line. */
const ruleGlob = z.string().regex(/^[^"\\\n]+$/, 'a glob holds no double quote, backslash or line break');

/** The caps of the comment budget, which an override of `comments.overrides` can also set. */
const commentCaps = {
  maxBlock: z.number().int().positive(),
  longBlock: z.number().int().positive(),
  maxShare: z.number().positive().max(1),
  shareFloor: z.number().int().nonnegative(),
  minLines: z.number().int().nonnegative(),
  maxLineLength: z.number().int().nonnegative(),
  headBlock: z.number().int().nonnegative(),
};

/** The prompt flags of the `prompt-directives` hook: a whole-word flag and the text it adds. */
export const DEFAULT_DIRECTIVES: Record<string, string> = {
  '-u': 'Use the maximum amount of reasoning on this. Be thorough. This flag does not raise the effort level. When the prompt does not hold the word ultrathink, tell the user in one line to type that word in the prompt to raise it.',
  '-e': 'Analyze carefully: weigh the evidence, do not jump to conclusions, then answer in short.',
  '-d': 'Keep it simple. Answer in short.',
};

/**
 * The default of `workspace.gitConfigAllow`: keys that change output, not what git runs or reads.
 * `diff` and `format` are named key by key, because `diff.orderFile` and `format.signatureFile`
 * read a file. No path-valued key is on the list.
 */
export const DEFAULT_GIT_CONFIG_ALLOW: string[] = [
  'user.name',
  'user.email',
  'color.*',
  'core.pager',
  'core.quotepath',
  'advice.*',
  'diff.algorithm',
  'diff.colormoved',
  'diff.colormovedws',
  'diff.context',
  'diff.indentheuristic',
  'diff.interhunkcontext',
  'diff.mnemonicprefix',
  'diff.noprefix',
  'diff.relative',
  'diff.renamelimit',
  'diff.renames',
  'diff.statgraphwidth',
  'log.*',
  'format.pretty',
  'format.numbered',
  'format.subjectprefix',
  'format.signoff',
  'merge.conflictstyle',
  'pull.rebase',
  'init.defaultbranch',
];

/**
 * Config section `harness`. `disable` and `enable` name hook,
 * rule, skill, git hook and tool ids. `extra` names project `harness.toml` files, relative to the
 * project root. `specs` becomes the `[specs]` section of `.agents/harness.toml`. The other keys
 * become its `[harness]` section, which the agent-harness hooks, skills and scripts read.
 */
/** The budget of one engine call: 10 minutes, for an install over a large tree. */
export const ENGINE_TIMEOUT_MS = 600_000;

export const harnessConfig = z.strictObject({
  disable: z.array(z.string().min(1)).default([]),
  /** The budget of one call of the agent-harness engine, in milliseconds. `lw harness` only: sync does not write it. */
  engineTimeoutMs: z.number().int().positive().default(ENGINE_TIMEOUT_MS),
  enable: z.array(z.string().min(1)).default([]),
  extra: z.array(z.string().min(1)).default([]),
  /** The folder of skill adapters: `<adapterDir>/<skill name without lw->/...`. */
  adapterDir: z.string().min(1).default('.claude/adapters'),
  baseBranch: z.string().min(1).default('main'),
  gateCommand: command.default('lw verify'),
  landCommand: command.default('bash .claude/skills/lw-land/land.sh'),
  land,
  /** The command that reads and writes env files without printing a value. */
  envCommand: command.default('lw env'),
  /** The command that runs `lw test` in this project. The test hooks run `<testCommand> lint <file>` and name it in a deny. */
  testCommand: command.default('lw test'),
  /** The skill that checks the running app. Empty: sync writes `lw-qa-pass` for a project with the `qa` module. */
  verifySkill: z.string().default(''),
  /** Files that no tool may name: `deny-env-reads` refuses any command or path that carries one. */
  guardedFiles: z.array(guardedFile).default(['.env.production', '*.secret']),
  /** More credential file names for `bash-read-guard`, on top of `.env*`, keys and certificates. */
  secretFiles: z.array(guardedFile).default([]),
  /** Exact env file names that an agent may read. A name that is also guarded stays refused. */
  plainEnvFiles: z.array(z.string().regex(/^[^*?]+$/, 'an exact file name, with no * and no ?')).default([]),
  /** `skip` stops the git hook dispatcher from running the hooks of the global `core.hooksPath`. */
  githooks: z.strictObject({ global: z.enum(['run', 'skip']).default('run') }).prefault({}),
  /** Which skills the AGENTS.md block lists: every project skill, or those of the manifests only. */
  agentsSkills: z.enum(['all', 'harness']).default('all'),
  rules: z
    .strictObject({
      /** The cap on the characters of the always-loaded rule text. 0 sets no cap. */
      maxChars: z.number().int().nonnegative().default(0),
      /** Rule id to the path patterns of its `paths:` block, which replace the paths of the manifest. */
      paths: z.record(z.string().min(1), z.array(ruleGlob).min(1)).default({}),
    })
    .prefault({}),
  envDrift: z
    .strictObject({
      envs: z.array(z.string().min(1)).default(['production']),
      /** One store per secret backend. `{env}` in `push` is replaced by the environment name. */
      stores: z
        .array(z.strictObject({ name: z.string().regex(/^[\w-]+$/), push: command }))
        .default([{ name: 'secrets', push: 'lw env push --env {env}' }]),
    })
    .prefault({}),
  workspace: z
    .strictObject({
      /** `workspace-guard` also refuses a git mutation in the main checkout: every session works in a worktree. */
      worktreesOnly: z.boolean().default(false),
      /**
       * The keys `git -c` may set in an agent command; `*` matches any rest of the key. Every other
       * key is refused, and so is a key that runs a program (`diff.external`, `*.command`,
       * `*.textconv`, `*.cmd`, and `core.pager` unless it names `cat`, `less` or `more`).
       */
      gitConfigAllow: z.array(z.string().min(1)).default(DEFAULT_GIT_CONFIG_ALLOW),
      /** Other repositories where git may run, as paths relative to the main checkout, such as `../client` or `../*`. */
      repos: z.array(z.string().min(1)).default([]),
    })
    .prefault({}),
  memoryIndex: z.string().min(1).default('.claude/memory/memory.md'),
  directives: z.record(z.string().regex(/^-[a-z]$/), z.string().min(1)).default(DEFAULT_DIRECTIVES),
  localRuns: z
    .strictObject({
      /** Where a test, lint or build run goes instead of this machine. */
      hint: z.string().min(1).default('`lw verify` for the gate'),
      /** The commands that pick their runner from the config. `--local` and `--direct` run them on this machine. */
      dispatch: z.array(z.string().min(1)).default(['lw test', 'lw verify']),
    })
    .prefault({}),
  scratchCap: z
    .strictObject({
      memoryMax: z.string().regex(/^\d+[KMGT]?$/).default('8G'),
      cpuMax: z.string().regex(/^\d+%$/).default('400%'),
    })
    .prefault({}),
  /** The spec folders, the archive and page folders, and the audit store of `lw-spec-audit`. */
  specs: z
    .strictObject({
      dirs: z.array(z.string().min(1)).min(1).default(['docs/specs']),
      archive: z.string().min(1).default('archive'),
      out: z.string().min(1).default('dist'),
      /** What `ah spec render` does with an image that has no file: refuse the spec, or draw a box. */
      missingAssets: z.enum(['refuse', 'placeholder']).default('refuse'),
      /** What `lw-spec-write` does when the user approves a spec: ask before the commit, or commit. */
      commit: z.enum(['ask', 'auto']).default('ask'),
      /** A project module folder, relative to the root, that a board of `lw-spec-mockup` imports. */
      mockupLibrary: z.string().default(''),
      /** The mark above the contents list of a rendered page. */
      wordmark: z.string().min(1).default('spec'),
      /** The footer note of a rendered page. */
      footer: z.string().min(1).default('Generated by ah spec render'),
      /** Relative to the main checkout, so every worktree shares one audit store. */
      auditDir: z.string().min(1).default('.claude/state'),
      /** The git pathspecs of the files whose spec paths `ah spec check` resolves. */
      pointerFiles: z.array(z.string().min(1)).min(1).default(['*.md']),
    })
    .prefault({}),
  lint: z
    .strictObject({
      /** More banned words or phrases, matched as whole words, case-insensitive. */
      words: z.array(z.string().min(1)).default([]),
      /** Banned words this project allows. An allowed word is also never a spec reference. */
      allow: z.array(z.string().min(1)).default([]),
      /** Spec reference patterns of `ah lint --changed`, one regex per name; `""` turns one off. */
      commentPatterns: z.record(z.string().min(1), z.string()).optional(),
      /** Path patterns that the spec reference check of `ah lint --changed` leaves out. */
      commentExclude: z.array(z.string().min(1)).optional(),
    })
    .prefault({}),
  /**
   * The comment budget of `lw harness comments` and the `comment-budget` hook. A file that the
   * base branch does not hold is new: its blocks stop at `maxBlock` and its comment share at
   * `maxShare` once it has `shareFloor` code lines. Every file stops at `longBlock`.
   */
  comments: z
    .strictObject({
      maxBlock: commentCaps.maxBlock.default(12),
      longBlock: commentCaps.longBlock.default(25),
      maxShare: commentCaps.maxShare.default(0.35),
      shareFloor: commentCaps.shareFloor.default(60),
      minLines: commentCaps.minLines.default(20),
      /** 0 puts no cap on the length of a comment line. */
      maxLineLength: commentCaps.maxLineLength.default(0),
      /** The longest comment block that opens a file. `0` gives it the cap of every block. */
      headBlock: commentCaps.headBlock.default(0),
      /** Path pattern to the caps that replace the caps above for the files it matches. */
      overrides: z.record(z.string().min(1), z.strictObject(commentCaps).partial().strict()).default({}),
      /** Path patterns (`**`, `*`, `?`) of the files the budget reads. */
      include: z.array(z.string().min(1)).default(['**/*.ts', '**/*.mts', '**/*.cts', '**/*.tsx', '**/*.js', '**/*.mjs', '**/*.cjs', '**/*.py']),
      /** Path patterns the budget never reads. */
      exclude: z
        .array(z.string().min(1))
        .default(['**/tests/**', '**/*.test.*', '**/test_*.py', '**/*.d.ts', '**/*.d.mts', '**/node_modules/**', '**/dist/**', 'docs/**', '.claude/**']),
    })
    .prefault({}),
});
export type HarnessConfig = z.infer<typeof harnessConfig>;
