import { savedPaymentSplit, type PaymentFeePolicy } from "@/lib/payment-fees";
import type { WalletApiPolicyCreateRequestType } from "@privy-io/server-auth";
import { address, isAddress } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { USDC } from "@/lib/wallet/usdc";
import { WalletFault } from "@/lib/wallet/errors";
import { z } from "zod";

export type RenewalPolicyTerms = {
  feePolicy?: PaymentFeePolicy;
  subscriptionId: string;
  payer: string;
  creator: string;
  treasury: string;
  amountAtomic: string;
  policyOwnerId: string;
};

/** Builds signer-override restrictions; never assign this to the owner's wallet policy. */
export async function renewalPolicy(
  terms: RenewalPolicyTerms,
): Promise<WalletApiPolicyCreateRequestType> {
  if (
    !z.string().uuid().safeParse(terms.subscriptionId).success ||
    !/^[a-zA-Z0-9_-]{1,200}$/.test(terms.policyOwnerId)
  )
    throw new WalletFault("Invalid renewal configuration.");
  if (
    ![terms.payer, terms.creator, terms.treasury].every(isAddress) ||
    new Set([terms.payer, terms.creator, terms.treasury]).size !== 3
  )
    throw new WalletFault("Renewal recipients must be separate valid wallets.");
  if (!/^[1-9][0-9]{0,10}$/.test(terms.amountAtomic))
    throw new WalletFault("Invalid renewal amount.");
  const amount = BigInt(terms.amountAtomic);
  if (amount < 100000n || amount > 10000000000n || amount % 10n !== 0n)
    throw new WalletFault("Invalid renewal amount.");
  const mint = address(USDC.solana!);
  const ata = async (owner: string) =>
    (
      await findAssociatedTokenPda({
        owner: address(owner),
        mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      })
    )[0];
  const source = await ata(terms.payer);
  const destinations = [await ata(terms.creator), await ata(terms.treasury)];
  const split = savedPaymentSplit(terms.amountAtomic, terms.feePolicy ?? "legacy-10pct");
  const amounts = [split.creatorAtomic, split.platformAtomic];
  return {
    version: "1.0",
    chainType: "solana",
    name: `THESIS renew ${terms.subscriptionId}`,
    // A separate owner must authorize any policy expansion; app secret alone is insufficient.
    ownerId: terms.policyOwnerId,
    rules: destinations.map((destination, index) => ({
      name: index ? "Exact THESIS USDC share" : "Exact creator USDC share",
      method: "signAndSendTransaction",
      action: "ALLOW",
      conditions: [
        {
          fieldSource: "solana_token_program_instruction",
          field: "instructionName",
          operator: "eq",
          value: "TransferChecked",
        },
        {
          fieldSource: "solana_token_program_instruction",
          field: "TransferChecked.mint",
          operator: "eq",
          value: mint,
        },
        {
          fieldSource: "solana_token_program_instruction",
          field: "TransferChecked.source",
          operator: "eq",
          value: source,
        },
        {
          fieldSource: "solana_token_program_instruction",
          field: "TransferChecked.authority",
          operator: "eq",
          value: terms.payer,
        },
        {
          fieldSource: "solana_token_program_instruction",
          field: "TransferChecked.destination",
          operator: "eq",
          value: destination,
        },
        {
          fieldSource: "solana_token_program_instruction",
          field: "TransferChecked.amount",
          operator: "eq",
          value: amounts[index]!,
        },
      ],
    })),
  };
}

type Condition = { fieldSource: string; field: string; operator: string; value: unknown };
type Rule = { method: string; action: string; conditions: Condition[] };
function normalizedRules(rules: Rule[]) {
  // Rule names/provider-generated IDs are descriptive. Every executable condition matters.
  return JSON.stringify(
    rules
      .map((rule) => ({
        method: rule.method,
        action: rule.action,
        conditions: rule.conditions
          .map((c) => ({
            fieldSource: c.fieldSource,
            field: c.field,
            operator: c.operator,
            value: c.value,
          }))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  );
}
export function verifyRenewalPolicy(
  actual: { version: string; chainType: string; ownerId: string | null; rules: Rule[] },
  expected: WalletApiPolicyCreateRequestType,
) {
  if (
    actual.version !== "1.0" ||
    actual.chainType !== "solana" ||
    !actual.ownerId ||
    actual.ownerId !== expected.ownerId ||
    normalizedRules(actual.rules) !== normalizedRules(expected.rules as Rule[])
  )
    throw new WalletFault("Renewal permissions do not match the agreed subscription terms.");
}

/** The installed React SDK's removeSigners removes all signers, not one subscription. */
export function canRevokeAllSigners(signers: { signerId: string }[], agreedSignerId: string) {
  return signers.length === 1 && signers[0]?.signerId === agreedSignerId;
}
