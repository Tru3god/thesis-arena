// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import {
  addresses,
  digest,
  discriminator,
  encodeOrder,
  LOCAL_ESCROW_PROGRAM,
  purchaseInstruction,
  TOKEN_PROGRAM,
} from "./solana-escrow-protocol.server";
import { configuredReceiptRpc, verifySolanaReceipt } from "./solana-escrow-verifier.server";
import type {
  EscrowDeployment,
  ExpectedPurchase,
  ReceiptRpc,
} from "./solana-escrow-verifier.server";

function fixture() {
  const key = (n: number) => Keypair.fromSeed(new Uint8Array(32).fill(n)).publicKey;
  const deployment: EscrowDeployment = {
    id: "deployment",
    genesisHash: key(1).toBase58(),
    chainDomain: digest("local-validator"),
    program: LOCAL_ESCROW_PROGRAM.toBase58(),
    mint: key(2).toBase58(),
    treasury: key(3).toBase58(),
    quoteAuthority: key(4).toBase58(),
  };
  const expected: ExpectedPurchase = {
    offerId: "offer",
    buyerId: "buyer",
    payer: key(5).toBase58(),
    creator: key(6).toBase58(),
    payerSource: key(8).toBase58(),
    buyerCommitment: "01".repeat(32),
    editionCommitment: "02".repeat(32),
    offerCommitment: "03".repeat(32),
    orderNonce: "04".repeat(32),
    grossAtomic: "10000001",
    expiresAt: 1_700_000_100,
  };
  const accounts = {
    program: LOCAL_ESCROW_PROGRAM,
    quoteAuthority: key(4),
    mint: key(2),
    payer: key(5),
    creator: key(6),
    payerSource: key(8),
  };
  const pda = addresses(accounts.program, expected);
  const instruction = purchaseInstruction(accounts, expected);
  const keys = instruction.keys.map((k) => ({
    pubkey: k.pubkey,
    signer: k.isSigner,
    writable: k.isWritable,
  }));
  keys.push({ pubkey: accounts.program, signer: false, writable: false });
  const config = Buffer.concat([
    discriminator("account:EscrowConfig"),
    key(4).toBuffer(),
    key(3).toBuffer(),
    key(2).toBuffer(),
    Buffer.from(deployment.chainDomain, "hex"),
    Buffer.from([pda.configBump]),
  ]);
  const integers = Buffer.alloc(48);
  [10_000_001n, 9_000_001n, 1_000_000n, 1_700_000_000n, 1_700_000_100n, 50n].forEach((n, i) =>
    integers.writeBigUInt64LE(n, i * 8),
  );
  const receipt = Buffer.concat([
    discriminator("account:PurchaseReceipt"),
    pda.config.toBuffer(),
    key(5).toBuffer(),
    key(6).toBuffer(),
    key(3).toBuffer(),
    key(2).toBuffer(),
    ...[1, 2, 3, 4].map((n) => Buffer.alloc(32, n)),
    integers,
    Buffer.from([0, 0, pda.receiptBump, pda.vaultBump]),
  ]);
  const vault = Buffer.alloc(165);
  key(2).toBuffer().copy(vault);
  pda.receipt.toBuffer().copy(vault, 32);
  vault.writeBigUInt64LE(10_000_001n, 64);
  vault[108] = 1;
  const signature = bs58.encode(Buffer.alloc(64, 9));
  function balance(index: number, amount: string, owner: PublicKey) {
    return {
      accountIndex: index,
      mint: key(2).toBase58(),
      owner: owner.toBase58(),
      uiTokenAmount: { amount, decimals: 6, uiAmount: null, uiAmountString: amount },
    };
  }
  const tx = {
    slot: 50,
    blockTime: 1_700_000_000,
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: keys,
        recentBlockhash: key(1).toBase58(),
        instructions: [
          {
            programId: accounts.program,
            accounts: instruction.keys.map((k) => k.pubkey),
            data: bs58.encode(instruction.data),
          },
        ],
      },
    },
    meta: {
      err: null,
      fee: 10000,
      preBalances: [],
      postBalances: [],
      logMessages: ["fake logs ignored"],
      preTokenBalances: [balance(6, "20000000", accounts.payer)],
      postTokenBalances: [
        balance(6, "9999999", accounts.payer),
        balance(5, "10000001", pda.receipt),
      ],
    },
  };
  const accountResponse = {
    context: { slot: 51 },
    value: [
      { owner: accounts.program, executable: false, data: config, lamports: 1, rentEpoch: 0 },
      { owner: accounts.program, executable: false, data: receipt, lamports: 1, rentEpoch: 0 },
      { owner: TOKEN_PROGRAM, executable: false, data: vault, lamports: 1, rentEpoch: 0 },
    ],
  };
  const status = {
    slot: 50,
    confirmations: null,
    err: null,
    confirmationStatus: "finalized" as string,
  };
  const rpc = {
    getGenesisHash: async () => deployment.genesisHash,
    getSignatureStatuses: async () => ({ context: { slot: 51 }, value: [status] }),
    getParsedTransaction: async () => tx,
    getMultipleAccountsInfoAndContext: async () => accountResponse,
    getBlock: async () => ({ blockhash: key(10).toBase58() }),
  };
  return {
    deployment,
    expected,
    signature,
    tx,
    accountResponse,
    receipt,
    config,
    vault,
    status,
    rpc: rpc as unknown as ReceiptRpc,
    rawRpc: rpc,
  };
}

