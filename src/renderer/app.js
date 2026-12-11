/* global TFTCore */
(() => {
  const api = window.tft;
  const core = TFTCore;
  const $ = (sel) => document.querySelector(sel);

  const state = {
    config: null,
    set: null,
    sets: [],
    version: null,
    inventory: JSON.parse(localStorage.getItem('inventory') || '{}'),
    board: JSON.parse(localStorage.getItem('board') || '[]'), // apiNames
    profile: null,
    openMatch: null,
  };

  // ---------- Utilidades DOM ----------

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'tip') bindTip(el, v);
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const img = (src, alt) => h('img', { src, alt: alt || '', loading: 'lazy', draggable: 'false' });

  const tooltip = $('#tooltip');
  function bindTip(el, fn) {
    el.addEventListener('mouseenter', () => {
      const content = typeof fn === 'function' ? fn() : fn;
      tooltip.replaceChildren(...[].concat(content).filter((x) => x != null && x !== ''));
      tooltip.classList.remove('hidden');
    });
    el.addEventListener('mousemove', (e) => {
      const r = tooltip.getBoundingClientRect();
      let x = e.clientX + 14;
      let y = e.clientY + 14;
      if (x + r.width > innerWidth - 6) x = e.clientX - r.width - 10;
      if (y + r.height > innerHeight - 6) y = e.clientY - r.height - 10;
      tooltip.style.left = `${Math.max(6, x)}px`;
      tooltip.style.top = `${Math.max(6, y)}px`;
    });
    el.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
  }
  const tipBlock = (title, body) => [h('b', null, title), body ? h('div', null, body) : null];

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  const save = () => {
    localStorage.setItem('inventory', JSON.stringify(state.inventory));
    localStorage.setItem('board', JSON.stringify(state.board));
  };

  // ---------- Índices del set ----------

  let idx = {};
  function buildIndex() {
    const s = state.set;
    idx = {
      champ: new Map(s.champions.map((c) => [c.apiName, c])),
      champByName: new Map(s.champions.map((c) => [c.name, c])),
      trait: new Map(s.traits.flatMap((t) => [t.apiName, ...(t.aliases || [])].map((a) => [a, t]))),
      traitByName: new Map(s.traits.map((t) => [t.name, t])),
      item: new Map([...s.items.components, ...s.items.completed].map((i) => [i.apiName, i])),
      recipes: core.recipeIndex(s.items),
    };
  }

  function itemTip(it) {
    return () => {
      const parts = tipBlock(it.name, it.desc);
      if (it.composition.length === 2) {
        const [a, b] = it.composition.map((x) => idx.item.get(x));
        if (a && b) parts.push(h('div', { class: 'hint' }, `${a.name} + ${b.name}`));
      }
      return parts;
    };
  }

  function champTip(c) {
    return () => [
      h('b', null, `${c.name} · ${c.cost}🪙`),
      h('div', { class: 'hint' }, c.traits.join(' · ')),
      c.ability ? h('div', null, h('u', null, c.ability.name), '\n', c.ability.desc) : null,
    ];
  }

  function unitEl(c, opts = {}) {
    return h(
      'div',
      {
        class: `unit cost-${c.cost} ${opts.cls || ''}`,
        tip: champTip(c),
        onclick: opts.onclick,
        oncontextmenu: opts.oncontextmenu,
      },
      c.icon ? img(c.icon, c.name) : null,
      opts.stars ? h('div', { class: 'stars' }, '★'.repeat(opts.stars)) : null,
      opts.label === false ? null : h('div', { class: 'uname' }, c.name)
    );
  }

  function traitChip(t, count, active, next) {
    const style = active ? active.style : 'inactive';
    return h(
      'div',
      { class: `trait-chip ${style}`, tip: () => tipBlock(t.name, t.desc) },
      h('div', { class: 'ticon' }, img(t.icon, '')),
      h('span', { class: 'tname' }, t.name),
      h(
        'span',
        { class: 'bps' },
        t.breakpoints.map((bp) => h('span', { class: count >= bp.min ? 'reached' : '' }, bp.min))
      ),
      count ? h('span', { class: 'tcount' }, next ? `${count}/${next.min}` : count) : null
    );
  }

  // ---------- Pestaña Objetos ----------

  function renderItems() {
    const { components } = state.set.items;
    const inv = state.inventory;
    $('#componentPicker').replaceChildren(
      ...components.map((c) =>
        h(
          'button',
          {
            class: `comp-btn ${inv[c.apiName] ? 'has' : ''}`,
            tip: itemTip(c),
            onclick: () => {
              inv[c.apiName] = (inv[c.apiName] || 0) + 1;
              save();
              renderItems();
            },
            oncontextmenu: (e) => {
              e.preventDefault();
              if (inv[c.apiName]) inv[c.apiName]--;
              if (!inv[c.apiName]) delete inv[c.apiName];
              save();
              renderItems();
            },
          },
          img(c.icon, c.name),
          inv[c.apiName] ? h('span', { class: 'count' }, inv[c.apiName]) : null
        )
      )
    );

    const itemRow = (it) => {
      const [a, b] = it.composition.map((x) => idx.item.get(x));
      return h(
        'div',
        { class: 'item-row', tip: itemTip(it) },
        img(it.icon, it.name),
        h('span', { class: 'name' }, it.name),
        h('span', { class: 'recipe' }, a ? img(a.icon, a.name) : '', '+', b ? img(b.icon, b.name) : '')
      );
    };

    const total = Object.values(inv).reduce((s, n) => s + n, 0);
    const can = core.craftable(state.set.items, inv);
    $('#craftable').replaceChildren(
      ...(can.length
        ? can.map(itemRow)
        : [h('div', { class: 'empty' }, total ? 'Necesitas otro componente para fabricar algo.' : 'Añade los componentes que tengas en el banco.')])
    );
    const best = total >= 2 ? core.bestCombination(state.set.items, inv) : [];
    $('#bestCombo').replaceChildren(
      ...(best.length ? best.map(itemRow) : [h('div', { class: 'empty' }, '—')])
    );
    renderRecipeGrid();
  }

  function renderRecipeGrid() {
    const comps = state.set.items.components;
    const inv = state.inventory;
    const hasAny = Object.keys(inv).length > 0;
    const cells = [h('div', { class: 'cell head' })];
    for (const c of comps) cells.push(h('div', { class: 'cell head', tip: itemTip(c) }, img(c.icon, c.name)));
    for (const row of comps) {
      cells.push(h('div', { class: 'cell head', tip: itemTip(row) }, img(row.icon, row.name)));
      for (const col of comps) {
        const it = idx.recipes.get(core.pairKey(row.apiName, col.apiName));
        const usable = inv[row.apiName] || inv[col.apiName];
        const craftNow = it && core.craftable({ completed: [it] }, inv).length > 0;
        cells.push(
          it
            ? h(
                'div',
                { class: `cell ${craftNow ? 'hl' : ''} ${hasAny && !usable ? 'dim' : ''}`, tip: itemTip(it) },
                img(it.icon, it.name)
              )
            : h('div', { class: 'cell' })
        );
      }
    }
    $('#recipeGrid').replaceChildren(...cells);
  }

  // ---------- Pestaña Composición ----------

  function boardChamps() {
    return state.board.map((a) => idx.champ.get(a)).filter(Boolean);
  }

  function toggleBoard(c) {
    const i = state.board.indexOf(c.apiName);
    if (i >= 0) state.board.splice(i, 1);
    else if (state.board.length >= 12) return toast('Máximo 12 campeones en el planificador.');
    else state.board.push(c.apiName);
    save();
    renderComp();
  }

  function renderComp() {
    const board = boardChamps();
    $('#boardCount').textContent = `${board.length} campeones · ${board.reduce((s, c) => s + c.cost, 0)} de oro`;
    $('#board').replaceChildren(
      ...(board.length
        ? board.map((c) => unitEl(c, { onclick: () => toggleBoard(c) }))
        : [h('div', { class: 'empty' }, 'Haz clic en campeones de abajo para planificar tu composición.')])
    );

    const traits = core.activeTraits(state.set, board);
    $('#activeTraits').replaceChildren(
      ...(traits.length
        ? traits.map((t) => traitChip(t.trait, t.count, t.active, t.next))
        : [h('div', { class: 'empty' }, '—')])
    );

    const sugg = board.length ? core.suggestChampions(state.set, board, 6) : [];
    $('#suggestions').replaceChildren(
      ...(sugg.length
        ? sugg.map((s) =>
            h(
              'div',
              { class: 'suggestion', onclick: () => toggleBoard(s.champion) },
              unitEl(s.champion, { label: false }),
              h('div', null, h('div', null, `${s.champion.name} `, h('span', { class: 'hint' }, `${s.champion.cost}🪙`)), h('div', { class: 'why' }, s.reasons.join(' · ')))
            )
          )
        : [h('div', { class: 'empty' }, board.length ? 'Sin sugerencias.' : '—')])
    );
    renderChampGrid();
  }

  function renderChampGrid() {
    const q = $('#champSearch').value.trim().toLowerCase();
    const cost = Number($('#costFilter').value) || 0;
    const onBoard = new Set(state.board);
    const list = state.set.champions.filter(
      (c) =>
        (!cost || c.cost === cost) &&
        (!q || c.name.toLowerCase().includes(q) || c.traits.some((t) => t.toLowerCase().includes(q)))
    );
    $('#champGrid').replaceChildren(
      ...list.map((c) => unitEl(c, { cls: onBoard.has(c.apiName) ? 'on-board' : '', onclick: () => toggleBoard(c) }))
    );
  }

  // ---------- Pestaña Rasgos ----------

  function renderTraits() {
    const q = $('#traitSearch').value.trim().toLowerCase();
    const list = state.set.traits
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    $('#traitIndex').replaceChildren(
      ...list.map((t) => {
        const units = state.set.champions.filter((c) => c.traits.includes(t.name));
        const top = t.breakpoints[t.breakpoints.length - 1];
        return h(
          'div',
          { class: 'trait-entry' },
          h('header', null, traitChip(t, 0, top, null)),
          h('div', { class: 'desc' }, t.desc),
          h('div', { class: 'units' }, units.map((c) => unitEl(c, { label: false })))
        );
      })
    );
  }

  // ---------- Pestaña Perfil ----------

  async function openSetup() {
    const cfg = state.config;
    $('#riotId').value = cfg.riotId || '';
    $('#apiKey').value = '';
    $('#apiKey').placeholder = cfg.hasApiKey ? 'Guardada (escribe para cambiarla)' : 'RGAPI-…';
    $('#platform').replaceChildren(
      ...Object.entries(cfg.platforms).map(([k, v]) => h('option', { value: k, selected: k === cfg.platform ? '' : null }, v))
    );
    $('#profileSetup').classList.remove('hidden');
    $('#profileView').classList.add('hidden');
  }

  function closeSetup() {
    $('#profileSetup').classList.add('hidden');
    $('#profileView').classList.remove('hidden');
  }

  async function loadProfile() {
    const body = $('#profileBody');
    if (!state.config.hasApiKey || !state.config.riotId) {
      body.replaceChildren(
        h('div', { class: 'empty' }, 'Conecta tu cuenta para ver tu rango, tu historial y qué rasgos y campeones te funcionan mejor.'),
        h('button', { class: 'primary', onclick: openSetup }, 'Configurar')
      );
      return;
    }
    body.replaceChildren(h('div', { class: 'loading' }, 'Consultando la API de Riot…'));
    try {
      state.profile = await api.profile();
      renderProfile();
    } catch (e) {
      body.replaceChildren(h('div', { class: 'error' }, e.message));
    }
  }

  const fmt = (n, d = 2) => (n == null ? '—' : n.toFixed(d));
  const pct = (n) => (n == null ? '—' : `${Math.round(n * 100)}%`);

  function renderProfile() {
    const { account, league, matches } = state.profile;
    $('#profileName').textContent = `${account.gameName}#${account.tagLine}`;
    const lookup = {
      unit: (id) => (idx.champ.get(id) || {}).name || core.prettyId(id),
      trait: (id) => (idx.trait.get(id) || {}).name || core.prettyId(id),
    };
    const sum = core.summarizeMatches(matches, account.puuid, lookup);
    const body = [];

    const ranked = (league || []).find((l) => l.queueType === 'RANKED_TFT');
    body.push(
      h(
        'div',
        { class: 'rank-line' },
        ranked
          ? [h('b', null, `${ranked.tier} ${ranked.rank} · ${ranked.leaguePoints} LP`), `  (${ranked.wins} victorias / ${ranked.wins + ranked.losses} partidas)`]
          : 'Sin clasificatoria este set.'
      )
    );

    const latestSet = sum.games.length ? Math.max(...sum.games.map((g) => g.set || 0)) : 0;
    if (latestSet && latestSet !== state.set.number) {
      const available = state.sets.some((s) => s.number === latestSet);
      body.push(
        h(
          'div',
          { class: 'notice' },
          available
            ? [`Tus partidas recientes son del set ${latestSet}, pero estás viendo el set ${state.set.number}. `,
               h('button', { class: 'link-btn', onclick: () => changeSet(latestSet) }, `Cambiar al set ${latestSet}`)]
            : `Tus partidas son del set ${latestSet}, que aún no está en los datos de CommunityDragon (${state.config.branch}). ` +
              'Las estadísticas funcionan, pero algunos nombres e iconos pueden faltar hasta que se actualicen. Prueba «Descargar datos de nuevo» en Ajustes.'
        )
      );
    }

    body.push(
      h(
        'div',
        { class: 'stats' },
        [
          [fmt(sum.avgPlacement), 'Puesto medio'],
          [pct(sum.top4Rate), 'Top 4'],
          [sum.wins, 'Victorias'],
          [sum.count, 'Partidas'],
        ].map(([v, l]) => h('div', { class: 'stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))
      )
    );

    body.push(h('h3', null, 'Últimas partidas', h('small', null, 'clic para ver el tablero')));
    body.push(
      h(
        'div',
        { class: 'placements' },
        sum.games.map((g) =>
          h(
            'div',
            {
              class: `place ${g.placement === 1 ? 'p1' : g.placement <= 4 ? 'top4' : ''}`,
              tip: `${new Date(g.date).toLocaleString('es')} · nivel ${g.level}`,
              onclick: () => {
                state.openMatch = state.openMatch === g.matchId ? null : g.matchId;
                renderProfile();
              },
            },
            g.placement
          )
        )
      )
    );
    const open = sum.games.find((g) => g.matchId === state.openMatch);
    if (open) body.push(matchDetail(open));

    const aggTable = (title, rows) => [
      h('h3', null, title),
      h(
        'table',
        { class: 'agg' },
        h('tr', null, h('th', null, 'Nombre'), h('th', { class: 'num' }, 'Partidas'), h('th', { class: 'num' }, 'Puesto'), h('th', { class: 'num' }, 'Top 4')),
        rows.slice(0, 8).map((r) =>
          h('tr', null, h('td', null, r.name), h('td', { class: 'num' }, r.games), h('td', { class: 'num' }, fmt(r.avgPlacement)), h('td', { class: 'num' }, pct(r.top4 / r.games)))
        )
      ),
    ];
    if (sum.count) {
      body.push(...aggTable('Rasgos que más juegas', sum.traits));
      body.push(...aggTable('Campeones que más juegas', sum.units));
      const good = sum.traits.filter((t) => t.games >= 3).sort((a, b) => a.avgPlacement - b.avgPlacement)[0];
      if (good) body.push(h('div', { class: 'notice' }, `Tu mejor rasgo reciente: ${good.name} (puesto medio ${fmt(good.avgPlacement)} en ${good.games} partidas).`));
    }
    $('#profileBody').replaceChildren(...body);
  }

  function matchDetail(g) {
    return h(
      'div',
      { class: 'match-detail' },
      h('div', null, h('b', null, `#${g.placement}`), ` · nivel ${g.level} · ${g.goldLeft ?? 0} de oro sobrante`),
      h('div', { class: 'hint' }, g.traits.map((t) => `${t.name} ${t.units}`).join(' · ')),
      h(
        'div',
        { class: 'units' },
        g.units.map((u) => {
          const c = idx.champ.get(u.id) || { name: u.name, cost: Math.min(5, u.cost), traits: [], icon: '', ability: null };
          const items = u.items.map((i) => (idx.item.get(i) || {}).name || core.prettyId(i));
          const el = unitEl(c, { stars: u.tier, label: false });
          bindTip(el, () => [h('b', null, `${c.name} ${'★'.repeat(u.tier)}`), items.length ? h('div', null, items.join('\n')) : null]);
          return el;
        })
      )
    );
  }

  // ---------- Ajustes ----------

  function renderSettings() {
    const cfg = state.config;
    $('#opacity').value = cfg.opacity;
    $('#branch').value = cfg.branch;
    $('#lang').value = cfg.lang;
    $('#matchCount').value = String(cfg.matchCount);
    $('#setSelect').replaceChildren(
      ...state.sets.map((s, i) =>
        h('option', { value: s.number, selected: s.number === state.set.number ? '' : null }, `Set ${s.number}${i === 0 ? ' (más nuevo)' : ''}`)
      )
    );
    $('#dataInfo').textContent = `Datos: CommunityDragon ${cfg.branch}, versión ${state.version || 'desconocida'}.`;
  }

  async function changeSet(n) {
    state.config = { ...state.config, ...(await api.setConfig({ setNumber: Number(n) })) };
    await loadSet();
  }

  // ---------- Carga ----------

  async function loadSet(force) {
    $('#loading').classList.remove('hidden');
    $('#loading').textContent = 'Cargando datos del set…';
    try {
      const r = await api.loadSet({ force });
      state.set = r.set;
      state.sets = r.sets;
      state.version = r.version;
      buildIndex();
      state.board = state.board.filter((a) => idx.champ.has(a));
      $('#setBadge').textContent = `Set ${r.set.number}`;
      $('#loading').classList.add('hidden');
      renderItems();
      renderComp();
      renderTraits();
      renderSettings();
      if (state.profile) renderProfile();
    } catch (e) {
      $('#loading').textContent = `No se pudieron cargar los datos: ${e.message}`;
    }
  }

  function wire() {
    document.querySelectorAll('.tabs button').forEach((b) =>
      b.addEventListener('click', () => {
        document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
        document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${b.dataset.tab}`));
        if (b.dataset.tab === 'profile' && !state.profile) loadProfile();
      })
    );
    $('#btnMin').onclick = () => api.minimize();
    $('#btnHide').onclick = () => api.hide();
    let ghost = false;
    $('#btnGhost').onclick = () => {
      ghost = !ghost;
      api.setClickThrough(ghost);
    };
    api.onClickThrough((on) => {
      ghost = on;
      $('#btnGhost').classList.toggle('on', on);
      if (on) toast('Modo fantasma activo: pulsa Ctrl+Shift+X para volver a usar el overlay.');
    });

    $('#clearInv').onclick = () => {
      state.inventory = {};
      save();
      renderItems();
    };
    $('#clearBoard').onclick = () => {
      state.board = [];
      save();
      renderComp();
    };
    $('#champSearch').oninput = renderChampGrid;
    $('#costFilter').onchange = renderChampGrid;
    $('#traitSearch').oninput = renderTraits;

    $('#editProfile').onclick = openSetup;
    $('#cancelProfile').onclick = closeSetup;
    $('#refreshProfile').onclick = loadProfile;
    $('#riotPortal').onclick = (e) => {
      e.preventDefault();
      api.openExternal('https://developer.riotgames.com/');
    };
    $('#saveProfile').onclick = async () => {
      const riotId = $('#riotId').value.trim();
      if (!/^.+#.+$/.test(riotId)) return toast('Escribe tu Riot ID como Nombre#TAG.');
      const key = $('#apiKey').value.trim();
      if (key) await api.setApiKey(key);
      if (!key && !state.config.hasApiKey) return toast('Falta la API key.');
      state.config = await api.getConfig().then(async (c) => ({ ...c, ...(await api.setConfig({ riotId, platform: $('#platform').value })), hasApiKey: true }));
      closeSetup();
      loadProfile();
    };

    $('#opacity').oninput = (e) => api.setConfig({ opacity: Number(e.target.value) });
    $('#setSelect').onchange = (e) => changeSet(e.target.value);
    const reloadWith = async (patch) => {
      state.config = { ...state.config, ...(await api.setConfig({ ...patch, setNumber: null })) };
      await loadSet();
    };
    $('#branch').onchange = (e) => reloadWith({ branch: e.target.value });
    $('#lang').onchange = (e) => reloadWith({ lang: e.target.value });
    $('#matchCount').onchange = async (e) => {
      state.config = { ...state.config, ...(await api.setConfig({ matchCount: Number(e.target.value) })) };
      state.profile = null;
    };
    $('#reloadData').onclick = () => loadSet(true);
  }

  async function init() {
    wire();
    state.config = await api.getConfig();
    await loadSet();
  }

  init();
})();
