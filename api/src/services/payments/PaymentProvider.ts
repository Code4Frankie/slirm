export type ProviderName = 'paystack' | 'remita';

export interface InitializeInput {
  email: string;
  amountKobo: number;
  reference: string; // our order id; unique per attempt
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
  payerName?: string;
  payerPhone?: string;
  description?: string;
  // Paystack: settle to the state's subaccount and keep our fee
  subaccount?: string;
  transactionChargeKobo?: number;
  // Remita: split between the state's TSA account and our fee account
  split?: { rentKobo: number; feeKobo: number; tsaAccount: string; tsaBankCode: string; tsaName: string };
}
export interface InitializeResult {
  /** Redirect the payer here (GET)... */
  authorizationUrl?: string;
  /** ...or submit this form to it (POST). Exactly one of the two is set. */
  post?: { url: string; fields: Record<string, string> };
  accessCode?: string;
  reference: string;
  providerRef?: string;
}
export interface VerifyInput { reference: string; providerRef?: string }
export interface VerifyResult {
  success: boolean;
  failed?: boolean; // definitively failed or abandoned (as opposed to still pending)
  amountKobo: number;
  reference: string;
  paidAt?: Date;
}

// Providers sit behind this interface so a state that mandates a particular collection platform
// can be supported without touching billing, receipts or the dashboard.
export interface PaymentProvider {
  name: ProviderName;
  initialize(input: InitializeInput): Promise<InitializeResult>;
  /** Always ask the provider; never trust a notification payload alone. */
  verify(input: VerifyInput): Promise<VerifyResult>;
}
