import { z } from 'zod';
import { validateOptionalPhoneE164 } from '@altitutor/ui/lib/phone';

export const optionalPhoneSchema = z.string().transform((value, ctx) => {
  const result = validateOptionalPhoneE164(value);
  if (result.error) {
    ctx.addIssue({ code: 'custom', message: result.error });
    return z.NEVER;
  }
  return result.phone ?? '';
});
export const requiredPhoneSchema = optionalPhoneSchema.refine(value => value !== '', 'Phone number is required');
