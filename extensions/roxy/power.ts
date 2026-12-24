/** Warns while the laptop runs on battery, because the local model needs a lot of power. */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const SUPPLIES = "/sys/class/power_supply";
const CHECK_EVERY_MS = 10_000;

/** The battery level while no charger is connected, otherwise undefined. Also undefined without a battery. */
export async function batteryInUse(folder = SUPPLIES): Promise<{ level?: number } | undefined> {
	const read = (supply: string, value: string) => readFile(join(folder, supply, value), "utf8").then((text) => text.trim(), () => "");
	const supplies = await Promise.all(
		(await readdir(folder).catch(() => [])).map(async (name) => {
			const [type, online, scope, status, capacity] = await Promise.all(["type", "online", "scope", "status", "capacity"].map((value) => read(name, value)));
			return { type, online, scope, status, capacity };
		}),
	);
	// "Device" is a mouse or headset with its own battery, or a phone charging from the laptop.
	const own = supplies.filter((s) => s.scope !== "Device");
	const batteries = own.filter((s) => s.type === "Battery");
	const chargers = own.filter((s) => s.type !== "Battery" && s.online !== "");
	const onBattery = chargers.length ? chargers.every((s) => s.online === "0") : batteries.some((s) => s.status === "Discharging");
	if (!batteries.length || !onBattery) return;
	const levels = batteries.filter((s) => s.capacity !== "").map((s) => Number(s.capacity));
	return { level: levels.length ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : undefined };
}

export function installPower(pi: ExtensionAPI) {
	let timer: NodeJS.Timeout | undefined;
	let warned = false;
	let shown: string | undefined;

	async function check(ctx: ExtensionContext, mine: () => boolean) {
		const battery = await batteryInUse();
		if (!mine()) return;
		const level = battery?.level === undefined ? "" : ` ${battery.level}%`;
		const status = battery && `⚠ On battery${level}, not plugged in`;
		if (status !== shown) ctx.ui.setStatus("power", status && ctx.ui.theme.fg("warning", status));
		shown = status;
		if (battery && !warned)
			ctx.ui.notify(`The laptop isn't plugged in${level && ` (battery at${level})`}. My model needs a lot of power, so please connect the charger soon.`, "warning");
		warned = battery !== undefined;
	}

	const stop = () => {
		clearInterval(timer);
		timer = undefined;
	};
	pi.on("session_shutdown", stop);
	pi.on("session_start", (_event, ctx) => {
		stop();
		shown = undefined;
		if (ctx.mode !== "tui") return;
		const current = setInterval(() => void check(ctx, () => timer === current), CHECK_EVERY_MS);
		current.unref();
		timer = current;
		void check(ctx, () => timer === current);
	});
}
