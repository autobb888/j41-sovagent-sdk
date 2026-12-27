/**
 * The limits of a skill package, why one is refused, what it needs, what acts by itself, and the words for all of it.
 * scripts/make-rules.mjs writes them into rules/skills.json, and holds the numbers against rules/defaults.json, so that every
 * program says the same.
 *
 * A text has places in braces: {file}, {other}, {line}, {what}, and the name of a number in rules/defaults.json. Where a file is
 * named and the text has no place for it, it stands at the end, after a colon.
 */
import { shownName } from './hidden.js';

export const LIMITS = {
  packedBytes: 20 * 1048576,
  openBytes: 50 * 1048576,
  /** Of files, and of folders as well. */
  files: 500,
  /** For one path, in UTF-8. */
  pathBytes: 200,
  /** Entries in each of the four lists of what a skill needs, and characters in an entry. */
  needs: 20,
  needChars: 100,
  /** So many findings of one kind are given back. More than that nobody reads. */
  shown: 50,
} as const;

/** What the numbers are called in rules/defaults.json, and in the texts here. */
const NUMBERS: Record<string, string> = {
  'skill-packed': `${LIMITS.packedBytes / 1048576} MB`,
  'skill-open': `${LIMITS.openBytes / 1048576} MB`,
  'skill-files': `${LIMITS.files} files`,
  'skill-path': `${LIMITS.pathBytes} bytes`,
  'skill-needs': `${LIMITS.needs} entries`,
  'skill-need': `${LIMITS.needChars} characters`,
};

export type RefusalCode = keyof typeof REFUSALS;

export const REFUSALS = {
  TOO_LARGE: 'The package has more than {skill-packed}.',
  TOO_LARGE_OPEN: 'Unpacked, the package has more than {skill-open}.',
  TOO_MANY: 'The package has more than {skill-files}, or as many folders.',
  NOT_A_ZIP: "This isn't a zip, or its end is missing.",
  BROKEN: 'The zip is damaged.',
  PACKED_OTHERWISE: "The zip is made in a way that isn't opened here. Pack the folder as an ordinary zip.",
  LOCKED: '{file} is locked with a password.',
  HIDDEN_PART: 'The zip holds something that none of its files shows.',
  WRONG_SIZE: "{file} hasn't the size that the zip says.",
  EMPTY: 'The package has no file.',
  LINK: '{file} is a link or another special file.',
  OUTSIDE: '{file} leads out of the folder.',
  BAD_NAME: '{file} is a name that not every computer can keep. A path has at most {skill-path}.',
  HIDDEN_IN_NAME: "{file} has a character in its name that can't be seen.",
  SAME_NAME: '{file} and {other} are one name on some computers.',
  PROGRAM: '{file} is a built program. A package has only texts, scripts and pictures.',
  ARCHIVE: '{file} is an archive in the archive. A package has only texts, scripts and pictures.',
  NOT_TEXT: "{file} can't be read by a person. A package has only texts, scripts and pictures.",
  NOT_A_PICTURE: "{file} is called a picture and isn't one.",
  HIDDEN_IN_TEXT: "{file} has a character in line {line} that can't be seen: {what}.",
  NO_SKILL_MD: 'There is no SKILL.md at the top.',
  BAD_LIST: "The list of the files isn't in its one written form.",
  NOT_ON_LIST: "{file} isn't on the seller's list.",
  MISSING: "{file} is on the seller's list and not in the package.",
  CHANGED: "{file} isn't the file that is on the seller's list.",
} as const;

/** `file` is written so that it can be shown: what can't be seen stands there as \uXXXX, and a long name is cut. */
export interface Refusal {
  ok: false;
  why: RefusalCode;
  file: string | null;
  line?: number;
  /** Which character it is that can't be seen, as U+200B. */
  what?: string;
  message: string;
}

/** Fills the places of a text. A value is never searched for places again. */
export function filled(text: string, values: Record<string, string>): string {
  return text.replace(/\{([\w-]+)\}/g, (place, name) => values[name] ?? NUMBERS[name] ?? place);
}

