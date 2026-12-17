import type { createPlayer } from './playback';

export type Player = Awaited<ReturnType<typeof createPlayer>>;

// Each logical runtime gets its own module instance. Views never own the player.
let active: Player | undefined;

export function bindPlayer(player: Player) {
  if (active) throw new Error('Music player already activated');
  active = player;
  return () => {
    if (active === player) active = undefined;
  };
}

export function getPlayer() {
  if (!active) throw new Error('Music player is not active');
  return active;
}
