/**
 * Runs shell commands inside bubblewrap.
 *
 *   look       everything read-only, no network. For commands that run without asking.
 *   workspace  may write to the project folder, scratch space and download caches.
 *   open       no sandbox. Only when the user picks it for one command.
 *
 * Both sandboxes hide credentials and all of /run: a read-only mount does not stop a program
 * from talking to the Docker, D-Bus or Hyprland sockets there, and any of those is a way out.
 * Workspace commands keep the network, so services on localhost stay reachable.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { HOME, realPath, SECRET_PATHS, workspaceFor } from "./paths.ts";

export type Mode = "look" | "workspace" | "open";

const CACHES = [".cache", ".npm", ".cargo/registry", ".cargo/git", "go/pkg"].map((p) => join(HOME, p));
const DESKTOP_VARIABLES = [
	"DISPLAY",
	"WAYLAND_DISPLAY",
	"XDG_RUNTIME_DIR",
	"DBUS_SESSION_BUS_ADDRESS",
	"SSH_AUTH_SOCK",
	"HYPRLAND_INSTANCE_SIGNATURE",
	"KITTY_LISTEN_ON",
];

const quote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const existing = (paths: string[]) => [...new Set(paths.filter((p) => existsSync(p)).map(realPath))];

export function sandboxArgs(mode: "look" | "workspace", cwd: string, scratch: string): string[] {
	const args = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/run"];
	// Name lookups go through here when systemd-resolved is in use.
	args.push("--ro-bind-try", "/run/systemd/resolve", "/run/systemd/resolve");
	if (existsSync("/tmp/.X11-unix")) args.push("--tmpfs", "/tmp/.X11-unix");
	if (mode === "workspace") {
		const workspace = workspaceFor(cwd);
		for (const path of existing([...CACHES, scratch, ...(workspace ? [workspace] : [])])) args.push("--bind", path, path);
	}
	// After the writable folders, so a project that contains one of these still cannot see it.
	for (const path of existing(SECRET_PATHS))
		args.push(...(statSync(path).isDirectory() ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path]));
	args.push("--unshare-pid", "--unshare-ipc", "--die-with-parent", "--new-session");
	if (mode === "look") args.push("--unshare-net");
	args.push("--chdir", cwd);
	return args;
}

export function sandboxCommand(command: string, mode: Mode, cwd: string, scratch: string): string {
	if (mode === "open") return command;
	return ["exec bwrap", ...sandboxArgs(mode, cwd, scratch).map(quote), "--", "bash", "-c", quote(command)].join(" ");
}

export function sandboxEnv(env: NodeJS.ProcessEnv, mode: Mode, scratch: string): NodeJS.ProcessEnv {
	const result: NodeJS.ProcessEnv = { ...env, PAGER: "cat", GIT_PAGER: "cat" };
	if (mode === "open") return result;
	for (const name of DESKTOP_VARIABLES) delete result[name];
	if (mode === "look") result.GIT_OPTIONAL_LOCKS = "0";
	else result.TMPDIR = scratch;
	return result;
}

/** Try the real thing once: bubblewrap can be installed and still be refused by the kernel. */
export function sandboxWorks(cwd: string, scratch: string): boolean {
	const args = [...sandboxArgs("workspace", cwd, scratch), "--", "true"];
	return spawnSync("bwrap", args, { timeout: 5000 }).status === 0;
}
