export function getInitialAndroidSheetDetents(
  route: { name: string; params?: object },
  platform = process.env.EXPO_OS,
) {
  if (
    platform !== "android" ||
    (route.name !== "study-orb" && route.name !== "trainer-start")
  ) {
    return undefined;
  }

  // A replacement route starts with its own detents. Changing the detent
  // count on a mounted Android sheet leaves callbacks from the previous set.
  // Read raw navigation params here. Expo Router's search-param hook has
  // already decoded its values. Accept only a single literal or encoded "1".
  const params = route.params;
  const details = params && "details" in params ? params.details : undefined;
  return details === "1" || details === "%31" ? "full" : "half_full";
}
