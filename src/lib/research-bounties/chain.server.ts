import {
  address,
  getAddressEncoder,
  getAddressDecoder,
  getProgramDerivedAddress,
  getBase58Decoder,
} from "@solana/kit";
import { z } from "zod";
import {
  BOUNTY_PROGRAM,
  BOUNTY_GENESIS,
  BOUNTY_MINT,
  type BountyFunding,
  type BountyState,
} from "./model";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SYSTEM = "11111111111111111111111111111111";
const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const PROGRAM_DATA = "3nmJnmFjcSYeGK1Piph9X8XrpwjsXyttc3AANCBUMmP9";
const AUTHORITY = "68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS";
const BYTECODE_SIZE = 406168;
const BYTECODE_HASH = "94bee29d335f75caa48215b978570479e66cbe89198e22393410a8ca41bf7031";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const encoder = new TextEncoder();
const fail = () => {
  throw new Error(
    "Escrow evidence could not be verified. No request was opened. Please retry or contact support.",
  );
};
function ensure(value: unknown): asserts value {
  if (!value) fail();
}
const hex = (v: Uint8Array) => Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => {
  ensure(/^(?:[0-9a-f]{2})+$/.test(s));
  return Uint8Array.from(s.match(/../g)!, (v) => parseInt(v, 16));
};
async function hash(v: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(v)));
}
async function disc(kind: string, name: string) {
  return (await hash(encoder.encode(`${kind}:${name}`))).slice(0, 8);
}
const pk = (s: string) => new Uint8Array(getAddressEncoder().encode(address(s)));
const pub = (v: Uint8Array) => getAddressDecoder().decode(v);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const join = (...parts: (Uint8Array | Readonly<Uint8Array>)[]) => {
  const out = new Uint8Array(parts.reduce((n, v) => n + v.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const u64 = (v: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};
const u32 = (v: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, true);
  return b;
};
export async function bountyAddresses(host: string, requestId: string) {
  ensure(z.string().uuid().safeParse(requestId).success);
  const request = unhex(requestId.replaceAll("-", ""));
  const derive = async (seeds: (Uint8Array | Readonly<Uint8Array>)[]) =>
    (await getProgramDerivedAddress({ programAddress: address(BOUNTY_PROGRAM), seeds }))[0];
  const escrow = await derive([encoder.encode("escrow"), pk(host), request]);
  const vault = await derive([encoder.encode("vault"), pk(escrow)]);
  const config = await derive([encoder.encode("config")]);
  const hostTokens = (
    await getProgramDerivedAddress({
      programAddress: address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
      seeds: [pk(host), pk(TOKEN), pk(BOUNTY_MINT)],
    })
  )[0];
  return { escrow, vault, config, hostTokens, request };
}
export async function fundingInstruction(row: BountyFunding) {
  ensure(
    row.network === "solana-devnet" &&
      row.genesis === BOUNTY_GENESIS &&
      row.program_address === BOUNTY_PROGRAM &&
      row.mint_address === BOUNTY_MINT,
  );
  ensure(hex(await hash(encoder.encode(row.manifest))) === row.terms_hash);
  const a = await bountyAddresses(row.host_address, row.request_id);
  ensure(a.escrow === row.escrow_address && a.vault === row.vault_address);
  const data = join(
    await disc("global", "fund_bounty"),
    a.request,
    unhex(row.terms_hash),
    u64(BigInt(Math.floor(Date.parse(row.deadline) / 1000))),
    u32(row.gross_slots.length),
    ...row.gross_slots.map((v) => u64(BigInt(v))),
  );
  return {
    programAddress: BOUNTY_PROGRAM,
    accounts: [
      row.host_address,
      a.config,
      a.escrow,
      BOUNTY_MINT,
      a.hostTokens,
      a.vault,
      TOKEN,
      SYSTEM,
    ],
    data: getBase58Decoder().decode(data),
  };
}
const accountSchema = z.object({
  owner: z.string(),
  executable: z.boolean(),
  lamports: z.number().int().nonnegative(),
  data: z.tuple([z.string(), z.literal("base64")]),
});
type Account = z.infer<typeof accountSchema>;
function bytes(a: Account | null | undefined, owner: string, size?: number) {
  ensure(a && a.owner === owner && !a.executable);
  const b = Uint8Array.from(atob(a.data[0]), (c) => c.charCodeAt(0));
  ensure(size === undefined || b.length === size);
  return b;
}
/** Strict decoder of the deployed Anchor account; no status is accepted from a browser. */
export async function decodeBounty(row: BountyFunding, account: Account) {
  const b = bytes(account, BOUNTY_PROGRAM, 3921),
    v = new DataView(b.buffer);
  ensure(eq(b.slice(0, 8), await disc("account", "Escrow")));
  for (const [offset, expected] of [
    [8, row.host_address],
    [40, row.reviewer_address],
    [72, row.gateway_address],
    [104, row.treasury_address],
    [136, row.mint_address],
  ] as const)
    ensure(pub(b.slice(offset, offset + 32)) === expected);
  ensure(
    hex(b.slice(168, 184)) === row.request_id.replaceAll("-", "") &&
      hex(b.slice(184, 216)) === row.terms_hash,
  );
  for (const [offset, time] of [
    [216, row.deadline],
    [224, row.review_until],
    [232, row.settle_after],
  ] as const)
    ensure(v.getBigInt64(offset, true) === BigInt(Math.floor(Date.parse(time) / 1000)));
  ensure(v.getUint16(240, true) === 200 && v.getUint32(267, true) === row.gross_slots.length);
  const [, bump] = await getProgramDerivedAddress({
    programAddress: address(BOUNTY_PROGRAM),
    seeds: [
      encoder.encode("escrow"),
      pk(row.host_address),
      unhex(row.request_id.replaceAll("-", "")),
    ],
  });
  ensure(b[266] === bump && [262, 263, 264, 265].every((i) => b[i] === 0 || b[i] === 1));
  const state: BountyState = {
    remaining: String(v.getBigUint64(250, true)),
    disputed: !!b[262],
    refunded: !!b[264],
    cancelled: !!b[265],
    reviewLocked: !!b[263],
    slots: [],
  };
  let total = 0n,
    held = 0n;
  const researchers = new Set<string>();
  for (let i = 0; i < row.gross_slots.length; i++) {
    const at = 271 + i * 73,
      gross = v.getBigUint64(at, true),
      status = b[at + 8]!;
    const researcher = pub(b.slice(at + 9, at + 41)),
      submission = hex(b.slice(at + 41, at + 73));
    ensure(gross === BigInt(row.gross_slots[i]!) && gross > 0n && status <= 3);
    if (status === 0 || status === 3) ensure(researcher === SYSTEM && /^0+$/.test(submission));
    else {
      ensure(
        researcher !== SYSTEM &&
          ![
            row.host_address,
            row.reviewer_address,
            row.gateway_address,
            row.treasury_address,
          ].includes(researcher) &&
          !researchers.has(researcher) &&
          !/^0+$/.test(submission),
      );
      researchers.add(researcher);
    }
    if (status < 2) held += gross;
    total += gross;
    state.slots.push({ gross: String(gross), state: status, researcher, submission });
  }
  ensure(v.getBigUint64(242, true) === total && BigInt(state.remaining) === held);
  ensure(
    !state.cancelled || (v.getUint32(258, true) === 0 && state.slots.every((s) => s.state === 3)),
  );
  ensure(!state.refunded || state.slots.every((s) => s.state !== 0));
  ensure(!state.disputed || state.slots.every((s) => s.state < 2));
  ensure(b.slice(271 + row.gross_slots.length * 73).every((x) => x === 0));
  return state;
}
export type BountyRpc = (method: string, params: unknown[]) => Promise<unknown>;
/** Read-only RPC. Its URL and provider errors are never included in application errors. */
export function bountyRpc(endpoint: string, fetcher: typeof fetch = fetch): BountyRpc {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return fail();
  }
  ensure(url.protocol === "https:" && !url.username && !url.password && !url.hash);
  return async (method, params) => {
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        redirect: "manual",
        signal: AbortSignal.timeout(20000),
      });
      ensure(response.ok);
      const body = (await response.json()) as { error?: unknown; result?: unknown };
      ensure(!body.error && body.result !== undefined);
      return body.result;
    } catch {
      return fail();
    }
  };
}
const txSchema = z.object({
  slot: z.number().int().nonnegative(),
  blockTime: z.number().int(),
  transaction: z.object({
    signatures: z.array(z.string()),
    message: z.object({
      accountKeys: z.array(z.string()),
      header: z.object({ numRequiredSignatures: z.number().int() }),
      instructions: z.array(
        z.object({
          programIdIndex: z.number().int(),
          accounts: z.array(z.number().int()),
          data: z.string(),
        }),
      ),
    }),
  }),
  meta: z.object({
    err: z.null(),
    preBalances: z.array(z.number()),
    preTokenBalances: z.array(
      z.object({
        accountIndex: z.number(),
        mint: z.string(),
        owner: z.string(),
        uiTokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.literal(6) }),
      }),
    ),
    postTokenBalances: z.array(
      z.object({
        accountIndex: z.number(),
        mint: z.string(),
        owner: z.string(),
        uiTokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.literal(6) }),
      }),
    ),
    loadedAddresses: z
      .object({ writable: z.array(z.string()), readonly: z.array(z.string()) })
      .optional(),
  }),
});
export async function verifyBountyFunding(row: BountyFunding, signature: string, rpc: BountyRpc) {
  ensure(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature));
  ensure((await rpc("getGenesisHash", [])) === BOUNTY_GENESIS);
  const ix = await fundingInstruction(row),
    a = await bountyAddresses(row.host_address, row.request_id);
  const tx = txSchema.parse(
    await rpc("getTransaction", [
      signature,
      { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 },
    ]),
  );
  ensure(
    tx.transaction.signatures[0] === signature &&
      tx.blockTime < Math.floor(Date.parse(row.deadline) / 1000),
  );
  const message = tx.transaction.message,
    keys = [
      ...message.accountKeys,
      ...(tx.meta.loadedAddresses?.writable ?? []),
      ...(tx.meta.loadedAddresses?.readonly ?? []),
    ];
  ensure(
    message.accountKeys.slice(0, message.header.numRequiredSignatures).includes(row.host_address),
  );
  const fund = message.instructions.filter((i) => keys[i.programIdIndex] === BOUNTY_PROGRAM);
  ensure(
    fund.length === 1 &&
      fund[0]!.data === ix.data &&
      fund[0]!.accounts.length === ix.accounts.length &&
      fund[0]!.accounts.every((v, i) => keys[v] === ix.accounts[i]),
  );
  const total = row.gross_slots.reduce<bigint>((n, v) => n + BigInt(v), 0n);
  const amount = (
    side: "preTokenBalances" | "postTokenBalances",
    key: string,
    owner: string,
    empty = false,
  ) => {
    const index = keys.indexOf(key);
    ensure(index >= 0);
    const balances = tx.meta[side].filter((b) => b.accountIndex === index);
    ensure(balances.length <= 1);
    const balance = balances[0];
    if (!balance) {
      ensure(empty && side === "preTokenBalances" && tx.meta.preBalances[index] === 0);
      return 0n;
    }
    ensure(balance.mint === BOUNTY_MINT && balance.owner === owner);
    return BigInt(balance.uiTokenAmount.amount);
  };
  ensure(
    amount("postTokenBalances", a.vault, a.escrow) -
      amount("preTokenBalances", a.vault, a.escrow, true) ===
      total,
  );
  ensure(
    amount("preTokenBalances", a.hostTokens, row.host_address) -
      amount("postTokenBalances", a.hostTokens, row.host_address) ===
      total,
  );
  const status = z
    .object({
      value: z.array(
        z
          .object({
            err: z.null(),
            confirmationStatus: z.literal("finalized"),
            slot: z.number().int(),
          })
          .nullable(),
      ),
    })
    .parse(await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]));
  ensure(status.value.length === 1 && status.value[0]?.slot === tx.slot);
  const snapshot = z
    .object({
      context: z.object({ slot: z.number().int() }),
      value: z.array(accountSchema.nullable()),
    })
    .parse(
      await rpc("getMultipleAccounts", [
        [a.escrow, a.vault, a.config, BOUNTY_MINT, BOUNTY_PROGRAM, PROGRAM_DATA, CLOCK],
        {
          commitment: "finalized",
          encoding: "base64",
          minContextSlot: Math.max(tx.slot, row.chain_slot ?? 0),
        },
      ]),
    );
  ensure(
    snapshot.context.slot >= Math.max(tx.slot, row.chain_slot ?? 0) && snapshot.value.length === 7,
  );
  const [escrow, vault, config, mint, program, programData, clock] = snapshot.value;
  ensure(escrow);
  const state = await decodeBounty(row, escrow);
  const token = bytes(vault, TOKEN, 165),
    tokenView = new DataView(token.buffer);
  ensure(
    pub(token.slice(0, 32)) === BOUNTY_MINT &&
      pub(token.slice(32, 64)) === a.escrow &&
      token[108] === 1 &&
      tokenView.getUint32(72, true) === 0 &&
      tokenView.getUint32(129, true) === 0 &&
      tokenView.getBigUint64(64, true) >= BigInt(state.remaining),
  );
  const now = await verifyBountyEnvironment(row, { config, mint, program, programData, clock });
  ensure(
    tx.blockTime <= now &&
      (now >= Date.parse(row.settle_after) / 1000 ||
        state.slots.every((s) => s.state !== 2 && (s.state !== 3 || state.cancelled))),
  );
  return {
    chainTime: now,
    slot: snapshot.context.slot,
    fundedAt: new Date(tx.blockTime * 1000).toISOString(),
    state,
  };
}

