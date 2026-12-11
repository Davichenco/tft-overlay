// Lógica pura compartida entre el proceso principal, el renderer y los tests.
// No depende de Electron ni del DOM.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TFTCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const CDRAGON = 'https://raw.communitydragon.org/latest';

  // Los 10 componentes básicos, en el orden habitual del juego.
  const COMPONENTS = [
    'TFT_Item_BFSword',
    'TFT_Item_RecurveBow',
    'TFT_Item_NeedlesslyLargeRod',
    'TFT_Item_TearOfTheGoddess',
    'TFT_Item_ChainVest',
    'TFT_Item_NegatronCloak',
    'TFT_Item_GiantsBelt',
    'TFT_Item_SparringGloves',
    'TFT_Item_Spatula',
    'TFT_Item_FryingPan',
  ];

  // Colores por "style" de los niveles de rasgo de CommunityDragon.
  const TRAIT_STYLE = {
    0: 'inactive',
    1: 'bronze',
    2: 'silver',
    3: 'silver',
    4: 'gold',
    5: 'gold',
    6: 'prismatic',
  };

  /** Convierte una ruta de asset .tex/.dds de CommunityDragon en una URL .png. */
  function iconUrl(path) {
    if (!path) return '';
    return `${CDRAGON}/game/${path.toLowerCase().replace(/\.(tex|dds)$/, '.png')}`;
  }

  function fmtNumber(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '?';
    const r = Math.round(v * 100) / 100;
    return String(r);
  }

  /** Hash FNV-1a de 32 bits (en minúsculas) con el que CommunityDragon nombra variables desconocidas. */
  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (const ch of str.toLowerCase()) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  /** Sustituye @Var@ y @Var*100@ con valores; deja "…" si es un valor que solo se conoce en partida. */
  function fillVars(text, vars) {
    return text.replace(/@([^@*]+)(\*(\d+(?:\.\d+)?))?@/g, (_, name, __, mult) => {
      let v = vars ? vars[name] : undefined;
      if (typeof v !== 'number' && vars) v = vars[`{${fnv1a(name)}}`];
      if (typeof v !== 'number') return '…';
      return fmtNumber(mult ? v * Number(mult) : v);
    });
  }

  /** Quita etiquetas del juego y convierte <br> en saltos de línea. */
  function stripTags(text) {
    return text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\\n/g, '\n')
      .replace(/<\/?(row|expandRow)>/gi, '\n')
      .replace(/%i:[^%]+%/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function cleanDesc(desc, vars) {
    if (!desc) return '';
    return stripTags(fillVars(desc, vars || {}));
  }

  /** Descripción de rasgo: cada fila (row) usa las variables de su nivel. */
  function traitDesc(trait) {
    const effects = trait.effects || [];
    let i = 0;
    const withRows = (trait.desc || '').replace(
      /<(row|expandRow)>([\s\S]*?)<\/\1>/g,
      (_, tag, body) => {
        const eff = effects[i++] || {};
        const vars = Object.assign({}, eff.variables, {
          MinUnits: eff.minUnits,
          MaxUnits: eff.maxUnits,
        });
        return `<row>${fillVars(body, vars)}</row>`;
      }
    );
    return cleanDesc(withRows, (effects[0] || {}).variables);
  }

  /** Sets jugables disponibles (modo estándar), del más nuevo al más viejo. */
  function listSets(cdragon) {
    return (cdragon.setData || [])
      .filter((s) => s.mutator === `TFTSet${s.number}`)
      .map((s) => ({ number: s.number, mutator: s.mutator }))
      .sort((a, b) => b.number - a.number);
  }

  /** Normaliza el JSON enorme de CommunityDragon a lo que usa la app. */
  function normalizeSet(cdragon, setNumber) {
    const sets = listSets(cdragon);
    if (!sets.length) throw new Error('No hay sets en los datos de CommunityDragon');
    const number = setNumber || sets[0].number;
    const raw = cdragon.setData.find((s) => s.mutator === `TFTSet${number}`);
    if (!raw) throw new Error(`Set ${number} no encontrado`);

    const traits = raw.traits.map((t) => ({
      apiName: t.apiName,
      name: t.name,
      icon: iconUrl(t.icon),
      desc: traitDesc(t),
      breakpoints: (t.effects || [])
        .filter((e) => e.minUnits > 0)
        .map((e) => ({ min: e.minUnits, max: e.maxUnits, style: TRAIT_STYLE[e.style] || 'bronze' })),
    }));
    // Algunos rasgos tienen variantes con el mismo nombre (p. ej. Astral en el
    // set 17, que cambia cada partida): nos quedamos con la base y guardamos
    // los demás apiName como alias para traducir partidas de Riot.
    const traitByName = new Map();
    for (const t of traits.slice().sort((a, b) => a.apiName.length - b.apiName.length)) {
      const prev = traitByName.get(t.name);
      if (prev) prev.aliases.push(t.apiName);
      else traitByName.set(t.name, Object.assign(t, { aliases: [] }));
    }

    const seen = new Set();
    const champions = raw.champions
      .filter((c) => c.traits && c.traits.length && c.cost >= 1 && c.cost <= 5)
      .filter((c) => !seen.has(c.name) && seen.add(c.name))
      .map((c) => {
        const vars = {};
        for (const v of (c.ability && c.ability.variables) || []) {
          // Valor a 2 estrellas (índice 2) como referencia.
          if (Array.isArray(v.value)) vars[v.name] = v.value[2] ?? v.value[1];
        }
        return {
          apiName: c.apiName,
          name: c.name,
          cost: c.cost,
          role: c.role || '',
          traits: c.traits.filter((t) => traitByName.has(t)),
          icon: iconUrl(c.squareIcon || c.tileIcon || c.icon),
          ability: c.ability
            ? { name: c.ability.name, desc: cleanDesc(c.ability.desc, vars), icon: iconUrl(c.ability.icon) }
            : null,
          stats: c.stats || {},
        };
      })
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));

    // Solo rasgos que tengan al menos un campeón.
    const usedTraits = new Set(champions.flatMap((c) => c.traits));
    const liveTraits = [...traitByName.values()].filter((t) => usedTraits.has(t.name) && t.breakpoints.length);
    const liveNames = new Set(liveTraits.map((t) => t.name));
    for (const c of champions) c.traits = c.traits.filter((t) => liveNames.has(t));

    return {
      number,
      champions,
      traits: liveTraits,
      items: normalizeItems(cdragon.items || [], number, raw.items),
    };
  }

  /** Componente canónico (TFT_Item_X) de un apiName, o null si no lo es. */
  function componentKind(api) {
    for (const c of COMPONENTS) {
      if (api === c) return c;
      const suffix = c.slice('TFT_Item_'.length);
      if (api.endsWith(`_Component_${suffix}`)) return c;
    }
    return null;
  }

  function normalizeItems(items, setNumber, pool) {
    // Si el set trae su lista de objetos, solo usamos esos.
    const inPool = pool && pool.length ? ((api) => poolSet.has(api)) : () => true;
    const poolSet = new Set(pool || []);
    const mapItem = (i, composition) => ({
      apiName: i.apiName,
      name: i.name,
      icon: iconUrl(i.icon),
      desc: cleanDesc(i.desc, i.effects),
      composition: composition || [],
    });

    const components = [];
    for (const c of COMPONENTS) {
      const cands = items.filter((i) => componentKind(i.apiName) === c);
      const pick = cands.find((i) => i.apiName !== c && inPool(i.apiName)) || cands.find((i) => i.apiName === c);
      if (!pick) continue;
      const item = Object.assign(mapItem(pick), { apiName: c, realApiName: pick.apiName });
      // Las variantes de algunos sets no traen descripción: usamos la genérica.
      const generic = cands.find((i) => i.apiName === c);
      if (!item.desc && generic) item.desc = cleanDesc(generic.desc, generic.effects);
      components.push(item);
    }

    // Para cada par, preferimos el objeto del set (lista del set o prefijo
    // TFT<n>_), luego el genérico TFT_Item_.
    const rank = (api) => {
      if (pool && pool.length) return poolSet.has(api) ? (api.startsWith('TFT_Item_') ? 1 : 0) : 9;
      if (api.startsWith(`TFT${setNumber}_`)) return 0;
      if (api.startsWith('TFT_Item_')) return 1;
      return 9;
    };
    const best = new Map();
    for (const i of items) {
      const comp = (i.composition || []).map(componentKind);
      if (comp.length !== 2 || comp.some((x) => !x)) continue;
      const r = rank(i.apiName);
      if (r === 9) continue;
      const key = pairKey(comp[0], comp[1]);
      const prev = best.get(key);
      if (!prev || r < prev.r) best.set(key, { r, item: i, comp });
    }
    const completed = [...best.values()].map((b) => mapItem(b.item, b.comp));
    return { components, completed };
  }

  function pairKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  /** Índice componente+componente -> objeto completo. */
  function recipeIndex(items) {
    const idx = new Map();
    for (const it of items.completed) idx.set(pairKey(it.composition[0], it.composition[1]), it);
    return idx;
  }

  /**
   * Dado un inventario {apiName: cantidad}, devuelve los objetos que se
   * pueden fabricar ahora mismo (cada uno usando 2 componentes disponibles).
   */
  function craftable(items, inventory) {
    const out = [];
    for (const it of items.completed) {
      const [a, b] = it.composition;
      const have = (x) => inventory[x] || 0;
      if (a === b ? have(a) >= 2 : have(a) >= 1 && have(b) >= 1) out.push(it);
    }
    return out;
  }

  /**
   * Encuentra la mejor combinación de objetos completos a partir de los
   * componentes (maximiza el número de objetos; desempata por prioridad).
   */
  function bestCombination(items, inventory, priority) {
    const pri = priority || {};
    const list = items.completed;
    let best = { items: [], score: -1 };
    const inv = Object.assign({}, inventory);
    function rec(start, chosen) {
      const score = chosen.length * 1000 + chosen.reduce((s, it) => s + (pri[it.apiName] || 0), 0);
      if (score > best.score) best = { items: chosen.slice(), score };
      for (let i = start; i < list.length; i++) {
        const [a, b] = list[i].composition;
        if ((inv[a] || 0) < 1) continue;
        inv[a]--;
        if ((inv[b] || 0) >= 1) {
          inv[b]--;
          chosen.push(list[i]);
          rec(i, chosen);
          chosen.pop();
          inv[b]++;
        }
        inv[a]++;
      }
    }
    rec(0, []);
    return best.items;
  }

  /** Rasgos del tablero con su nivel activo actual. */
  function activeTraits(set, board) {
    const counts = new Map();
    const unique = new Map(board.map((c) => [c.name, c]));
    for (const c of unique.values()) for (const t of c.traits) counts.set(t, (counts.get(t) || 0) + 1);
    const res = [];
    for (const [name, count] of counts) {
      const trait = set.traits.find((t) => t.name === name);
      if (!trait) continue;
      const bps = trait.breakpoints;
      let active = null;
      for (const bp of bps) if (count >= bp.min) active = bp;
      const next = bps.find((bp) => bp.min > count) || null;
      res.push({ trait, count, active, next });
    }
    const styleRank = { prismatic: 4, gold: 3, silver: 2, bronze: 1 };
    return res.sort(
      (a, b) =>
        (b.active ? styleRank[b.active.style] || 0 : -1) - (a.active ? styleRank[a.active.style] || 0 : -1) ||
        b.count - a.count ||
        a.trait.name.localeCompare(b.trait.name)
    );
  }

  /**
   * Sugiere campeones que acercan rasgos al siguiente nivel.
   * Puntúa cada campeón fuera del tablero según cuántos rasgos completa o avanza.
   */
  function suggestChampions(set, board, limit) {
    const onBoard = new Set(board.map((c) => c.name));
    const traits = new Map(activeTraits(set, board).map((t) => [t.trait.name, t]));
    const scored = [];
    for (const c of set.champions) {
      if (onBoard.has(c.name)) continue;
      let score = 0;
      const reasons = [];
      for (const t of c.traits) {
        const st = traits.get(t);
        if (!st) continue;
        if (st.next && st.next.min - st.count === 1) {
          score += 3;
          reasons.push(`completa ${t} (${st.next.min})`);
        } else if (st.next) {
          score += 1;
          reasons.push(`suma a ${t}`);
        }
      }
      if (score > 0) scored.push({ champion: c, score, reasons });
    }
    return scored
      .sort((a, b) => b.score - a.score || b.champion.cost - a.champion.cost)
      .slice(0, limit || 8);
  }

  // ---------- Estadísticas de partidas (API de Riot) ----------

  /** Nombre legible de un id interno, p. ej. "TFT17_Fiora" -> "Fiora". */
  function prettyId(id) {
    return String(id || '')
      .replace(/^TFT\d*_/, '')
      .replace(/^Set\d+_/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2');
  }

  /** Resume partidas de tft-match-v1 para un puuid. */
  function summarizeMatches(matches, puuid, lookup) {
    const unitName = (lookup && lookup.unit) || prettyId;
    const traitName = (lookup && lookup.trait) || prettyId;
    const games = [];
    for (const m of matches) {
      const p = m && m.info && m.info.participants.find((x) => x.puuid === puuid);
      if (!p) continue;
      games.push({
        matchId: m.metadata.match_id,
        date: m.info.game_datetime,
        queueId: m.info.queue_id,
        set: m.info.tft_set_number,
        placement: p.placement,
        level: p.level,
        goldLeft: p.gold_left,
        traits: (p.traits || [])
          .filter((t) => t.tier_current > 0)
          .map((t) => ({ id: t.name, name: traitName(t.name), units: t.num_units, style: t.style }))
          .sort((a, b) => b.style - a.style || b.units - a.units),
        units: (p.units || []).map((u) => ({
          id: u.character_id,
          name: unitName(u.character_id),
          tier: u.tier,
          cost: (u.rarity ?? 0) + 1,
          items: u.itemNames || [],
        })),
      });
    }
    const n = games.length;
    const sum = (f) => games.reduce((s, g) => s + f(g), 0);
    const agg = (key) => {
      const m = new Map();
      for (const g of games) {
        const names = new Set(key(g));
        for (const name of names) {
          const e = m.get(name) || { name, games: 0, placementSum: 0, top4: 0 };
          e.games++;
          e.placementSum += g.placement;
          if (g.placement <= 4) e.top4++;
          m.set(name, e);
        }
      }
      return [...m.values()]
        .map((e) => ({ ...e, avgPlacement: e.placementSum / e.games }))
        .sort((a, b) => b.games - a.games || a.avgPlacement - b.avgPlacement);
    };
    return {
      games,
      count: n,
      avgPlacement: n ? sum((g) => g.placement) / n : null,
      top4Rate: n ? sum((g) => (g.placement <= 4 ? 1 : 0)) / n : null,
      wins: sum((g) => (g.placement === 1 ? 1 : 0)),
      traits: agg((g) => g.traits.filter((t) => t.style >= 2).map((t) => t.name)),
      units: agg((g) => g.units.map((u) => u.name)),
    };
  }

  return {
    CDRAGON,
    COMPONENTS,
    iconUrl,
    cleanDesc,
    traitDesc,
    listSets,
    normalizeSet,
    recipeIndex,
    pairKey,
    craftable,
    bestCombination,
    activeTraits,
    suggestChampions,
    prettyId,
    summarizeMatches,
  };
});
