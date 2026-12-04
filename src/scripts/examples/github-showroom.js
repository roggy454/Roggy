// GitHub showroom: streams models straight out of public GitHub repos at runtime
// and lines them up in front of you. Change the list to any repo path you like.
export default async function ({ spawn, player, log }) {
  const models = [
    'gh:KhronosGroup/glTF-Sample-Assets@main/Models/DamagedHelmet/glTF-Binary/DamagedHelmet.glb',
    'gh:KhronosGroup/glTF-Sample-Assets@main/Models/Lantern/glTF-Binary/Lantern.glb',
    'gh:KhronosGroup/glTF-Sample-Assets@main/Models/WaterBottle/glTF-Binary/WaterBottle.glb',
    'gh:KhronosGroup/glTF-Sample-Assets@main/Models/Avocado/glTF-Binary/Avocado.glb',
  ];
  const spawned = [];
  let x = -4.5;
  for (const src of models) {
    const p = player.position;
    log('Downloading', src.split('/').pop());
    const e = await spawn(src, { position: { x: p.x + x, y: p.y + 3, z: p.z + 5 }, scale: src.includes('Avocado') ? 20 : 1 });
    spawned.push(e);
    x += 3;
  }
  log('Showroom ready: every object is a real model with physics.');
  return {
    stop() {
      for (const e of spawned) e.destroy();
    },
  };
}
