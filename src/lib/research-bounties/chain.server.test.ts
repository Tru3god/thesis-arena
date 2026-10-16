// @vitest-environment node
import { createHash } from "node:crypto";
import { getAddressEncoder, getProgramDerivedAddress, address } from "@solana/kit";
import {
  bountyAddresses,
  fundingInstruction,
  verifyBountyFunding,
  bountyRpc,
} from "./chain.server";
import {
  BOUNTY_PROGRAM,
  BOUNTY_MINT,
  BOUNTY_GENESIS,
  bountyPhase,
  bountyAccounting,
  type BountyFunding,
} from "./model";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const host = "3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n",
  reviewer = "Agh2g9CxvFqVnoBkqA9ZgNWRHsUWJmKJkd8JQZfpM3y9",
  gateway = "8cZeGKCLtf4gcwozRr4Fnku5nyBSBhjUwG78NzjUkr1r",
  treasury = "2R7orqQFKWQoxj8QdE4oksdA2SxRZazyCjKobjTBYg8X";
const sig = "1".repeat(88),
  now = 1792110000,
  deadline = now + 3600;
const digest = (s: string) => createHash("sha256").update(s).digest();
const pk = (s: string) => getAddressEncoder().encode(address(s));
const base = (data: Buffer, owner: string, executable = false) => ({
  data: [data.toString("base64"), "base64"],
  owner,
  lamports: 10000000,
  executable,
});
async function fixture() {
  const id = "12345678-1111-4111-8111-111111111111",
    a = await bountyAddresses(host, id);
  const manifest = JSON.stringify({ purpose: "test", requestId: id });
  const row: BountyFunding = {
    request_id: id,
    user_id: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    network: "solana-devnet",
    genesis: BOUNTY_GENESIS,
    program_address: BOUNTY_PROGRAM,
    mint_address: BOUNTY_MINT,
    host_address: host,
    reviewer_address: reviewer,
    gateway_address: gateway,
    treasury_address: treasury,
    escrow_address: a.escrow,
    vault_address: a.vault,
    manifest,
    terms_hash: digest(manifest).toString("hex"),
    gross_slots: [4000000, 4000000, 2000000],
    deadline: new Date(deadline * 1000).toISOString(),
    review_until: new Date((deadline + 1209600) * 1000).toISOString(),
    settle_after: new Date((deadline + 1814400) * 1000).toISOString(),
    funding_signature: null,
    funded_at: null,
    chain_slot: null,
    chain_state: null,
    observed_at: null,
    created_at: new Date(now * 1000).toISOString(),
  };
  const escrow = Buffer.alloc(3921);
  digest("account:Escrow").copy(escrow, 0, 0, 8);
  [host, reviewer, gateway, treasury, BOUNTY_MINT].forEach((k, i) => escrow.set(pk(k), 8 + i * 32));
  escrow.set(a.request, 168);
  escrow.set(Buffer.from(row.terms_hash, "hex"), 184);
  [deadline, deadline + 1209600, deadline + 1814400].forEach((t, i) =>
    escrow.writeBigInt64LE(BigInt(t), 216 + i * 8),
  );
  escrow.writeUInt16LE(200, 240);
  escrow.writeBigUInt64LE(10000000n, 242);
  escrow.writeBigUInt64LE(10000000n, 250);
  const [, bump] = await getProgramDerivedAddress({
    programAddress: address(BOUNTY_PROGRAM),
    seeds: [new TextEncoder().encode("escrow"), pk(host), a.request],
  });
  escrow[266] = bump;
  escrow.writeUInt32LE(3, 267);
  row.gross_slots.forEach((g, i) => escrow.writeBigUInt64LE(BigInt(g), 271 + i * 73));
  const vault = Buffer.alloc(165);
  vault.set(pk(BOUNTY_MINT), 0);
  vault.set(pk(a.escrow), 32);
  vault.writeBigUInt64LE(10000000n, 64);
  vault[108] = 1;
  const config = Buffer.alloc(137);
  digest("account:Config").copy(config, 0, 0, 8);
  [reviewer, gateway, treasury, BOUNTY_MINT].forEach((k, i) => config.set(pk(k), 8 + i * 32));
  config[136] = (
    await getProgramDerivedAddress({
      programAddress: address(BOUNTY_PROGRAM),
      seeds: [new TextEncoder().encode("config")],
    })
  )[1];
  const mint = Buffer.alloc(82);
  mint[44] = 6;
  mint[45] = 1;
  const program = Buffer.alloc(36);
  program.writeUInt32LE(2);
  program.set(pk("3nmJnmFjcSYeGK1Piph9X8XrpwjsXyttc3AANCBUMmP9"), 4);
  // Unit fixture only: substitute the digest of a synthetic code segment. CI does not
  // build Solana artifacts in the application job; the separate VM job tests real bytes.
  const binary = Buffer.alloc(406168, 0xa5);
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, input) => {
    const data = new Uint8Array(
      input instanceof ArrayBuffer
        ? input
        : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength),
    );
    if (data.length === 406168 && data.every((v) => v === 0xa5))
      return Uint8Array.from(
        Buffer.from("94bee29d335f75caa48215b978570479e66cbe89198e22393410a8ca41bf7031", "hex"),
      ).buffer;
    return realDigest(algorithm, input);
  });
  const programData = Buffer.alloc(45 + binary.length);
  programData.writeUInt32LE(3);
  programData[12] = 1;
  programData.set(pk("68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS"), 13);
  programData.set(binary, 45);
  const clock = Buffer.alloc(40);
  clock.writeBigInt64LE(BigInt(now), 32);
  const accounts = [
    base(escrow, BOUNTY_PROGRAM),
    base(vault, TOKEN),
    base(config, BOUNTY_PROGRAM),
    base(mint, TOKEN),
    base(program, LOADER, true),
    base(programData, LOADER),
    base(clock, "Sysvar1111111111111111111111111111111111111"),
  ];
  const ix = await fundingInstruction(row);
  const balance = (accountIndex: number, owner: string, amount: string) => ({
    accountIndex,
    mint: BOUNTY_MINT,
    owner,
    uiTokenAmount: { amount, decimals: 6 },
  });
  const tx = {
    slot: 100,
    blockTime: now,
    transaction: {
      signatures: [sig],
      message: {
        accountKeys: [...ix.accounts, BOUNTY_PROGRAM],
        header: { numRequiredSignatures: 1 },
        instructions: [{ programIdIndex: 8, accounts: [0, 1, 2, 3, 4, 5, 6, 7], data: ix.data }],
      },
    },
    meta: {
      err: null,
      preBalances: [1, 1, 0, 1, 1, 0, 1, 1, 1],
      preTokenBalances: [balance(4, host, "20000000")],
      postTokenBalances: [balance(4, host, "10000000"), balance(5, a.escrow, "10000000")],
    },
  };
  const rpc = vi.fn(async (method: string, _params: unknown[]) => {
    if (method === "getGenesisHash") return BOUNTY_GENESIS;
    if (method === "getTransaction") return tx;
    if (method === "getSignatureStatuses")
      return { value: [{ err: null, confirmationStatus: "finalized", slot: 100 }] };
    if (method === "getMultipleAccounts") return { context: { slot: 101 }, value: accounts };
    throw new Error("unexpected RPC");
  });
  const changeAccount = (i: number, fn: (b: Buffer) => void) => {
    const b = Buffer.from(accounts[i]!.data[0]!, "base64");
    fn(b);
    accounts[i]!.data[0] = b.toString("base64");
  };
  return { row, tx, rpc, accounts, changeAccount };
}
afterEach(() => vi.restoreAllMocks());
describe("finalized bounty funding verification", () => {
  it("verifies frozen terms, exact transfer, deployed bytes and finalized escrow without broadcasting", async () => {
    const f = await fixture(),
      evidence = await verifyBountyFunding(f.row, sig, f.rpc);
    expect(evidence.slot).toBe(101);
    expect(evidence.state.remaining).toBe("10000000");
    expect(f.rpc.mock.calls.map((c) => c[0])).not.toContain("sendTransaction");
    expect(
      bountyPhase(
        { ...f.row, funded_at: evidence.fundedAt, chain_state: evidence.state },
        now * 1000,
      ),
    ).toBe("open");
  });
  it.each([
    "terms",
    "transfer",
    "signer",
    "instruction",
    "fee",
    "reserve",
    "code",
    "identity",
    "mint",
    "timing",
    "duplicate-winner",
  ])("rejects tampered %s", async (kind) => {
    const f = await fixture();
    if (kind === "terms") f.row.manifest += " ";
    if (kind === "transfer") f.tx.meta.postTokenBalances[1]!.uiTokenAmount.amount = "9999999";
    if (kind === "signer") f.tx.transaction.message.header.numRequiredSignatures = 0;
    if (kind === "instruction") f.tx.transaction.message.instructions[0]!.accounts.reverse();
    if (kind === "fee") f.changeAccount(0, (b) => b.writeUInt16LE(1000, 240));
    if (kind === "reserve") f.changeAccount(1, (b) => b.writeBigUInt64LE(9000000n, 64));
    if (kind === "code")
      f.changeAccount(5, (b) => {
        b[45] = b[45]! ^ 1;
      });
    if (kind === "identity") f.changeAccount(0, (b) => b.set(pk(host), 40));
    if (kind === "mint")
      f.changeAccount(3, (b) => {
        b[44] = 9;
      });
    if (kind === "timing") f.changeAccount(0, (b) => b.writeBigInt64LE(BigInt(deadline + 1), 216));
    if (kind === "duplicate-winner")
      f.changeAccount(0, (b) => {
        for (const i of [0, 1]) {
          b[279 + i * 73] = 1;
          b.set(pk("qz6n6gosd8quVXwwJ776Hbr93HU1hgcyHL6zJ5bg1Q3"), 280 + i * 73);
          b.fill(1, 312 + i * 73, 344 + i * 73);
        }
      });
    await expect(verifyBountyFunding(f.row, sig, f.rpc)).rejects.toThrow();
  });
  it("rejects mainnet or incomplete finality", async () => {
    const f = await fixture();
    await expect(verifyBountyFunding(f.row, sig, async () => "mainnet")).rejects.toThrow();
    await expect(
      verifyBountyFunding(f.row, sig, async (m, p) =>
        m === "getSignatureStatuses"
          ? { value: [{ err: null, confirmationStatus: "confirmed", slot: 100 }] }
          : f.rpc(m, p),
      ),
    ).rejects.toThrow();
  });
  it("rejects a stale finalized snapshot", async () => {
    const f = await fixture();
    f.row.chain_slot = 102;
    await expect(verifyBountyFunding(f.row, sig, f.rpc)).rejects.toThrow();
  });
  it("never marks expired windows as paid; fees apply to paid slots only", async () => {
    const f = await fixture(),
      evidence = await verifyBountyFunding(f.row, sig, f.rpc);
    const funded = { ...f.row, funded_at: evidence.fundedAt, chain_state: evidence.state };
    expect(bountyPhase(f.row)).toBe("awaiting_funding");
    expect(bountyPhase(funded, Date.parse(f.row.review_until) - 1)).toBe("review");
    expect(bountyPhase(funded, Date.parse(f.row.review_until))).toBe("appeal");
    expect(bountyPhase(funded, Date.parse(f.row.settle_after))).toBe("awaiting_settlement");
    const settled = {
      ...evidence.state,
      remaining: "0",
      slots: evidence.state.slots.map((s, i) => ({ ...s, state: i === 2 ? 3 : 2 })),
    };
    expect(bountyAccounting(settled)).toEqual({
      researchers: "7840000",
      platform: "160000",
      refunded: "2000000",
      held: "0",
    });
    expect(bountyPhase({ ...funded, chain_state: settled })).toBe("settled");
    expect(bountyPhase({ ...funded, chain_state: { ...evidence.state, disputed: true } })).toBe(
      "disputed",
    );
  });
  it("sanitizes provider errors, follows no redirects and never leaks RPC secrets", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValue(new Error("https://provider.invalid/?api-key=secret"));
    await expect(
      bountyRpc("https://provider.invalid/?api-key=secret", fetcher)("getGenesisHash", []),
    ).rejects.toThrow("Escrow evidence");
    expect(fetcher.mock.calls[0]![1].redirect).toBe("manual");
    expect(() => bountyRpc("http://provider.invalid")).toThrow();
  });
});

