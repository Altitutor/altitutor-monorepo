export function getInitialAndroidSheetDetents(
  route: string,
  details: unknown,
  platform = process.env.EXPO_OS,
) {
  if (
    platform !== "android" ||
    (route !== "study-orb" && route !== "trainer-start")
  ) {
    return undefined;
  }

  // A replacement route starts with its own detents. Changing the detent
  // count on a mounted Android sheet leaves callbacks from the previous set.
  return details === "1" ? "full" : "half_full";
}
