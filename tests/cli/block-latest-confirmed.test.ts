import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Exercise the built CLI, including Commander's global option handling.
const mockFetch = `
globalThis.fetch = async (url, init) => {
	const path = new URL(url).pathname;
	console.error(init.method, path);
	const confirmed = path === "/walletsolidity/getnowblock";
	if (confirmed && process.env.FAIL_CONFIRMED) {
		return new Response(null, { status: 503, statusText: "Service Unavailable" });
	}
	return Response.json({
		blockID: confirmed ? "solid-id" : "head-id",
		block_header: {
			raw_data: {
				number: confirmed ? 501 : 534,
				timestamp: 1711929600000,
				witness_address: "41abc123",
			},
		},
	});
};
`;

function run(args: string[], failConfirmed = false) {
	const home = mkdtempSync(join(tmpdir(), "block-latest-"));
	try {
		return spawnSync(
			"node",
			[
				"--import",
				`data:text/javascript,${encodeURIComponent(mockFetch)}`,
				"dist/index.js",
				...args,
			],
			{
				encoding: "utf8",
				env: {
					PATH: process.env.PATH,
					HOME: home,
					TRONGRID_API_KEY: "test",
					FAIL_CONFIRMED: failConfirmed ? "1" : "",
				},
			},
		);
	} finally {
		rmdirSync(home);
	}
}

describe("block latest", () => {
	it("reads the chain head by default", () => {
		const result = run(["block", "latest", "--json"]);
		expect(result.status).toBe(0);
		expect(result.stderr.trim()).toBe("POST /wallet/getnowblock");
		expect(JSON.parse(result.stdout)).toMatchObject({ number: 534, block_id: "head-id" });
	});

	it("reads the solid block with global flags before the command", () => {
		const result = run(["--confirmed", "--json", "block", "latest"]);
		expect(result.status).toBe(0);
		expect(result.stderr.trim()).toBe("POST /walletsolidity/getnowblock");
		expect(JSON.parse(result.stdout)).toMatchObject({ number: 501, block_id: "solid-id" });
	});

	it("shows the solid block with --confirmed after the command", () => {
		const result = run(["block", "latest", "--confirmed"]);
		expect(result.status).toBe(0);
		expect(result.stderr.trim()).toBe("POST /walletsolidity/getnowblock");
		expect(result.stdout).toContain("501");
		expect(result.stdout).toContain("solid-id");
	});

	it("fails without requesting the head when the solid block is unavailable", () => {
		const result = run(["block", "latest", "--confirmed", "--json"], true);
		expect(result.status).toBe(1);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain("POST /walletsolidity/getnowblock");
		expect(result.stderr).not.toContain("/wallet/getnowblock");
		expect(result.stderr).toContain("503");
	});
});
