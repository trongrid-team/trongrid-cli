import type { Command } from "commander";
import { type ApiClient, TrongridError } from "../../api/client.js";
import type { GlobalOptions } from "../../index.js";
import {
	formatTimestamp,
	type HumanPair,
	printResult,
	reportErrorAndExit,
} from "../../output/format.js";
import { addressErrorHint, resolveAddress } from "../../utils/resolve-address.js";
import { formatMajor } from "../../utils/tokens.js";

class MissingAccountError extends Error {}

export interface AccountViewData {
	address: string;
	balance: number | string;
	balance_unit: "sun";
	decimals: 6;
	balance_trx: string;
	is_contract: boolean;
	create_time: number;
}

export async function fetchAccountView(
	client: ApiClient,
	address: string,
): Promise<AccountViewData> {
	const raw = await client.post<{
		address?: string;
		balance?: number | string;
		create_time?: number;
		type?: string;
		Error?: string;
	}>("/wallet/getaccount", { address, visible: true }, (key, value, context) => {
		// Node 22+ exposes the original numeric token before rounding affects the balance.
		if (key === "balance" && typeof value === "number" && !Number.isSafeInteger(value)) {
			return context?.source ?? value;
		}
		return value;
	});

	if (raw.Error) throw new TrongridError("Account query failed.", 200, raw);
	if (Object.keys(raw).length === 0)
		throw new MissingAccountError(`No account data for ${address}.`);
	if (typeof raw.address !== "string" || !raw.address) throw new Error("Invalid account response.");

	const { balance: sun = 0 } = raw;
	if (typeof sun === "number" && (!Number.isSafeInteger(sun) || sun < 0)) {
		throw new Error("Invalid account balance.");
	}
	if (typeof sun !== "number" && (typeof sun !== "string" || !/^\d+$/.test(sun))) {
		throw new Error("Invalid account balance.");
	}
	const amount = BigInt(sun);
	const balance = amount > Number.MAX_SAFE_INTEGER ? amount.toString() : Number(amount);

	return {
		address: raw.address,
		balance,
		balance_unit: "sun",
		decimals: 6,
		balance_trx: formatMajor(String(balance), 6).replace(/\.0$/, ""),
		is_contract: raw.type === "Contract",
		create_time: raw.create_time ?? 0,
	};
}

/**
 * Build the human-mode display pairs for `account view`. Exported so that
 * `--fields` filtering tests can exercise the real key/label mapping used
 * by the command, without duplicating it in test fixtures.
 */
export function buildAccountViewPairs(data: AccountViewData): HumanPair[] {
	return [
		["address", "Address", data.address],
		["balance_trx", "Balance", `${data.balance_trx} TRX`],
		["is_contract", "Type", data.is_contract ? "Contract" : "EOA"],
		["create_time", "Created", data.create_time ? formatTimestamp(data.create_time) : "Unknown"],
	];
}

export function registerAccountCommands(parent: Command): Command {
	const account = parent
		.command("account")
		.description("Address queries")
		.helpGroup("Read commands:");

	account
		.command("view")
		.description("View account balance, type, and activation status (typical first step)")
		.helpGroup("Read commands:")
		.argument("[address]", "TRON address (defaults to config default_address)")
		.addHelpText(
			"after",
			`
Examples:
  $ trongrid account view TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW
  $ trongrid account view                   # uses default_address from config
  $ trongrid account view TR... --json      # machine-readable output (class S1 shape)
  $ trongrid account view TR... --fields balance_trx,is_contract
`,
		)
		.action(async (address: string | undefined) => {
			const { getClient, parseFields } = await import("../../index.js");
			const opts = parent.opts<GlobalOptions>();
			try {
				const resolved = resolveAddress(address);
				const client = getClient(opts);
				const data = await fetchAccountView(client, resolved);

				printResult(data, buildAccountViewPairs(data), {
					json: opts.json,
					fields: parseFields(opts),
				});
			} catch (err) {
				reportErrorAndExit(err, {
					json: opts.json,
					verbose: opts.verbose,
					hint:
						err instanceof MissingAccountError
							? "Check --network and verify that the account is activated on that network."
							: addressErrorHint(err),
				});
			}
		});

	return account;
}
