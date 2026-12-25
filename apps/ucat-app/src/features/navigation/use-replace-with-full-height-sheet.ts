import { useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";

export function useReplaceWithFullHeightSheet(route: { key: string; name: string }) {
  const navigation = useNavigation();

  return (params?: Record<string, string | undefined>) => {
    const target = navigation.getState()?.key;
    if (!target) return false;

    // The owning stack ignores this replacement if its source has been dismissed.
    navigation.dispatch({
      ...StackActions.replace(route.name, { ...params, details: "1" }),
      source: route.key,
      target,
    });
    return true;
  };
}
