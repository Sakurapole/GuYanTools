import type {
  TerminalBackgroundConfig,
  TerminalProfile,
  TerminalProfileAppearance,
} from '@/contracts/terminal';

function hasBackground(background: TerminalBackgroundConfig) {
  return Boolean(background.color || background.image || background.video);
}

export function resolveLocalTerminalAppearance(
  profile: TerminalProfile,
  globalBackground: TerminalBackgroundConfig,
  defaultFontFamily: string
): TerminalProfileAppearance {
  const appearance = profile.appearance;
  const profileBackground = appearance?.background ?? profile.background;
  const background = appearance?.backgroundMode === 'global'
    ? globalBackground
    : profileBackground && hasBackground(profileBackground)
      ? profileBackground
      : appearance?.backgroundMode === 'profile'
        ? profileBackground ?? globalBackground
        : globalBackground;

  return {
    fontFamily: appearance?.fontFamily || defaultFontFamily,
    fontSize: appearance?.fontSize ?? 14,
    fontWeight: appearance?.fontWeight ?? 400,
    backgroundMode: appearance?.backgroundMode,
    background,
  };
}
