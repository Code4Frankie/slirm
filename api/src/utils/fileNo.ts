/** Display form: trimmed, single spaces, upper case. Keeps the state's own punctuation (BN/MK/0012/2004). */
export const cleanFileNo = (raw: string) => raw.trim().replace(/\s+/g, ' ').toUpperCase();

/** Matching key: letters and digits only. "BN/MK/0012/2004", "bn mk 0012 2004" and "BNMK00122004" are the same title.
 *  Uniqueness and citizen search both use this, so formatting differences between the GIS and what
 *  people type never cause a miss or a duplicate. */
export const fileNoKey = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
