import { Lga } from '../models/Lga';
import { State } from '../models/State';
import { AppError } from '../utils/http';
import { lgaKey } from './titleImport.service';

/** What the import and sync need to know about a state: its LGAs, allowed land uses and rent card. */
export async function stateContext(stateId: string) {
  const state = await State.findById(stateId).lean();
  if (!state) throw new AppError(404, 'State not found');
  const lgas = await Lga.find({ stateId }).lean();
  return {
    state,
    lgas,
    lgaByKey: new Map(lgas.map((l) => [lgaKey(l.name), String(l._id)])),
    rentRates: ((state.config as any)?.rentRates ?? []).map((r: any) => ({
      landUse: r.landUse, lgaId: r.lgaId ? String(r.lgaId) : undefined, ratePerSqmKobo: r.ratePerSqmKobo, minimumKobo: r.minimumKobo ?? 0,
    })),
  };
}
