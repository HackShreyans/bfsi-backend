import { BadRequestException } from '@nestjs/common';

// Verhoeff checksum tables (UIDAI uses Verhoeff for the last Aadhaar digit).
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export const verhoeffValid = (digits: string) => {
  let c = 0;
  digits.split('').reverse().forEach((ch, i) => { c = D[c][P[i % 8][Number(ch)]]; });
  return c === 0;
};

/** Aadhaar: 12 digits, cannot start with 0 or 1, valid Verhoeff check digit. */
export const isValidAadhaar = (value: string) => /^[2-9]\d{11}$/.test(value) && verhoeffValid(value);
/** PAN: AAAAA9999A; 4th character is the holder type (P person, C company, H HUF, F firm, A AOP, T trust, B BOI, L local authority, J juridical, G government). */
export const isValidPan = (value: string) => /^[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]$/.test(value);
/** CKYC identifier: 14 digits. */
export const isValidCkyc = (value: string) => /^\d{14}$/.test(value);

const clean = (value?: string | null) => (value === undefined ? undefined : (value ?? '').toString().trim());

/**
 * Normalises and validates KYC identifiers. Empty values become null.
 * Throws a clear 400 error for an invalid format.
 */
export function normalizeKyc<T extends { aadhaarNo?: string | null; panNo?: string | null; ckycNumber?: string | null }>(dto: T): T {
  const out: any = { ...dto };
  const aadhaar = clean(dto.aadhaarNo);
  if (aadhaar !== undefined) {
    const digits = aadhaar.replace(/[\s-]/g, '');
    if (digits && !isValidAadhaar(digits)) throw new BadRequestException('Aadhaar number is not valid. It must be 12 digits (not starting with 0 or 1) with a correct check digit.');
    out.aadhaarNo = digits || null;
  }
  const pan = clean(dto.panNo);
  if (pan !== undefined) {
    const upper = pan.toUpperCase().replace(/\s/g, '');
    if (upper && !isValidPan(upper)) throw new BadRequestException('PAN is not valid. Format is 5 letters, 4 digits, 1 letter (e.g. ABCPE1234F).');
    out.panNo = upper || null;
  }
  const ckyc = clean(dto.ckycNumber);
  if (ckyc !== undefined) {
    const digits = ckyc.replace(/\s/g, '');
    if (digits && !isValidCkyc(digits)) throw new BadRequestException('CKYC number must be 14 digits.');
    out.ckycNumber = digits || null;
  }
  return out;
}
