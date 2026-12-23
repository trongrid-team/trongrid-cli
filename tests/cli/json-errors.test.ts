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

	for (const args of [
		"account view --network --json",
		"block latest --network --json",
		"block latest -n -j",
		"block latest -jv --network --fields number",
		"block latest --network -vj",
		"block latest -vjn --fields number",
		"block latest --network --help --json",
		"block latest --network -fnumber --json",
		"account view -jz --fields",
		"block latest --network --typo --json",
		"block latest --fields --typo -j",
		"token transfers USDT --network --type trc20 --json",
		"contract events abc --event --json",
		"block latest --fields --json",
		"block latest -f -j",
		"block latest --api-key --json",
		"block latest --limit -j",
		"block latest --sort-by --json",
		"block latest --before --json",
		"block latest --after -j",
		"-j block latest --network",
		"--json block latest --fields",
		"--json block latest --network --fields number",
	]) {
		it(`rejects missing option values for ${args}`, () => {
			const error = failure(run(args.split(" ")), 2);
			expect(error.error).toContain("argument missing");
		});
	}

	it("never falls back to the mainnet for an invalid network", () => {
		for (const flag of ["--network=--typo", "--network=invalid", "-ninvalid"]) {
			const result = run(["block", "latest", flag, "-j"]);
			expect(failure(result, 2).error).toContain("network");
		}
	});

	it("does not expose credentials when a preceding option lacks a value", () => {
		for (const flag of ["-jn", "-vjf", "-jl"]) {
			const result = run(["account", "view", flag, "--api-key", "private-fixture"]);
			expect(result.stderr).not.toContain("private-fixture");
			expect(failure(result, 2).error).toContain("argument missing");
		}
		const args = ["account", "view", "--network", "--api-key", "private-fixture"];
		const result = run([...args, "--json"]);
		failure(result, 2);
		expect(result.stderr).not.toContain("private-fixture");
		const human = run(args);
		expect(human.status).toBe(2);
		expect(human.stderr).not.toContain("private-fixture");
	});

	it("preserves explicit values, positionals and normal global options", () => {
		const block = { block_header: { raw_data: { number: 123, timestamp: 1700000000000 } } };
		for (const value of ["--json", "-j"]) {
			const literal = run(["account", "view", "--", "--network", value]);
			expect(literal.status).toBe(2);
			expect(literal.stderr).toContain("error: too many arguments");
			const boundary = run(["account", "view", "--network", "--", value]);
			expect(boundary.status).toBe(2);
			expect(boundary.stderr).toStartWith("error: option");
			const explicit = run(["block", "latest", `--fields=${value}`], 200, block);
			expect(explicit.status).toBe(0);
			expect(explicit.stderr).toContain("Tip:");
		}
		const valid = run(["block", "latest", "-n", "nile", "-f", "number", "-j"], 200, block);
		const compact = run(["block", "latest", "-vjnmainnet", "-fnumber"], 200, block);
		for (const key of ["-random123", "-foo123", "-nkey", "-longkey", "-jftest"]) {
			const dashed = run(["block", "latest", "--api-key", key, "-jfnumber"], 200, block);
			expect(dashed.status).toBe(0);
			expect(dashed.stdout).toBe(valid.stdout);
		}
		expect(compact.stdout).toBe(valid.stdout);
		expect(compact.stderr).toBe("");
		expect(valid.status).toBe(0);
		expect(JSON.parse(valid.stdout)).toEqual({ number: 123 });
		expect(valid.stderr).toBe("");
	});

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

	it("exits after flushing an error even if a concurrent request stalls", () => {
		const mock = `globalThis.fetch = async url => {
			if (url.endsWith("/gettransactionbyid")) return Response.json({}, { status: 429 });
			return new Promise(resolve => setTimeout(resolve, 30000));
		};`;
		const result = spawnSync(
			"node",
			[
				"--import",
				`data:text/javascript,${encodeURIComponent(mock)}`,
				"dist/index.js",
				"tx",
				"view",
				"a".repeat(64),
				"--json",
			],
			{ encoding: "utf8", timeout: 3000, env: { PATH: process.env.PATH, HOME: home } },
		);
		expect(failure(result, 1).error).toContain("429");
	});

	it("keeps account diagnostics behind --verbose on HTTP 200 errors", () => {
		const args = ["account", "view", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", "-j"];
		const body = { Error: "test diagnostic" };
		const response = run(args, 200, body);
		failure(response, 1);
		expect(response.stderr).not.toContain(body.Error);
		expect(failure(run([...args, "-v"], 200, body), 1).upstream).toEqual(body);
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
