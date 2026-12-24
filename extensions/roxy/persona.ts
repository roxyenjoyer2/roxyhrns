/** Puts Roxy's character card and the working rules into the system prompt. */
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function installPersona(pi: ExtensionAPI, cardPath: string, rules: (cwd: string) => string) {
	const login = userInfo().username;
	const user = process.env.ROXY_USER || login.charAt(0).toUpperCase() + login.slice(1);
	let on = true;

	pi.on("before_agent_start", (event, ctx) => {
		const { sections } = event.systemPromptOptions;
		sections.permissions = rules(ctx.cwd);
		sections.today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
		// Read each time, so edits to the card apply to the next message.
		if (on) sections.persona = readFileSync(cardPath, "utf8").replaceAll("{{user}}", user).trim();
		else delete sections.persona;
	});

	pi.registerCommand("persona", {
		description: "Switch Roxy's personality on or off",
		handler: async (_args, ctx) => {
			on = !on;
			ctx.ui.notify(on ? "I'm back. Where were we?" : "Personality off. Plain assistant from the next message.", "info");
		},
	});
}