describe("Solana finalized receipt verifier", () => {
  it("matches Rust order layout and returns exact atomic allocation evidence", async () => {
    const f = fixture();
    const wire = encodeOrder(f.expected);
    expect(wire.length).toBe(144);
    expect(wire.readBigUInt64LE(128)).toBe(10_000_001n);
    expect(wire.readBigInt64LE(136)).toBe(1_700_000_100n);
    const result = await verifySolanaReceipt(f.rpc, f.deployment, f.expected, f.signature);
    expect(result.settlement._gross_atomic).toBe("10000001");
    expect(result.settlement._buyer_id).toBe("buyer");
    expect(result.settlement._proof_digest).toBe(digest(result.canonicalEvidence));
  });
  it("keeps retry evidence identical after legitimate claims", async () => {
    const f = fixture();
    const first = await verifySolanaReceipt(f.rpc, f.deployment, f.expected, f.signature);
    f.receipt[344] = 1;
    f.receipt[345] = 1;
    f.vault.writeBigUInt64LE(0n, 64);
    expect(await verifySolanaReceipt(f.rpc, f.deployment, f.expected, f.signature)).toEqual(first);
  });
  const invalid: [string, (f: ReturnType<typeof fixture>) => void][] = [
    [
      "wrong network",
      (f) => {
        f.rawRpc.getGenesisHash = async () => "other";
      },
    ],
    [
      "nonfinal transaction",
      (f) => {
        f.status.confirmationStatus = "confirmed";
      },
    ],
    [
      "missing transaction",
      (f) => {
        f.rawRpc.getParsedTransaction = async () => null as never;
      },
    ],
    [
      "failed transaction",
      (f) => {
        f.tx.meta.err = { InstructionError: [0, 1] } as never;
      },
    ],
    [
      "wrong signature",
      (f) => {
        f.tx.transaction.signatures[0] = bs58.encode(Buffer.alloc(64, 8));
      },
    ],
    [
      "wrong slot",
      (f) => {
        f.tx.slot = 49;
      },
    ],
    [
      "missing quote signature",
      (f) => {
        f.tx.transaction.message.accountKeys[1]!.signer = false;
      },
    ],
    [
      "missing payer signature",
      (f) => {
        f.tx.transaction.message.accountKeys[2]!.signer = false;
      },
    ],
    [
      "wrong program",
      (f) => {
        f.deployment.program = Keypair.generate().publicKey.toBase58();
      },
    ],
    [
      "wrong owner",
      (f) => {
        f.accountResponse.value[1]!.owner = TOKEN_PROGRAM;
      },
    ],
    [
      "wrong mint",
      (f) => {
        f.deployment.mint = Keypair.generate().publicKey.toBase58();
      },
    ],
    [
      "wrong beneficiary",
      (f) => {
        f.deployment.treasury = Keypair.generate().publicKey.toBase58();
      },
    ],
    [
      "wrong domain",
      (f) => {
        f.deployment.chainDomain = digest("other");
      },
    ],
    [
      "changed order",
      (f) => {
        f.expected.orderNonce = "05".repeat(32);
      },
    ],
    [
      "changed amount",
      (f) => {
        f.expected.grossAtomic = "10000002";
      },
    ],
    [
      "changed buyer",
      (f) => {
        f.expected.buyerCommitment = "06".repeat(32);
      },
    ],
    [
      "changed edition",
      (f) => {
        f.expected.editionCommitment = "07".repeat(32);
      },
    ],
    [
      "changed payer",
      (f) => {
        f.expected.payer = Keypair.generate().publicKey.toBase58();
      },
    ],
    [
      "forged receipt",
      (f) => {
        f.receipt[200] = 8;
      },
    ],
    [
      "invalid receipt layout",
      (f) => {
        f.accountResponse.value[1]!.data = Buffer.concat([f.receipt, Buffer.from([0])]);
      },
    ],
    [
      "wrong allocation",
      (f) => {
        f.receipt.writeBigUInt64LE(1n, 304);
      },
    ],
    [
      "expired receipt",
      (f) => {
        f.receipt.writeBigInt64LE(1_700_000_100n, 320);
      },
    ],
    [
      "invalid claim flags",
      (f) => {
        f.receipt[344] = 2;
      },
    ],
    [
      "wrong receipt PDA bump",
      (f) => {
        f.receipt[346] = (f.receipt[346]! + 1) % 256;
      },
    ],
    [
      "underfunded vault",
      (f) => {
        f.vault.writeBigUInt64LE(1n, 64);
      },
    ],
    [
      "vault delegate",
      (f) => {
        f.vault.writeUInt32LE(1, 72);
      },
    ],
    [
      "vault close authority",
      (f) => {
        f.vault.writeUInt32LE(1, 129);
      },
    ],
    [
      "wrong vault authority",
      (f) => {
        Buffer.alloc(32, 1).copy(f.vault, 32);
      },
    ],
    [
      "changed transfer",
      (f) => {
        f.tx.meta.postTokenBalances[1]!.uiTokenAmount.amount = "10000000";
      },
    ],
    [
      "missing token evidence",
      (f) => {
        f.tx.meta.postTokenBalances = [];
      },
    ],
    [
      "stale account evidence",
      (f) => {
        f.accountResponse.context.slot = 49;
      },
    ],
    [
      "duplicate purchase instruction",
      (f) => {
        f.tx.transaction.message.instructions.push(f.tx.transaction.message.instructions[0]!);
      },
    ],
    [
      "forged logs without program",
      (f) => {
        f.tx.transaction.message.instructions = [];
      },
    ],
    [
      "additional token instruction",
      (f) => {
        f.tx.transaction.message.instructions.push({
          programId: TOKEN_PROGRAM,
          accounts: [],
          data: "",
        });
      },
    ],
    [
      "unavailable finalized block",
      (f) => {
        f.rawRpc.getBlock = async () => null as never;
      },
    ],
  ];
  it.each(invalid)("rejects %s", async (_name, mutate) => {
    const f = fixture();
    mutate(f);
    await expect(
      verifySolanaReceipt(f.rpc, f.deployment, f.expected, f.signature),
    ).rejects.toThrow();
  });
  it("only constructs secure configured RPC clients", () => {
    expect(() => configuredReceiptRpc("http://remote.example/rpc")).toThrow();
    expect(() => configuredReceiptRpc("https://user:pass@example.com/rpc")).toThrow();
    expect(configuredReceiptRpc("http://127.0.0.1:8899").commitment).toBe("finalized");
  });
  it("blocks invalid numeric and commitment encoding", () => {
    const f = fixture();
    expect(() => encodeOrder({ ...f.expected, grossAtomic: "9007199254740992" })).toThrow();
    expect(() => encodeOrder({ ...f.expected, buyerCommitment: "00".repeat(32) })).toThrow();
    expect(() => encodeOrder({ ...f.expected, expiresAt: 1.5 })).toThrow();
  });
});

it("requires the transaction blockhash to have a persisted signing authorization", async () => {
  const f = fixture();
  await expect(
    verifySolanaReceipt(
      f.rpc,
      f.deployment,
      { ...f.expected, authorizedBlockhashes: [] },
      f.signature,
    ),
  ).rejects.toThrow(/not authorized/);
});
