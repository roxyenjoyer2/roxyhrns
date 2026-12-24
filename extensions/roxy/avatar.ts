/** The little Roxy above the prompt. She shows what is going on, and says it beside her. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { visible } from "./gate.ts";
import { drawSprite, Player } from "./sprite.ts";

const MIN_ROWS = 30;
const MIN_COLUMNS = 50;
const SLEEP_AFTER_MS = 5 * 60_000;

const THINKING = [
	"Gathering mana…",
	"Reciting the incantation…",
	"Consulting the grimoire…",
	"Drawing the magic circle…",
	"Checking my notes…",
	"Adjusting my hat…",
];
const SAYS: Record<string, string> = {
	idle: "Ready when you are.",
	ask: "May I?",
	success: "That worked.",
	fail: "Hm. That didn't work.",
	sleep: "…",
};

function describeTool(name: string, args: Record<string, unknown> = {}): string {
	const first = (value: unknown) => visible(String(value ?? "").split("\n")[0]);
	switch (name) {
		case "bash":
			return `Running ${first(args.command)}`;
		case "read":
			return `Reading ${first(args.path)}`;
		case "edit":
			return `Editing ${first(args.path)}`;
		case "write":
			return `Writing ${first(args.path)}`;
		case "grep":
		case "find":
			return `Searching for ${first(args.pattern)}`;
		case "ls":
			return `Looking in ${first(args.path ?? "this folder")}`;
		case "lore":
			return `Remembering ${first(args.topic)}`;
		case "web_search":
			return `Searching the web for ${first(args.query)}`;
		case "web_fetch":
			return `Reading ${first(args.url)}`;
		case "see_screen":
			return "Looking at your screen";
		default:
			return `Using ${visible(name)}`;
	}
}

export function installAvatar(pi: ExtensionAPI, framesPath: string, offFile: string) {
	const drawn = drawSprite(JSON.parse(readFileSync(framesPath, "utf8")));
	let player: Player | undefined;
	let bedtime: NodeJS.Timeout | undefined;
	let doing = "";
	let toolWorked: boolean | undefined;
	let runFailed = false;

	const rest = () => {
		player?.loop("idle");
		clearTimeout(bedtime);
		bedtime = setTimeout(() => player?.loop("sleep"), SLEEP_AFTER_MS);
		bedtime.unref();
	};
	const work = (what: string) => {
		doing = what;
		clearTimeout(bedtime);
		player?.loop("cast");
	};
	const think = () => work(THINKING[Math.floor(Math.random() * THINKING.length)]);

	function hide(ctx: ExtensionContext) {
		player?.stop();
		clearTimeout(bedtime);
		player = undefined;
		if (ctx.mode !== "tui") return;
		ctx.ui.setWidget("roxy", undefined);
		ctx.ui.setWorkingVisible(true);
	}

	function show(ctx: ExtensionContext) {
		hide(ctx);
		if (ctx.mode !== "tui" || existsSync(offFile)) return;
		// She says what is happening, so pi's own line would only repeat it.
		ctx.ui.setWorkingVisible(false);
		ctx.ui.setWidget("roxy", (tui, theme) => {
			const mine = new Player(drawn, "idle", () => tui.requestRender());
			player = mine;
			rest();
			return {
				render(width) {
					const text = mine.name === "cast" ? doing : SAYS[mine.name];
					const tone = { ask: "warning", success: "success", fail: "error", cast: "accent" } as const;
					const said = theme.fg(tone[mine.name as keyof typeof tone] ?? "muted", text);
					if (tui.terminal.rows < MIN_ROWS || width < MIN_COLUMNS) return [truncateToWidth(` ✦ ${said}`, width)];
					return mine.lines.map((line, i, all) => (i === all.length >> 1 ? truncateToWidth(` ${line}  ${said}`, width) : ` ${line}`));
				},
				invalidate() {},
				dispose: () => mine.stop(),
			};
		});
	}

	pi.on("session_start", (_event, ctx) => show(ctx));
	pi.on("session_shutdown", (_event, ctx) => hide(ctx));

	pi.on("agent_start", () => {
		toolWorked = undefined;
		runFailed = false;
		player?.cut("cast");
		think();
	});
	pi.on("turn_start", think);
	pi.on("tool_execution_start", (event) => work(describeTool(event.toolName, event.args)));
	pi.on("tool_execution_end", (event) => {
		// Being told no is an answer, not a mishap.
		const text = event.result?.content?.[0]?.text;
		if (event.isError && typeof text === "string" && text.startsWith("The user said no")) return;
		toolWorked = !event.isError;
		if (event.isError) player?.once("fail");
	});
	pi.on("ui_prompt_start", () => player?.cut("ask"));
	pi.on("ui_prompt_end", (_event, ctx) => (ctx.isIdle() ? rest() : player?.loop("cast")));
	pi.on("agent_end", (event) => {
		const last = event.messages.at(-1);
		runFailed = last?.role === "assistant" && last.stopReason === "error";
	});
	pi.on("agent_settled", (event) => {
		rest();
		if (runFailed) player?.once("fail");
		else if (toolWorked && !event.aborted) player?.once("success");
	});

	pi.registerCommand("avatar", {
		description: "Show or hide the little Roxy",
		handler: async (_args, ctx) => {
			if (existsSync(offFile)) rmSync(offFile);
			else writeFileSync(offFile, "");
			show(ctx);
		},
	});
}
