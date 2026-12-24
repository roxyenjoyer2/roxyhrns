/** Roxy's todo list for longer work. It is shown beside her. */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { visible } from "./gate.ts";
import { cleanTodos, countDone, isFinished, restoreAfterSummary, TODO_ENTRY, type Todo, todoLines, todosFrom } from "./todolist.ts";

export interface TodoList {
	set(todos: Todo[]): void;
	/** The list as coloured lines, at most `rows` of them. */
	draw(theme: Theme, width: number, rows: number): string[];
}

export function installTodo(pi: ExtensionAPI): TodoList {
	let todos: Todo[] = [];

	const restore = (_event: unknown, ctx: ExtensionContext) => {
		todos = todosFrom(ctx.sessionManager.getBranch());
		if (isFinished(todos)) todos = [];
	};
	pi.on("session_start", (event, ctx) => {
		restore(event, ctx);
		pi.setActiveTools([...new Set([...pi.getActiveTools(), "todo"])]);
	});
	pi.on("session_tree", restore);
	// A finished list stays in view until the user moves on.
	pi.on("before_agent_start", (event) => {
		if (event.messageType === "user" && isFinished(todos)) todos = [];
	});
	pi.on("context", (event) => {
		const messages = restoreAfterSummary(event.messages, todos);
		if (messages) return { messages };
	});

	// Small models tick everything off at the very end, which tells the user nothing. So remind them after each change.
	pi.on("tool_result", (event) => {
		if (event.isError || (event.toolName !== "edit" && event.toolName !== "write")) return;
		const current = todos.find((item) => item.status !== "done");
		if (!current) return;
		const text = `[Todo list: you are on "${current.text}". If that is finished now, mark it with todo before you go on.]`;
		return { content: [...event.content, { type: "text" as const, text }] };
	});

	pi.registerTool({
		name: "todo",
		label: "Todo list",
		description: "Keep a todo list for longer work. The user sees it. Every call replaces the whole list, so always send all items, including finished ones.",
		promptSnippet: "Keep a visible todo list for longer work",
		promptGuidelines: [
			"Use todo for work with three or more steps, not for small tasks or conversation. Keep exactly one item doing, and mark it done as soon as it really is, before you start the next one.",
		],
		parameters: Type.Object({
			todos: Type.Array(
				Type.Object({
					text: Type.String({ description: "A few words" }),
					status: StringEnum(["todo", "doing", "done"]),
				}),
			),
		}),
		async execute(_id, params) {
			todos = cleanTodos(params.todos);
			const next = todos.find((item) => item.status !== "done");
			const text = next ? `Saved. ${countDone(todos)} of ${todos.length} done. Now: ${next.text}` : "Saved. Everything on the list is done.";
			return { content: [{ type: "text", text }], details: { todos } };
		},
		renderCall(args, theme) {
			const items = cleanTodos(args?.todos);
			const doing = items.find((item) => item.status === "doing");
			const progress = items.length ? `${countDone(items)}/${items.length}` : "";
			return new Text(`${theme.fg("toolTitle", theme.bold("todo"))} ${theme.fg("muted", [progress, doing && visible(doing.text)].filter(Boolean).join(" · "))}`, 0, 0);
		},
		// The list itself is beside Roxy already.
		renderResult: (result, _options, theme, context) => new Text(context.isError ? theme.fg("error", result.content.map((c) => (c.type === "text" ? c.text : "")).join("")) : "", 0, 0),
	});

	pi.registerCommand("todos", {
		description: "Show Roxy's whole todo list, or clear it",
		handler: async (_args, ctx) => {
			if (!todos.length) return ctx.ui.notify("My list is empty. I start one for longer work, or from a plan (/plan).", "info");
			const marks = { todo: "○", doing: "▸", done: "✓" };
			const title = [`Todo list: ${countDone(todos)} of ${todos.length} done`, "", ...todos.map((item) => `  ${marks[item.status]} ${visible(item.text)}`)].join("\n");
			if ((await ctx.ui.select(title, ["Keep it", "Clear it"])) !== "Clear it") return;
			todos = [];
			pi.appendEntry(TODO_ENTRY, { todos });
		},
	});

	return {
		set: (items) => {
			todos = items;
		},
		draw: (theme, width, rows) =>
			todoLines(todos, rows).map(({ status, text }) => {
				const shown = visible(text);
				const line = {
					todo: () => `${theme.fg("dim", "○")} ${theme.fg("muted", shown)}`,
					doing: () => `${theme.fg("accent", "▸")} ${theme.fg("text", shown)}`,
					done: () => `${theme.fg("success", "✓")} ${theme.fg("dim", shown)}`,
					more: () => theme.fg("dim", `… ${shown}`),
				}[status]();
				return truncateToWidth(line, width);
			}),
	};
}
