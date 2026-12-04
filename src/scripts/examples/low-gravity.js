// Low gravity: the whole physics world (cars, props, people) now feels like the Moon.
export default function ({ physics, log }) {
  const before = { ...physics.gravity };
  physics.gravity = { x: 0, y: -2.4, z: 0 };
  log('Gravity is now 2.4 m/s². Try jumping a car off a kerb.');
  return {
    stop() {
      physics.gravity = before;
    },
  };
}
