// Dance party: rigged characters from GitHub dance in a circle around you at dusk.
export default async function ({ spawn, player, sky, log }) {
  const hour = sky.hour;
  sky.setHour(19.2);
  const who = ['hvgirl', 'robot', 'michelle', 'hvgirl', 'robot', 'michelle'];
  const crowd = [];
  const c = player.position.clone();
  for (let k = 0; k < who.length; k++) {
    const a = (k / who.length) * Math.PI * 2;
    const e = await spawn(who[k], { position: { x: c.x + Math.cos(a) * 4, y: c.y, z: c.z + Math.sin(a) * 4 }, anim: 'dance' });
    crowd.push(e);
  }
  log(`${crowd.length} dancers loaded`);
  return {
    stop() {
      for (const e of crowd) e.destroy();
      sky.setHour(hour);
    },
  };
}
