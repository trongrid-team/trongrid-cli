import type { Command } from "commander";
import type { ApiClient } from "../../api/client.js";
import { fetchTransferMetadata } from "../../api/token-info.js";
import type { GlobalOptions } from "../../index.js";
import { printListResult, reportErrorAndExit, UsageError } from "../../output/format.js";
import { renderTransferList, type TransferRow } from "../../output/transfers.js";
import { hexToBase58 } from "../../utils/address.js";
import { applySort, type SortConfig } from "../../utils/sort.js";
import { parseTimeRange } from "../../utils/time-range.js";
import { detectTokenIdentifier, type TokenTypeOverride } from "../../utils/token-identifier.js";
import { formatMajor } from "../../utils/tokens.js";

interface RawTransferEvent {
	block_number?: number;
	block_timestamp?: number;
	contract_address?: string;
	event_name?: string;
	event?: string;
	result?: Record<string, unknown>;
	transaction_id?: string;
}

interface ContractEventsResponse {
	data?: RawTransferEvent[];
}

// TronGrid filters by name, so overloaded Transfer events can share a page.
// The signature may contain parameter names and indexed annotations.
function matchesTransfer(event: RawTransferEvent): boolean {
	if (event.event_name && event.event_name !== "Transfer") return false;
	if (Object.keys(event.result ?? {}).some((key) => /^\d+$/.test(key) && Number(key) > 2))
		return false;
	if (!event.event) return true;
	const signature = /^Transfer\s*\((.*)\)$/.exec(event.event.trim());
	if (!signature) return false;
	const args = signature[1].split(",").map((arg) => arg.trim().split(/\s+/));
	return (
		args.length === 3 &&
		args[0][0] === "address" &&
		args[1][0] === "address" &&
		(args[2][0] === "uint256" || args[2][0] === "uint") &&
		!args[2].includes("indexed")
	);
}

function transferAddress(input: unknown): string | undefined {
	// hexToBase58 checks length and prefix but accepts non-hex digits.
	if (typeof input !== "string" || !/^(?:0x)?(?:41)?[0-9a-f]{40}$/i.test(input)) return;
	return hexToBase58(input);
}

function transferValue(input: unknown): string | undefined {
	if (typeof input === "number" && Number.isSafeInteger(input) && input >= 0) {
		return String(input);
	}
	if (typeof input === "string" && /^\d+$/.test(input)) return input;
}

export async function fetchTokenTransfers(
	client: ApiClient,
	contractAddress: string,
	opts: {
		limit: number;
		minBlockTimestamp?: number;
		maxBlockTimestamp?: number;
		onlyConfirmed?: boolean;
	},
): Promise<TransferRow[]> {
	const params = new URLSearchParams();
	params.set("event_name", "Transfer");
	params.set("order_by", "block_timestamp,desc");
	params.set("limit", String(opts.limit));
	if (opts.minBlockTimestamp !== undefined) {
		params.set("min_block_timestamp", String(opts.minBlockTimestamp));
	}
	if (opts.maxBlockTimestamp !== undefined) {
		params.set("max_block_timestamp", String(opts.maxBlockTimestamp));
	}
	if (opts.onlyConfirmed) {
		params.set("only_confirmed", "true");
	}

	const path = `/v1/contracts/${contractAddress}/events?${params.toString()}`;
	const raw = await client.get<ContractEventsResponse>(path);

	if (!Array.isArray(raw.data)) throw new Error("Incomplete transfer results: missing event data.");
	if (raw.data.length === 0) return [];
	const { type, decimals, symbol } = await fetchTransferMetadata(client, contractAddress);
	const standard = type?.toLowerCase().replace("-", "");
	if (standard === "trc721" || standard === "trc1155") {
		throw new UsageError(`${standard.toUpperCase()} is not supported by token transfers.`);
	}
	if (decimals === undefined) {
		const ids = raw.data.map((event, i) => event?.transaction_id || `event #${i + 1}`);
		throw new Error(
			`Incomplete transfer results: token decimals unavailable. Affected transactions: ${ids.join(", ")}.`,
		);
	}

	const rows: TransferRow[] = [];
	const failures: string[] = [];
	for (const [index, event] of raw.data.entries()) {
		// Transfer parameter names vary by contract. ABI positions are stable.
		const result = event && matchesTransfer(event) ? event.result : undefined;
		const from = transferAddress(result?.from ?? result?.src ?? result?.[0]);
		const to = transferAddress(result?.to ?? result?.dst ?? result?.[1]);
		// A TRC-721 Transfer uses position 2 for a token ID. Require token
		// metadata for positional amounts and refuse explicit NFT identifiers.
		const hasTokenId = result && Object.keys(result).some((key) => /^_?token_?id$/i.test(key));
		const value = hasTokenId
			? undefined
			: transferValue(
					result?.value ?? result?.wad ?? (standard === "trc20" ? result?.[2] : undefined),
				);
		if (!from || !to || value === undefined || !event?.transaction_id) {
			failures.push(event?.transaction_id || `event #${index + 1} (missing transaction ID)`);
			continue;
		}

		rows.push({
			tx_id: event.transaction_id,
			block_number: event.block_number ?? 0,
			block_timestamp: event.block_timestamp ?? 0,
			from,
			to,
			value,
			value_unit: "raw",
			decimals,
			value_major: formatMajor(value, decimals),
			token_address: contractAddress,
			token_symbol: symbol,
		});
	}

	if (failures.length) {
		throw new Error(
			`Incomplete transfer results: could not decode ${failures.length} of ${raw.data.length} events. Affected transactions: ${failures.join(", ")}.`,
		);
	}
	return rows;
}

