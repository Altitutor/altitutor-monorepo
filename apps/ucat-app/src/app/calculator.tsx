import { View } from "react-native";
import { isIPad } from "@/features/navigation/ipad-sheet-close";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Screen, useColors } from "@/components/ui";
import { Calculator } from "@/features/skill-trainer/components/calculator";
export default function CalculatorSheet() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  if (isIPad)
    return (
      <Screen>
        <Calculator />
      </Screen>
    );

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: c.background,
        paddingHorizontal: 12,
        paddingTop: 8,
        paddingBottom: Math.max(12, insets.bottom),
      }}
    >
      <Calculator />
    </View>
  );
}
