import { useEffect, useState } from "react";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { StandardConnect } from "@wallet-standard/features";
import type { StandardConnectFeature } from "@wallet-standard/features";
import { SolanaSignAndSendTransaction } from "@solana/wallet-standard-features";
import type { SolanaSignAndSendTransactionFeature } from "@solana/wallet-standard-features";

const CHAIN = "solana:mainnet";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

type SolanaWallet = Wallet & { features: StandardConnectFeature & SolanaSignAndSendTransactionFeature };

function isSolanaWallet(w: Wallet): w is SolanaWallet {
  return StandardConnect in w.features && SolanaSignAndSendTransaction in w.features && w.chains.includes(CHAIN);
}

export function useWallets(): Wallet[] {
  const [wallets, setWallets] = useState<Wallet[]>(() => getWallets().get().filter(isSolanaWallet));
  useEffect(() => {
    const api = getWallets();
    const refresh = () => setWallets(api.get().filter(isSolanaWallet));
    refresh();
    const offRegister = api.on("register", refresh);
    const offUnregister = api.on("unregister", refresh);
    return () => {
      offRegister();
      offUnregister();
    };
  }, []);
  return wallets;
}

export async function connectWallet(wallet: Wallet): Promise<WalletAccount> {
  if (!isSolanaWallet(wallet)) throw new Error("This wallet does not support Solana transactions.");
  const { accounts } = await wallet.features[StandardConnect].connect();
  const account = accounts.find((a) => a.chains.includes(CHAIN)) ?? accounts[0] ?? wallet.accounts[0];
  if (!account) throw new Error("The wallet did not share an account.");
  return account;
}

export async function sendTransaction(wallet: Wallet, account: WalletAccount, transactionBase64: string): Promise<string> {
  if (!isSolanaWallet(wallet)) throw new Error("This wallet does not support Solana transactions.");
  const transaction = Uint8Array.from(atob(transactionBase64), (c) => c.charCodeAt(0));
  const [out] = await wallet.features[SolanaSignAndSendTransaction].signAndSendTransaction({
    account,
    transaction,
    chain: CHAIN,
    options: { commitment: "confirmed", preflightCommitment: "confirmed" },
  });
  if (!out) throw new Error("The wallet returned no signature.");
  return base58(out.signature);
}

export function base58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits: number[] = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i]!;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  return "1".repeat(zeros) + digits.reverse().map((d) => ALPHABET[d]).join("");
}

export type SendFailure = "rejected" | "expired" | "insufficient" | "other";

export function classifyFailure(err: unknown): SendFailure {
  const e = err as { code?: number; message?: string } | null;
  const text = String(e?.message ?? err ?? "").toLowerCase();
  if (e?.code === 4001 || /reject|denied|declin|cancel/.test(text)) return "rejected";
  if (/blockhash|expired|block height/.test(text)) return "expired";
  if (/insufficient|0x1\b|not enough|custom program error: 1\b/.test(text)) return "insufficient";
  return "other";
}
