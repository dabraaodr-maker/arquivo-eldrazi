/* Leitor do formato de cartas do Forge (habilidades, custos, filtros e quantidades). Sem dependências. */
(function (root) {
  const MTG = root.MTG || (root.MTG = {});

  /* "SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3" -> {kind:'SP', api:'DealDamage', p:{ValidTgts:'Any', NumDmg:'3'}} */
  function parseLine(str) {
    const out = { kind: null, api: null, p: {}, raw: str };
    String(str || '').split(/\s+\|\s+/).forEach((seg, i) => {
      const m = seg.match(/^\s*([A-Za-z0-9]+)\$\s*([\s\S]*)$/);
      if (!m) return;
      const k = m[1], v = m[2].trim();
      if (i === 0 && (k === 'SP' || k === 'AB' || k === 'DB')) { out.kind = k; out.api = v; return; }
      out.p[k] = v;
    });
    return out;
  }

  const SUPER = ['Basic', 'Legendary', 'Snow', 'World', 'Ongoing'];
  const CTYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Tribal', 'Land', 'Planeswalker', 'Sorcery', 'Conspiracy', 'Dungeon', 'Phenomenon', 'Plane', 'Scheme', 'Vanguard'];
  function parseTypes(s) {
    const words = String(s || '').split(/\s+/).filter(Boolean);
    const t = { sup: [], types: [], sub: [] };
    words.forEach(w => { if (SUPER.includes(w)) t.sup.push(w); else if (CTYPES.includes(w)) t.types.push(w === 'Tribal' ? 'Kindred' : w); else t.sub.push(w); });
    return t;
  }

  /* custo de mana "3 C" / "1 U U" / "X R" / "W/U" / "B/P" -> {g, x, s:[...]} */
  function parseMana(str) {
    const c = { g: 0, x: 0, s: [] };
    if (!str || str === 'no cost') return c;
    String(str).trim().split(/\s+/).forEach(tok => {
      if (/^\d+$/.test(tok)) c.g += parseInt(tok, 10);
      else if (tok === 'X') c.x++;
      else if (tok === 'Y' || tok === 'Z') c.x++;
      else if (/^[WUBRG]P$/.test(tok)) c.s.push(tok[0] + '/P');
      else if (/^[WUBRGC][WUBRG]$/.test(tok)) c.s.push(tok[0] + '/' + tok[1]);
      else if (/^2[WUBRG]$/.test(tok)) c.s.push('2/' + tok[1]);
      else c.s.push(tok.replace(/^P\/([WUBRG])$/, '$1/P'));
    });
    return c;
  }
  const manaValue = c => c.g + c.s.reduce((a, s) => a + (/^2\//.test(s) ? 2 : 1), 0);
  function manaText(c) {
    if (!c) return '';
    const parts = []; for (let i = 0; i < c.x; i++) parts.push('{X}');
    if (c.g || (!c.s.length && !c.x)) parts.push(`{${c.g}}`);
    c.s.forEach(s => parts.push(`{${s}}`));
    return parts.join('');
  }
  const colorsOfMana = c => { const set = new Set(); c.s.forEach(s => s.split('/').forEach(x => { if ('WUBRG'.includes(x)) set.add(x); })); return 'WUBRG'.split('').filter(x => set.has(x)); };

  /* "2 T Sac<1/CARDNAME> PayLife<1>" -> {mana, tap, untap, parts:[{k,n,v}], unknown:[]} */
  function parseCost(str) {
    const c = { mana: null, tap: false, untap: false, parts: [], unknown: [], raw: str || '' };
    if (!str) return c;
    const manaToks = [];
    const toks = String(str).match(/[A-Za-z]+<[^>]*>|\S+/g) || [];
    toks.forEach(t => {
      if (t === 'T') c.tap = true;
      else if (t === 'Q') c.untap = true;
      else if (/^(\d+|[WUBRGCXS]|[WUBRG2C]\/?[WUBRGP])$/.test(t)) manaToks.push(t);
      else {
        const m = t.match(/^([A-Za-z]+)<([^>]*)>$/);
        if (!m) { c.unknown.push(t); return; }
        const [n, ...rest] = m[2].split('/');
        c.parts.push({ k: m[1], n: n, v: (rest[0] || '').replace(/;/g, ','), desc: rest.slice(1).join('/') });
      }
    });
    if (manaToks.length) c.mana = parseMana(manaToks.join(' '));
    return c;
  }

  MTG.forge = { parseLine, parseTypes, parseMana, manaValue, manaText, colorsOfMana, parseCost, SUPER, CTYPES };
})(typeof window !== 'undefined' ? window : globalThis);
