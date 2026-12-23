import { muted } from "./colors.js";
import {
	addThousandsSep,
	alignNumber,
	computeColumnWidths,
	renderColumns,
	truncateAddress,
} from "./columns.js";
import { formatExtremeIfNeeded, formatListTimestamp } from "./format.js";

/**
 * Transfer row type for `account transfers`, `token transfers`,
 * `contract transfers`.
 *
 * Column layout per docs/designs/transfer-list-display.md:
 *   TX | Time (UTC) | From → To | Amount (number + token unit)
 */
export interface TransferRow {
	tx_id: string;
	block_number: number;
	block_timestamp: number;
	from: string;
	to: string;
	value: string;
	value_unit: "raw";
	decimals: number;
	value_major: string;
	token_address: string;
	token_symbol?: string;
	/** Computed from subject address during fetch; omitted for token-scoped queries. */
	direction?: "in" | "out";
}

/**
 * Unified human-mode renderer for transfer lists.
 *
 * When `subjectAddress` is provided (e.g. `account transfers <addr>`),
 * occurrences of that address in From/To are rendered with `muted()` color
 * so the counterparty stands out. When omitted (e.g. `token transfers`),
 * all addresses render equally.
 *
 * Amount column embeds the token symbol as the unit suffix:
 *   `1,000.53 USDT`  (symbol known)
 *   `1,000.53 TEkxiT...66rdz8`  (symbol unknown, truncated address)
 */
export function renderTransferList(rows: TransferRow[], subjectAddress?: string): void {
	if (rows.length === 0) {
		console.log(muted("No transfers found."));
		return;
	}
	const noun = rows.length === 1 ? "transfer" : "transfers";
	console.log(muted(`Found ${rows.length} ${noun}:\n`));

	const header = ["TX", "Time (UTC)", "From", "", "To", "Amount"];
	const amountIdx = header.indexOf("Amount");
	let numWidth = header[amountIdx].length;
	let maxUnitWidth = 0;
	const data = rows.map((r) => {
		// Extreme values (scam tokens, huge magnitudes) bypass thousands separator
		// and render in scientific notation per docs/designs/human-display.md §2.3.
		const amountStr =
			formatExtremeIfNeeded(r.value, r.value_major) ?? addThousandsSep(r.value_major);
		const unit = r.token_symbol ?? (r.token_address ? truncateAddress(r.token_address) : "?");
		numWidth = Math.max(numWidth, amountStr.length);
		maxUnitWidth = Math.max(maxUnitWidth, unit.length);
		return { r, amountStr, unit };
	});

	const cells = data.map(({ r, amountStr, unit }) => {
		const fromDisplay = truncateAddress(r.from);
		const toDisplay = truncateAddress(r.to);
		return [
			truncateAddress(r.tx_id, 4, 4),
			formatListTimestamp(r.block_timestamp),
			subjectAddress && r.from === subjectAddress ? muted(fromDisplay) : fromDisplay,
			"\u2192",
			subjectAddress && r.to === subjectAddress ? muted(toDisplay) : toDisplay,
			`${alignNumber(amountStr, numWidth)} ${unit}`,
		];
	});

	// Right-align header to full data cell width (number + space + widest unit).
	header[amountIdx] = alignNumber(header[amountIdx], numWidth + 1 + maxUnitWidth);

	const allRows = [header, ...cells];
	const widths = computeColumnWidths(allRows);
	const lines = renderColumns(allRows, widths);
	console.log(`  ${muted(lines[0] ?? "")}`);
	for (let i = 1; i < lines.length; i++) {
		console.log(`  ${lines[i]}`);
	}
}
