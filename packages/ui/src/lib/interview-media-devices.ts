type DeviceAccess = "granted" | "denied" | "needs-gesture" | "unsupported";

function permissionState(name: "camera" | "microphone") {
  const query = navigator.permissions?.query?.bind(navigator.permissions);
  if (!query) return Promise.resolve("unknown");
  return query({ name: name as PermissionName })
    .then((status) => status.state)
    .catch(() => "unknown");
}

let deviceCapture: Promise<DeviceAccess> | null = null;

/** Ask for the camera and microphone. A shared request avoids two prompts from one join. */
export function captureDevices() {
  if (!deviceCapture) {
    deviceCapture = (async (): Promise<DeviceAccess> => {
      prepareMediaDevices();
      const request = navigator.mediaDevices?.getUserMedia?.bind(
        navigator.mediaDevices,
      );
      if (!request) return "unsupported";
      try {
        const stream = await request({ audio: true, video: true });
        stream.getTracks().forEach((track) => track.stop());
        return "granted";
      } catch (error) {
        const blocked =
          error instanceof DOMException &&
          (error.name === "NotAllowedError" || error.name === "SecurityError");
        if (!blocked) return "denied";
        const states = await Promise.all([
          permissionState("camera"),
          permissionState("microphone"),
        ]);
        return states.includes("denied") ? "denied" : "needs-gesture";
      }
    })().finally(() => {
      deviceCapture = null;
    });
  }
  return deviceCapture;
}

export function prepareMediaDevices() {
  type LegacyGetUserMedia = (
    constraints: MediaStreamConstraints,
    success: (stream: MediaStream) => void,
    failure: (error: Error) => void,
  ) => void;
  const nav = navigator as Navigator & {
    webkitGetUserMedia?: LegacyGetUserMedia;
    getUserMedia?: LegacyGetUserMedia;
  };
  if (typeof nav.mediaDevices?.getUserMedia === "function") return true;
  const legacy = nav.webkitGetUserMedia ?? nav.getUserMedia;
  if (!legacy) return false;
  const devices = nav.mediaDevices ?? ({} as MediaDevices);
  try {
    if (!nav.mediaDevices)
      Object.defineProperty(nav, "mediaDevices", {
        configurable: true,
        value: devices,
      });
  } catch {
    return false;
  }
  try {
    nav.mediaDevices.getUserMedia = (constraints) =>
      new Promise((resolve, reject) => {
        legacy.call(
          nav,
          constraints ?? { audio: true, video: true },
          resolve,
          reject,
        );
      });
  } catch {
    return false;
  }
  return typeof nav.mediaDevices.getUserMedia === "function";
}
