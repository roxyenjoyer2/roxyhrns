/**
 * Judges shell commands. "allow" is only for commands this file fully understands and knows
 * to be read-only; those still run in a read-only sandbox without network. Anything unclear
 * is "ask". The danger patterns only decide how loudly to ask, so a miss is not a bypass.
 */
import { basename } from "node:path";
import { containsSecrets, globHitsSecret, HOME, isSecret, realPath, SECRET_PATHS, toAbsolute, treeHasSecret } from "./paths.ts";

export type Verdict =
	| { level: "allow" }
	| { level: "ask"; reasons: string[] }
	| { level: "danger"; reasons: string[] }
	| { level: "forbid"; reasons: string[] };

interface Word {
	text: string;
	/** Has an unquoted wildcard, so it can name more than it shows. */
	glob: boolean;
}

/** Split into simple commands, or undefined when the shell could do something not visible here. */
export function parseSimple(command: string): Word[][] | undefined {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
	if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(command)) return undefined;
	const commands: Word[][] = [];
	let words: Word[] = [];
	let word: Word | undefined;
	const endWord = () => {
		if (word) words.push(word);
		word = undefined;
	};
	const endCommand = () => {
		endWord();
		if (words.length) commands.push(words);
		words = [];
	};
	const add = (text: string) => {
		word ??= { text: "", glob: false };
		word.text += text;
	};
	const expands = (next: string | undefined) => next !== undefined && /[\w{(@*#?$!'"[-]/.test(next);

	for (let i = 0; i < command.length; i++) {
		const c = command[i];
		const next = command[i + 1];
		if (c === "\\") {
			if (next === undefined || next === "\n") return undefined;
			add(next);
			i++;
		} else if (c === "'") {
			const end = command.indexOf("'", i + 1);
			if (end < 0) return undefined;
			add(command.slice(i + 1, end));
			i = end;
		} else if (c === '"') {
			add("");
			for (i++; ; i++) {
				const d = command[i];
				if (d === undefined || d === "`") return undefined;
				if (d === '"') break;
				if (d === "$" && command[i + 1] !== '"' && expands(command[i + 1])) return undefined;
				if (d === "\\" && /["\\$`]/.test(command[i + 1] ?? "")) add(command[++i]);
				else add(d);
			}
		} else if (c === " " || c === "\t") endWord();
		else if (c === ";" || c === "\n") endCommand();
		else if (c === "|" || c === "&") {
			const redirect = c === "&" && command.slice(i).match(/^&>\s*\/dev\/null(?=[\s;|&]|$)/);
			if (redirect) {
				endWord();
				i += redirect[0].length - 1;
				continue;
			}
			if (next === c) i++;
			else if (c === "&") return undefined;
			endCommand();
		} else if (c === ">") {
			const redirect = command.slice(i).match(/^>(&[12]|\s*\/dev\/null)(?=[\s;|&]|$)/);
			if (!redirect) return undefined;
			if (word && /^[12]$/.test(word.text)) word = undefined;
			endWord();
			i += redirect[0].length - 1;
		} else if ("<`(){}".includes(c)) return undefined;
		else if (c === "$" && expands(next)) return undefined;
		else if (c === "#" && !word) return undefined;
		else if (c === "~" && !word) {
			if (next !== undefined && !/[/\s;|&]/.test(next)) return undefined;
			add(HOME);
		} else if ("*?[".includes(c)) {
			add(c);
			word!.glob = true;
		} else add(c);
	}
	endCommand();
	return commands;
}

const has = (args: string[], re: RegExp) => args.some((a) => re.test(a));
const anyArgs = () => true;

/** Read-only programs, each with a check that rejects options which write or run things. */
const READ_ONLY: Record<string, (args: string[]) => boolean> = {
	...Object.fromEntries(
		(
			"ls cat head tail wc file stat du df pwd echo printf whoami id uname basename dirname realpath readlink " +
			"which type diff cmp comm cut tr nl column uniq grep egrep fgrep jq md5sum sha1sum sha256sum hexdump xxd " +
			"od strings free uptime nproc lscpu true false test cd"
		)
			.split(" ")
			.map((name) => [name, anyArgs]),
	),
	date: (a) => !has(a, /^(-s|--set)/),
	tree: (a) => !has(a, /^-\w*o/),
	sort: (a) => !has(a, /^(-\w*[oT]|--(output|temporary|compress))/),
	sed: (a) => !has(a, /^(-\w*[is]|--(in-place|separate|file)|-\w*f)/),
	rg: (a) => !has(a, /^--(pre|hostname-bin|search-zip)|^-\w*z/),
	fd: (a) => !has(a, /^(-\w*[xX]|--exec)/),
	find: (a) => !has(a, /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/),
	git: isReadOnlyGit,
};

const GIT_READ = new Set(
	"status log diff show rev-parse ls-files ls-tree blame describe shortlog cat-file grep rev-list merge-base".split(" "),
);
const GIT_LIST: Record<string, RegExp> = {
	branch: /^(-a|-r|-v|-vv|--all|--remotes|--list|--show-current)$/,
	tag: /^(-l|--list|-n\d*)$/,
	remote: /^(-v|--verbose)$/,
	stash: /^(list|show)$/,
	worktree: /^list$/,
};

function isReadOnlyGit(args: string[]): boolean {
	const [sub, ...rest] = args;
	if (sub === undefined) return false;
	if (GIT_READ.has(sub)) return !has(rest, /^(--output|-O|--open-files-in-pager|--ext-diff|--textconv)/);
	if (sub === "stash" || sub === "worktree") return rest.length > 0 && rest.every((a) => GIT_LIST[sub].test(a));
	return GIT_LIST[sub] !== undefined && rest.every((a) => GIT_LIST[sub].test(a));
}

const VERSION_CHECK = new Set("node npm npx python python3 uv git gcc g++ clang cmake make cargo rustc go java pi".split(" "));

/** Why a word might reveal a secret, or undefined. */
function secretWord(word: Word, cwd: string): boolean {
	// Options can carry a path too: --file=~/.ssh/id_rsa
	const text = word.text.replace(/^-[-\w]*=/, "");
	// Git names a file inside a commit as HEAD:path
	if (isSecret(toAbsolute(text.slice(text.lastIndexOf(":") + 1), cwd))) return true;
	if (!word.glob) return isSecret(toAbsolute(text, cwd));
	if (isSecret(toAbsolute(text, cwd)) || /(^|\/)\.[^/]*[*?[]/.test(text)) return true;
	const fixed = toAbsolute(text.slice(0, text.search(/[*?[]/)) || ".", cwd) + (/\/[*?[]/.test(text) ? "/" : "");
	return SECRET_PATHS.some((s) => s.startsWith(fixed) || realPath(s).startsWith(fixed)) || globHitsSecret(text, cwd);
}

function isReadOnly(command: string, cwd: string): { ok: true } | { ok: false; reason: string } {
	const parsed = parseSimple(command);
	if (!parsed?.length) return { ok: false, reason: "it uses shell features I can't check in advance" };
	let dir = cwd;
	for (const words of parsed) {
		const name = words[0].text;
		const args = words.slice(1);
		const texts = args.map((w) => w.text);
		const versionOnly = VERSION_CHECK.has(name) && texts.length === 1 && /^(--version|-v|-V|version)$/.test(texts[0]);
		const check = Object.hasOwn(READ_ONLY, name) ? READ_ONLY[name] : undefined;
		if (words[0].glob || !(versionOnly || check?.(texts)))
			return { ok: false, reason: `\`${name}\` isn't on my list of read-only commands` };
		if (args.some((w) => secretWord(w, dir))) return { ok: false, reason: "it may read private files such as keys or passwords" };
		if (/^(rg|grep|egrep|fgrep|diff)$/.test(name)) {
			const targets = args.filter((w) => !w.text.startsWith("-")).map((w) => toAbsolute(w.text, dir));
			// With at most a pattern given, the search covers the current folder.
			const searched = targets.length < 2 ? [dir, ...targets] : targets;
			if (searched.some(containsSecrets)) return { ok: false, reason: "it searches a folder that contains private files" };
			const recursive = name === "rg" || has(texts, /^(-\w*[rRd]|--(dereference-)?recursive|--directories)/);
			if (recursive && treeHasSecret(searched)) return { ok: false, reason: "it would search private files too, such as keys or .env" };
		}
		if (name === "cd") {
			if (texts.length > 1 || texts[0] === "-") return { ok: false, reason: "it changes folder in an unusual way" };
			dir = texts[0] ? toAbsolute(texts[0], dir) : HOME;
		}
	}
	return { ok: true };
}

/** Matches a program name where the shell would run it, not where it is merely mentioned. */
const runs = (names: string, then = "") =>
	new RegExp(
		String.raw`(?:^|[|;&({"'\n` + "`" + String.raw`]|\b(?:xargs|env|exec|time|then|do|else|command|sudo)\s|-exec\s)\s*(?:\w+=\S*\s+)*(?:[\w.~/-]*/)?(?:${names})(?=[\s;|&)"'` + "`" + String.raw`]|$)${then}`,
	);
/** Matches a git subcommand, skipping options such as `-C folder` before it. */
const git = (rest: string) => new RegExp(String.raw`\bgit(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+(?:${rest})`);

const DANGER: [RegExp, string][] = [
	[runs("rm|rmdir|unlink|shred|truncate"), "deletes files"],
	[/\s-delete\b/, "deletes files"],
	[runs("sudo|doas|pkexec|su"), "runs with administrator rights"],
	[runs("dd|fdisk|parted|sgdisk|wipefs|cryptsetup|mount|umount|losetup"), "touches disks or partitions"],
	[runs("chmod|chown|chgrp|setfacl"), "changes file permissions or ownership"],
	[git("push\\b"), "publishes to a remote git repository"],
	[git("(?:reset|clean|rebase|restore|filter-branch|filter-repo|reflog|gc|update-ref)\\b"), "discards work or rewrites git history"],
	[git("(?:checkout\\s+(?:-f|--force|--|\\.)|branch\\s+(?:-\\w*[dD]|--delete)|stash\\s+(?:drop|clear)|commit\\b[^\\n]*--amend|switch\\b[^\\n]*(?:-f|--discard))"), "discards work or rewrites git history"],
	[/\b(curl|wget)\b[^\n]*\|\s*(\S*\/)?(env\s+|sudo\s+)?((ba|z|da|fi)?sh|python3?|node|perl)\b|\b(ba|z)?sh\b[^\n]*[<$]\(\s*(curl|wget)/, "runs a script straight from the internet"],
	[/\bcurl\b[^\n]*\s(-\w*[dFT]\b|--(data|form|upload-file|json))|\bwget\b[^\n]*--(post|body)/, "sends data over the network"],
	[runs("ssh|scp|sftp|rsync|nc|ncat|netcat|socat|telnet|ftp"), "connects to another machine"],
	[runs("systemctl|service|shutdown|reboot|poweroff|halt|loginctl|hyprctl|swapoff|sysctl|modprobe"), "controls the system or your desktop session"],
	[runs("kill|pkill|killall"), "stops running programs"],
	[runs("pacman|yay|paru|flatpak|apt|dnf"), "changes installed software"],
	[/\b(npm|pnpm|yarn)\b[^\n]*\s(-g|--global)\b/, "installs software globally"],
	[runs("npm|pnpm|cargo|twine|uv", "\\s+(?:publish|upload)\\b"), "publishes a package"],
	[runs("docker|podman"), "controls containers, which can reach the whole system"],
	[runs("crontab|at|systemd-run|nohup|setsid"), "starts something that keeps running later"],
	[/\beval\s|\bbase64\b[^\n]*\s(-d|--decode)|\bxxd\b[^\n]*\s-r/, "hides what it really runs"],
	[/>\s*(~|\$\{?HOME|\/(?!dev\/null))/, "overwrites a file by its full path"],
];

/** Needs the real system, so running it inside the sandbox can only fail. */
const NEEDS_HOST = runs(
	"sudo|doas|pkexec|su|systemctl|service|loginctl|hyprctl|docker|podman|pacman|yay|paru|flatpak|mount|umount|kill|pkill|killall|nvidia-smi|ps|top|htop|grim|slurp|notify-send|wl-copy|wl-paste|xdg-open|ssh|scp|sftp|rsync",
);
export const needsHost = (command: string) => NEEDS_HOST.test(command) || git("push\\b").test(command);

const SYSTEM_ROOTS = /^\/(\*|(bin|boot|dev|etc|home|lib|lib64|opt|proc|root|run|sbin|srv|sys|usr|var)?(\/\*?)?)$/;

/** Things with no reasonable use in here. Not even offered; the user can still run them with `!`. */
function forbidden(command: string, cwd: string): string | undefined {
	if (/:\s*\(\s*\)\s*\{.*:\s*\|\s*:/.test(command)) return "that is a fork bomb";
	if (/\bmkfs(\.\w+)?\s/.test(command)) return "it would format a disk";
	if (/\bdd\b.*\bof=\/dev\/(?!null)|>\s*\/dev\/(sd|nvme|vd|mmcblk|mapper)/.test(command)) return "it would overwrite a disk";
	for (const part of command.replace(/\$\{HOME\}|\$HOME\b/g, HOME).split(/[|;&\n(){}`]+/)) {
		const words = part.trim().split(/\s+/).map((w) => w.replace(/["'\\]/g, ""));
		const at = words.findIndex((w) => basename(w) === "rm");
		if (at < 0) continue;
		const args = words.slice(at + 1);
		if (!args.some((a) => /^(-\w*[rR]|--recursive)/.test(a))) continue;
		for (const arg of args.filter((a) => a && !a.startsWith("-"))) {
			const target = arg.replace(/^~(?=\/|$)/, HOME);
			const plain = target === "*" ? "." : target.replace(/\/?\*$/, "") || "/";
			const absolute = toAbsolute(plain, cwd);
			if (SYSTEM_ROOTS.test(target) || SYSTEM_ROOTS.test(absolute)) return "it would delete a system folder";
			if (HOME === absolute || HOME.startsWith(`${absolute}/`)) return "it would delete your home folder";
		}
	}
	return undefined;
}

export function judgeCommand(command: string, cwd: string): Verdict {
	const never = forbidden(command, cwd);
	if (never) return { level: "forbid", reasons: [never] };
	const readOnly = isReadOnly(command, cwd);
	if (readOnly.ok) return { level: "allow" };
	const dangers = DANGER.filter(([re]) => re.test(command)).map(([, why]) => why);
	return dangers.length ? { level: "danger", reasons: dangers } : { level: "ask", reasons: [readOnly.reason] };
}
