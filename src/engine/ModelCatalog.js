// Curated catalog of real, publicly hosted 3D models.
// Every entry is downloaded at runtime from GitHub or another model site — nothing
// here is built from primitive "parts". `pack: true` marks models whose license
// allows bundling them in the offline pack (npm run fetch-models).
//
// Source strings are explained in ModelSources.js.

const THREE_REPO = 'gh:mrdoob/three.js@r170/examples/models/gltf';
const KHRONOS = 'gh:KhronosGroup/glTF-Sample-Assets@main/Models';
const KENNEY_RACING = 'gh:KenneyNL/Starter-Kit-Racing@main/models';
const KENNEY_CITY = 'gh:KenneyNL/Starter-Kit-City-Builder@main/models';

export const CATALOG = [
  // ---------------- characters ----------------
  {
    id: 'soldier', name: 'Soldier', type: 'character', mb: 2.2, pack: true,
    src: [`${THREE_REPO}/Soldier.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'Mixamo (three.js examples)', license: 'Mixamo — free for use in projects',
    height: 1.8, forward: '-z', anims: { idle: 'Idle', walk: 'Walk', run: 'Run' },
  },
  {
    id: 'xbot', name: 'X Bot', type: 'character', mb: 2.9, pack: true,
    src: [`${THREE_REPO}/Xbot.glb`, 'https://assets.babylonjs.com/meshes/Xbot.glb'],
    site: 'GitHub · mrdoob/three.js', author: 'Mixamo (three.js examples)', license: 'Mixamo — free for use in projects',
    height: 1.78, forward: '+z', anims: { idle: 'idle', walk: 'walk', run: 'run' },
  },
  {
    id: 'hvgirl', name: 'HV Girl', type: 'character', mb: 2.9, pack: true,
    src: ['https://assets.babylonjs.com/meshes/HVGirl.glb', 'gh:BabylonJS/Assets@master/meshes/HVGirl.glb'],
    site: 'Babylon.js assets', author: 'Babylon.js', license: 'CC-BY 4.0',
    height: 1.7, forward: '+z', anims: { idle: 'Idle', walk: 'Walking', dance: 'Samba' },
  },
  {
    id: 'robot', name: 'Expressive Robot', type: 'character', mb: 0.5, pack: true,
    src: [`${THREE_REPO}/RobotExpressive/RobotExpressive.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'Tomás Laulhé (Quaternius style)', license: 'CC0',
    height: 1.6, forward: '+z', anims: { idle: 'Idle', walk: 'Walking', run: 'Running', jump: 'Jump', dance: 'Dance', wave: 'Wave' },
  },
  {
    id: 'cesium-man', name: 'Cesium Man', type: 'character', mb: 0.5, pack: true,
    src: [`${KHRONOS}/CesiumMan/glTF-Binary/CesiumMan.glb`],
    site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'Cesium', license: 'CC-BY 4.0',
    height: 1.75, forward: '+x', anims: { walk: 0 },
  },
  {
    id: 'michelle', name: 'Michelle (dancer)', type: 'character', mb: 3.3, pack: true,
    src: [`${THREE_REPO}/Michelle.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'Mixamo (three.js examples)', license: 'Mixamo — free for use in projects',
    height: 1.7, forward: '+z', anims: { dance: 0 },
  },

  // ---------------- animals ----------------
  {
    id: 'fox', name: 'Fox', type: 'animal', mb: 0.2, pack: true,
    src: [`${KHRONOS}/Fox/glTF-Binary/Fox.glb`],
    site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'PixelMannen (model), tomkranis (rig)', license: 'CC0 + CC-BY 4.0',
    height: 0.62, forward: '+x', anims: { idle: 'Survey', walk: 'Walk', run: 'Run' },
  },
  {
    id: 'horse', name: 'Horse', type: 'animal', mb: 0.2, pack: false,
    src: [`${THREE_REPO}/Horse.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'mirada / ro.me', license: 'three.js examples',
    height: 1.7, forward: '+x', anims: { run: 0 },
  },
  {
    id: 'flamingo', name: 'Flamingo', type: 'bird', mb: 0.1, pack: false,
    src: [`${THREE_REPO}/Flamingo.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'mirada / ro.me', license: 'three.js examples',
    maxDim: 2.2, forward: '+z', anims: { fly: 0 },
  },
  {
    id: 'parrot', name: 'Parrot', type: 'bird', mb: 0.1, pack: false,
    src: [`${THREE_REPO}/Parrot.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'mirada / ro.me', license: 'three.js examples',
    maxDim: 1.2, forward: '+z', anims: { fly: 0 },
  },
  {
    id: 'stork', name: 'Stork', type: 'bird', mb: 0.1, pack: false,
    src: [`${THREE_REPO}/Stork.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'mirada / ro.me', license: 'three.js examples',
    maxDim: 2.0, forward: '+z', anims: { fly: 0 },
  },

  // ---------------- vehicles ----------------
  {
    id: 'concept-car', name: 'Concept Car', type: 'vehicle', mb: 11.8, pack: true,
    src: [`${KHRONOS}/CarConcept/glTF-Binary/CarConcept.glb`],
    site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'Eric Chadwick / DGG (from Unity Fan, CC0)', license: 'CC-BY 4.0',
    length: 4.3, mass: 1350, paint: '^Paint', power: 1.1,
  },
  {
    id: 'sports-car', name: 'Sports Car', type: 'vehicle', mb: 1.7, pack: true,
    src: [`${THREE_REPO}/ferrari.glb`],
    site: 'GitHub · mrdoob/three.js', author: 'vicent091036 (three.js examples)', license: 'CC-BY 4.0',
    length: 4.5, mass: 1300, paint: 'Body_Color', power: 1.35,
    // the model ships flat colours only: real materials, textures and details (CarFinish.js)
    finish: {
      parts: {
        body: 'paint', glass: 'glass', lights: 'headLamp', lights_red: 'tailLens', brakes: 'tailLamp', leds: 'amber',
        chrome: 'chrome', metal: 'satinMetal', plastic_gray: 'blackTrim', grills: 'blackTrim', wipers: 'blackTrim', blue: 'blackTrim',
        interior_light: 'blackout', interior_dark: 'cabin', leather: 'leather', trim: 'leatherRed', carpet: 'carpet',
        carbon_fibre_trim: 'carbon', carbon_fibre: 'carbon', yellow_trim: 'gauge',
        wheel: 'alloy', 'rim_*': 'alloy', centre: 'alloy', nuts: 'alloy', brake: 'disc', tire: 'tyre',
        steering_carbon: 'carbon', steering_leather: 'leather', steering_centre: 'leather', steering_trim: 'leatherRed',
        steering_red_lights: 'leatherRed', steering_column: 'blackout', steering_metal: 'satinMetal',
      },
      // brand badges and lettering, removed: [part, min x, y, z, max x, y, z] in car metres
      // (x = the car's left, y = up, z = forward, tyres on y = 0)
      strip: [
        ['chrome', -0.05, 0.77, -2.04, 0.05, 0.9, -1.97], // rear emblem
        ['chrome', -0.12, 0.93, -1.77, 0.12, 0.95, -1.72], // rear lettering
        ['chrome', -0.04, 0.23, 2.33, 0.04, 0.34, 2.37], // front emblem
        ['cabin', -0.04, 0.23, 2.33, 0.04, 0.34, 2.37], // ... and its backing
        ['chrome', 0.9, 0.35, -0.83, 0.94, 0.39, -0.65], // side badges
        ['chrome', -0.94, 0.35, -0.83, -0.9, 0.39, -0.65],
        ['chrome', -0.53, 0.78, 0.74, -0.43, 0.8, 0.765], // dashboard lettering
        ['gauge', 0.87, 0.68, 0.91, 0.95, 0.78, 1.02], // wing shields
        ['gauge', -0.95, 0.68, 0.91, -0.87, 0.78, 1.02],
        ['gauge', -0.03, 0.56, 2.21, 0.03, 0.6, 2.29], // bonnet badge
      ],
      // [from part, to part, box]: the high-mounted stop light; red buttons in the cabin;
      // the inside of the exhaust tips (deeper than the trim around them), sooty black
      split: [
        ['tailLamp', 'brakeLamp', -0.3, 0.9, -2.0, 0.3, 1.0, -1.9],
        ['tailLens', 'leatherRed', -1, 0, -1, 1, 1.5, 1],
        ['cabin', 'blackout', -0.18, 0.35, -2.003, 0.18, 0.48, -1.6],
        ['satinMetal', 'blackout', -0.18, 0.35, -2.003, 0.18, 0.48, -1.6],
      ],
      plates: { text: '7KD 219', front: 0.3, rear: 0.62 },
      // generic badges where the brand ones were: [ray origin x, y, z, direction x, y, z,
      // width, height]. The bonnet one is a tall oval: it covers the hole under the old one.
      badges: [[0, 1.5, 2.25, 0, -1, 0, 0.052, 0.084], [0, 0.835, -3, 0, 0, 1, 0.06]],
      calipers: true,
    },
  },
  {
    id: 'pickup-red', name: 'Pickup (red)', type: 'vehicle', mb: 0.1, pack: true,
    src: [`${KENNEY_RACING}/vehicle-truck-red.glb`],
    site: 'GitHub · KenneyNL/Starter-Kit-Racing', author: 'Kenney', license: 'CC0',
    length: 4.9, mass: 1900, power: 1.0,
  },
  {
    id: 'pickup-yellow', name: 'Pickup (yellow)', type: 'vehicle', mb: 0.1, pack: true,
    src: [`${KENNEY_RACING}/vehicle-truck-yellow.glb`],
    site: 'GitHub · KenneyNL/Starter-Kit-Racing', author: 'Kenney', license: 'CC0',
    length: 4.9, mass: 1900, power: 1.0,
  },
  {
    id: 'pickup-green', name: 'Pickup (green)', type: 'vehicle', mb: 0.1, pack: true,
    src: [`${KENNEY_RACING}/vehicle-truck-green.glb`],
    site: 'GitHub · KenneyNL/Starter-Kit-Racing', author: 'Kenney', license: 'CC0',
    length: 4.9, mass: 1900, power: 1.0,
  },
  {
    id: 'pickup-purple', name: 'Pickup (purple)', type: 'vehicle', mb: 0.1, pack: true,
    src: [`${KENNEY_RACING}/vehicle-truck-purple.glb`],
    site: 'GitHub · KenneyNL/Starter-Kit-Racing', author: 'Kenney', license: 'CC0',
    length: 4.9, mass: 1900, power: 1.0,
  },
  {
    id: 'milk-truck', name: 'Milk Truck', type: 'vehicle', mb: 0.4, pack: true,
    src: [`${KHRONOS}/CesiumMilkTruck/glTF-Binary/CesiumMilkTruck.glb`],
    site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'Cesium', license: 'CC-BY 4.0',
    length: 5.6, mass: 3200, power: 0.8,
  },
  {
    id: 'toy-car', name: 'Toy Car (scaled up)', type: 'vehicle', mb: 5.0, pack: false,
    src: [`${KHRONOS}/ToyCar/glTF-Binary/ToyCar.glb`],
    site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'Guido Odendahl / Eric Chadwick', license: 'CC0',
    length: 3.6, mass: 900, power: 1.0,
  },

  // ---------------- street props (Poly Haven, CC0, photo-scanned / PBR) ----------------
  { id: 'street-lamp', name: 'Street Lamp', type: 'prop', mb: 1.6, pack: true, src: ['polyhaven:street_lamp_01'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 3000, height: 6.2, mass: 180, breakable: true },
  { id: 'fire-hydrant', name: 'Fire Hydrant', type: 'prop', mb: 4.0, pack: true, src: ['polyhaven:fire_hydrant'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 1800, mass: 90, breakable: true },
  { id: 'trash-can', name: 'Metal Trash Can', type: 'prop', mb: 1.5, pack: true, src: ['polyhaven:metal_trash_can'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 2500, mass: 40 },
  { id: 'road-barrier', name: 'Concrete Barrier', type: 'prop', mb: 3.5, pack: true, src: ['polyhaven:concrete_road_barrier'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 1500, mass: 900 },
  { id: 'utility-box', name: 'Utility Box', type: 'prop', mb: 1.2, pack: true, src: ['polyhaven:utility_box_01'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 2000, mass: 0 },
  { id: 'bench', name: 'Wooden Bench', type: 'prop', mb: 1.0, pack: true, src: ['polyhaven:painted_wooden_bench'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 2000, mass: 60 },
  { id: 'trash-bag', name: 'Trash Bag', type: 'prop', mb: 1.0, pack: true, src: ['polyhaven:trashbag'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 1500, mass: 6 },
  { id: 'aircon', name: 'Air-con Unit', type: 'prop', mb: 1.5, pack: true, src: ['polyhaven:exterior_aircon_unit'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 1200, mass: 0 },
  { id: 'covered-car', name: 'Covered Car', type: 'prop', mb: 1.6, pack: true, src: ['polyhaven:covered_car'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 4000, mass: 1200 },
  { id: 'cardboard-box', name: 'Cardboard Box', type: 'prop', mb: 1.2, pack: true, src: ['polyhaven:cardboard_box_01'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 600, mass: 4 },
  { id: 'crate', name: 'Wooden Crate', type: 'prop', mb: 1.2, pack: true, src: ['polyhaven:wooden_crate_01'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 800, mass: 25 },
  { id: 'payphone', name: 'Payphone', type: 'prop', mb: 2.0, pack: false, src: ['polyhaven:korean_public_payphone_01'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 2500, mass: 0 },
  { id: 'jacaranda', name: 'Jacaranda Tree', type: 'prop', mb: 12, pack: false, src: ['polyhaven:jacaranda_tree'], site: 'Poly Haven', author: 'Poly Haven', license: 'CC0', budget: 40000, mass: 0, height: 11 },
  { id: 'traffic-cone', name: 'Traffic Cone', type: 'prop', mb: 1.9, pack: true, src: [`${KHRONOS}/TrafficCone/glTF-Binary/TrafficCone.glb`], site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'hinndia', license: 'CC-BY 4.0', budget: 800, height: 0.7, mass: 3 },
  { id: 'duck', name: 'Rubber Duck (giant)', type: 'prop', mb: 0.1, pack: true, src: [`${KHRONOS}/Duck/glTF-Binary/Duck.glb`], site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'Sony', license: 'SCEA Shared Source', height: 1.2, mass: 30 },
  { id: 'boombox', name: 'Boom Box', type: 'prop', mb: 10.5, pack: false, src: [`${KHRONOS}/BoomBox/glTF-Binary/BoomBox.glb`], site: 'GitHub · KhronosGroup/glTF-Sample-Assets', author: 'Microsoft', license: 'CC0', maxDim: 0.6, mass: 5 },

  // ---------------- buildings (Kenney, CC0) ----------------
  { id: 'house-a', name: 'House A', type: 'building', mb: 0.05, pack: true, src: [`${KENNEY_CITY}/building-small-a.glb`], site: 'GitHub · KenneyNL/Starter-Kit-City-Builder', author: 'Kenney', license: 'CC0', maxDim: 14 },
  { id: 'house-b', name: 'House B', type: 'building', mb: 0.05, pack: true, src: [`${KENNEY_CITY}/building-small-b.glb`], site: 'GitHub · KenneyNL/Starter-Kit-City-Builder', author: 'Kenney', license: 'CC0', maxDim: 14 },
  { id: 'house-c', name: 'House C', type: 'building', mb: 0.05, pack: true, src: [`${KENNEY_CITY}/building-small-c.glb`], site: 'GitHub · KenneyNL/Starter-Kit-City-Builder', author: 'Kenney', license: 'CC0', maxDim: 14 },
  { id: 'house-d', name: 'House D', type: 'building', mb: 0.05, pack: true, src: [`${KENNEY_CITY}/building-small-d.glb`], site: 'GitHub · KenneyNL/Starter-Kit-City-Builder', author: 'Kenney', license: 'CC0', maxDim: 14 },
  { id: 'garage', name: 'Garage', type: 'building', mb: 0.05, pack: true, src: [`${KENNEY_CITY}/building-garage.glb`], site: 'GitHub · KenneyNL/Starter-Kit-City-Builder', author: 'Kenney', license: 'CC0', maxDim: 14 },
  { id: 'fountain', name: 'Fountain Plaza', type: 'building', mb: 0.05, pack: true, src: [`${KENNEY_CITY}/pavement-fountain.glb`], site: 'GitHub · KenneyNL/Starter-Kit-City-Builder', author: 'Kenney', license: 'CC0', maxDim: 16 },
];

export const CATALOG_BY_ID = new Map(CATALOG.map((e) => [e.id, e]));

// Default triangle budgets applied when a model loads (a catalog `budget` overrides them).
// Shared by the runtime (Assets.finish) and the offline pack (scripts/fetch-models.mjs).
export const LOAD_BUDGET = { character: 16000, vehicle: 60000, prop: 120000 };

export const TYPE_LABELS = {
  character: 'Characters',
  vehicle: 'Vehicles',
  prop: 'Props',
  animal: 'Animals',
  bird: 'Birds',
  building: 'Buildings',
};
