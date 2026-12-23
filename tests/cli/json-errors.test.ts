import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "trongrid-json-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

// Run the built entry point with no credentials or external requests.
function run(args: string[], status = 200, body: unknown = {}, input = "\n") {
	const response = JSON.stringify(body);
	const mock = `globalThis.fetch = async () => Response.json(${response}, { status: ${status} });`;
	return spawnSync(
		"node",
		["--import", `data:text/javascript,${encodeURIComponent(mock)}`, "dist/index.js", ...args],
		{
			encoding: "utf8",
			input,
			env: { PATH: process.env.PATH, HOME: home, NO_COLOR: "1" },
		},
	);
}

function failure(result: ReturnType<typeof run>, code: number) {
	expect(result.status).toBe(code);
	expect(result.stdout).toBe("");
	const parsed = JSON.parse(result.stderr);
	expect(parsed.error).toBeString();
	expect(parsed.error.length).toBeGreaterThan(0);
	return parsed;
}

describe("JSON CLI output", () => {
	for (const args of [
		"account view --unknown --json",
		"--json account view --unknown",
		"account unknown -j",
		"account --json",
		"tx view --json",
		"--json account view --fields",
		"account view abc --json",
		"--json account view",
	]) {
		it(`returns a single usage error for ${args}`, () => {
			failure(run(args.split(" ")), 2);
		});
	}

	it("preserves the address hint without a login banner", () => {
		expect(failure(run(["--json", "account", "view", "abc"]), 2).hint).toContain("tronscan.org");
	});

	it("keeps successful results and empty lists on stdout", () => {
		const block = run(["block", "latest", "--json", "--fields", "number"], 200, {
			block_header: { raw_data: { number: 123, timestamp: 1700000000000 } },
		});
		const empty = run(["--json", "account", "txs", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"], 200, {
			data: [],
		});
		for (const result of [block, empty]) {
			expect(result.status).toBe(0);
			expect(result.stderr).toBe("");
		}
		expect(JSON.parse(block.stdout)).toEqual({ number: 123 });
		expect(JSON.parse(empty.stdout)).toEqual([]);
	});

	for (const [status, code] of [
		[401, 3],
		[403, 3],
		[429, 1],
	]) {
		it(`preserves exit code ${code} and a hint for HTTP ${status}`, () => {
			const args = ["block", "latest", "--json"];
			const body = { detail: "test response" };
			const error = failure(run(args, status, body), code);
			expect(error.error).toContain(String(status));
			expect(error.hint).toContain("auth login");
			expect(error.upstream).toBeUndefined();
			expect(failure(run([...args, "--verbose"], status, body), code).upstream).toEqual(body);
		});
	}

	it("flushes large verbose errors before exiting", () => {
		const detail = "x".repeat(100000);
		const result = run(["block", "latest", "--json", "--verbose"], 429, { detail });
		expect(failure(result, 1).upstream.detail.length).toBe(detail.length);
	});

	it("formats errors from configuration and authentication actions", () => {
		failure(run(["config", "set", "unknown", "value", "--json"]), 1);
		failure(run(["auth", "login", "--json"]), 1);
		failure(run(["auth", "login", "--json"], 200, {}, ""), 1);
	});

	it("keeps human errors readable and treats -- as the end of options", () => {
		const invalid = run(["account", "view", "--", "--json"]);
		expect(invalid.status).toBe(2);
		expect(invalid.stderr).toContain("Tip:");
		expect(invalid.stderr).toContain("Hint:");
		expect(run(["account", "view", "--unknown"]).stderr).toContain("error: unknown option");
	});
});
