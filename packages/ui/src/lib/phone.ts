import { getCountries, getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js';

/** True when the value is empty or only a bare country calling code (e.g. "+61"). */
export function isPhoneCountryCodeOnly(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return true;

  return /^\+\d{1,3}$/.test(trimmed) && getCountries().some(country => '+' + getCountryCallingCode(country) === trimmed);
}

export interface PhoneValidationResult {
  phone: string | null;
  error?: string;
}

/**
 * Normalizes an optional phone for storage as international E.164.
 * Returns null when empty or country-code-only.
 */
export function validateOptionalPhoneE164(
  value: string | undefined,
): PhoneValidationResult {
  const trimmed = value?.trim();
  if (!trimmed || isPhoneCountryCodeOnly(trimmed)) {
    return { phone: null };
  }

  const parsed = parsePhoneNumberFromString(trimmed, 'AU');
  if (!parsed?.isValid()) {
    return { phone: null, error: 'Enter a valid phone number, including its country code.' };
  }

  return { phone: parsed.format('E.164') };
}

/** @deprecated Use validateOptionalPhoneE164 */
export const validateOptionalStudentPhone = validateOptionalPhoneE164;
