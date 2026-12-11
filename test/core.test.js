const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const core = require('../src/core');
const { createRiotClient } = require('../src/riot');

// Datos reales opcionales: CDRAGON_JSON=/ruta/es_es.json npm test
const realPath = process.env.CDRAGON_JSON;
const real = realPath && fs.existsSync(realPath) ? JSON.parse(fs.readFileSync(realPath, 'utf8')) : null;

test('descripciones: variables y etiquetas', () => {
  assert.strictEqual(core.cleanDesc('@BonusDamagePercentBase*100@%', { '{a9a813e7}': 0.12 }), '12%');
  assert.strictEqual(core.cleanDesc('Gana <b>@AD*100@%</b> de daño<br>y @X@', { AD: 0.15 }), 'Gana 15% de daño\ny …');
  assert.strictEqual(core.iconUrl('ASSETS/Foo/bar.tex'), 'https://raw.communitydragon.org/latest/game/assets/foo/bar.png');
});

const items = {
  completed: [
    { apiName: 'IE', composition: ['TFT_Item_BFSword', 'TFT_Item_SparringGloves'] },
    { apiName: 'DB', composition: ['TFT_Item_BFSword', 'TFT_Item_BFSword'] },
    { apiName: 'TG', composition: ['TFT_Item_SparringGloves', 'TFT_Item_SparringGloves'] },
  ],
};

test('craftable y mejor combinación', () => {
  const inv = { TFT_Item_BFSword: 2, TFT_Item_SparringGloves: 2 };
  assert.deepStrictEqual(core.craftable(items, inv).map((i) => i.apiName).sort(), ['DB', 'IE', 'TG']);
  assert.strictEqual(core.bestCombination(items, inv).length, 2);
  assert.deepStrictEqual(core.craftable(items, { TFT_Item_BFSword: 1 }), []);
});

test('rasgos activos y sugerencias', () => {
  const set = {
    traits: [
      { name: 'A', breakpoints: [{ min: 2, style: 'bronze' }, { min: 4, style: 'gold' }] },
      { name: 'B', breakpoints: [{ min: 1, style: 'gold' }] },
    ],
    champions: [
      { name: 'x', cost: 1, traits: ['A'] },
      { name: 'y', cost: 2, traits: ['A', 'B'] },
      { name: 'z', cost: 3, traits: ['A'] },
    ],
  };
  const at = core.activeTraits(set, [set.champions[0], set.champions[1]]);
  const a = at.find((t) => t.trait.name === 'A');
  assert.strictEqual(a.count, 2);
  assert.strictEqual(a.active.style, 'bronze');
  assert.strictEqual(a.next.min, 4);
  assert.deepStrictEqual(core.suggestChampions(set, [set.champions[0]]).map((s) => s.champion.name), ['z', 'y']); // empate: primero el más caro
});

test('resumen de partidas', () => {
  const mk = (id, placement, traits) => ({
    metadata: { match_id: id },
    info: {
      game_datetime: 1, queue_id: 1100, tft_set_number: 17,
      participants: [
        { puuid: 'me', placement, level: 8, traits, units: [{ character_id: 'TFT17_Fiora', tier: 2, rarity: 4, itemNames: [] }] },
        { puuid: 'other', placement: 9 - placement, traits: [], units: [] },
      ],
    },
  });
  const s = core.summarizeMatches(
    [mk('a', 1, [{ name: 'TFT17_Astral', num_units: 4, style: 3, tier_current: 2 }]), mk('b', 5, [])],
    'me'
  );
  assert.strictEqual(s.count, 2);
  assert.strictEqual(s.avgPlacement, 3);
  assert.strictEqual(s.top4Rate, 0.5);
  assert.strictEqual(s.wins, 1);
  assert.strictEqual(s.traits[0].name, 'Astral');
  assert.strictEqual(s.units[0].name, 'Fiora');
  assert.strictEqual(s.games[0].units[0].cost, 5);
});

test('cliente de Riot: rutas regionales y errores', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('/league/v1/by-puuid/')) return { ok: false, status: 404, headers: { get: () => null } };
    if (url.includes('/summoners/by-puuid/')) return { ok: true, status: 200, json: async () => ({ id: 'SID' }) };
    return { ok: true, status: 200, json: async () => [] };
  };
  const riot = createRiotClient({ apiKey: 'k', platform: 'la1', fetchImpl });
  await riot.account('Nombre Largo#LAN');
  await riot.league('P');
  await riot.matchIds('P', 10);
  assert.match(calls[0], /^https:\/\/americas\.api\.riotgames\.com\/riot\/account\/v1\/accounts\/by-riot-id\/Nombre%20Largo\/LAN$/);
  assert.ok(calls.some((u) => u === 'https://la1.api.riotgames.com/tft/league/v1/entries/by-summoner/SID'));
  assert.ok(calls.at(-1).startsWith('https://americas.api.riotgames.com/tft/match/v1/matches/by-puuid/P/ids?count=10'));
  const sea = createRiotClient({ apiKey: 'k', platform: 'oc1', fetchImpl });
  await sea.matchIds('P');
  await sea.account('a#b');
  assert.ok(calls.at(-2).startsWith('https://sea.'));
  assert.ok(calls.at(-1).startsWith('https://asia.'));
  const bad = createRiotClient({ apiKey: 'k', platform: 'euw1', fetchImpl: async () => ({ ok: false, status: 403, headers: { get: () => null } }) });
  await assert.rejects(bad.matchIds('P'), /caducada/);
});

test('datos reales de CommunityDragon', { skip: !real && 'sin CDRAGON_JSON' }, () => {
  const sets = core.listSets(real);
  assert.ok(sets.length > 0);
  for (const { number } of sets.slice(0, 2)) {
    const s = core.normalizeSet(real, number);
    assert.ok(s.champions.length >= 40, `set ${number}: ${s.champions.length} campeones`);
    assert.ok(s.traits.length >= 15, `set ${number}: ${s.traits.length} rasgos`);
    assert.strictEqual(s.items.components.length, 10);
    assert.ok(s.items.completed.length >= 45, `set ${number}: ${s.items.completed.length} objetos`);
    for (const c of s.champions) for (const t of c.traits) assert.ok(s.traits.some((x) => x.name === t), `${c.name}: rasgo ${t}`);
    const noVars = s.traits.filter((t) => /@/.test(t.desc));
    assert.strictEqual(noVars.length, 0);
    console.log(`set ${number}: ${s.champions.length} campeones, ${s.traits.length} rasgos, ${s.items.completed.length} objetos;`,
      'sin pares:', 55 - s.items.completed.length,
      '| rasgos con valores dinámicos:', s.traits.filter((t) => t.desc.includes('…')).length);
    const names = s.traits.map((t) => t.name);
    assert.strictEqual(new Set(names).size, names.length, 'rasgos duplicados');
  }
});
