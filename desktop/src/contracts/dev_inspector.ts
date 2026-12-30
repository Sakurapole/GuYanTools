export interface DevInspectorStatus {
  available: boolean;
  windowOpen: boolean;
  wsUrl: string | null;
  networkInspectionSupported: boolean;
}

export interface DevInspectorApi {
  getStatus: () => Promise<DevInspectorStatus>;
  openMainInspector: () => Promise<DevInspectorStatus>;
  onStatusChanged: (listener: (status: DevInspectorStatus) => void) => () => void;
}

declare global {
  interface Window {
    devInspectorApi?: DevInspectorApi;
  }
}