// Funding preflight reuses the same real program/config/account decoders as receipt verification.
import { buildFundingWire, fundingSnapshot } from "./funding-chain.server";
import {
  getTransactionDecoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getBase58Encoder,
} from "@solana/kit";
async function depositFixture() {
  const f = await fixture();
  const tokens = Buffer.alloc(165);
  tokens.set(pk(f.row.mint_address));
  tokens.set(pk(f.row.host_address), 32);
  tokens.writeBigUInt64LE(20000000n, 64);
  tokens[108] = 1;
  const accounts = [null, null, base(tokens, TOKEN), ...f.accounts.slice(2)];
  const rpc = vi.fn(async (m: string, p: unknown[]) => {
    if (m === "getMultipleAccounts") return { context: { slot: 101 }, value: accounts };
    if (m === "getLatestBlockhash")
      return {
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 999 },
      };
    if (m === "getFeeForMessage") return { value: 5000 };
    if (m === "getMinimumBalanceForRentExemption") return 10000;
    if (m === "getBalance") return { value: 100000000 };
    return f.rpc(m, p);
  });
  return { ...f, depositAccounts: accounts, depositRpc: rpc };
}
it("prepares only fund_bounty on devnet with the exact frozen accounts and budget", async () => {
  const f = await depositFixture(),
    wire = await buildFundingWire(f.depositRpc, f.row);
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire.wire)),
    msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (msg.version !== 0) throw Error("v0 required");
  expect(msg.header.numSignerAccounts).toBe(1);
  expect(msg.instructions).toHaveLength(1);
  const ix = await fundingInstruction(f.row);
  expect(msg.staticAccounts[msg.instructions[0]!.programAddressIndex]).toBe(BOUNTY_PROGRAM);
  expect(msg.instructions[0]!.accountIndices!.map((i) => msg.staticAccounts[i])).toEqual(
    ix.accounts,
  );
  expect(Buffer.from(msg.instructions[0]!.data!).subarray(0, 8)).toEqual(
    digest("global:fund_bounty").subarray(0, 8),
  );
  expect(Buffer.from(msg.instructions[0]!.data!)).toEqual(
    Buffer.from(getBase58Encoder().encode(ix.data)),
  );
  expect(wire.rentLamports).toBe(20000);
  expect(wire.feeLamports).toBe(5000);
  expect(f.depositRpc.mock.calls.map((c) => c[0])).not.toContain("sendTransaction");
});
it.each([
  "code",
  "config",
  "existing",
  "mint",
  "tokens",
  "usdc",
  "sol",
  "deadline",
  "mainnet",
  "stale",
])("blocks unsafe deposit preflight: %s", async (kind) => {
  const f = await depositFixture();
  if (kind === "code")
    f.changeAccount(5, (b) => {
      b[45] = b[45]! ^ 1;
    });
  if (kind === "config")
    f.changeAccount(2, (b) => {
      b[8] = b[8]! ^ 1;
    });
  if (kind === "mint")
    f.changeAccount(3, (b) => {
      b[44] = 9;
    });
  // changeAccount replaces the object data shared with the deposit fixture.
  if (kind === "existing") f.depositAccounts[0] = f.accounts[0]!;
  if (kind === "tokens" || kind === "usdc") {
    const b = Buffer.from(f.depositAccounts[2]!.data[0]!, "base64");
    if (kind === "tokens") b[108] = 2;
    else b.writeBigUInt64LE(1n, 64);
    f.depositAccounts[2]!.data[0] = b.toString("base64");
  }
  if (kind === "deadline") f.row.deadline = new Date((now - 1) * 1000).toISOString();
  const rpc = async (m: string, p: unknown[]) =>
    kind === "mainnet" && m === "getGenesisHash"
      ? "mainnet"
      : kind === "sol" && m === "getBalance"
        ? { value: 1 }
        : f.depositRpc(m, p);
  await expect(
    kind === "stale" ? fundingSnapshot(rpc, f.row, 102) : buildFundingWire(rpc, f.row),
  ).rejects.toThrow();
});
