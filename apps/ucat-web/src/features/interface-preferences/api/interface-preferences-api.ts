import {
  DEFAULT_UCAT_INTERFACE_PREFERENCES,
  parseUcatInterfacePreferences,
  parseUcatInterfacePreferencesPatch,
  type UcatInterfacePreferences,
} from "@/features/interface-preferences/model/types";

const PREFERENCES_PATH = "/api/ucat/interface-preferences";
const READBACK_TIMEOUT_MS = 3_000;

export const UCAT_PREFERENCES_ACCOUNT_HEADER = "x-ucat-preferences-account";

export class PreferencesAccountChangedError extends Error {
  constructor() {
    super("The signed-in account changed");
  }
}

export class PreferencesSaveUnconfirmedError extends Error {
  constructor(
    readonly confirmedPreferences: UcatInterfacePreferences | null,
    cause: unknown,
  ) {
    super("Could not confirm the interface preference change", { cause });
  }
}

async function readPreferences(response: Response): Promise<UcatInterfacePreferences> {
  if (response.status === 409) throw new PreferencesAccountChangedError();
  if (!response.ok) throw new Error(`Interface preferences request failed (${response.status})`);

  const body = (await response.json()) as { preferences?: unknown } | null;
  const preferences = parseUcatInterfacePreferencesPatch(body?.preferences);
  if (!preferences || Object.keys(preferences).length !== Object.keys(DEFAULT_UCAT_INTERFACE_PREFERENCES).length) {
    throw new Error("Incomplete interface preferences response");
  }
  return parseUcatInterfacePreferences(preferences);
}

export async function fetchUcatInterfacePreferences(
  accountId: string,
  signal?: AbortSignal,
): Promise<UcatInterfacePreferences> {
  return readPreferences(await fetch(PREFERENCES_PATH, {
    cache: "no-store",
    headers: { [UCAT_PREFERENCES_ACCOUNT_HEADER]: accountId },
    signal,
  }));
}

export async function patchUcatInterfacePreferences(
  accountId: string,
  patch: Partial<UcatInterfacePreferences>,
): Promise<UcatInterfacePreferences> {
  try {
    return await readPreferences(await fetch(PREFERENCES_PATH, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        [UCAT_PREFERENCES_ACCOUNT_HEADER]: accountId,
      },
      body: JSON.stringify({ preferences: patch }),
    }));
  } catch (error) {
    if (error instanceof PreferencesAccountChangedError) throw error;

    // The write may have committed even when its response did not reach the browser.
    const confirmed = await fetchUcatInterfacePreferences(accountId, AbortSignal.timeout(READBACK_TIMEOUT_MS))
      .catch((readError: unknown) => {
        if (readError instanceof PreferencesAccountChangedError) throw readError;
        return null;
      });
    if (confirmed && Object.entries(patch).every(([key, value]) =>
      confirmed[key as keyof UcatInterfacePreferences] === value)) {
      return confirmed;
    }
    throw new PreferencesSaveUnconfirmedError(confirmed, error);
  }
}
