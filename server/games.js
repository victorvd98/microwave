// Per-game configuration. The same engine runs several shows; `GAME` (microwave | press) picks one.
// Browser side: games/<id>/ holds that show's scene, stage, effects and test items. Server side: this file holds
// what the AI and the guard need to know about the show (physical tags, prompt wording, ports, chat prefix).
const GAMES = {
  microwave: {
    id: 'microwave', title: 'Microwave', port: 8123, prefix: '!mw',
    intro: 'it gets put in a microwave', fits: 'the microwave',
    guardShow: '"put things in the microwave" show', guardFits: 'a household microwave (about 30cm / 12in)', guardPlace: 'the microwave',
    tags: ['metal', 'foil', 'sealed_liquid', 'pressurized', 'explosive', 'flammable', 'meltable', 'popping', 'water_rich'],
    gooDoc: 'Optional: up to 2 RGB triples (0..1) for what splatters when it bursts',
    tagDocs: "# Physical tags for submit_item (drive the microwave effects; pick ALL that truly apply)\n- metal: any substantial bare metal (fork, spoon, key, coin, can, scissors, jewellery). Sparks + arcing.\n- foil: crinkled thin foil / metallic wrapper (aluminium foil, foil-wrapped chocolate). Sparks + charring.\n- sealed_liquid: sealed shell holding liquid/yolk that bursts from steam pressure (egg, grape, sealed jar of soup, tomato). Explodes.\n- pressurized: sealed container of gas/liquid (soda can is also metal, aerosol, balloon of water, lightbulb? no). Explodes.\n- explosive: things that go bang (firecracker, popcorn bag is NOT this; use popping).\n- flammable: paper, cardboard, cloth, wood, plastic that burns (card, book, sock, matchbox). Burns with flames and smoke.\n- meltable: chocolate, butter, candle wax, ice cream, cheese, plastic toy, crayon, marshmallow? (puffs; use water_rich). Melts into a puddle.\n- popping: things that hop/pop (popcorn, hot dog, sausage, chestnut, corn kernel, bag of popcorn).\n- water_rich: moist food (fruit, vegetables, meat, bread, pizza). Steams, swells, browns.\nInert objects (plate, ceramic mug, rubber duck, pebble): use an empty tags array [] - the microwave just glows and steams a bit.\nOptionally 'goo': for tags sealed_liquid/pressurized/explosive, give the colour of what splatters out as an array of up to 2 RGB triples in 0..1, e.g. [[1,0.78,0.12],[1,0.97,0.9]] for an egg.\n",
    mock: { mug: [], 'soup can': ['metal'], 'chocolate bar': ['meltable'], other: ['water_rich'] },
  },
  press: {
    id: 'press', title: 'Hydraulic press', port: 8130, prefix: '!hp',
    intro: 'it gets crushed in a hydraulic press', fits: 'on the press bed',
    guardShow: '"crush things in a hydraulic press" show', guardFits: 'a tabletop hydraulic press bed (about 40cm / 16in)', guardPlace: 'the press',
    tags: ['soft', 'hollow', 'brittle', 'springy', 'hard', 'liquid', 'pressurized', 'powdery', 'metal'],
    gooDoc: 'Optional: up to 2 RGB triples (0..1) for what squirts out when it is crushed',
    tagDocs: "# Physical tags for submit_item (they drive how the hydraulic press crushes it; pick ALL that truly apply)\nChoose exactly ONE body behaviour (if unsure use soft):\n- soft: squashes flat and stays flat (fruit, bread, cake, butter, clay, plush toy, sandwich, banana, pillow).\n- hollow: thin-walled, crumples with crunching sounds (aluminium can, plastic bottle, cardboard box, paper cup, egg carton, tin, shoe box).\n- brittle: shatters into shards (glass, ceramic mug, lightbulb, egg, cookie, chocolate bar, candy, ice cube, vase, lollipop, crystal).\n- springy: squashes, then bounces back unharmed (rubber ball, tennis ball, sponge, stress ball, foam, marshmallow, rubber duck).\n- hard: unyielding - the press strains, sparks and cannot crush it (steel anvil, solid steel ball, hammer, padlock, diamond, granite rock, engine block, bowling ball).\nThen add any extras that apply:\n- liquid: holds liquid / yolk / juice / paste that squirts out (tomato, grape, orange, egg, soda can, ketchup bottle, jar of jam, water balloon).\n- pressurized: sealed gas that goes BANG when crushed (aerosol can, soda can, sealed chip bag, balloon, lightbulb).\n- powdery: puffs a cloud of powder (flour bag, chalk, cookie, cheese puff, talcum, powder puff).\n- metal: bare metal (matters mostly together with hard: sparks).\nExamples: egg = brittle + liquid; soda can = hollow + liquid + pressurized; steel anvil = hard + metal; tomato = soft + liquid; rubber duck = springy; light bulb = brittle + pressurized.\nOptionally 'goo': for liquid items, the colour of what squirts out as an array of up to 2 RGB triples in 0..1, e.g. [[1,0.78,0.12],[1,0.97,0.9]] for an egg.\n",
    mock: { mug: ['brittle'], 'soup can': ['hollow', 'liquid', 'pressurized'], 'chocolate bar': ['brittle'], other: ['hollow'] },
  },
};
const ALIASES = { 'hydraulic-press': 'press', hydraulic: 'press', 'hydraulic_press': 'press', mw: 'microwave' };
const want = String(process.env.GAME || 'microwave').toLowerCase().trim();
const id = ALIASES[want] || want;
if (!GAMES[id]) { console.error(`Unknown GAME "${want}". Options: ${Object.keys(GAMES).join(', ')}`); process.exit(1); }
export const GAME = GAMES[id];
export const GAME_IDS = Object.keys(GAMES);
