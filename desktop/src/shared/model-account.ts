export interface DeepSeekAccountDetails {
  available: boolean;
  balances: Array<{ currency: string; total: string; granted: string; toppedUp: string }>;
  models: Array<{ id: string; label: string; contextWindow?: number; maxOutputTokens?: number; inputs?: string[] }>;
}
