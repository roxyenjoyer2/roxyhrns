/** Path rules: where Roxy may look, where she may write, and what counts as a secret. */
import { globSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const HOME = homedir();

/** Folders and files that hold credentials. Reading asks first; the sandbox hides them entirely. */
export const SECRET_PATHS = [
	".ssh",
	".gnupg",
	".aws",
	".azure",
	".kube",
	".docker",
	".password-store",
	".mozilla",
	".librewolf",
	".thunderbird",
	".claude",
	".claude.json",
	".netrc",
	".git-credentials",
	".npmrc",
	".pypirc",
	".bash_history",
	".pi/agent/auth.json",
	".config/gh",
	".config/mozilla",
	".config/librewolf",
	".config/chromium",
	".config/google-chrome",
	".config/BraveSoftware",
	".config/net.imput.helium",
	".config/Signal",
	".config/discord",
	".config/rclone",
	".local/share/keyrings",
].map((p) => join(HOME, p));

const SECRET_NAMES = [
	/^\.env(\.(?!example$|sample$|template$|dist$).+)?$/i,
	/^id_(rsa|dsa|ecdsa|ed25519)/i,
	/\.(pem|key|p12|pfx|kdbx|keystore|jks)$/i,
	/^(credentials|auth|secrets?)\.(json|ya?ml|toml)$/i,
	/^(cookies\.sqlite|logins\.json|key4\.db)$/i,
	/^\.(netrc|npmrc|pypirc|git-credentials|htpasswd)$/i,
];

export function isInside(path: string, folder: string): boolean {
	return path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);
}

/** Absolute path for a tool's path argument, which may also be a file:// URL. */
export function toolPath(path: string, cwd: string): string {
	return toAbsolute(path.startsWith("file://") ? fileURLToPath(path) : path, cwd);
}

/** Absolute path for what a word names, without following symlinks. */
export function toAbsolute(path: string, cwd: string): string {
	let p = path;
	if (p === "~") p = HOME;
	else if (p.startsWith("~/")) p = join(HOME, p.slice(2));
	return isAbsolute(p) ? resolve(p) : resolve(cwd, p);
}

/** Follow symlinks for the part of the path that exists, so a link cannot disguise its target. */
export function realPath(absolute: string): string {
	let existing = absolute;
	let rest = "";
	for (;;) {
		try {
			return rest ? join(realpathSync(existing), rest) : realpathSync(existing);
		} catch {
			const parent = dirname(existing);
			if (parent === existing) return absolute;
			rest = rest ? join(basename(existing), rest) : basename(existing);
			existing = parent;
		}
	}
}

/** Whether the path is a secret, judged both as written and after following symlinks. */
export function isSecret(absolute: string): boolean {
	return [absolute, realPath(absolute)].some(
		(p) =>
			SECRET_PATHS.some((s) => isInside(p, s) || isInside(p, realPath(s))) ||
			SECRET_NAMES.some((re) => re.test(basename(p))),
	);
}

/** Whether searching this folder's contents would reach into a secret folder. */
export function containsSecrets(absolute: string): boolean {
	const real = realPath(absolute);
	return SECRET_PATHS.some((s) => isInside(s, absolute) || isInside(s, real));
}

/** Whether a shell wildcard would pick up a secret. Errs towards yes. */
export function globHitsSecret(pattern: string, cwd: string): boolean {
	const absolute = toAbsolute(pattern.replace(/\*\*+/g, "*"), cwd);
	const hidden = basename(absolute).startsWith(".");
	return globSync(absolute).some((p) => (hidden || !basename(p).startsWith(".")) && isSecret(p));
}

/**
 * Whether a recursive search of these folders would read a secret file. Gives up, and says yes,
 * on trees too large to check quickly. Skips dependencies, whose keys are only test data.
 */
export function treeHasSecret(folders: string[], limit = 20_000): boolean {
	const queue = [...folders];
	let seen = 0;
	for (let folder = queue.pop(); folder !== undefined; folder = queue.pop()) {
		let entries: import("node:fs").Dirent[];
		try {
			entries = readdirSync(folder, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (++seen > limit) return true;
			const path = join(folder, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== ".git" && entry.name !== "node_modules") queue.push(path);
			} else if (SECRET_NAMES.some((re) => re.test(entry.name)) || (entry.isSymbolicLink() && isSecret(path))) return true;
		}
	}
	return false;
}

/** Remove lines that quote secret files from the grep tool's `path:12: text` output. */
export function dropSecretMatches(output: string, folder: string): { text: string; dropped: number } {
	const lines = output.split("\n");
	const kept = lines.filter(
		(line) => ![...line.matchAll(/[:-]\d+[:-]/g)].some((m) => isSecret(toAbsolute(line.slice(0, m.index), folder))),
	);
	return { text: kept.join("\n"), dropped: lines.length - kept.length };
}

/**
 * The folder Roxy may write to freely once allowed. Home itself and anything above it is far
 * too much to hand over, so there she gets no workspace and every write is asked for.
 */
export function workspaceFor(cwd: string): string | undefined {
	const real = realPath(cwd);
	if (isInside(HOME, real) || isInside(realPath(HOME), real)) return undefined;
	if (!isInside(real, realPath(HOME)) && !/^\/(tmp|mnt|media|srv|data)\/./.test(real + sep)) return undefined;
	return real;
}

/** Files whose change takes effect outside the project, or that hold up the safety rules themselves. */
export function writeWarning(absolute: string, harnessRoot: string): string | undefined {
	const p = realPath(absolute);
	if (isSecret(absolute)) return "this file usually holds credentials";
	if (isInside(p, harnessRoot) && /^(extensions|bin|config)\b/.test(p.slice(harnessRoot.length + 1)))
		return "this is part of roxyhrns itself, including its safety rules";
	if (/\/\.git\//.test(p)) return "this is inside git's internal folder";
	const dotfile = isInside(p, realPath(HOME)) ? p.slice(realPath(HOME).length + 1) : undefined;
	if (dotfile === undefined && !/^\/(tmp|mnt|media|srv|data)\//.test(p)) return "this is a system location";
	if (dotfile && /^(\.(bash|zsh|profile|xinit|xprofile|gitconfig)|\.config\/|\.local\/(bin|share)\/)/.test(dotfile))
		return "this changes your personal setup, not a project";
	return undefined;
}
