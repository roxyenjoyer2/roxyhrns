import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { installAvatar } from "./avatar.ts";
import { installGate } from "./gate.ts";
import { installLook } from "./look.ts";
import { installLore } from "./lore.ts";
import { realPath } from "./paths.ts";
import { installPersona } from "./persona.ts";
import { installPlan } from "./plan.ts";
import { installPower } from "./power.ts";
import { installScreen } from "./screen.ts";
import { installTodo } from "./todo.ts";
import { installWeb } from "./web.ts";

const root = realPath(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));

export default function (pi: ExtensionAPI) {
	const gate = installGate(pi, root);
	installWeb(pi, gate);
	installScreen(pi, gate);
	const list = installTodo(pi);
	installPlan(pi, gate, list);
	installPersona(pi, join(root, "persona", "roxy.md"), gate.rules);
	installLook(pi);
	installPower(pi);
	// The launcher keeps pi's folder at <home>/agent. Personal things live beside it.
	const home = dirname(getAgentDir());
	installAvatar(pi, join(root, "avatar", "frames.json"), join(home, "avatar-off"), list);
	installLore(pi, [join(root, "lorebooks"), join(home, "lorebooks")], join(home, "active-lorebooks.json"));
}
