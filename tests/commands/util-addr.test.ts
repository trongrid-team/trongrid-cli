import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE58 = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const BARE = "a614f803b6fd780986a42c78ec9c7f77e6ded13c";
const HEX = `41${BARE}`;
const home = mkdtempSync(join(tmpdir(), "trongrid-util-"));

// Any network call fails the command.
const noNetwork = `globalThis.fetch = () => { throw new Error("network call"); };`;

function run(...args: string[]) {
  return spawnSync(
    "node",
    ["--import", `data:text/javascript,${encodeURIComponent(noNetwork)}`, "dist/index.js", "util", "addr", ...args],
    { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, NO_COLOR: "1" } },
  );
}

describe("trongrid util addr", () => {
  for (const [args, expected] of [
    [[BASE58], HEX],
    [[HEX], BASE58],
    [[HEX.toUpperCase()], BASE58],
    [[BARE], BASE58],
    [[`0x${BARE}`], BASE58],
    [[HEX, "--hex"], HEX],
    [[`0x${BARE}`, "--hex"], HEX],
    [[BASE58, "--base58"], BASE58],
  ] as [string[], string][]) {
    it(`prints ${expected.slice(0, 6)}... for ${args.join(" ")}`, () => {
      const result = run(...args);
      expect(result.stderr).toBe("");
      expect(result.stdout).toBe(`${expected}\n`);
      expect(result.status).toBe(0);
    });
  }

  it("emits both forms with --json", () => {
    expect(JSON.parse(run(BASE58, "--json").stdout)).toEqual({
      input: BASE58,
      hex: HEX,
      base58: BASE58,
      is_mainnet: true,
      is_valid: true,
    });
  });

  it("marks an a0 address as not mainnet", () => {
    const { base58, is_mainnet } = JSON.parse(run(`a0${BARE}`, "--json").stdout);
    expect(is_mainnet).toBe(false);
    expect(base58).toBe("27eDfqA41mYyW9NxN9zCp8jBsbovcENGQMP");
  });

  // Same 20 bytes, version byte 0x42: starts with T, 34 characters, valid checksum.
  const WRONG_VERSION = "TpSyGx2w2bR9GdrDrYtrYwbvSPhwSmg7ER";

  for (const [input, message] of [
    ["TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u", "base58 checksum mismatch"],
    ["TR7NHqje", "input length not"],
    [WRONG_VERSION, "network prefix is 0x42"],
    [`42${BARE}`, "network prefix is 0x42"],
  ]) {
    it(`rejects ${input}`, () => {
      const result = run(input, "--json");
      expect(result.status).toBe(2);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error).toContain(message);
    });
  }

  it("rejects --hex together with --base58", () => {
    expect(run(BASE58, "--hex", "--base58").status).toBe(2);
  });
});
