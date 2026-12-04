// Duck rain: real glTF ducks (KhronosGroup on GitHub) fall around you with physics.
export default function ({ spawn, player, every, world, log }) {
  const ducks = [];
  every(0.35, async () => {
    const p = player.position;
    const duck = await spawn('duck', {
      position: { x: p.x + (Math.random() - 0.5) * 14, y: p.y + 14, z: p.z + (Math.random() - 0.5) * 14 },
      scale: 0.8 + Math.random() * 1.2,
    });
    ducks.push(duck);
    if (ducks.length > 40) ducks.shift().destroy();
  });
  log('Quack! Ducks are falling around you.');
  return {
    stop() {
      for (const d of ducks) d.destroy();
    },
  };
}
