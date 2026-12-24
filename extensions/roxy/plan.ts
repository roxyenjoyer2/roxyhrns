/**
 * Plan mode: Roxy looks around and thinks, but changes nothing until the user approves her plan.
 * The gate enforces this. The messages here only tell the model about it.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type Gate, NO, NO_BECAUSE, visible, YES } from "./gate.ts";
import type { TodoList } from "./todo.ts";
import type { Todo } from "./todolist.ts";

const TOOL = "present_plan";
const ENTRY = "plan-mode";
const ON = `[Plan mode is on]
Nothing may be changed yet: edits, writes and commands that aren't read-only are refused. First look at everything the plan depends on, by reading, searching and running read-only commands. If something important is unclear, ask.
When the plan is ready, call ${TOOL}. Don't write the plan in your reply and don't ask there whether to start: the tool shows it and asks. If this message needs no plan, just answer it.`;
const OFF = "[Plan mode is off]\nYou may make changes again.";

/** Whether plan mode was on at this point of the session, and which state the model last heard about. */
export function planStateFrom(entries: Iterable<unknown>): { on: boolean; told: boolean } {
	const state = { on: false, told: false };
	for (const entry of entries as Iterable<Record<string, any>>) {
		if (entry.type === "custom" && entry.customType === ENTRY) state.on = entry.data?.on === true;
		if (entry.type === "custom_message" && entry.customType === ENTRY) state.told = entry.details?.on === true;
		if (entry.type === "message" && entry.message?.toolName === TOOL && entry.message.details?.approved) state.on = state.told = false;
	}
	return state;
}

export function installPlan(pi: ExtensionAPI, gate: Gate, list: TodoList) {
	let on = false;
	let told = false;
	const approved = new Set<string>();

	function apply(ctx: ExtensionContext) {
		gate.lockChanges(on);
		ctx.ui.setStatus("plan", on ? ctx.ui.theme.fg("accent", "◇ Plan mode: only looking, /plan to leave") : undefined);
	}
	function restore(_event: unknown, ctx: ExtensionContext) {
		approved.clear();
		({ on, told } = planStateFrom(ctx.sessionManager.getBranch()));
		apply(ctx);
	}
	function toggle(ctx: ExtensionContext) {
		on = !on;
		pi.appendEntry(ENTRY, { on });
		apply(ctx);
		ctx.ui.notify(on ? "Plan mode on. I'll only look and think until you approve a plan." : "Plan mode off.", "info");
	}

	pi.on("session_start", (event, ctx) => {
		restore(event, ctx);
		pi.setActiveTools([...new Set([...pi.getActiveTools(), TOOL])]);
	});
	pi.on("session_tree", restore);
	// Sent as messages, because changing the system prompt or the tools would make a local model read everything again.
	pi.on("before_agent_start", (event) => {
		if (event.messageType !== "user" || (!on && !told)) return;
		told = on;
		return { message: { customType: ENTRY, content: on ? ON : OFF, display: false, details: { on } } };
	});

	pi.registerCommand("plan", {
		description: "Plan first: look and think, but change nothing until you approve. /plan <task> starts right away",
		handler: async (args, ctx) => {
			const task = args.trim();
			if (!task || !on) toggle(ctx);
			if (task) pi.sendUserMessage(task, ctx.isIdle() ? undefined : { deliverAs: "followUp" });
		},
	});
	pi.registerShortcut("ctrl+alt+p", { description: "Switch plan mode on or off", handler: toggle });

	gate.addRule(TOOL, async (id, input, ctx) => {
		if (!on) return;
		const allowEdits = gate.editsChoice(ctx.cwd);
		const choice = await gate.ask(
			ctx,
			"May I start with this plan?",
			visible(String(input.title)),
			["I'll still ask before I run commands or change files, unless you've allowed it."],
			[YES, ...(allowEdits ? [allowEdits] : []), NO, NO_BECAUSE],
		);
		if (typeof choice !== "string") return choice;
		if (choice === allowEdits) gate.allowEdits(ctx.cwd);
		approved.add(id);
	});

	pi.registerTool({
		name: TOOL,
		label: "Plan",
		description: "Show the user your finished plan and ask whether to start. Only for plan mode.",
		parameters: Type.Object({
			title: Type.String({ description: "What the plan achieves, in one line" }),
			approach: Type.String({ description: "How and why, including the files to change, how to check the result, and any risks. Short Markdown" }),
			steps: Type.Array(Type.String(), { minItems: 1, description: "The steps in order, a few words each. They become the todo list" }),
		}),
		async execute(id, { steps }, _signal, _onUpdate, ctx) {
			if (!approved.delete(id)) return { content: [{ type: "text", text: "Plan mode is off, so there is nothing to approve. Go on with the work." }], details: undefined };
			on = told = false;
			apply(ctx);
			const todos: Todo[] = steps.map((text, i) => ({ text, status: i ? "todo" : "doing" }));
			list.set(todos);
			const text = "The user approved the plan. Plan mode is off, so start now. The steps are your todo list, with the first one marked doing. Update it with todo after each step.";
			return { content: [{ type: "text", text }], details: { approved: true, todos } };
		},
		renderCall(args, theme) {
			const steps = Array.isArray(args?.steps) ? args.steps : [];
			const lines = [
				`${theme.fg("toolTitle", theme.bold("Plan"))} ${theme.fg("accent", visible(String(args?.title ?? "")))}`,
				...(args?.approach ? ["", visible(String(args.approach)).trim()] : []),
				...(steps.length ? ["", ...steps.map((step, i) => `${theme.fg("accent", `${i + 1}.`)} ${visible(String(step))}`)] : []),
			];
			return new Text(lines.join("\n"), 0, 0);
		},
		renderResult(result, _options, theme, context) {
			const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("");
			return new Text(context.isError ? theme.fg("warning", text) : theme.fg("success", "Approved."), 0, 0);
		},
	});
}
