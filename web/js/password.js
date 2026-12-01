/** Mirrors the API's password rule so people get feedback before submitting; the API is still the judge. */
export const passwordHint = (pw) =>
  pw.length < 10 ? 'Use at least 10 characters.' : !/[A-Za-z]/.test(pw) || !/\d/.test(pw) ? 'Use both letters and numbers.' : null;
