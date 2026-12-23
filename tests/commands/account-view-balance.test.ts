import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const address = "TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW";

// Replay raw HTTP bodies through the built CLI, including JSON parsing and exit codes.
function replay(body: string, json: boolean, status = 200) {
	const home = mkdtempSync(join(tmpdir(), "account-view-"));
	const mock = `globalThis.fetch = async () => new Response(${JSON.stringify(body)}, {status: ${status}})`;
	try {
		return spawnSync(
			"node",
			[
				"--import",
				`data:text/javascript,${encodeURIComponent(mock)}`,
				"dist/index.js",
				"account",
				"view",
				address,
				...(json ? ["--json"] : []),
			],
			{ encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TRONGRID_API_KEY: "mock" } },
		);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

describe("account view balance", () => {
	it("reports missing account data without inventing a balance", () => {
		for (const json of [true, false]) {
			const result = replay("{}", json);
			expect(result.status).toBe(1);
			expect(result.stdout).toBe("");
			const { error, hint } = json
				? JSON.parse(result.stderr)
				: { error: result.stderr, hint: result.stderr };
			expect(error).toMatch(/no account data/i);
			expect(hint).toMatch(/network/i);
			expect(hint).toMatch(/activat/i);
			expect(result.stderr).not.toMatch(/balance|TRX/i);
		}
	});

	for (const [field, balance, trx] of [
		["", 0, "0"],
		[',"balance":0', 0, "0"],
		[',"balance":34347084', 34347084, "34.347084"],
		[',"balance":9007199254740993', "9007199254740993", "9007199254.740993"],
	] as const) {
		it(`formats an existing account with ${field || "omitted balance"}`, () => {
			const body = `{"address":"${address}"${field}}`;
			const json = replay(body, true);
			expect(json.status).toBe(0);
			expect(JSON.parse(json.stdout)).toMatchObject({
				address,
				balance,
				balance_trx: trx,
				balance_unit: "sun",
				decimals: 6,
			});
			const human = replay(body, false);
			expect(human.status).toBe(0);
			expect(human.stdout).toContain(`${trx} TRX`);
		});
	}

	it("rejects error payloads and malformed data without reporting zero", () => {
		for (const body of [
			'{"Error":"query failed"}',
			'{"balance":0}',
			`{"address":"${address}","balance":null}`,
		]) {
			const result = replay(body, true);
			expect(result.status).toBe(1);
			expect(result.stdout).toBe("");
			expect(JSON.parse(result.stderr).error).toMatch(/failed|invalid/i);
		}
	});

	it("keeps HTTP failures distinct from missing data", () => {
		for (const json of [true, false]) {
			const result = replay("{}", json, 403);
			expect(result.status).toBe(3);
			expect(result.stdout).toBe("");
			expect(json ? JSON.parse(result.stderr).error : result.stderr).toContain("403");
			expect(result.stderr).not.toMatch(/no account data/i);
		}
	});
});
