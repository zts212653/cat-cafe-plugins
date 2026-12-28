// F336 Phase C: the living body page. The Host-owned preload provides `clowderCompanion`; outside
// the Host the page stays empty rather than pretending to be connected.
// The world data is a module the package build writes from world.json: the static surface allows no fetch.
// 小导演 (12-15): the body is the director (living-world/engine.mjs), the owner 12-08 「直接迁移成我们的猫猫球」.
import { createBodyHostClient } from './living-world/host-client.mjs';
import { mount } from './living-world/world.mjs';
import world from './skins/xianxian-director/world.mjs';
import xianxian from './skins/xianxian-base/world.mjs';
import yanyan from './skins/yanyan/world.mjs';
import naigai from './skins/naigai/world.mjs';

const sheets = (skin, data) => data.atlases.map(name => `./skins/${skin}/${name}`);
// the other three and their toys (12-27, the owner: 「一框玩具……猫猫球就应该变成这样」)
const room = {
  cast: [['xx', '宪宪', 'xianxian-base', xianxian], ['yy', '砚砚', 'yanyan', yanyan], ['ss', '奶盖', 'naigai', naigai]]
    .map(([id, name, skin, data]) => ({ id, name, data, atlasUrls: sheets(skin, data) })),
  art: Object.fromEntries(['wand', 'mat', 'fish', 'tree', 'basket', 'cup', 'can', 'held'].map(name => [name, `./skins/room/${name}.webp`])),
};

if (window.clowderCompanion) {
  mount(document.getElementById('world'), createBodyHostClient({ bridge: window.clowderCompanion }), { data: world, atlasUrls: sheets('xianxian-director', world), room, lines: document.getElementById('lines') });
}
