#!/usr/bin/env node

import { Command, CommanderError, Option } from "commander";
import { type ApiClient, createClient } from "./api/client.js";
import { resolveApiKey } from "./auth/store.js";
import { muted } from "./output/colors.js";
import { reportErrorAndExit, UsageError } from "./output/format.js";
import { applyNoColorFromOptions } from "./utils/color.js";
import { readConfig } from "./utils/config.js";
import { VERSION } from "./version.js";

const program = new Command();

program
	.name("trongrid")
	.description("CLI for TronGrid — query TRON blockchain from terminal or AI agent")
	.version(VERSION)
	.option("-j, --json", "output as JSON", false)
	.option("-n, --network <network>", "network: mainnet, shasta, nile", "mainnet")
	.option("--api-key <key>", "TronGrid API key (highest priority; overrides env + config)")
	.option("--no-color", "disable colored output")
	.option("-v, --verbose", "show upstream API details in errors", false)
	.option("-l, --limit <number>", "max items for list commands", "20")
	.option("-f, --fields <fields>", "select output fields (JSON mode)")
	.option("-r, --reverse", "reverse the command's default sort direction", false)
	.option("--sort-by <field>", "override the command's default sort field")
	.option("--before <ts|date>", "only include items before this unix-seconds or ISO-8601 timestamp")
	.option("--after <ts|date>", "only include items after this unix-seconds or ISO-8601 timestamp")
	.option("--confirmed", "read confirmed (irreversible, ~60s lag) state instead of latest", false)
	// Deterministic exit code scheme (see docs/designs/cli-best-practices.md §4):
	//   0 — success (help / version display included)
	//   1 — general / unexpected error (thrown by TrongridError with non-auth status)
	//   2 — usage error (unknown flag / subcommand / missing argument)
	//   3 — network or auth failure (TrongridError with status 0 / 401 / 403)
	// Commander writes diagnostics before invoking exitOverride. In JSON mode
	// let the shared reporter handle the entire error, including implicit help.
	.configureOutput({
		writeErr(text) {
			if (!program.opts<GlobalOptions>().json) process.stderr.write(text);
		},
	})
	.exitOverride();

export interface GlobalOptions {
	json: boolean;
	network: string;
	apiKey?: string;
	color: boolean;
	verbose: boolean;
	limit: string;
	fields?: string;
	confirmed: boolean;
	reverse: boolean;
	sortBy?: string;
	before?: string;
	after?: string;
}

export function getClient(opts: GlobalOptions): ApiClient {
	const config = readConfig();
	const network = opts.network ?? config.network ?? "mainnet";
	const apiKey = resolveApiKey({ inlineKey: opts.apiKey });
	return createClient({ network, apiKey });
}

export function parseFields(opts: GlobalOptions): string[] | undefined {
	if (!opts.fields) return undefined;
	return opts.fields.split(",").map((f) => f.trim());
}

export { program };

import { registerAccountDelegationsCommand } from "./commands/account/delegations.js";
import { registerAccountInternalsCommand } from "./commands/account/internals.js";
import { registerAccountPermissionsCommand } from "./commands/account/permissions.js";
import { registerAccountResourcesCommand } from "./commands/account/resources.js";
import { registerAccountTokensCommand } from "./commands/account/tokens.js";
import { registerAccountTransfersCommand } from "./commands/account/transfers.js";
import { registerAccountTxsCommand } from "./commands/account/txs.js";
import { registerAccountCommands } from "./commands/account/view.js";
import { registerAuthCommands } from "./commands/auth/login.js";
// Import commands (added as tasks implement them)
import { registerBlockCommands } from "./commands/block/latest.js";
import { registerBlockViewCommand } from "./commands/block/view.js";
import { registerConfigCommands } from "./commands/config/set.js";
import { registerContractDelegationsCommand } from "./commands/contract/delegations.js";
import { registerContractEventsCommand } from "./commands/contract/events.js";
import { registerContractInternalsCommand } from "./commands/contract/internals.js";
import { registerContractMethodsCommand } from "./commands/contract/methods.js";
import { registerContractResourcesCommand } from "./commands/contract/resources.js";
import { registerContractTokensCommand } from "./commands/contract/tokens.js";
import { registerContractTransfersCommand } from "./commands/contract/transfers.js";
import { registerContractTxsCommand } from "./commands/contract/txs.js";
import { registerContractCommands, registerContractViewCommand } from "./commands/contract/view.js";
import { registerTokenCommands } from "./commands/token/view.js";
import { registerTxCommands } from "./commands/tx/view.js";