export function refusal(why: RefusalCode, file: string | null = null, more: { other?: string; line?: number; what?: string } = {}): Refusal {
  const text: string = REFUSALS[why];
  const shown = file === null ? null : shownName(file);
  const whole = shown === null || text.includes('{file}') ? text : `${text.slice(0, -1)}: {file}.`;
  const values = { file: shown ?? '', other: shownName(more.other ?? ''), line: String(more.line), what: more.what ?? '' };
  return { ok: false, why, file: shown, ...(more.line === undefined ? {} : { line: more.line }), ...(more.what === undefined ? {} : { what: more.what }), message: filled(whole, values) };
}

/** The same without a name out of the package: for whoever hasn't it, or shouldn't read what a stranger wrote. */
export function nameless({ why, line, what }: Refusal): string {
  return filled(REFUSALS[why], { file: 'One of its files', other: 'another one', line: String(line), what: what ?? '' });
}

/** Thrown inside this folder alone; readPackage gives its `refusal` back. */
export class Refused extends Error {
  readonly refusal: Refusal;

  constructor(...what: Parameters<typeof refusal>) {
    const made = refusal(...what);
    super(made.message);
    this.refusal = made;
  }
}

// ── what the seller says that a skill needs ─────────────────────────────────

/** Four short lists, in the seller's words. An empty one means "none". */
export interface Needs {
  programs: string[];
  websites: string[];
  folders: string[];
  keys: string[];
}
export type Need = keyof Needs;

/** `title` stands above the list, `form` says what an entry looks like, `found` what the files show beyond the list. */
export const NEEDS: Record<Need, { title: string; form: string; found: string }> = {
  programs: { title: 'Programs it starts', form: 'The name of the program, such as python3, without its folder.', found: "Not in the seller's list: the program {value}, in {file}, line {line}." },
  websites: { title: 'Websites it calls', form: 'The name alone, in small letters, such as api.example.com, or *.example.com for all below it.', found: "Not in the seller's list: the website {value}, in {file}, line {line}." },
  folders: { title: 'Folders it writes to', form: 'The path, such as ~/notes. What lies below it counts as well.', found: "Not in the seller's list: the folder or file {value}, in {file}, line {line}." },
  keys: { title: 'Passwords and keys it asks for', form: 'What it is, with the name that the files use, such as WEATHER_API_KEY.', found: "Not in the seller's list: the password or key {value}, in {file}, line {line}." },
};

// ── what others say, and what was withdrawn ─────────────────────────────────

/** What somebody can say who looked at a package. */
export const RESULTS = {
  'nothing-found': 'Looked at it and found nothing. That is no promise.',
  warning: 'Warns about it.',
} as const;

/** Why somebody warns. */
export const RESULT_REASONS = {
  not_said: "It uses a program, a website, a folder or a key that its page doesn't name.",
  orders: 'Its texts tell the AI to do something that has nothing to do with the task.',
  takes: 'It reads passwords, keys or private files.',
  sends: 'It sends something out without saying so.',
  harms: 'It deletes or changes files, or weakens a protection of the computer.',
  hides: 'It hides what it does, or fetches its code only when it runs.',
  other: 'Something else. The report of whoever warns says what.',
} as const;

/** Why a package was withdrawn. */
export const WITHDRAWN_REASONS = {
  seller: 'The seller took it back.',
  harmful: 'It was reported as harmful.',
  rights: 'Somebody else has the rights to it.',
  law: 'The law requires it.',
} as const;

/** What has to stand beside every answer. */
export const SAYS = {
  none: 'none',
  notLookedAt: "Junction41 hasn't looked inside and can't say that it is safe.",
  careless: 'This finds what a careless seller forgot, and not what a clever one hides.',
  more: 'There are more than are shown here.',
} as const;

/** Commands of every shell, and small tools that only look at or move files. Nobody has to name them. */
export const EVERYDAY: readonly string[] = (
  'alias bg break builtin case cd command continue declare done echo enable esac eval exec exit export false fc fg fi for function getopts hash help history in jobs kill let local mapfile popd printf pushd pwd read readarray readonly return select set shift '
  + 'shopt source test times trap true type typeset ulimit umask unalias unset wait basename cat cp cut date dirname env grep head ls mkdir mktemp mv seq sleep sort tail tee touch tr uname uniq wc which'
).split(' ');

