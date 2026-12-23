import { expect, it } from "bun:test";
import type { ApiClient } from "../../src/api/client.js";
import { fetchTokenTransfers } from "../../src/commands/token/transfers.js";
import { hexToBase58 } from "../../src/utils/address.js";

const contract = "TCFLL5dx5ZJdKnWuesXxi1VPwjLVmWZZy9";
const src = `0x${"11".repeat(20)}`;
const dst = `0x${"22".repeat(20)}`;
const wad = ((1n << 256n) - 1n).toString();

function replay(...results: unknown[]) {
	const events = results.map((result, i) => ({ transaction_id: `tx-${i}`, result }));
	const client: ApiClient = {
		async get<T>(path: string) {
			const data = path.includes("/events")
				? events
				: [{ contract_address: contract, symbol: "JST", decimals: 18, type: "trc20" }];
			return { data } as T;
		},
		async post() {
			throw new Error("Unexpected POST");
		},
	};
	return fetchTokenTransfers(client, contract, { limit: 12, onlyConfirmed: true });
}

it("decodes named and positional Transfer arguments without losing precision", async () => {
	const indexed = { 0: src, 1: dst, 2: wad };
	const rows = await replay(
		{ ...indexed, src, dst, wad },
		{ src, dst, wad },
		{ from: src, to: dst, value: wad },
		indexed,
	);
	expect(rows).toHaveLength(4);
	for (const [i, row] of rows.entries()) {
		expect(row).toMatchObject({
			tx_id: `tx-${i}`,
			from: hexToBase58(src),
			to: hexToBase58(dst),
			value: wad,
			value_unit: "raw",
			value_major: `${wad.slice(0, -18)}.${wad.slice(-18)}`,
			decimals: 18,
			token_symbol: "JST",
			token_address: contract,
		});
	}
});

it("distinguishes zero from a missing amount", async () => {
	const rows = await replay({ src, dst, wad: 0 }, { from: src, to: dst, value: "0" });
	expect(rows.map((row) => row.value)).toEqual(["0", "0"]);
	await expect(replay({ from: src, to: dst })).rejects.toThrow(/incomplete.*tx-0/i);
});

it("reports all undecodable transactions in a mixed page", async () => {
	await expect(
		replay({ src, dst, wad }, { src, wad }, { src, dst: "z".repeat(40), wad }, undefined),
	).rejects.toThrow(/incomplete.*tx-1.*tx-2.*tx-3/i);
});

it("rejects invalid or imprecise amounts", async () => {
	for (const value of ["", "-1", "1.5", Number.MAX_SAFE_INTEGER + 1]) {
		await expect(replay({ from: src, to: dst, value })).rejects.toThrow(/incomplete.*tx-0/i);
	}
});
