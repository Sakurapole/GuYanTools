export type SplashOwnerWindow = {
  showInactive: () => void;
};

export type SplashWindowToShow = {
  show: () => void;
};

export type MainWindowToFocus = {
  showWindow: () => void;
};

export function showSplashAfterOwner(mainWindow: SplashOwnerWindow, splashWindow: SplashWindowToShow) {
  mainWindow.showInactive();
  splashWindow.show();
}

export function focusMainWindowAfterSplash(mainWindow: MainWindowToFocus) {
  mainWindow.showWindow();
}

export async function finishSplashHandoff(
  splashWindow: { close: () => Promise<void> },
  mainWindow: MainWindowToFocus
) {
  await splashWindow.close();
  focusMainWindowAfterSplash(mainWindow);
}