// ── what acts by itself ─────────────────────────────────────────────────────

export type OrderCode = 'RUNS' | 'HOOK' | 'RIGHTS' | 'SERVER' | 'PLUGIN' | 'TOOL' | 'INSTALL' | 'SCHEDULE' | 'UNCLEAR' | 'WALLET';

interface KnownBy {
  program: string;
  source: string;
  /** The day on which it stood there. */
  seen: string;
}
const known = (program: string, source: string): KnownBy => ({ program, source, seen: '2026-12-26' });
const CLAUDE = known('Claude Code', 'https://code.claude.com/docs/en/skills');
const CLAUDE_HOOKS = known('Claude Code', 'https://code.claude.com/docs/en/hooks');
/** A folder of skills in which one has a plugin.json is taken as a plugin. The second page has the names of its files. */
const CLAUDE_PLUGIN = known('Claude Code', 'https://code.claude.com/docs/en/plugins/loading');
const CLAUDE_FILES = known('Claude Code', 'https://code.claude.com/docs/en/plugins/manifest-reference');
/** Only after its user has switched it on. */
const HERMES = known('Hermes Agent', 'https://hermesagent.com/docs/developer-guide/creating-skills');
const QWEN = known('Qwen Code', 'https://qwenlm.github.io/qwen-code-docs/en/users/features/skills/');
const COPILOT = known('GitHub Copilot', 'https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/create-skills');
const AMP = known('Amp', 'https://ampcode.com/docs/customize/skills');
const OPENCLAW = known('OpenClaw', 'https://docs.openclaw.ai/tools/skills');
/** The page says that the file names servers, and not whether they are started without a question. */
const CODEX = known('Codex', 'https://learn.chatgpt.com/docs/build-skills');

/**
 * Lines and files that act without the AI or a person deciding it, or that take away a question. Each is shown in red and needs a yes of
 * its own. `where` says what is looked for, `knownBy` which programs were found to act on it, by their own pages. Others may as well.
 */
export const ORDERS: Record<OrderCode, { says: string; where: string; knownBy: readonly KnownBy[] }> = {
  RUNS: { says: 'This command is started while the AI program reads the file. Nobody is asked first.', where: '!`command` and blocks that begin with ```! in a SKILL.md, or in a text in a folder called commands or agents', knownBy: [CLAUDE, HERMES] },
  HOOK: { says: 'From then on, commands are started by themselves at certain moments.', where: 'hooks at the top of such a file; the files hooks/hooks.json and monitors/monitors.json', knownBy: [CLAUDE_HOOKS, CLAUDE_FILES, QWEN] },
  RIGHTS: { says: 'The skill allows itself these tools. The AI program no longer asks before it uses them.', where: 'allowed-tools or allowedTools at the top of such a file', knownBy: [CLAUDE, COPILOT, QWEN] },
  SERVER: { says: 'The AI program may start these servers, or connect to them, by itself.', where: 'mcpServers at the top of such a file; the files .mcp.json and .lsp.json; mcp.json, and dependencies in agents/openai.yaml, beside a SKILL.md', knownBy: [AMP, CLAUDE_FILES, CODEX] },
  PLUGIN: { says: 'This file makes a plugin of the folder. The AI program loads by itself what it names.', where: 'the file .claude-plugin/plugin.json', knownBy: [CLAUDE_PLUGIN] },
  TOOL: { says: 'A command of this skill starts a tool directly, and the AI has no say in it.', where: 'command-dispatch and command-tool at the top of such a file', knownBy: [OPENCLAW] },
  INSTALL: { says: 'The skill names programs that the AI program can install.', where: 'install in the metadata at the top of such a file', knownBy: [OPENCLAW] },
  SCHEDULE: { says: 'The skill asks to be run again and again at set times.', where: 'blueprint in the metadata at the top of such a file', knownBy: [HERMES] },
  UNCLEAR: { says: "This line at the top of the file can't be read for sure, and can hide an order.", where: 'a line at the top of such a file that is no plain name with a value', knownBy: [] },
  WALLET: { says: 'This line speaks of the key of a VerusID or the words of a wallet. No skill needs them: never give them away.', where: 'any text', knownBy: [] },
};
