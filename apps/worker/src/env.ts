export interface Env {
  DB: D1Database;
  COINGECKO_API_KEY: string;
  JUPITER_API_KEY?: string;
  SOLANA_RPC_URL: string;
  SOLANA_RPC_FALLBACK_URL?: string;
  FEE_WALLET?: string;
  X402_FACILITATOR_URL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}
