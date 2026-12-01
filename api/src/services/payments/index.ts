import { AppError } from '../../utils/http';
import { PaymentProvider, ProviderName } from './PaymentProvider';
import { paystack } from './paystack';
import { remita } from './remita';

const providers: Record<ProviderName, PaymentProvider> = { paystack, remita };

export function getProvider(name?: string | null): PaymentProvider {
  const p = providers[(name ?? 'paystack') as ProviderName];
  if (!p) throw new AppError(500, `Unknown payment provider ${name}`);
  return p;
}
