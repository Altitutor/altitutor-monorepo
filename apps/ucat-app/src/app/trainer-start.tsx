import { useState } from "react";
import { useLocalSearchParams, useRoute, useRouter } from "expo-router";
import { Stack } from "expo-router/stack";
import { useQuery } from "@tanstack/react-query";
import { isUcatSkillTrainerKey } from "@altitutor/shared";
import { Action, Copy, Failure, Group, Loading, Screen } from "@/components/ui";
import { useTrainers } from "@/features/skill-trainer/catalogue";
import { TrainerDemo } from "@/features/skill-trainer/components/trainer-demo";
import { useOpenScreen } from "@/features/navigation/use-open-screen";
import { api } from "@/lib/api";
import type { SkillTrainerAttemptState } from "@/features/skill-trainer/types/attempt";
import { sheetDiagnostics } from "@/features/navigation/sheet-diagnostics-client";
import { getInitialAndroidSheetDetents } from "@/features/navigation/expandable-sheet";
export default function TrainerStart() {
  const { trainerKey, taskId, blockId } = useLocalSearchParams<{
    trainerKey?: string;
    taskId?: string;
    blockId?: string;
  }>();
  const params = { trainerKey, taskId, blockId };
  const route = useRoute();
  const router = useRouter();
  const query = useTrainers();
  const open = useOpenScreen();
  const androidDetents = getInitialAndroidSheetDetents(route);
  const [showDetails, setShowDetails] = useState(false);
  const howToPlay = androidDetents === "full" || showDetails;
  const block = useQuery({
    queryKey: ["trainer-preview", params.blockId],
    enabled: !!params.blockId,
    queryFn: () =>
      api<{ session: SkillTrainerAttemptState; trainerName: string }>(
        `/learning-modules/blocks/${params.blockId}/skill-trainer-session`,
      ),
  });
  const key =
    block.data?.session.attempt.config_snapshot.trainer_key ??
    params.trainerKey;
  const trainer = query.data?.trainers.find((t) => t.key === key);
  const loading = query.isPending || (!!params.blockId && block.isPending);
  const error = query.error ?? block.error;
  const playable = typeof key === "string" && isUcatSkillTrainerKey(key);
  return (
    <Screen>
      <Stack.Screen
        options={{
          title: trainer?.name ?? block.data?.trainerName ?? "Skill trainer",
          ...(androidDetents
            ? {}
            : { sheetAllowedDetents: howToPlay ? [1] : [0.5, 1] }),
        }}
      />
      {loading ? (
        <Loading variant="detail" />
      ) : error ? (
        <Failure
          error={error}
          retry={() => {
            void query.refetch();
            if (params.blockId) void block.refetch();
          }}
        />
      ) : !key ? (
        <Copy>That skill trainer is unavailable.</Copy>
      ) : (
        <>
          <Group>
            <Copy large>
              {trainer?.name ?? block.data?.trainerName ?? "Skill trainer"}
            </Copy>
            {trainer?.description && <Copy muted>{trainer.description}</Copy>}
            <Copy>
              {block.data?.session.attempt.config_snapshot.time_limit_seconds ??
                trainer?.time_limit_seconds ??
                60}{" "}
              seconds
            </Copy>
          </Group>
          {howToPlay && playable ? (
            <TrainerDemo trainerKey={key} />
          ) : playable ? (
            <Action
              secondary
              title="How to play"
              onPress={() =>
                sheetDiagnostics.requestFullHeight("trainer-start", () => {
                  if (androidDetents) {
                    router.replace({
                      pathname: "/trainer-start",
                      params: { ...params, details: "1" },
                    });
                  } else {
                    setShowDetails(true);
                  }
                })
              }
            />
          ) : null}
          <Action
            title="Start trainer"
            onPress={() =>
              open({
                pathname: "/trainer-play",
                params: { ...params, trainerKey: key },
              })
            }
          />
        </>
      )}
    </Screen>
  );
}
