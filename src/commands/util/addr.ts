import type { Command } from "commander";
import type { GlobalOptions } from "../../index.js";
import { parseFields } from "../../index.js";
import { printResult, reportErrorAndExit, UsageError } from "../../output/format.js";
import { type AddressForms, convertAddress } from "../../utils/address.js";

export interface AddrResult extends AddressForms {
	input: string;
	is_valid: true;
}

export function describeAddress(input: string): AddrResult {
	return { input, ...convertAddress(input), is_valid: true };
}

export function registerUtilCommands(parent: Command): void {
	const util = parent.command("util").description("Local helpers (no network call)");

	util
		.command("addr")
		.description("Convert an address between hex and Base58, and check it")
		.argument("<input>", "Base58 (T...), hex (41...) or EVM hex (0x...)")
		.option("--hex", "print the 41-prefixed hex form")
		.option("--base58", "print the Base58 form (T...)")
		.addHelpText(
			"after",
			`
Without a flag, prints the other form of the input.

Examples:
  $ trongrid util addr TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t
  $ trongrid util addr 0xa614f803b6fd780986a42c78ec9c7f77e6ded13c
  $ trongrid util addr 41a614f803b6fd780986a42c78ec9c7f77e6ded13c --json
`,
		)
		.action((input: string, flags: { hex?: boolean; base58?: boolean }) => {
			const opts = parent.opts<GlobalOptions>();
			try {
				if (flags.hex && flags.base58) {
					throw new UsageError("--hex and --base58 cannot be used together");
				}
				const result = describeAddress(input);
				if (opts.json) {
					printResult(result, [], { json: true, fields: parseFields(opts) });
					return;
				}
				const asHex = flags.hex || (!flags.base58 && input === result.base58);
				console.log(asHex ? result.hex : result.base58);
			} catch (err) {
				reportErrorAndExit(err, { json: opts.json, verbose: opts.verbose });
			}
		});
}
