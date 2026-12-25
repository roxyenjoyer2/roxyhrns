/** The little Roxy above the prompt, at the right. She shows what is going on, and says it beside her. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { LOCKED, visible } from "./gate.ts";
import { drawSprite, Player } from "./sprite.ts";
import { Stage } from "./stage.ts";
import type { TodoList } from "./todo.ts";

const MIN_ROWS = 30;
const MIN_COLUMNS = 70;
const MAX_TODOS = 4;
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
		case "todo":
			return "Updating my list";
		case "present_plan":
			return "Laying out my plan";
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

export function installAvatar(pi: ExtensionAPI, framesPath: string, offFile: string, list: TodoList) {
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
		// Without her, the todo list still has to go somewhere.
		ctx.ui.setWidget("roxy", (tui, theme) => ({
			render: (width) => list.draw(theme, width - 2, tui.terminal.rows < MIN_ROWS ? 1 : 8).map((line) => ` ${line}`),
			invalidate() {},
		}));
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
			const fits = () => tui.terminal.rows >= MIN_ROWS && tui.terminal.columns >= MIN_COLUMNS;
			const widget: Component & { dispose(): void } = {
				render(width) {
					const text = mine.name === "cast" ? doing : SAYS[mine.name];
					const tone = { ask: "warning", success: "success", fail: "error", cast: "accent" } as const;
					const said = theme.fg(tone[mine.name as keyof typeof tone] ?? "muted", text);
					const place = fits() ? stage.place() : "soon";
					if (place === "soon") return [` ✦ ${said}`, ...list.draw(theme, width - 3, 1).map((line) => `   ${line}`)].map((line) => truncateToWidth(line, width));

					const room = stage.room(width);
					const words = truncateToWidth(said, room - 1);
					const beside = [...list.draw(theme, room - 1, MAX_TODOS).map((line) => ` ${line}`), " ".repeat(room - visibleWidth(words)) + words];
					if (place === "here") return stage.mark(beside);
					// Without the chat around her she needs all of her rows here.
					const above = mine.lines.length - beside.length;
					return mine.lines.map((line, i) => `${truncateToWidth(beside[i - above] ?? "", room, "", true)} ${line}`);
				},
				invalidate() {},
				dispose() {
					mine.stop();
					stage.leave();
				},
			};
			const stage = new Stage(tui, widget, visibleWidth(mine.lines[0]), () => (fits() ? mine.lines : undefined));
			return widget;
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
		if (event.isError && typeof text === "string" && (text.startsWith("The user said no") || text.startsWith(LOCKED))) return;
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
