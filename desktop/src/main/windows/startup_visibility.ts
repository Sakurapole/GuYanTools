export type SplashOwnerWindow = {
  showInactive: () => void;
};

export type SplashWindowToShow = {
  show: () => void;
};

export function showSplashAfterOwner(mainWindow: SplashOwnerWindow, splashWindow: SplashWindowToShow) {
  mainWindow.showInactive();
  splashWindow.show();
}