const block = registerBlockCommands(program);
registerBlockViewCommand(block, program);
const account = registerAccountCommands(program);
registerAccountTokensCommand(account, program);
registerAccountResourcesCommand(account, program);
registerAccountTxsCommand(account, program);
registerAccountTransfersCommand(account, program);
registerAccountDelegationsCommand(account, program);
registerAccountPermissionsCommand(account, program);
registerAccountInternalsCommand(account, program);
const contract = registerContractCommands(program);
registerContractViewCommand(contract, program);
registerContractMethodsCommand(contract, program);
registerContractEventsCommand(contract, program);
registerContractTxsCommand(contract, program);
registerContractInternalsCommand(contract, program);
registerContractTransfersCommand(contract, program);
registerContractTokensCommand(contract, program);
registerContractResourcesCommand(contract, program);
registerContractDelegationsCommand(contract, program);
registerTokenCommands(program);
registerTxCommands(program);
registerAuthCommands(program);
registerConfigCommands(program);

program.hook("preAction", (thisCommand) => {
	const rootOpts = program.opts<GlobalOptions>();
	applyNoColorFromOptions(rootOpts);
	if (rootOpts.json) return;
	const name = thisCommand.parent?.name() ?? thisCommand.name();
	if (name === "auth" || name === "config") return;
	if (!resolveApiKey({ inlineKey: rootOpts.apiKey })) {
		console.error(muted('Tip: Run "trongrid auth login" for 5x faster rate limits.\n'));
	}
});

// Render full help when invoked with no subcommand. Without this,
// commander defaults to printing the Options block only, which is
// inconsistent with `trongrid --help` (which prints Options + Commands).
// Humans exploring the tool benefit from auto-discovery of the full
// command tree; agents already use --help explicitly and aren't affected.
// Closes Phase C trial walkthrough item #9.
program.action(() => {
	program.outputHelp();
});

// Commander accepts the next token as a required value even if it is --json
// or --api-key. Catch missing values before parsing can hide the output mode
// or turn a credential into a positional argument.
async function parseCli(args: string[]) {
	const end = args.indexOf("--");
	const options = [
		...program.options,
		...program.commands.flatMap((group) => group.commands.flatMap((cmd) => cmd.options)),
		new Option("-h, --help"),
	];
	const optionFor = (flag: string) =>
		options.find((option) => option.long === flag || option.short === flag);
	// Expand short clusters like Commander. A value-taking option owns the
	// remainder of its token, so the j in "-fjson" is not a JSON flag.
	const flags = (end === -1 ? args : args.slice(0, end)).flatMap((arg) => {
		if (!/^-[^-].+/.test(arg)) return [arg];
		const parts: string[] = [];
		for (let i = 1; i < arg.length; i++) {
			const flag = `-${arg[i]}`;
			const option = optionFor(flag);
			if (!option) return [arg];
			if (option.required) {
				parts.push(`-${arg.slice(i)}`);
				break;
			}
			parts.push(flag);
		}
		return parts;
	});
	const json = flags.includes("--json") || flags.includes("-j");

	for (const [index, flag] of flags.entries()) {
		const option = optionFor(flag);
		if (!option?.required) continue;
		const next = flags[index + 1];
		if (next === undefined || optionFor(next.split("=", 1)[0])) {
			program.setOptionValue("json", json);
			program.error(`error: option '${option.flags}' argument missing`);
		}
	}
	return program.parseAsync(args, { from: "user" });
}

parseCli(process.argv.slice(2)).catch((err) => {
	const opts = program.opts<GlobalOptions>();
	if (err instanceof CommanderError) {
		if (err.exitCode === 0) return;
		if (!opts.json) {
			// Commander already wrote the human diagnostic.
			process.exitCode = 2;
			return;
		}
		const [message, ...suggestions] = err.message.split("\n");
		const error =
			err.code === "commander.help"
				? "Missing or unknown subcommand."
				: message.replace(/^error: /, "");
		reportErrorAndExit(new UsageError(error), {
			json: true,
			hint:
				suggestions.join("\n").trim() || "Run with --help to see available commands and options.",
		});
		return;
	}
	reportErrorAndExit(err, opts);
});
