import { NativeButton } from "@/components/native-button";
import { router, type NativeStackNavigationOptions } from "expo-router";
import { Platform } from "react-native";

export const isIPad = Platform.OS === "ios" && Platform.isPad;

function SheetCloseButton() {
  return (
    <NativeButton
      title="Close"
      close
      onPress={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/");
      }}
    />
  );
}

export const iPadSheetCloseOptions: NativeStackNavigationOptions = isIPad
  ? { headerBackVisible: false, headerLeft: () => <SheetCloseButton /> }
  : {};
