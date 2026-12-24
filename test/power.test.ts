import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { batteryInUse } from "../extensions/roxy/power.ts";

async function check(supplies: Record<string, Record<string, string>>) {
	const folder = mkdtempSync(join(tmpdir(), "roxy-power-"));
	try {
		for (const [name, values] of Object.entries(supplies)) {
			mkdirSync(join(folder, name));
			for (const [key, value] of Object.entries(values)) writeFileSync(join(folder, name, key), `${value}\n`);
		}
		return await batteryInUse(folder);
	} finally {
		rmSync(folder, { recursive: true });
	}
}
const battery = { type: "Battery", status: "Discharging", capacity: "63" };
const usbOut = { type: "USB", online: "0", scope: "Device" };

test("warns only while the laptop runs on its battery", async () => {
	assert.deepEqual(await check({ ADP0: { type: "Mains", online: "0" }, BAT0: battery, usb: usbOut }), { level: 63 });
	assert.equal(await check({ ADP0: { type: "Mains", online: "1" }, BAT0: { ...battery, status: "Full" }, usb: usbOut }), undefined);
	assert.equal(await check({ ADP0: { type: "Mains", online: "0" }, usb: { type: "USB", online: "1", scope: "System" }, BAT0: battery }), undefined, "charging over USB-C");
	assert.deepEqual(await check({ ADP0: { type: "Mains", online: "0" }, phone: { ...usbOut, online: "1" }, BAT0: battery }), { level: 63 }, "a phone is not a charger");
});

test("copes with other computers", async () => {
	assert.equal(await check({}), undefined);
	assert.equal(await check({ ADP0: { type: "Mains", online: "0" }, mouse: { ...battery, scope: "Device" } }), undefined, "a desktop with a wireless mouse");
	assert.deepEqual(await check({ BAT0: battery, BAT1: { ...battery, capacity: "20" } }), { level: 42 });
	assert.deepEqual(await check({ BAT0: { type: "Battery", status: "Discharging" } }), { level: undefined });
	assert.equal(await batteryInUse("/nonexistent"), undefined);
});
