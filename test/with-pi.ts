/** Lets tests load extension files that import pi's packages, which exist only inside the installed pi. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

function findPi(): string | undefined {
	const has = (folder: string) => existsSync(join(folder, "node_modules/@earendil-works/pi-coding-agent/package.json"));
	try {
		const program = execFileSync("sh", ["-c", 'readlink -f "$(command -v pi)"'], { encoding: "utf8" }).trim();
		const install = join(dirname(dirname(program)), "install");
		if (existsSync(join(install, "current-version"))) {
			const release = join(install, "releases", readFileSync(join(install, "current-version"), "utf8").trim());
			if (has(release)) return release;
		}
		for (let folder = dirname(program); folder !== "/"; folder = dirname(folder)) if (has(folder)) return folder;
	} catch {}
}

export const piFolder = findPi();
if (piFolder) {
	const parentURL = pathToFileURL(join(piFolder, "node_modules/@earendil-works/pi-coding-agent/package.json")).href;
	registerHooks({
		resolve: (name, context, next) => next(name, /^(@earendil-works\/|typebox)/.test(name) && !context.parentURL?.includes("/node_modules/") ? { ...context, parentURL } : context),
	});
}

type Handler = (event: any, ctx: any) => any;

/** As much of pi as the extensions use. Questions are recorded and answered from `answers`. */
export function fakePi() {
	const cwd = mkdtempSync(join(tmpdir(), "roxy-test-"));
	process.on("exit", () => rmSync(cwd, { recursive: true, force: true }));
	const handlers: Record<string, Handler[]> = {};
	const tools: Record<string, any> = {};
	const commands: Record<string, any> = {};
	const entries: any[] = [];
	const asked: { title: string; choices: string[] }[] = [];
	const answers: (string | undefined)[] = [];
	const sent: string[] = [];
	const status: Record<string, string | undefined> = {};
	const pi: any = {
		on: (name: string, handler: Handler) => (handlers[name] ??= []).push(handler),
		registerTool: (tool: any) => (tools[tool.name] = tool),
		registerCommand: (name: string, command: any) => (commands[name] = command),
		registerShortcut() {},
		getActiveTools: () => [],
		setActiveTools() {},
		sendUserMessage: (text: string) => sent.push(text),
		appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data: structuredClone(data) }),
	};
	const ctx: any = {
		cwd,
		hasUI: true,
		mode: "tui",
		isIdle: () => true,
		sessionManager: { getBranch: () => entries, getSessionId: () => "test", getSessionFile: () => undefined },
		ui: {
			theme: { fg: (_color: string, text: string) => text, bold: (text: string) => text },
			notify() {},
			setStatus: (key: string, text?: string) => (status[key] = text),
			input: async () => answers.shift(),
			select: async (title: string, choices: string[]) => {
				asked.push({ title, choices });
				const answer = answers.shift();
				if (answer !== undefined && !choices.includes(answer)) throw new Error(`"${answer}" is not one of ${choices.join(" | ")}`);
				return answer;
			},
		},
	};
	const emit = async (name: string, event: object = {}) => {
		let last: any;
		for (const handler of handlers[name] ?? []) last = (await handler({ type: name, ...event }, ctx)) ?? last;
		return last;
	};
	let calls = 0;
	return {
		pi, ctx, entries, asked, answers, sent, status, tools, commands, emit,
		/** Run a tool call through the gate, and then the tool itself. */
		async call(toolName: string, input: Record<string, unknown>): Promise<{ blocked?: string; details?: any; text?: string }> {
			const id = `call-${++calls}`;
			const verdict = await emit("tool_call", { toolName, toolCallId: id, input });
			if (verdict?.block) return { blocked: verdict.reason };
			if (!tools[toolName]) return {};
			const result = await tools[toolName].execute(id, input, undefined, undefined, ctx);
			entries.push({ type: "message", message: { role: "toolResult", toolName, details: structuredClone(result.details) } });
			return { details: result.details, text: result.content[0]?.text };
		},
		/** A message from the user. Returns what the model is told along with it. */
		async say(prompt: string): Promise<string | undefined> {
			const message = (await emit("before_agent_start", { messageType: "user", prompt }))?.message;
			if (message) entries.push({ type: "custom_message", ...message });
			return message?.content;
		},
	};
}