/** Same pinned deployment checks before signing and after finalization. */
export async function verifyBountyEnvironment(
  row: BountyFunding,
  accounts: {
    config: Account | null | undefined;
    mint: Account | null | undefined;
    program: Account | null | undefined;
    programData: Account | null | undefined;
    clock: Account | null | undefined;
  },
) {
  const { config, mint, program, programData, clock } = accounts;
  const c = bytes(config, BOUNTY_PROGRAM, 137);
  ensure(eq(c.slice(0, 8), await disc("account", "Config")));
  for (const [offset, key] of [
    [8, row.reviewer_address],
    [40, row.gateway_address],
    [72, row.treasury_address],
    [104, BOUNTY_MINT],
  ] as const)
    ensure(pub(c.slice(offset, offset + 32)) === key);
  const [, configBump] = await getProgramDerivedAddress({
    programAddress: address(BOUNTY_PROGRAM),
    seeds: [encoder.encode("config")],
  });
  ensure(c[136] === configBump);
  const m = bytes(mint, TOKEN, 82);
  ensure(m[44] === 6 && m[45] === 1);
  ensure(program?.executable && program.owner === LOADER);
  const p = Uint8Array.from(atob(program.data[0]), (c) => c.charCodeAt(0));
  ensure(
    p.length === 36 &&
      new DataView(p.buffer).getUint32(0, true) === 2 &&
      pub(p.slice(4)) === PROGRAM_DATA,
  );
  const pd = bytes(programData, LOADER);
  ensure(
    pd.length >= 45 + BYTECODE_SIZE &&
      new DataView(pd.buffer).getUint32(0, true) === 3 &&
      pd[12] === 1 &&
      pub(pd.slice(13, 45)) === AUTHORITY,
  );
  ensure(
    hex(await hash(pd.slice(45, 45 + BYTECODE_SIZE))) === BYTECODE_HASH &&
      pd.slice(45 + BYTECODE_SIZE).every((x) => x === 0),
  );
  const time = bytes(clock, "Sysvar1111111111111111111111111111111111111", 40),
    now = Number(new DataView(time.buffer).getBigInt64(32, true));
  return now;
}
