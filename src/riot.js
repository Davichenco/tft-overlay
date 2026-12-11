// Cliente mínimo de la API de Riot para TFT (se ejecuta en el proceso principal,
// así la API key nunca llega al renderer).

const PLATFORMS = {
  la1: 'americas', la2: 'americas', na1: 'americas', br1: 'americas',
  euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe', me1: 'europe',
  kr: 'asia', jp1: 'asia',
  oc1: 'sea', ph2: 'sea', sg2: 'sea', th2: 'sea', tw2: 'sea', vn2: 'sea',
};

const PLATFORM_LABELS = {
  la1: 'LAN', la2: 'LAS', na1: 'NA', br1: 'BR', euw1: 'EUW', eun1: 'EUNE', tr1: 'TR',
  ru: 'RU', me1: 'ME', kr: 'KR', jp1: 'JP', oc1: 'OCE', ph2: 'PH', sg2: 'SG', th2: 'TH',
  tw2: 'TW', vn2: 'VN',
};

class RiotError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function explain(status) {
  switch (status) {
    case 401:
    case 403:
      return 'API key inválida o caducada (las claves de desarrollo caducan cada 24 h).';
    case 404:
      return 'No encontrado: revisa el Riot ID (nombre#tag) y la región.';
    case 429:
      return 'Límite de peticiones de Riot alcanzado; espera un momento.';
    default:
      return `Error de la API de Riot (${status}).`;
  }
}

function createRiotClient({ apiKey, platform, fetchImpl, cache }) {
  const doFetch = fetchImpl || fetch;
  if (!PLATFORMS[platform]) throw new Error(`Región desconocida: ${platform}`);
  const regional = PLATFORMS[platform];
  // account-v1 no existe en "sea": se usa "asia".
  const accountRegion = regional === 'sea' ? 'asia' : regional;

  async function get(host, path, attempt = 0) {
    const res = await doFetch(`https://${host}.api.riotgames.com${path}`, {
      headers: { 'X-Riot-Token': apiKey },
    });
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get('retry-after') || 2) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      return get(host, path, attempt + 1);
    }
    if (!res.ok) throw new RiotError(res.status, explain(res.status));
    return res.json();
  }

  const enc = encodeURIComponent;

  return {
    async account(riotId) {
      const [name, tag] = String(riotId).split('#');
      if (!name || !tag) throw new RiotError(400, 'Escribe tu Riot ID como Nombre#TAG.');
      return get(accountRegion, `/riot/account/v1/accounts/by-riot-id/${enc(name.trim())}/${enc(tag.trim())}`);
    },
    async league(puuid) {
      try {
        return await get(platform, `/tft/league/v1/by-puuid/${enc(puuid)}`);
      } catch (e) {
        if (e.status !== 404) throw e;
        // Alternativa para servidores que aún usen el id de invocador.
        const s = await get(platform, `/tft/summoner/v1/summoners/by-puuid/${enc(puuid)}`);
        if (!s.id) return [];
        return get(platform, `/tft/league/v1/entries/by-summoner/${enc(s.id)}`);
      }
    },
    async matchIds(puuid, count = 20) {
      return get(regional, `/tft/match/v1/matches/by-puuid/${enc(puuid)}/ids?count=${count}`);
    },
    async match(id) {
      if (cache) {
        const hit = await cache.get(id);
        if (hit) return hit;
      }
      const m = await get(regional, `/tft/match/v1/matches/${enc(id)}`);
      if (cache) await cache.set(id, m);
      return m;
    },
    /** Descarga varias partidas con poca concurrencia para respetar los límites. */
    async matches(ids, concurrency = 3) {
      const out = new Array(ids.length);
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const i = next++;
          try {
            out[i] = await this.match(ids[i]);
          } catch (e) {
            if (e.status === 401 || e.status === 403) throw e;
            out[i] = null;
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      return out.filter(Boolean);
    },
  };
}

module.exports = { createRiotClient, PLATFORMS, PLATFORM_LABELS, RiotError };
