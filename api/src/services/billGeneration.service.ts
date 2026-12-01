import { Types } from 'mongoose';
import { Bill } from '../models/Bill';
import { Title } from '../models/Title';
import { dueDateFor } from '../utils/penalty';

/** Creates the year's bill for every ACTIVE title in a state. Idempotent: the unique
 *  (titleId, year) index means re-running only adds bills that are missing. */
export async function generateBillsForState(state: { _id: Types.ObjectId | string; config?: any }, year: number): Promise<number> {
  const dueDate = dueDateFor(year, state.config ?? { dueMonth: 3, dueDay: 31 });
  const cursor = Title.find({ stateId: state._id, status: 'ACTIVE', annualRentKobo: { $gt: 0 } }).cursor();
  let batch: any[] = [];
  let created = 0;

  const flush = async () => {
    if (!batch.length) return;
    try {
      created += (await Bill.insertMany(batch, { ordered: false })).length;
    } catch (e: any) {
      if (e?.code !== 11000 && !e?.writeErrors) throw e; // duplicates = already billed
      created += e.insertedDocs?.length ?? 0;
    }
    batch = [];
  };

  for await (const t of cursor) {
    batch.push({ stateId: state._id, titleId: t._id, lgaId: t.lgaId, year, baseAmountKobo: t.annualRentKobo, dueDate });
    if (batch.length >= 500) await flush();
  }
  await flush();
  return created;
}
