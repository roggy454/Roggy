// Night drive: jump to 22:30, stop the clock and switch on every light in town.
export default function ({ sky, game, log }) {
  const hour = sky.hour;
  sky.setHour(22.5);
  sky.frozen = true;
  game.toast('Night falls on Port Roggy');
  log('Street lights, windows and headlights follow the sky automatically.');
  return {
    stop() {
      sky.frozen = false;
      sky.setHour(hour);
    },
  };
}
