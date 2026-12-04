// Checkpoint race: drive through 6 glowing gates placed on the road grid.
export default function ({ THREE, engine, game, player, log }) {
  const { roadPos } = game.cityConst;
  const gates = [];
  const mat = new THREE.MeshBasicMaterial({ color: 0xff5d4a, transparent: true, opacity: 0.75 });
  const ring = new THREE.TorusGeometry(5, 0.35, 10, 40);
  let i = Math.round((player.position.x - roadPos(0)) / 112);
  let j = Math.round((player.position.z - roadPos(0)) / 112);
  for (let k = 0; k < 6; k++) {
    if (k % 2) i = Math.max(0, Math.min(7, i + (Math.random() < 0.5 ? -1 : 1)));
    else j = Math.max(0, Math.min(7, j + (Math.random() < 0.5 ? -1 : 1)));
    const gate = new THREE.Mesh(ring, mat.clone());
    gate.position.set(roadPos(i), 5, roadPos(j));
    engine.scene.add(gate);
    gates.push(gate);
  }
  let next = 0;
  let time = 0;
  gates[0].material.color.set(0x22b8a6);
  game.toast('Race! Drive through the green gate');
  return {
    update(dt) {
      if (next >= gates.length) return;
      time += dt;
      for (const g of gates) g.rotation.y += dt;
      const g = gates[next];
      if (g.position.distanceTo(player.position) < 7) {
        g.visible = false;
        next++;
        if (next < gates.length) gates[next].material.color.set(0x22b8a6);
        else {
          game.toast(`Finished in ${time.toFixed(1)} s`);
          log(`Race time: ${time.toFixed(2)} s`);
        }
      }
    },
    stop() {
      for (const g of gates) g.removeFromParent();
    },
  };
}