const TOKEN_TRANSFERS_SORT_CONFIG: SortConfig<TransferRow> = {
	defaultField: "block_timestamp",
	fieldDirections: {
		block_timestamp: "desc",
		block_number: "desc",
		value: "desc",
	},
	fieldTypes: {
		block_timestamp: "number",
		block_number: "number",
		value: "bigint",
	},
	tieBreakField: "block_timestamp",
};

export function sortTokenTransfers(
	items: TransferRow[],
	opts: { sortBy?: string; reverse?: boolean },
): TransferRow[] {
	return applySort(items, TOKEN_TRANSFERS_SORT_CONFIG, opts);
}

export function registerTokenTransfersCommand(token: Command, parent: Command): void {
	token
		.command("transfers")
		.description("List TRC-20 Transfer events for a token contract")
		.helpGroup("Read commands:")
		.argument("<id|address|symbol>", "TRC-20 Base58 contract address or verified symbol")
		.option("--type <type>", "force token standard (trc10|trc20|trc721|trc1155)")
		.option("--confirmed", "only return confirmed transactions")
		.addHelpText(
			"after",
			`
Examples:
  $ trongrid token transfers USDT
  $ trongrid token transfers TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t
  $ trongrid token transfers USDT --limit 50
  $ trongrid token transfers USDT --after 2026-04-01
  $ trongrid token transfers USDT --before 2026-04-15 --after 2026-04-01
  $ trongrid token transfers USDT --confirmed
  $ trongrid token transfers USDT --json

Sort:
  default — block_timestamp desc (newest first)
  fields  — block_timestamp, block_number, value (all default desc)
`,
		)
		.action(async (input: string, localOpts: { type?: TokenTypeOverride; confirmed?: boolean }) => {
			const { getClient, parseFields } = await import("../../index.js");
			const opts = parent.opts<GlobalOptions>();
			try {
				const id = detectTokenIdentifier(input, localOpts.type);

				if (id.type === "trx") {
					throw new UsageError(
						'Network-wide TRX transfer history is not available on TronGrid. For per-account TRX transfers, use "trongrid account txs". Support depends on a future product decision.',
					);
				}
				if (id.type === "trc10" || id.type === "trc721" || id.type === "trc1155") {
					throw new UsageError(
						`${id.type.toUpperCase()} is not yet supported for this command. Support is planned for a future release.`,
					);
				}

				const client = getClient(opts);
				const range = parseTimeRange(opts.before, opts.after);
				const limit = Number.parseInt(opts.limit, 10);
				const rows = await fetchTokenTransfers(client, id.address, {
					limit,
					minBlockTimestamp: range.minTimestamp,
					maxBlockTimestamp: range.maxTimestamp,
					// Honor both placements: `trongrid --confirmed token transfers ...`
					// (global) and `trongrid token transfers ... --confirmed` (local),
					// matching `contract events`'s behavior.
					onlyConfirmed: localOpts.confirmed ?? opts.confirmed,
				});

				const sorted = sortTokenTransfers(rows, {
					sortBy: opts.sortBy,
					reverse: opts.reverse,
				});

				printListResult(sorted, renderTransferList, {
					json: opts.json,
					fields: parseFields(opts),
					truncation: {
						limit,
						narrowingFlags: ["--before", "--after", "--confirmed"],
					},
				});
			} catch (err) {
				reportErrorAndExit(err, {
					json: opts.json,
					verbose: opts.verbose,
				});
			}
		});
}
