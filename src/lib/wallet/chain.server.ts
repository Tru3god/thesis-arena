import { historyApiKey } from "./history-env.server";
import { estimateL1Fee } from "viem/op-stack";
import { WalletFault } from "./errors";
import {
  createPublicClient,
  http,
  erc20Abi,
  isAddress,
  getAddress,
  encodeFunctionData,
} from "viem";
import {
  address,
  isAddress as isSolanaAddress,
  isOffCurveAddress,
  createNoopSigner,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  compileTransaction,
  getTransactionEncoder,
  getBase64Decoder,
  type Instruction,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import {
  NETWORKS,
  atomicAmount,
  type Network,
  type WalletAsset,
  type WalletHistory,
  type TransferInput,
  type TransferQuote,
} from "./networks";
const SOL_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
function rpcUrl(n: Network) {
  const url = process.env[`WALLET_${n.toUpperCase()}_RPC_URL`] || NETWORKS[n].rpc;
  if (!url.startsWith("https://"))
    throw new WalletFault("Network provider is not configured securely.");
  return url;
}
export function evm(n: Exclude<Network, "solana">) {
  return createPublicClient({
    chain: NETWORKS[n].chain,
    transport: http(rpcUrl(n), { timeout: 15000, retryCount: 0 }),
  });
}
export async function sol<T>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(rpcUrl("solana"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new WalletFault("Network provider is temporarily unavailable.");
  const data = (await r.json()) as { error?: unknown; result?: T };
  if (data.error || data.result === undefined)
    throw new WalletFault("Network provider could not complete the request.");
  return data.result;
}
export async function checkNetwork(n: Network) {
  if (n === "solana") {
    if ((await sol<string>("getGenesisHash", [])) !== SOL_GENESIS)
      throw new WalletFault("Wrong network. Solana mainnet is required.");
  } else if ((await evm(n).getChainId()) !== NETWORKS[n].chainId)
    throw new WalletFault("Wrong network. Check the selected mainnet provider.");
}
export async function erc20(
  n: Exclude<Network, "solana">,
  owner: string,
  token: string,
): Promise<WalletAsset> {
  if (!isAddress(token)) throw new WalletFault("Unsupported token address.");
  const client = evm(n),
    contract = getAddress(token);
  const [decimals, symbol, balance] = await Promise.all([
    client.readContract({ address: contract, abi: erc20Abi, functionName: "decimals" }),
    client.readContract({ address: contract, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({
      address: contract,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [getAddress(owner)],
    }),
  ]);
  if (decimals > 36 || !symbol || symbol.length > 32)
    throw new WalletFault("Unsupported token metadata.");
  return { id: contract, decimals, symbol, balance: String(balance), supported: true };
}
type ParsedToken = {
  pubkey: string;
  account: {
    data: {
      parsed: {
        info: {
          mint: string;
          state: string;
          owner: string;
          tokenAmount: { amount: string; decimals: number };
        };
      };
    };
  };
};
export async function balances(n: Network, owner: string, tokens: string[]) {
  await checkNetwork(n);
  let assets: WalletAsset[];
  if (n === "solana") {
    const [native, legacy, newer] = await Promise.all([
      sol<{ value: number }>("getBalance", [owner, { commitment: "confirmed" }]),
      sol<{ value: ParsedToken[] }>("getTokenAccountsByOwner", [
        owner,
        { programId: TOKEN_PROGRAM_ADDRESS },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]),
      sol<{ value: ParsedToken[] }>("getTokenAccountsByOwner", [
        owner,
        { programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]),
    ]);
    if (!Number.isSafeInteger(native.value))
      throw new WalletFault("Balance exceeds the supported precision.");
    assets = [
      { id: "native", symbol: "SOL", decimals: 9, balance: String(native.value), supported: true },
    ];
    for (const [data, supported] of [
      [legacy, true],
      [newer, false],
    ] as const)
      for (const t of data.value.slice(0, 100)) {
        const i = t.account.data.parsed.info;
        if (i.owner !== owner || !/^\d+$/.test(i.tokenAmount.amount) || i.tokenAmount.decimals > 36)
          continue;
        assets.push({
          id: t.pubkey,
          source: i.mint,
          symbol: `SPL ${i.mint.slice(0, 6)}…`,
          decimals: i.tokenAmount.decimals,
          balance: i.tokenAmount.amount,
          supported: supported && i.state === "initialized",
        });
      }
  } else {
    assets = [
      {
        id: "native",
        symbol: NETWORKS[n].symbol,
        decimals: 18,
        balance: String(await evm(n).getBalance({ address: getAddress(owner) })),
        supported: true,
      },
    ];
    const discoveryWarnings: string[] = [];
    if (historyApiKey()) {
      try {
        const transfers = await indexedTransactions(n, owner, "tokentx");
        tokens = [
          ...tokens,
          ...transfers
            .map((r) => r.contractAddress)
            .filter((a): a is string => !!a && isAddress(a)),
        ];
      } catch {
        discoveryWarnings.push(
          "Automatic token discovery is unavailable. You can add a contract address to track its actual balance.",
        );
      }
    } else
      discoveryWarnings.push(
        "Add ERC-20 contract addresses to track tokens. Automatic discovery requires the history provider.",
      );
    const selected = [...new Set(tokens.map((t) => t.toLowerCase()))].slice(0, 20);
    const results = await Promise.allSettled(selected.map((t) => erc20(n, owner, t)));
    const warnings: string[] = [...discoveryWarnings];
    results.forEach((r, i) =>
      r.status === "fulfilled"
        ? assets.push(r.value)
        : warnings.push(
            `Could not load token ${selected[i]?.slice(0, 10)}. It may be unsupported or the provider is unavailable.`,
          ),
    );
    return { assets, warnings };
  }
  return { assets, warnings: [] as string[] };
}
export async function quote(input: TransferInput, owner: string): Promise<TransferQuote> {
  const n = input.network;
  await checkNetwork(n);
  if (n !== "solana") {
    if (
      !isAddress(input.recipient) ||
      /^0x0{40}$/i.test(input.recipient) ||
      input.recipient.toLowerCase() === owner.toLowerCase()
    )
      throw new WalletFault("Enter a valid recipient other than your own or the zero address.");
    const asset =
      input.asset === "native"
        ? {
            id: "native",
            symbol: NETWORKS[n].symbol,
            decimals: 18,
            balance: String(await evm(n).getBalance({ address: getAddress(owner) })),
          }
        : await erc20(n, owner, input.asset);
    const amount = atomicAmount(input.amount, asset.decimals);
    if (amount > BigInt(asset.balance)) throw new WalletFault("Insufficient asset balance.");
    const to = input.asset === "native" ? getAddress(input.recipient) : getAddress(input.asset);
    const data =
      input.asset === "native"
        ? ("0x" as const)
        : encodeFunctionData({
            abi: erc20Abi,
            functionName: "transfer",
            args: [getAddress(input.recipient), amount],
          });
    const value = input.asset === "native" ? amount : 0n;
    const gas = await evm(n).estimateGas({ account: getAddress(owner), to, data, value });
    const fees = await evm(n).estimateFeesPerGas(),
      price = fees.maxFeePerGas ?? fees.gasPrice;
    const l1Fee =
      n === "base"
        ? await estimateL1Fee(evm(n), { account: getAddress(owner), to, data, value })
        : 0n;
    const fee = gas * price + l1Fee;
    const native = await evm(n).getBalance({ address: getAddress(owner) });
    if (value + fee > native)
      throw new WalletFault("Insufficient native balance for the amount and network fee.");
    return {
      ...input,
      address: owner,
      decimals: asset.decimals,
      symbol: asset.symbol,
      atomic: String(amount),
      fee: String(fee),
      rent: "0",
      expires: Date.now() + 90000,
      transaction: { to, value: String(value), data, gas: String(gas) },
    };
  }
  if (!isSolanaAddress(input.recipient))
    throw new WalletFault("Enter a valid Solana wallet address.");
  const recipient = address(input.recipient),
    sender = address(owner);
  if (isOffCurveAddress(recipient))
    throw new WalletFault(
      "Recipient must be a regular wallet address, not a program-derived address.",
    );
  if (recipient === sender || input.recipient === "11111111111111111111111111111111")
    throw new WalletFault("Enter a valid recipient other than your own or a program address.");
  const dest = await sol<{ value: { executable: boolean; owner: string } | null }>(
    "getAccountInfo",
    [recipient, { encoding: "base64", commitment: "confirmed" }],
  );
  if (
    dest.value?.executable ||
    (dest.value && dest.value.owner !== "11111111111111111111111111111111")
  )
    throw new WalletFault("Recipient must be a wallet address, not a program.");
  const list = await balances(n, owner, []),
    asset = list.assets.find((a) => a.id === input.asset);
  if (!asset?.supported)
    throw new WalletFault(
      "Unsupported or frozen token. Token-2022 transfers are not supported yet.",
    );
  const amount = atomicAmount(input.amount, asset.decimals);
  if (amount > BigInt(asset.balance) || amount > 2n ** 64n - 1n)
    throw new WalletFault("Insufficient balance or unsupported amount.");
  const signer = createNoopSigner(sender),
    instructions: Instruction[] = [];
  let rent = 0n;
  if (asset.id === "native")
    instructions.push(
      getTransferSolInstruction({ source: signer, destination: recipient, amount }),
    );
  else {
    const mint = address(asset.source!),
      [ata] = await findAssociatedTokenPda({
        owner: recipient,
        mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      });
    const exists = await sol<{ value: unknown }>("getAccountInfo", [
      ata,
      { encoding: "base64", commitment: "confirmed" },
    ]);
    if (!exists.value) {
      rent = BigInt(await sol<number>("getMinimumBalanceForRentExemption", [165]));
      instructions.push(
        getCreateAssociatedTokenIdempotentInstruction({
          payer: signer,
          ata,
          owner: recipient,
          mint,
        }),
      );
    }
    instructions.push(
      getTransferCheckedInstruction({
        source: address(asset.id),
        mint,
        destination: ata,
        authority: signer,
        amount,
        decimals: asset.decimals,
      }),
    );
  }
  const block = await sol<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    "getLatestBlockhash",
    [{ commitment: "confirmed" }],
  );
  const message = setTransactionMessageFeePayer(sender, createTransactionMessage({ version: 0 }));
  const timed = setTransactionMessageLifetimeUsingBlockhash(
    {
      blockhash: block.value.blockhash as never,
      lastValidBlockHeight: BigInt(block.value.lastValidBlockHeight),
    },
    message,
  );
  const tx = compileTransaction(appendTransactionMessageInstructions(instructions, timed));
  const bytes = getTransactionEncoder().encode(tx),
    serialized = getBase64Decoder().decode(bytes);
  // Fee includes the exact message and account-creation rent; do not manufacture a fixed fee.
  const feeResult = await sol<{ value: number | null }>("getFeeForMessage", [
    getBase64Decoder().decode(tx.messageBytes),
    { commitment: "confirmed" },
  ]);
  if (feeResult.value === null)
    throw new WalletFault("Network fee unavailable; refresh your estimate.");
  const fee = BigInt(feeResult.value),
    native = BigInt(list.assets[0]!.balance);
  if ((asset.id === "native" ? amount : 0n) + fee + rent > native)
    throw new WalletFault("Insufficient SOL for the amount, network fee and account rent.");
  const simulation = await sol<{ value: { err: unknown } }>("simulateTransaction", [
    serialized,
    { encoding: "base64", sigVerify: false, commitment: "confirmed" },
  ]);
  if (simulation.value.err)
    throw new WalletFault("Transfer simulation failed. Check the recipient, asset and balance.");
  return {
    ...input,
    address: owner,
    decimals: asset.decimals,
    symbol: asset.symbol,
    atomic: String(amount),
    fee: String(fee),
    rent: String(rent),
    expires: Date.now() + 60000,
    transaction: Array.from(bytes),
  };
}
export async function transactionStatus(
  n: Network,
  owner: string,
  hash: string,
): Promise<"pending" | "confirmed" | "failed"> {
  await checkNetwork(n);
  if (n === "solana") {
    const r = await sol<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>(
      "getSignatureStatuses",
      [[hash], { searchTransactionHistory: true }],
    );
    const s = r.value[0];
    if (s) {
      const tx = await sol<{
        transaction: { message: { accountKeys: { pubkey: string }[] } };
      } | null>("getTransaction", [
        hash,
        { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 },
      ]);
      if (!tx) return "pending";
      if (tx.transaction.message.accountKeys[0]?.pubkey !== owner)
        throw new WalletFault("Transaction is not from your wallet.");
    }
    return !s
      ? "pending"
      : s.err
        ? "failed"
        : s.confirmationStatus === "finalized"
          ? "confirmed"
          : "pending";
  }
  const client = evm(n);
  try {
    const tx = await client.getTransaction({ hash: hash as `0x${string}` });
    if (tx.from.toLowerCase() !== owner.toLowerCase())
      throw new WalletFault("Transaction is not from your wallet.");
    const receipt = await client.getTransactionReceipt({ hash: hash as `0x${string}` });
    if (receipt.status === "reverted") return "failed";
    const latest = await client.getBlockNumber();
    return latest - receipt.blockNumber >= 2n ? "confirmed" : "pending";
  } catch (e) {
    if (e instanceof Error && /not found|could not be found/i.test(e.message)) return "pending";
    throw new WalletFault("Could not check transaction status.");
  }
}
export async function history(n: Network, owner: string): Promise<WalletHistory[]> {
  await checkNetwork(n);
  if (n === "solana") {
    const rows = await sol<
      { signature: string; err: unknown; blockTime: number | null; confirmationStatus: string }[]
    >("getSignaturesForAddress", [owner, { limit: 20, commitment: "finalized" }]);
    return rows.map((r) => ({
      hash: r.signature,
      status: r.err ? "failed" : "confirmed",
      time: r.blockTime,
      direction: "activity",
    }));
  }
  const [direct, transfers] = await Promise.all([
    indexedTransactions(n, owner, "txlist"),
    indexedTransactions(n, owner, "tokentx"),
  ]);
  const mapped = [...direct, ...transfers].map((r: IndexedTransaction) => ({
    hash: r.hash,
    status:
      r.isError === "1"
        ? ("failed" as const)
        : Number(r.confirmations) >= 3
          ? ("confirmed" as const)
          : ("pending" as const),
    time: Number(r.timeStamp),
    direction:
      r.from.toLowerCase() === owner.toLowerCase() ? ("sent" as const) : ("received" as const),
  }));
  return mapped
    .sort((a, b) => b.time - a.time)
    .filter((r, i, a) => a.findIndex((x) => x.hash === r.hash) === i)
    .slice(0, 30);
}
type IndexedTransaction = {
  hash: string;
  isError?: string;
  confirmations: string;
  timeStamp: string;
  from: string;
  contractAddress?: string;
};
async function indexedTransactions(
  n: Exclude<Network, "solana">,
  owner: string,
  action: "txlist" | "tokentx",
): Promise<IndexedTransaction[]> {
  const key = historyApiKey();
  if (!key)
    throw new WalletFault(
      "EVM history provider is not configured. Submitted transactions still update here.",
    );
  const u = new URL("https://api.etherscan.io/v2/api");
  Object.entries({
    chainid: String(NETWORKS[n].chainId),
    module: "account",
    action,
    address: owner,
    page: "1",
    offset: "30",
    sort: "desc",
    apikey: key,
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new WalletFault("Transaction history provider is unavailable.");
  const data = (await res.json()) as { status: string; message: string; result: unknown };
  if (data.status === "0" && data.message === "No transactions found" && Array.isArray(data.result))
    return [];
  if (data.status !== "1" || !Array.isArray(data.result))
    throw new WalletFault(
      "Transaction history is unavailable for this network. Check your provider's plan and rate limits.",
    );
  return data.result.slice(0, 30);
}
