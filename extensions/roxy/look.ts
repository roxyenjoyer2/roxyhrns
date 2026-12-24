/** Header, terminal title and the working indicator. */
import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

export function installLook(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setTitle(`roxy · ${basename(ctx.cwd) || "/"}`);
		ctx.ui.setHeader((_tui, theme) => ({
			render: (width) =>
				[
					"",
					` ${theme.fg("warning", "✦")} ${theme.bold(theme.fg("accent", "roxyhrns"))}`,
					` ${theme.fg("muted", "Roxy Migurdia, at your service. What are we studying today?")}`,
					` ${theme.fg("dim", "/ commands · ! run a command yourself · /lore · /permissions · /persona · /avatar · Esc interrupt")}`,
					"",
				].map((line) => truncateToWidth(line, width)),
			invalidate() {},
		}));
		const drops = ["·", "∘", "○", "◎", "○", "∘"];
		ctx.ui.setWorkingIndicator({ frames: drops.map((d) => ctx.ui.theme.fg("accent", d)), intervalMs: 160 });
	});
}
