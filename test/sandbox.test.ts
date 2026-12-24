import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { judgeCommand } from "../extensions/roxy/commands.ts";
import { dropSecretMatches, HOME, isSecret, toolPath, workspaceFor, writeWarning } from "../extensions/roxy/paths.ts";
import { type Mode, sandboxCommand, sandboxEnv } from "../extensions/roxy/sandbox.ts";

const base = mkdtempSync(join(HOME, ".cache", "roxy-test-"));
const cwd = join(base, "project");
const scratch = join(base, "scratch");
mkdirSync(cwd);
mkdirSync(scratch);
after(() => rmSync(base, { recursive: true, force: true }));

function run(command: string, mode: Mode, dir = cwd) {
	const env = sandboxEnv(process.env, mode, scratch);
	return spawnSync("bash", ["-c", sandboxCommand(command, mode, dir, scratch)], { cwd: dir, env, encoding: "utf8" });
}

test("look: reads, but cannot write or reach the network", () => {
	writeFileSync(join(cwd, "note.txt"), "it's here");
	assert.equal(run("cat 'note.txt'", "look").stdout, "it's here");
	assert.notEqual(run("touch new.txt", "look").status, 0);
	assert.ok(!existsSync(join(cwd, "new.txt")));
	assert.notEqual(run("exec 3<>/dev/tcp/127.0.0.1/9292", "look").status, 0);
});

test("workspace: writes to the project and scratch, nowhere else", () => {
	assert.equal(run("echo hi > made.txt && echo hi > $TMPDIR/s", "workspace").status, 0);
	assert.ok(existsSync(join(cwd, "made.txt")) && existsSync(join(scratch, "s")));
	const outside = join(HOME, "roxy-should-not-exist");
	assert.notEqual(run(`touch ${outside}`, "workspace").status, 0);
	assert.ok(!existsSync(outside));
});

test("workspace: home as the project folder stays read-only", () => {
	const outside = join(HOME, "roxy-should-not-exist");
	assert.notEqual(run(`touch ${outside}`, "workspace", HOME).status, 0);
	assert.ok(!existsSync(outside));
});

for (const mode of ["look", "workspace"] as const) {
	test(`${mode}: hides keys, sockets, the desktop and other programs`, () => {
		assert.equal(run("ls -A ~/.ssh", mode).stdout, "");
		assert.notEqual(run("test -e /run/docker.sock", mode).status, 0);
		assert.notEqual(run("test -e /run/user/$(id -u)", mode).status, 0);
		assert.equal(run('echo "$WAYLAND_DISPLAY$DBUS_SESSION_BUS_ADDRESS$SSH_AUTH_SOCK"', mode).stdout, "\n");
		assert.notEqual(run(`kill -0 ${process.pid}`, mode).status, 0);
	});
}

test("exit codes and quoting survive the sandbox", () => {
	assert.equal(run("exit 7", "workspace").status, 7);
	assert.equal(run(`printf '%s' "a'b" "\\$x"`, "look").stdout, "a'b$x");
});

test("links to secrets count as secrets", () => {
	symlinkSync(join(HOME, ".ssh"), join(cwd, "innocent"));
	assert.ok(isSecret(join(cwd, "innocent", "config")));
	assert.ok(isSecret(toolPath("file:///x/.env", cwd)));
	assert.ok(!isSecret(join(cwd, ".env.example")));
});

test("workspaces and write warnings", () => {
	assert.equal(workspaceFor(HOME), undefined);
	assert.equal(workspaceFor("/"), undefined);
	assert.equal(workspaceFor("/etc"), undefined);
	assert.equal(workspaceFor(cwd), cwd);
	assert.equal(writeWarning(join(cwd, "a.ts"), "/x"), undefined);
	for (const p of ["~/.bashrc", "/etc/hosts", "~/.config/hypr/hyprland.conf", ".git/hooks/pre-commit", ".env", "~/.ssh/config"])
		assert.ok(writeWarning(toolPath(p, cwd), "/x"), p);
	assert.ok(writeWarning("/x/extensions/roxy/gate.ts", "/x"));
});

test("searches and wildcards that would reach a secret are asked about", () => {
	const dir = join(base, "with-secret");
	mkdirSync(join(dir, "src"), { recursive: true });
	mkdirSync(join(dir, "certs"));
	writeFileSync(join(dir, "src", "a.js"), "x");
	const level = (c: string) => judgeCommand(c, dir).level;
	for (const c of ["grep -rn x .", "rg x", "grep x src/*", "cat certs/*"]) assert.equal(level(c), "allow", c);
	writeFileSync(join(dir, ".env"), "SECRET=abc");
	writeFileSync(join(dir, "certs", "server.pem"), "x");
	for (const c of ["grep -rn x .", "grep -r x", "rg --hidden x", "rg x certs", "cat certs/*", "cat */*", "git show HEAD:.env", "cd certs && cat *"])
		assert.equal(level(c), "ask", c);
	for (const c of ["grep -rn x src", "cat src/*", "ls", "ls *"]) assert.equal(level(c), "allow", c);
});

test("grep results from secret files are left out", () => {
	const output = ".env:1: SECRET=abc\nsrc/a.js:3: x = 1\nsrc/a.js-4- y\ncerts/k.pem-2- zzz\n--";
	assert.deepEqual(dropSecretMatches(output, cwd), { text: "src/a.js:3: x = 1\nsrc/a.js-4- y\n--", dropped: 2 });
	assert.equal(dropSecretMatches(".ssh/config:1: Host x", HOME).dropped, 1);
});
