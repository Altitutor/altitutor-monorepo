export type DailyStudySettingsDraft = {
  newLimit: string;
  reviewLimit: string;
  timezone: string;
};

export function parseDailyStudySettings({ newLimit, reviewLimit, timezone }: DailyStudySettingsDraft) {
  if (!/^\d{1,4}$/.test(newLimit) || !/^\d{1,4}$/.test(reviewLimit)) return null;
  const zone = timezone.trim();
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: zone });
  } catch {
    return null;
  }
  return { newLimit: Number(newLimit), reviewLimit: Number(reviewLimit), timezone: zone };
}

export function parseDesiredRetention(input: string) {
  const decimal = input.trim().replace(',', '.');
  if (!/^0\.\d+$/.test(decimal)) return null;
  const value = Number(decimal);
  return value >= 0.8 && value <= 0.95 ? value : null;
}
