/* Motor de regras: estado, fluxo do jogo (um gerador que pausa em ask), prioridade, pilha, mana, conjurar, combate, ações de estado, gatilhos. */
(function (root) {
  const MTG = root.MTG || (root.MTG = {});
  const F = MTG.forge;
  const DEFS = MTG.DEFS || (MTG.DEFS = {});
  MTG.TOKENS = MTG.TOKENS || {};
  MTG.PT = MTG.PT || {};
  const COLORWORD = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: '' };
  const CNAME = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

  /* ---------- definições de carta ---------- */
  function mkDef(name, face, extra) {
    const svars = face.SVar || {};
    const d = {
      name, pt: (extra && extra.pt) || MTG.PT[name] || '', cost: F.parseMana(face.ManaCost), types: F.parseTypes(face.Types),
      P: null, T: null, loyalty: face.Loyalty ? parseInt(face.Loyalty, 10) : null, defense: face.Defense ? parseInt(face.Defense, 10) : null,
      K: (face.K || []).slice(), A: (face.A || []).map(F.parseLine), Tr: (face.T || []).map(F.parseLine), S: (face.S || []).map(F.parseLine), R: (face.R || []).map(F.parseLine),
      SVar: svars, oracle: String(face.Oracle || '').replace(/\\n/g, '\n'), colors: null, faces: (extra && extra.faces) || [], mode: (extra && extra.mode) || ''
    };
    if (face.PT) { const [p, t] = face.PT.split('/'); d.P = p; d.T = t; }
    // terrenos com tipo básico têm a habilidade de mana implícita no tipo
    if (d.types.types.includes('Land')) { const BL = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
      Object.entries(BL).forEach(([t, c]) => { if (d.types.sub.includes(t) && !d.A.some(a => a.api === 'Mana' && String(a.p.Produced || '').split(' ').includes(c))) d.A.push(F.parseLine(`AB$ Mana | Cost$ T | Produced$ ${c} | SpellDescription$ Adiciona {${c}}.`)); }); }
    const col = face.Colors || face.Color;
    if (col) d.colors = String(col).split(/[ ,]+/).map(w => COLORWORD[w.toLowerCase()]).filter(x => x !== undefined && x !== '');
    else d.colors = F.colorsOfMana(d.cost);
    if (d.K.includes('Devoid')) d.colors = [];
    return d;
  }
  MTG.defineCard = function (name, full) { if (!DEFS[name]) { DEFS[name] = mkDef(name, full.faces[0], { pt: full.pt, faces: full.faces, mode: full.mode }); DEFS[name].ptOracle = full.opt || ''; DEFS[name].ptType = full.tpt || ''; DEFS[name].fpt = full.fpt || null; } return DEFS[name]; };
  MTG.tokenDef = function (key) {
    const k = 'tok:' + key; if (DEFS[k]) return DEFS[k];
    const t = MTG.TOKENS[key]; if (!t) return null;
    DEFS[k] = mkDef(t.Name || key, t, { pt: MTG.tokenPtName ? MTG.tokenPtName(t.Name || key) : '' }); DEFS[k].token = true; DEFS[k].tkey = key; return DEFS[k];
  };
  const svarLine = (d, k) => d.SVar && d.SVar[k] != null ? F.parseLine(d.SVar[k]) : null;

  /* ---------- aleatório determinístico ---------- */
  function rnd(G) { let t = (G.rng = (G.rng + 0x6D2B79F5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function shuffle(G, a) { if (G.known) a.forEach(id => { for (const k of Object.values(G.known)) delete k[id]; });   // embaralhou: ninguém sabe mais onde está a carta revelada
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd(G) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  /* ---------- criação da partida ---------- */
  MTG.newGame = function (cfg) {
    const G = { cfg, plays: [], mode: cfg.mode || 'x1', rng: (cfg.seed >>> 0) || 1, nid: 0, cards: {}, players: [], teams: [], bf: [], stack: [], log: [], fx: [], trigQ: [], pending: null, over: false,
      winner: null, turn: { n: 0, team: null, step: null, first: null }, pool: {}, combat: null, repQ: [], unsupported: {}, revealed: {}, known: {}, ts: 0, askSeq: 0, flags: {} };
    const teamIds = [...new Set(cfg.players.map(p => p.team))];
    teamIds.forEach(t => G.teams.push({ id: t, life: G.mode === '2hg' ? 30 : 20, poison: 0, lost: false, players: cfg.players.filter(p => p.team === t).map(p => p.id) }));
    cfg.players.forEach(pc => {
      const p = { id: pc.id, name: pc.name, team: pc.team, lib: [], hand: [], gy: [], ex: [], cmd: [], lost: false, drewEmpty: false, mull: 0, landsPlayed: 0, pwUsed: {}, goodHand: pc.goodHand ? +pc.goodHand || 12 : 0 };
      G.players.push(p); G.pool[p.id] = [];
      (pc.deck.main || []).forEach(([q, n]) => { for (let i = 0; i < q; i++) { const c = mkCard(G, n, p.id); if (c) { c.zone = 'lib'; p.lib.push(c.id); } } });
      p.side = (pc.deck.side || []).map(e => e.slice());
      // companheiro: começa fora do jogo (zona de comando); sai de uma cópia do sideboard
      const comp = pc.deck.companion;
      const ce = comp && DEFS[comp] && p.side.find(x => x[1] === comp && x[0] > 0);
      if (ce) { ce[0]--; if (ce[0] <= 0) p.side.splice(p.side.indexOf(ce), 1); const c = mkCard(G, comp, p.id); if (c) { c.zone = 'cmd'; c.companion = true; p.cmd.push(c.id); } }
      shuffle(G, p.lib);
    });
    return G;
  };
  function mkCard(G, name, owner, def) {
    def = def || DEFS[name]; if (!def) return null;
    const c = { id: 'c' + (++G.nid), n: def.name, def, own: owner, ctl: owner, zone: null, tap: false, sick: true, ctr: {}, dmg: 0, dt: false, att: null, tok: !!def.token, ts: 0, face: 0 };
    G.cards[c.id] = c; return c;
  }
  MTG.mkToken = function (G, key, owner) { const d = MTG.tokenDef(key); if (!d) return null; const c = mkCard(G, d.name, owner, d); c.tok = true; return c; };

  /* ---------- consultas ---------- */
  const P = (G, id) => G.players.find(p => p.id === id);
  const teamOf = (G, pid) => G.teams.find(t => t.players.includes(pid));
  const alive = G => G.players.filter(p => !teamOf(G, p.id).lost);
  const opps = (G, pid) => { const t = teamOf(G, pid); return G.players.filter(p => p.team !== t.id && !teamOf(G, p.id).lost).map(p => p.id); };
  const mates = (G, pid) => teamOf(G, pid).players;
  const card = (G, id) => G.cards[id];
  const nm = c => (c && (c.def.pt || c.n)) || '?';
  const isActive = (G, pid) => G.turn.team === teamOf(G, pid).id;
  /* histórico de jogadas (para a coluna de miniaturas na mesa): quem, qual carta, em quê */
  function play(G, rec) { const r = { n: G.turn.n, ...rec }; (G.plays || (G.plays = [])).push(r); if (G.plays.length > 300) G.plays.shift(); return r; }
  MTG.play = play;
  // "1 carta(s)" → "1 carta"; "3 carta(s) revelada(s)" → "3 cartas reveladas"
  function pl(t) { return typeof t !== 'string' || t.indexOf('(s)') < 0 ? t : t.replace(/\b(\d+)((?:\s+[A-Za-zÀ-ÿ]+\(s\))+)/g, (m, n, ws) => n + ws.replace(/\(s\)/g, +n === 1 ? '' : 's')); }
  MTG.pl = pl;
  function log(G, txt, who) { G.log.push({ n: G.turn.n, s: G.turn.step, t: pl(txt), who: who || null }); if (G.log.length > 600) G.log.shift(); }
  MTG.nm = nm;

  /* ---------- características (camadas simplificadas) ---------- */
  function num(G, v, ctx) { if (v == null || v === '') return 0; if (/^-?\d+$/.test(String(v))) return parseInt(v, 10); const r = MTG.evalNum(G, ctx || {}, String(v)); if (r == null) { const sv = ctx && ((ctx.ab && ctx.ab.svars && ctx.ab.svars[v]) || (ctx.src && ctx.src.def.SVar[v])); (MTG.DIAG || (MTG.DIAG = { props: new Set(), nums: new Set() })).nums.add(String(v) + ' = ' + String(sv)); } return r == null ? 0 : r; }
  function baseTypes(G, c) {
    const t = c.def.types; let out = { sup: t.sup.slice(), types: t.types.slice(), sub: t.sub.slice() };
    for (const e of G.fx) if (e.types && appliesTo(G, e, c)) { if (e.typesReplace) out = { sup: out.sup, types: [], sub: [] }; if (e.removeCardTypes) out = { sup: out.sup, types: [], sub: out.sub.filter(x => !F.CTYPES.includes(x)) }; e.types.forEach(x => (F.CTYPES.includes(x) ? out.types : F.SUPER.includes(x) ? out.sup : out.sub).push(x)); }
    if (c.fd) out = c.zone === 'bf' ? { sup: [], types: ['Creature'], sub: [] } : { sup: [], types: [], sub: [] };   // virada no campo: criatura 2/2; virada no exílio (Ugin +1, prenunciar): sem características
    if (c.bestowed && c.zone === 'bf') out = { sup: out.sup, types: ['Enchantment'], sub: ['Aura'] };
    if (!c._bt && c.zone === 'bf') {
      c._bt = true;
      try {
        for (const st of c.def.S) {
          const p = st.p; if (p.Mode !== 'Continuous' || !(p.RemoveType || p.AddType || p.RemoveCardTypes)) continue;
          if (!(p.AffectedDefined === 'Self' || /^Card\.Self/.test(p.Affected || ''))) continue;
          if (p.Affected && !/^Card\.Self$/.test(p.Affected) && !matchCard(G, c, p.Affected.replace(/^Card\.Self\+?/, 'Card.'), { src: c, you: c.ctl })) continue;
          if (!condOk(G, c, p, c.ctl)) continue;
          if (p.RemoveCardTypes) out.types = [];
          if (p.RemoveType) out.types = out.types.filter(t => !p.RemoveType.split(' & ').includes(t));
          if (p.RemoveLandTypes) out.sub = out.sub.filter(x => !LAND_SUB.has(x));
          if (p.AddType) p.AddType.split(' & ').forEach(x => { if (x === 'ChosenType') { x = c.chosen && c.chosen.type; if (!x) return; } const arr = F.CTYPES.includes(x) ? out.types : out.sub; if (!arr.includes(x)) arr.push(x); });
        }
      } finally { c._bt = false; }
    }
    // tipos dados por outras permanentes (Urborg: todo terreno é Pântano; Yavimaya: Floresta)
    if (!BT_GUARD && c.zone === 'bf' && G.bf.length) {
      BT_GUARD = true;
      try {
        for (const { c: s, s: st } of staticEffects(G)) {
          const p = st.p; if (!p.AddType || p.AffectedDefined || /^Card\.Self/.test(p.Affected || '') || !p.Affected || p.AddPower || p.AddToughness || p.SetPower) continue;
          if (!matchCard(G, c, p.Affected, { src: s, you: s.ctl }) || !condOk(G, s, p, s.ctl)) continue;
          if (p.RemoveLandTypes) out.sub = out.sub.filter(x => !LAND_SUB.has(x));   // Lua de Sangue: deixa de ter os tipos de terreno antigos
          p.AddType.split(' & ').forEach(x => { const arr = F.CTYPES.includes(x) ? out.types : F.SUPER.includes(x) ? out.sup : out.sub; if (!arr.includes(x)) arr.push(x); });
        }
      } finally { BT_GUARD = false; }
    }
    return out;
  }
  let BT_GUARD = false;
  const LAND_SUB = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Tower', "Urza's", 'Cave', 'Sphere', 'Town', 'Cloud', 'Planet']);
  /* 305.7: um terreno que vira um tipo básico por efeito de outra permanente (Lua de Sangue) perde as habilidades do próprio texto */
  function landTypeSet(G, c) {
    if (c.zone !== 'bf' || !c.def.types.types.includes('Land')) return false;
    if (G._lts && G._lts.v === G.ver && G._lts.m.has(c.id)) return G._lts.m.get(c.id);
    if (!G._lts || G._lts.v !== G.ver) G._lts = { v: G.ver, m: new Map() };
    let r = false;
    for (const { c: s, s: st } of staticEffects(G)) { const p = st.p; if (!p.RemoveLandTypes || !p.AddType || s.id === c.id || p.AffectedDefined === 'Self') continue; if (p.Affected && matchCard(G, c, p.Affected, { src: s, you: s.ctl }) && condOk(G, s, p, s.ctl)) { r = true; break; } }
    G._lts.m.set(c.id, r); return r;
  }
  MTG.landTypeSet = landTypeSet;
  /* "mágicas instantâneas e feitiços que você controla não podem ser anuladas" (Esfinge da Palavra Final) */
  MTG.uncounterableBy = function (G, c) {
    for (const s of staticSources(G)) for (const r of s.def.R) {
      const p = r.p; if (p.Event !== 'Counter' || !p.ValidSA || (p.ActiveZones && p.ActiveZones !== 'Battlefield')) continue;
      const ok = String(p.ValidSA).split(',').some(alt => { const f = alt.trim().replace(/^Spell\.?/, '').replace('+', '.'); return !f || matchCard(G, c, f.includes('.') || /^[A-Z]/.test(f) ? f : 'Card.' + f, { src: s, you: s.ctl, spell: true }); });
      if (ok) return true;
    }
    return false;
  };
  function colorsOf(G, c) { if (c.fd) return []; let col = c.def.colors.slice(); for (const e of G.fx) if (e.colors && appliesTo(G, e, c)) col = e.colors.slice(); return col; }
  function appliesTo(G, e, c) { if (e.until === 'untap') { const h = card(G, e.host); if (!h || h.zone !== 'bf' || !h.tap) return false; } if (e.ids) return e.ids.includes(c.id) && (!e.ts || (c.zone === 'bf' && c.ts === e.ts)); if (e.valid) return c.zone === 'bf' && matchCard(G, c, e.valid, { src: card(G, e.src), you: e.you }); return false; }
  // Metamorfo: tem todos os tipos de criatura
  const NOT_CREATURE_SUB = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Tower', 'Urza\'s', 'Cave', 'Sphere', 'Town', 'Equipment', 'Vehicle', 'Food', 'Treasure', 'Clue', 'Blood', 'Powerstone', 'Gold', 'Map', 'Spacecraft', 'Fortification', 'Contraption', 'Incubator', 'Junk', 'Attraction', 'Aura', 'Saga', 'Class', 'Room', 'Shrine', 'Curse', 'Background', 'Cartouche', 'Rune', 'Shard', 'Role', 'Case', 'Adventure', 'Arcane', 'Trap', 'Lesson', 'Omen', 'Chorus']);
  const isChangeling = (G, c) => c.def.K.includes('Changeling') || G.fx.some(e => e.kw && e.kw.includes('Changeling') && appliesTo(G, e, c)) || G.bf.some(id => { const s = card(G, id); return s && s.att === c.id && !s.fd && s.def.S.some(st => st.p.AddAllCreatureTypes && st.p.AffectedDefined === 'Equipped'); });
  const hasType = (G, c, t) => { const b = baseTypes(G, c); if (b.types.includes(t) || b.sub.includes(t) || b.sup.includes(t)) return true;
    return !!t && !F.CTYPES.includes(t) && !F.SUPER.includes(t) && !NOT_CREATURE_SUB.has(t) && /^[A-Z]/.test(t) && b.types.includes('Creature') && isChangeling(G, c); };
  /* estáticas contínuas de permanentes em jogo (e de cartas com EffectZone$ All) */
  function staticEffects(G) {
    if (G._stC && G._stC.v === G.ver) return G._stC.list;
    const list = [];
    const srcs = G.bf.map(id => card(G, id)); G.players.forEach(p => p.cmd.forEach(id => { const e = card(G, id); if (e && e.def.effect) srcs.push(e); }));
    for (const c of srcs) {
      if (!c || c.fd) continue;
      c.def.S.forEach((s, i) => { if (s.p.Mode === 'Continuous' && !s.p.EffectZone && !s.p.MayPlay) list.push({ c, s, i }); });
      eqAuraKw(c).forEach(s => list.push({ c, s, i: -1 }));
    }
    G._stC = { v: G.ver, list }; return list;
  }
  function eqAuraKw() { return []; }
  function condOk(G, c, p, you) {
    if (p.Condition === 'Blessing' && !P(G, you).blessing) return false;   // bênção da cidade (Ascender)
    if (p.Condition === 'PlayerTurn' && !isActive(G, you)) return false;
    if (p.Condition === 'NotPlayerTurn' && isActive(G, you)) return false;
    if (p.Condition === 'Metalcraft' || p.Metalcraft) return countValid(G, 'Artifact.YouCtrl', { src: c, you }) >= 3;
    if (p.Condition === 'Threshold' || p.Threshold) return P(G, you).gy.length >= 7;
    if (p.Condition === 'Delirium') { const ts = new Set(); P(G, you).gy.forEach(id => card(G, id).def.types.types.forEach(t => ts.add(t))); return ts.size >= 4; }
    if (p.CheckSVar) { const v = num(G, p.CheckSVar, { src: c, you, ab: { svars: c.def.SVar } }); return cmp(v, p.SVarCompare || 'GE1', G, { src: c, you }); }
    if (p.IsPresent) { const n = countValid(G, p.IsPresent, { src: c, you }, p.PresentZone); return cmp(n, p.PresentCompare || 'GE1', G, { src: c, you }); }
    return true;
  }
  function cmp(v, expr, G, ctx) { const m = String(expr).match(/^(LT|LE|EQ|NE|GE|GT)(.+)$/); if (!m) return true; const n = num(G, m[2], ctx); return { LT: v < n, LE: v <= n, EQ: v === n, NE: v !== n, GE: v >= n, GT: v > n }[m[1]]; }
  function ch(G, c) {
    const d = c.def, bt = baseTypes(G, c);
    const o = { name: c.fd ? '' : c.n, sup: bt.sup, types: bt.types, sub: bt.sub, colors: colorsOf(G, c), p: null, t: null, kw: c.fd ? [] : d.K.slice(), mv: F.manaValue(d.cost), noAb: false, cantBlock: false, cantAttack: false };
    if (c.fd) { if (c.zone === 'bf') { o.p = 2; o.t = 2; } }
    else if (d.P != null) { o.p = /^\d+$/.test(d.P) ? +d.P : 0; o.t = /^\d+$/.test(d.T) ? +d.T : 0; }
    if (G._chDepth > 3) return o;
    G._chDepth = (G._chDepth || 0) + 1;
    try {
      // efeitos com prazo (pump, animar, palavras-chave)
      const setPT = [], mod = [], lose = [];
      for (const e of G.fx) if (appliesTo(G, e, c)) {
        if (e.setP != null || e.setT != null) setPT.push(e); if (e.p || e.t) mod.push(e);
        if (e.kw) o.kw.push(...e.kw); if (e.removeKw) lose.push(...e.removeKw); if (e.loseAll) { o.kw = []; o.noAb = true; } if (e.cantBlock) o.cantBlock = true; if (e.cantAttack) o.cantAttack = true;
      }
      // estáticas dos permanentes
      for (const { c: s, s: st } of staticEffects(G)) {
        const p = st.p; const you = s.ctl;
        if (!condOk(G, s, p, you)) continue;
        let hit = false;
        if (p.AffectedDefined) { const a = p.AffectedDefined; hit = (a === 'Self' && s.id === c.id) || (a === 'Equipped' && s.att === c.id && hasType(G, s, 'Equipment')) || (a === 'Enchanted' && s.att === c.id) || (a === 'You' && false); }
        else if (p.Affected) hit = c.zone === (p.AffectedZone ? ({ Exile: 'exile', Graveyard: 'gy', Hand: 'hand' })[p.AffectedZone] || 'bf' : 'bf') && matchCard(G, c, p.Affected, { src: s, you, rem: s.rem, imp: s.imp });
        if (!hit) continue;
        const ctx = { src: s, you, ab: { svars: s.def.SVar } };
        if (p.CharacteristicDefining || p.SetPower || p.SetToughness) setPT.push({ setP: p.SetPower != null ? num(G, p.SetPower, ctx) : null, setT: p.SetToughness != null ? num(G, p.SetToughness, ctx) : null, cda: !!p.CharacteristicDefining });
        if (p.AddPower || p.AddToughness) mod.push({ p: num(G, p.AddPower, ctx), t: num(G, p.AddToughness, ctx) });
        if (p.AddKeyword) o.kw.push(...p.AddKeyword.split(' & '));
        if (p.RemoveKeyword) lose.push(...p.RemoveKeyword.split(' & '));
        if (p.AddStaticAbility) p.AddStaticAbility.split(' & ').forEach(k => { const l = s.def.SVar[k]; if (!l) return; const gs = F.parseLine(l).p; if (gs.Mode !== 'Continuous' || (gs.AffectedDefined && gs.AffectedDefined !== 'Self') || !condOk(G, c, gs, c.ctl)) return;
          const gx = { src: c, you: c.ctl, ab: { svars: s.def.SVar } }; if (gs.AddPower || gs.AddToughness) mod.push({ p: num(G, gs.AddPower, gx), t: num(G, gs.AddToughness, gx) }); if (gs.AddKeyword) o.kw.push(...gs.AddKeyword.split(' & ')); });
        if (p.RemoveAllAbilities) { o.kw = []; o.noAb = true; }
        if (p.RemoveLandTypes) o.sub = o.sub.filter(x => !LAND_SUB.has(x));
        if (p.AddType) p.AddType.split(' & ').forEach(x => { if (x === 'ChosenType') { x = s.chosen && s.chosen.type; if (!x) return; } if (F.CTYPES.includes(x)) { if (!o.types.includes(x)) o.types.push(x); } else if (!o.sub.includes(x)) o.sub.push(x); });
      }
      // CDA próprias (ex.: força = mágicas no cemitério) valem em qualquer zona
      d.S.forEach(st => { const p = st.p; if (p.Mode === 'Continuous' && p.CharacteristicDefining && (p.Affected === 'Card.Self' || p.AffectedDefined === 'Self' || !p.Affected)) { const ctx = { src: c, you: c.ctl, ab: { svars: d.SVar } }; if (p.SetPower) o.p = num(G, p.SetPower, ctx); if (p.SetToughness) o.t = num(G, p.SetToughness, ctx); } });
      setPT.filter(e => !e.cda).forEach(e => { if (e.setP != null) o.p = e.setP; if (e.setT != null) o.t = e.setT; });
      mod.forEach(e => { o.p += e.p || 0; o.t += e.t || 0; });
      if (lose.length) o.kw = o.kw.filter(k => !lose.some(r => k === r || k.startsWith(r + ':') || k.startsWith(r + ' ')));
      o.kw.forEach(k => { if (/can't attack/i.test(k)) o.cantAttack = true; if (/can't block/i.test(k)) o.cantBlock = true; });
      if (o.p != null) { o.p += (c.ctr.P1P1 || 0) - (c.ctr.M1M1 || 0); o.t += (c.ctr.P1P1 || 0) - (c.ctr.M1M1 || 0); }
    } finally { G._chDepth--; }
    return o;
  }
  const kwList = (G, c) => ch(G, c).kw;
  function hasKw(G, c, k) { const l = kwList(G, c); return l.some(x => x === k || x.startsWith(k + ':') || x.startsWith(k + ' ')); }
  function kwVal(G, c, k) { const x = kwList(G, c).find(x => x.startsWith(k + ':')); return x ? x.slice(k.length + 1) : null; }
  const isCreature = (G, c) => hasType(G, c, 'Creature');
  MTG.ch = ch; MTG.hasKw = hasKw; MTG.hasType = hasType;

  /* ---------- filtros Valid ---------- */
  const TYPE_PT = { fada: 'Faerie', vampiro: 'Vampire', zumbi: 'Zombie', 'espírito': 'Spirit', espirito: 'Spirit', 'dragão': 'Dragon', dragao: 'Dragon', elfo: 'Elf', humano: 'Human', mago: 'Wizard', cavaleiro: 'Knight', soldado: 'Soldier', goblin: 'Goblin', ninja: 'Ninja', eldrazi: 'Eldrazi', construto: 'Construct', anjo: 'Angel', 'demônio': 'Demon', demonio: 'Demon' };
  const foldTxt = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  MTG.typeFromText = t => TYPE_PT[String(t || '').toLowerCase().trim()] || TYPE_PT[foldTxt(t)] || (String(t || '').trim().replace(/^\w/, m => m.toUpperCase()));
  function propOk(G, c, prop, ctx) {
    const you = ctx.you, src = ctx.src;
    if (prop[0] === '!') return !propOk(G, c, prop.slice(1), ctx);
    let mm;
    if ((mm = prop.match(/^counters_(LT|LE|EQ|NE|GE|GT)(\d+)_(\w+)$/))) return cmp(c.ctr[mm[3]] || 0, mm[1] + mm[2], G, ctx);
    if (prop === 'surged') return c.castHow === 'surge';
    if (prop === 'cmcEven' || prop === 'cmcOdd') { const v = F.manaValue(c.def.cost) + (c.zone === 'stack' && c.xPaid ? c.xPaid : 0); return prop === 'cmcEven' ? v % 2 === 0 : v % 2 === 1; }
    if (prop === 'NamedCard') { const n = src && src.chosen && src.chosen.name; return !!n && (foldTxt(n) === foldTxt(c.n) || foldTxt(n) === foldTxt(c.def.pt)); }
    if (prop === 'ChosenCard' || prop === 'ChosenCardStrict') { const chs = ctx.chosen || (src && src.chosen); return !!(chs && chs.card === c.id); }
    if (prop === 'ChosenCtrl') { const chs = ctx.chosen || (src && src.chosen); return !!(chs && chs.player && (c.zone === 'bf' ? c.ctl : c.own) === chs.player); }
    if (prop === 'ChosenType') { const t = ctx.chosenType || (src && src.chosen && src.chosen.type); return !!t && hasType(G, c, MTG.typeFromText(t)); }
    if (prop === 'wasCastFromExile') return c.castFrom === 'exile';
    if (prop === 'wasCastFromYourGraveyardByYou' || prop === 'wasCastFromGraveyard') return c.castFrom === 'gy' && (prop === 'wasCastFromGraveyard' || c.ctl === you);
    if (prop === 'wasCastFromYourHandByYou' || prop === 'wasCastFromHand') return c.castFrom === 'hand' && (prop === 'wasCastFromHand' || c.ctl === you);
    if (prop === 'wasCast') return !!c.castFrom;
    if (prop === 'ExiledWithSource' || prop === 'ExiledWithEffectSource') return c.zone === 'exile' && !!ctx.src && c.exiledWith === ctx.src.id;
    if (prop === 'kicked') { const so = G.stack.find(x => x.card === c.id); return !!(so ? so.kicked : c.kicked); }
    if ((mm = prop.match(/^ManaCost(\d+)$/))) return c.def.cost.g === +mm[1] && !c.def.cost.s.length && !c.def.cost.x;
    if (prop === 'ManaAbility' || prop === 'nonManaAbility') return true;
    if (prop === 'Self') return !!src && c.id === src.id;
    if (prop === 'Other' || prop === 'StrictlyOther') return !src || c.id !== src.id;
    if (prop === 'EffectSource') return !!(src && src.host === c.id);
    if (prop === 'YouCtrl') return c.ctl === you;
    if (prop === 'OppCtrl') return opps(G, you).includes(c.ctl);
    if (prop === 'YouDontCtrl') return c.ctl !== you;
    if (prop === 'YouOwn') return c.own === you;
    if (prop === 'OppOwn') return opps(G, you).includes(c.own);
    if (prop === 'token' || prop === 'Token') return c.tok;
    if (prop === 'tapped') return c.tap; if (prop === 'untapped') return !c.tap;
    if (prop === 'attacking') return !!(G.combat && G.combat.att[c.id]);
    if (prop === 'blocking') return !!(G.combat && G.combat.blk[c.id]);
    if (prop === 'unblocked') return !!(G.combat && G.combat.att[c.id] && !Object.values(G.combat.blk).some(a => a.includes(c.id)));
    if (prop === 'Colorless') return colorsOf(G, c).length === 0;
    if (prop === 'MultiColor') return colorsOf(G, c).length > 1;
    if (prop === 'MonoColor') return colorsOf(G, c).length === 1;
    const colorKey = Object.entries(CNAME).find(([k, v]) => v === prop); if (colorKey) return colorsOf(G, c).includes(colorKey[0]);
    if (prop === 'EquippedBy' || prop === 'EnchantedBy' || prop === 'AttachedBy') return !!(src && src.att === c.id);
    if (prop === 'Equipped') return G.bf.some(id => card(G, id).att === c.id && hasType(G, card(G, id), 'Equipment'));
    if (prop === 'Enchanted') return G.bf.some(id => card(G, id).att === c.id && hasType(G, card(G, id), 'Aura'));
    if (prop === 'IsRemembered') return (ctx.rem || []).includes(c.id);
    // "atacou neste combate"; com contagem (Quiteon: "ele e pelo menos duas outras criaturas atacaram" = GE3 atacantes, ele incluído)
    if ((mm = prop.match(/^attackedThisCombat(?: (GE|LE|EQ|GT|LT|NE)(\d+))?$/))) {
      const att = G.combat && G.combat.att ? Object.keys(G.combat.att) : [];
      if (!att.includes(c.id)) return false;
      if (!mm[1]) return true;
      const n = att.filter(id => { const x = card(G, id); return x && x.zone === 'bf' && isCreature(G, x); }).length;
      return cmp(n, mm[1] + mm[2], G, ctx); }
    if (prop === 'escaped') return !!c.escaped;
    if (prop === 'withToxic') return toxicN(G, c) > 0;
    if ((mm = prop.match(/^greatestCMC_(\w+)$/))) { const all = G.bf.map(id => card(G, id)).filter(x => hasType(G, x, mm[1])); const mx = Math.max(0, ...all.map(x => F.manaValue(x.def.cost))); return hasType(G, c, mm[1]) && F.manaValue(c.def.cost) >= mx; }
    if (prop === 'hasABasicLandType') return ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].some(t => hasType(G, c, t));
    if (prop === 'RememberedPlayerOwn') return ctx.remP != null && c.own === ctx.remP;
    if (prop === 'RememberedPlayerCtrl') return ctx.remP != null && c.ctl === ctx.remP;
    if (prop === 'IsImprinted') return (ctx.imp || []).includes(c.id);
    if (prop === 'TargetedPlayerCtrl' || prop === 'TargetedPlayerOwn') { const ps = (ctx.tgtPlayers || []).concat((ctx.targets || []).filter(t => t.p).map(t => t.p)); return ps.includes(prop === 'TargetedPlayerOwn' ? c.own : c.ctl); }
    if (prop === 'nonToken') return !c.tok;
    if (prop === 'Historic') return hasType(G, c, 'Artifact') || hasType(G, c, 'Legendary') || hasType(G, c, 'Saga');
    if (prop === 'Permanent') return ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].some(t => hasType(G, c, t));
    // filtros a mais (auditoria de todas as cartas)
    { const ev = turnEv(G);
      switch (prop) {
        case 'TopLibrary': return c.zone === 'lib' && P(G, c.own).lib[0] === c.id;
        case 'BottomLibrary': return c.zone === 'lib' && P(G, c.own).lib[P(G, c.own).lib.length - 1] === c.id;
        case 'wasDealtDamageThisTurn': case 'dealtDamageThisTurn': return ev.some(e => e.type === 'damage' && e.tgt && e.tgt.c === c.id) || (c.dmg || 0) > 0;
        case 'HasCounters': return Object.values(c.ctr || {}).some(n => n > 0);
        case 'ThisTurnEntered': return ev.some(e => e.type === 'zone' && e.card === c.id && e.to === c.zone);
        case 'enchanted': return G.bf.some(id => card(G, id).att === c.id && hasType(G, card(G, id), 'Aura'));
        case 'equipped': return G.bf.some(id => card(G, id).att === c.id && hasType(G, card(G, id), 'Equipment'));
        case 'modified': return Object.values(c.ctr || {}).some(n => n > 0) || G.bf.some(id => card(G, id).att === c.id && card(G, id).ctl === c.ctl);
        case 'wasCastByYou': return !!c.castFrom && c.castBy === you;
        case 'wasCastFromYourHand': return c.castFrom === 'hand' && c.castBy === you;
        case 'wasCastFromYourGraveyard': return c.castFrom === 'gy' && c.castBy === you;
        case 'DamagedBy': return !!src && ev.some(e => e.type === 'damage' && e.src === src.id && e.tgt && e.tgt.c === c.id);
        case 'DefenderCtrl': { const t = src && G.combat && G.combat.att[src.id]; const def = t ? (t.p || (t.c && G.cards[t.c] && card(G, t.c).ctl)) : null; return !!def && c.ctl === def; }
        case 'targetedBy': return !!(ctx.so && (ctx.so.targets || []).some(t => t.c === c.id)) || G.stack.some(so => so.src === (src && src.id) && (so.targets || []).some(t => t.c === c.id));
        case 'NotDefinedTargeted': return !(ctx.targets || []).some(t => t.c === c.id);
        case 'attackingYou': { const t = G.combat && G.combat.att[c.id]; return !!t && t.p === you; }
        case 'attackedThisTurn': return c.attackedT === G.turn.n;
        case 'blocked': return !!(G.combat && G.combat.att[c.id] && Object.values(G.combat.blk).some(a => (a || []).includes(c.id)));
        case 'blockingSource': return !!(src && G.combat && (G.combat.blk[c.id] || []).includes(src.id));
        case 'blockedBySource': return !!(src && G.combat && (G.combat.blk[src.id] || []).includes(c.id));
        case 'NoAbilities': return !(c.def.A || []).length && !(c.def.Tr || []).length && !(c.def.S || []).length && !(c.def.K || []).length;
        case 'AdventureCard': return c.def.mode === 'Adventure';
        case 'IsCommander': return false;
        case 'IsMonstrous': return !!c.monstrous;
        case 'CanTransform': return !c.fd && !MTG.isDaybound(c) && !!(c.transformed ? c.frontDef : MTG.backDef(c));
        case 'madness': return c.castHow === 'madness';
        case 'faceDown': return !!c.fd; case 'faceUp': return !c.fd;
        case 'YouDontOwn': return c.own !== you;
        case 'hasKeywordFlash': return (c.def.K || []).includes('Flash');   // só o impresso (senão entra em laço com 'tem lampejo enquanto você controla permanente com lampejo')
        case 'hasXCost': return !!(c.def.cost && c.def.cost.x);
        case 'greatestPower': { const all = G.bf.map(id => card(G, id)).filter(x => isCreature(G, x)); return isCreature(G, c) && (ch(G, c).p || 0) >= Math.max(0, ...all.map(x => ch(G, x).p || 0)); }
        case 'StrictlySelf': return !!src && c.id === src.id;
        case 'equalPT': return isCreature(G, c) && ch(G, c).p === ch(G, c).t;
        case 'DoubleFaced': return (c.def.faces || []).length > 1 && /Transform|DoubleFaced|Modal/.test(c.def.mode || '');
        case 'IsNotChosenType': { const t = ctx.chosenType || (src && src.chosen && src.chosen.type); return !t || !hasType(G, c, MTG.typeFromText(t)); }
        case 'ChosenColor': { const k = src && src.chosen && src.chosen.color; return !!k && colorsOf(G, c).includes(k); }
        case 'EnchantedControllerCtrl': { const h = src && src.att && G.cards[src.att] ? card(G, src.att) : null; return !!h && c.ctl === h.ctl; }
      }
      let mm2;
      if ((mm2 = prop.match(/^ControlledBy (\w+)$/))) { const who = mm2[1]; const pids = who === 'TriggeredTarget' || who === 'TriggeredDefendingPlayer' ? (() => { const tg = ctx.trig && (ctx.trig.tgt || ctx.trig.target || (who === 'TriggeredDefendingPlayer' && ctx.trig.card && G.combat && G.combat.att[ctx.trig.card])); return [tg && (tg.p || (tg.c && G.cards[tg.c] && card(G, tg.c).ctl))]; })() : who === 'TriggeredPlayer' ? [ctx.trig && ctx.trig.player] : who === 'TargetedController' ? (ctx.targets || []).filter(t => t.c && G.cards[t.c]).map(t => card(G, t.c).ctl) : who === 'TargetedOrController' ? (ctx.targets || []).map(t => t.p || (t.c && G.cards[t.c] ? card(G, t.c).ctl : null)).filter(Boolean) : who === 'TargetedPlayer' ? (ctx.targets || []).filter(t => t.p).map(t => t.p) : [];
        return pids.filter(Boolean).includes(c.ctl); }
      if ((mm2 = prop.match(/^OwnedBy (\w+)$/))) { const h = src && src.att && G.cards[src.att] ? card(G, src.att) : null; return mm2[1] === 'EnchantedController' ? !!h && c.own === h.ctl : false; }
      if ((mm2 = prop.match(/^sharesNameWith (\w+)$/))) { const ids = mm2[1] === 'Targeted' ? (ctx.targets || []).filter(t => t.c).map(t => t.c) : (ctx.rem || []); return ids.some(id => G.cards[id] && card(G, id).n === c.n && id !== c.id); }
      if ((mm2 = prop.match(/^named(.+)$/))) return c.n === mm2[1] || c.n.startsWith(mm2[1] + ',') || c.n.startsWith(mm2[1] + ' ') || (c.def.pt || '') === mm2[1];
      if ((mm2 = prop.match(/^AttachedTo (.+)$/))) return !!(c.att && G.cards[c.att] && matchCard(G, card(G, c.att), mm2[1], ctx));
      if ((mm2 = prop.match(/^EnchantedBy (.+)$/))) return G.bf.some(id => card(G, id).att === c.id && matchCard(G, card(G, id), mm2[1], ctx));
      if ((mm2 = prop.match(/^DamagedBy Equipped$/))) { const eqd = src && src.att; return !!eqd && ev.some(e => e.type === 'damage' && e.src === eqd && e.tgt && e.tgt.c === c.id); }
      if (/^[A-Z][\w'-]*$/.test(prop)) return hasType(G, c, prop);   // subtipos com hífen (Assembly-Worker)
    }
    let m;
    if ((m = prop.match(/^(cmc|power|toughness)(LT|LE|EQ|NE|GE|GT)(.+)$/))) {
      const v = m[1] === 'cmc' ? F.manaValue(c.def.cost) + (c.zone === 'stack' && c.xPaid ? c.xPaid : 0) : (m[1] === 'power' ? ch(G, c).p : ch(G, c).t);
      return cmp(v || 0, m[2] + m[3], G, ctx);
    }
    if ((m = prop.match(/^with(out)?(.+)$/))) { const h = hasKw(G, c, m[2].replace(/([a-z])([A-Z])/g, '$1 $2')); return m[1] ? !h : h; }
    if ((m = prop.match(/^inZone(.+)$/))) return ({ Battlefield: 'bf', Graveyard: 'gy', Hand: 'hand', Exile: 'exile', Library: 'lib', Stack: 'stack' })[m[1]] === c.zone;
    if ((m = prop.match(/^non(.+)$/))) return !propOk(G, c, m[1], ctx);
    if (prop === 'Basic' || prop === 'Legendary' || prop === 'Snow' || F.CTYPES.includes(prop) || /^[A-Z][a-z'-]+$/.test(prop)) return hasType(G, c, prop);
    (ctx.unknown || (ctx.unknown = [])).push(prop); (MTG.DIAG || (MTG.DIAG = { props: new Set(), nums: new Set() })).props.add(prop);
    return true;
  }
  function matchCard(G, c, expr, ctx) {
    if (!c) return false; if (!expr) return true;
    return String(expr).replace(/;/g, ',').split(',').some(alt => {
      alt = alt.trim(); const dot = alt.indexOf('.');
      const ty = dot < 0 ? alt : alt.slice(0, dot), props = dot < 0 ? [] : alt.slice(dot + 1).split('+');
      let ok;
      if (ty === 'Card' || ty === 'Any') ok = true;
      else if (ty === 'TargetedCard') return (ctx.targets || []).some(t => t.c === c.id);
      else if (ty === 'Remembered' || ty === 'Imprinted') {   // a própria carta lembrada; com .sameName, qualquer carta com o mesmo nome dela (Tutor Infernal)
        const refs = ((ty === 'Remembered' ? ctx.rem : ctx.imp) || []).map(id => G.cards[id]).filter(Boolean);
        if (props.includes('sameName')) return refs.some(r => r.n === c.n) && props.filter(x => x !== 'sameName').every(pr => propOk(G, c, pr, ctx));
        ok = refs.some(r => r.id === c.id); }
      else if (ty === 'Permanent') ok = c.zone === 'bf' || propOk(G, c, 'Permanent', ctx);
      else if (ty === 'Spell') ok = c.zone === 'stack' || !!ctx.spell;
      else if (ty === 'Activated') ok = !!ctx.activated;
      else if (ty === 'Player' || ty === 'Opponent' || ty === 'You') ok = false;
      else ok = hasType(G, c, ty) || (colorWordOk(G, c, ty));
      return ok && props.every(pr => propOk(G, c, pr, ctx));
    });
  }
  function colorWordOk(G, c, w) { const k = Object.entries(CNAME).find(([a, b]) => b === w); return !!k && colorsOf(G, c).includes(k[0]); }
  function matchPlayer(G, pid, expr, ctx) {
    return String(expr || '').split(',').some(alt => {
      const [ty, ...pr] = alt.trim().split('.');
      let ok = ty === 'Player' || ty === 'Any' || (ty === 'Opponent' && opps(G, ctx.you).includes(pid)) || (ty === 'You' && pid === ctx.you);
      for (const x of pr.join('.').split('+').filter(Boolean)) {
        if (x === 'Opponent' || x === 'OppCtrl') ok = ok && opps(G, ctx.you).includes(pid);
        else if (x === 'You' || x === 'YouCtrl') ok = ok && pid === ctx.you;
        else if (x === 'Other') ok = ok && pid !== ctx.you;
        else if (x === 'Chosen') { const chs = ctx.chosen || (ctx.src && ctx.src.chosen); ok = ok && !!(chs && chs.player === pid); }
      }
      return ok;
    });
  }
  const isPlayerExpr = e => String(e || '').split(',').some(a => /^(Player|Opponent|You|Any)\b/.test(a.trim()));
  function countValid(G, expr, ctx, zone) {
    const zs = String(zone || '').split(',').filter(Boolean);
    const zid = z => z === 'Battlefield' ? G.bf : G.players.flatMap(p => p[{ Graveyard: 'gy', Hand: 'hand', Exile: 'ex', Library: 'lib' }[z] || 'gy']);
    const ids = zs.length ? zs.flatMap(zid) : G.bf;
    // agregados: Creature.YouCtrl$GreatestCardPower, $CardPower (soma), $DifferentCardNames, $Colors…
    const ag = String(expr).match(/^(.*)\$(LeastCardPower|GreatestCardPower|GreatestCardToughness|GreatestCardManaCost|CardPower|CardToughness|CardManaCost|DifferentCardNames|DifferentCardPower|DifferentCardManaCost|Colors|CreatureType|SumPower)$/);
    if (ag) { const cs = ids.map(id => card(G, id)).filter(c => matchCard(G, c, ag[1], ctx)); const pw = c => ch(G, c).p || 0, tg = c => ch(G, c).t || 0, mv = c => F.manaValue(c.def.cost);
      switch (ag[2]) { case 'LeastCardPower': return cs.length ? Math.min(...cs.map(pw)) : 0; case 'GreatestCardPower': return Math.max(0, ...cs.map(pw)); case 'GreatestCardToughness': return Math.max(0, ...cs.map(tg)); case 'GreatestCardManaCost': return Math.max(0, ...cs.map(mv));
        case 'CardPower': case 'SumPower': return cs.reduce((a, c) => a + pw(c), 0); case 'CardToughness': return cs.reduce((a, c) => a + tg(c), 0); case 'CardManaCost': return cs.reduce((a, c) => a + mv(c), 0);
        case 'DifferentCardNames': return new Set(cs.map(c => c.n)).size; case 'DifferentCardPower': return new Set(cs.map(pw)).size; case 'DifferentCardManaCost': return new Set(cs.map(mv)).size;
        case 'Colors': return new Set(cs.flatMap(c => colorsOf(G, c))).size; case 'CreatureType': return new Set(cs.flatMap(c => ch(G, c).sub)).size; } }
    return ids.filter(id => matchCard(G, card(G, id), expr, ctx)).length;
  }
  const turnEv = G => (G.flags && G.flags.ev) || [];
  MTG.matchCard = matchCard; MTG.matchPlayer = matchPlayer; MTG.countValid = countValid;

  /* ---------- quantidades (SVar / Count$) ---------- */
  MTG.evalNum = function (G, ctx, v) {
    if (v == null) return null; v = String(v).trim();
    if (/^-?\d+$/.test(v)) return parseInt(v, 10);
    if (/^-/.test(v)) { const r = MTG.evalNum(G, ctx, v.slice(1)); return r == null ? null : -r; }
    if (/\$/.test(v) && !(ctx.ab && ctx.ab.svars && ctx.ab.svars[v])) return evalExpr(G, ctx, v);
    if (v === 'X' && ctx.x != null && !(ctx.ab && ctx.ab.svars && ctx.ab.svars.X)) return ctx.x;
    const sv = ctx.ab && ctx.ab.svars ? ctx.ab.svars[v] : (ctx.src && ctx.src.def.SVar[v]);
    if (sv == null) { if (v === 'X' && ctx.x != null) return ctx.x; return null; }
    return evalExpr(G, ctx, String(sv));
  };
  function evalExpr(G, ctx, s) {
    s = String(s).trim();
    if (/^-/.test(s)) { const r = evalExpr(G, ctx, s.slice(1)); return r == null ? null : -r; }
    let base = s, math = null;
    const mm = s.match(/^(.*)\/(Plus|Minus|NMinus|Times|Twice|HalfUp|HalfDown|Negative|LimitMax|LimitMin|DivideEvenlyDown)(?:\.(.+))?$/);
    if (mm) { base = mm[1]; math = [mm[2], mm[3]]; }
    let r = evalBase(G, ctx, base);
    if (r == null) return null;
    if (math) { const a = math[1]; const n = a == null ? 0 : (/^-?\d+$/.test(a) ? +a : (MTG.evalNum(G, ctx, a) || 0));
      r = { Plus: r + n, Minus: r - n, NMinus: n - r, Times: r * n, Twice: r * 2, HalfUp: Math.ceil(r / 2), HalfDown: Math.floor(r / 2), Negative: -r, LimitMax: Math.min(r, n), LimitMin: Math.max(r, n), DivideEvenlyDown: Math.floor(r / (n || 1)) }[math[0]] ?? r; }
    return r;
  }
  function evalBase(G, ctx, s) {
    let m;
    { const r = evalMore(G, ctx, s); if (r != null) return r; }
    if ((m = s.match(/^Number\$(-?\d+)$/))) return +m[1];
    if (s === 'Count$xPaid' || s === 'Count$CastTotalManaSpent' && false) return ctx.x || 0;
    if ((m = s.match(/^SVar\$(\w+)$/))) return MTG.evalNum(G, ctx, m[1]);
    if ((m = s.match(/^TriggeredPlayer\$CardsIn(Library|Hand|Graveyard)$/))) { const pid = ctx.trig && ctx.trig.player; return pid ? P(G, pid)[{ Library: 'lib', Hand: 'hand', Graveyard: 'gy' }[m[1]]].length : 0; }
    if ((m = s.match(/^(TargetedPlayer|You|Opponent)\$CardsIn(Library|Hand|Graveyard)$/))) { const z = { Library: 'lib', Hand: 'hand', Graveyard: 'gy' }[m[2]]; const pid = m[1] === 'You' ? ctx.you : m[1] === 'Opponent' ? opps(G, ctx.you)[0] : ((ctx.targets || []).find(t => t.p) || {}).p; return pid ? P(G, pid)[z].length : 0; }
    if ((m = s.match(/^Count\$Valid(Graveyard|Hand|Exile|Library|Battlefield)? (.+)\$CardTypes$/))) { const ids = m[1] && m[1] !== 'Battlefield' ? G.players.flatMap(p => p[{ Graveyard: 'gy', Hand: 'hand', Exile: 'ex', Library: 'lib' }[m[1]]]) : G.bf; const ts = new Set(); ids.filter(id => matchCard(G, card(G, id), m[2], ctx)).forEach(id => card(G, id).def.types.types.forEach(t => ts.add(t))); return ts.size; }
    if ((m = s.match(/^Count\$Valid((?:Graveyard|Hand|Exile|Library|Battlefield)(?:,(?:Graveyard|Hand|Exile|Library|Battlefield))*)? (.+)$/))) return countValid(G, m[2], ctx, m[1]);
    if ((m = s.match(/^Count\$CardCounters\.(\w+)$/))) return (ctx.src && ctx.src.ctr[m[1]]) || 0;
    if ((m = s.match(/^Count\$Devotion\.(\w+)$/))) { const cols = m[1].split(/(?=[A-Z])/).map(w => ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' })[w]).filter(Boolean); let n = 0; G.bf.forEach(id => { const c = card(G, id); if (c.ctl !== ctx.you) return; c.def.cost.s.forEach(sym => { if (cols.some(x => sym.split('/').includes(x))) n++; }); }); return n; }
    if ((m = s.match(/^PlayerCount(Opponents|RegisteredOpponents|Players)\$(Highest|Lowest)Valid (.+)$/))) { const ps = m[1] === 'Players' ? MTG.alive(G).map(p => p.id) : opps(G, ctx.you); const v = ps.map(pid => countValid(G, m[3], { ...ctx, you: pid })); return v.length ? (m[2] === 'Highest' ? Math.max(...v) : Math.min(...v)) : 0; }
    if ((m = s.match(/^PlayerCount(Opponents|RegisteredOpponents|Players)\$(\w+)$/))) {
      const ps = m[1] === 'Players' ? MTG.alive(G).map(p => p.id) : opps(G, ctx.you);
      if (m[2] === 'Amount') return ps.length;
      if (m[2] === 'LowestLifeTotal') return Math.min(...ps.map(id => teamOf(G, id).life));
      if (m[2] === 'HighestLifeTotal') return Math.max(...ps.map(id => teamOf(G, id).life));
      if (m[2] === 'HasPropertyLostLifeThisTurn') return ps.filter(id => (G.flags.lostLife || {})[id]).length;
      if (m[2] === 'HighestValid' || m[2] === 'LowestValid') return null;
      { const hh = m[2].match(/^HasPropertyHasCardsInHand_Card_(LT|LE|EQ|NE|GE|GT)(\d+)$/); if (hh) return ps.filter(id => cmp(P(G, id).hand.length, hh[1] + hh[2], G, ctx)).length; }
      return null;
    }
    if ((m = s.match(/^(Revealed|Imprinted|Remembered|Targeted|Sacrificed|Discarded)\$Amount$/))) return ({ Revealed: ctx.revealed, Imprinted: ctx.imp, Remembered: ctx.rem, Targeted: ctx.targets, Sacrificed: ctx.sac, Discarded: ctx.disc })[m[1]]?.length || 0;
    if ((m = s.match(/^Count\$UrzaLands\.(\d+)\.(\d+)$/))) { const lands = G.bf.map(id => card(G, id)).filter(c => c.ctl === ctx.you); const has = t => lands.some(c => hasType(G, c, t)); return has('Mine') && has('Power-Plant') && has('Tower') ? +m[1] : +m[2]; }
    if ((m = s.match(/^Count\$Madness\.(\w+)\.(\w+)$/))) { const sp = ctx.so || {}; const v = sp.how === 'madness' ? m[1] : m[2]; return /^\d+$/.test(v) ? +v : num(G, v, ctx); }
    if ((m = s.match(/^Count\$Foretold\.(\w+)\.(\w+)$/))) { const sp = ctx.so || {}; const v = sp.how === 'foretell' ? m[1] : m[2]; return /^\d+$/.test(v) ? +v : num(G, v, ctx); }   // "se esta mágica foi prenunciada"
    if ((m = s.match(/^Count\$Revolt\.(\d+)\.(\d+)$/))) return (G.flags.revolt || {})[ctx.you] ? +m[1] : +m[2];
    if ((m = s.match(/^Count\$Compare (.+?) (GE|LE|GT|LT|EQ)(\d+)\.(\d+)\.(\d+)$/))) { const v = MTG.evalNum(G, ctx, m[1]) || 0; return cmp(v, m[2] + m[3], G, ctx) ? +m[4] : +m[5]; }
    if (s === 'Count$CardsInYourHand' || s === 'Count$InYourHand') return P(G, ctx.you).hand.length;
    if (s === 'Count$CardsInYourLibrary') return P(G, ctx.you).lib.length;
    if (s === 'Count$YourLifeTotal') return teamOf(G, ctx.you).life;
    if (s === 'Count$InYourYard') return P(G, ctx.you).gy.length;
    if ((m = s.match(/^Count\$TypeInYourYard\.(.+)$/))) return P(G, ctx.you).gy.filter(id => hasType(G, card(G, id), m[1])).length;
    if ((m = s.match(/^Count\$TypeInAllYards\.(.+)$/))) return G.players.flatMap(p => p.gy).filter(id => hasType(G, card(G, id), m[1])).length;
    if ((m = s.match(/^Count\$TypeYouCtrl\.(.+)$/))) return G.bf.filter(id => card(G, id).ctl === ctx.you && hasType(G, card(G, id), m[1])).length;
    if (s === 'Count$CardManaCost' && ctx.src) return F.manaValue(ctx.src.def.cost);
    if ((m = s.match(/^(TriggerRemembered|DelayTriggerRemembered|Remembered)\$(CardManaCost|CardPower|CardToughness)$/))) {   // Renascimento Apressado: valor de mana da criatura lembrada
      const cs = (ctx.rem || []).map(id => G.cards[id]).filter(Boolean); return cs.reduce((a, c) => a + (m[2] === 'CardManaCost' ? F.manaValue(c.def.cost) : m[2] === 'CardPower' ? (c.zone === 'bf' ? ch(G, c).p : +c.def.power || 0) : (c.zone === 'bf' ? ch(G, c).t : +c.def.toughness || 0)), 0); }
    if (s === 'Count$CardPower' && ctx.src) return ch(G, ctx.src).p || 0;
    if ((m = s.match(/^PlayerCount(?:DefinedRegistered|Players)\$(Highest|Lowest)LifeLostThisTurn$/))) { const v = G.players.map(x => (G.flags.lifeLostN || {})[x.id] || 0); return m[1] === 'Highest' ? Math.max(0, ...v) : Math.min(...v); }
    if ((m = s.match(/^PlayerCount(Opponents|Players)\$LifeLostThisTurn$/))) return G.players.filter(x => m[1] === 'Players' || opps(G, ctx.you).includes(x.id)).reduce((a, x) => a + ((G.flags.lifeLostN || {})[x.id] || 0), 0);
    // "anula uma mágica/habilidade que tem como alvo uma criatura sua de poder 7+" (Não Deste Mundo)
    if ((m = s.match(/^TargetedByTarget\$Valid (.+)$/))) { const sos = (ctx.targets || (ctx.so && ctx.so.targets) || []).filter(t => t.s).map(t => G.stack.find(x => x.id === t.s)).filter(Boolean);
      return sos.reduce((a, so2) => a + (so2.targets || []).filter(t => t.c && G.cards[t.c] && matchCard(G, card(G, t.c), m[1], ctx)).length, 0); }
    if (s === 'Count$CardToughness' && ctx.src) return ch(G, ctx.src).t || 0;
    if ((m = s.match(/^Remembered\$Valid (.+)$/))) return (ctx.rem || []).filter(id => G.cards[id] && matchCard(G, card(G, id), m[1], ctx)).length;
    if ((m = s.match(/^(Targeted|ParentTargeted|TriggeredCard|Sacrificed|RememberedLKI|Remembered|Discarded|Exiled|Revealed|Imprinted|Tapped)\$Card(Power|Toughness|ManaCost)$/))) {
      const tgtC = () => { const ts = ctx.targets || []; const t = ts.find(x => x.c); if (t) return t; const ss = ts.find(x => x.s); const so2 = ss && G.stack.find(x => x.id === ss.s); return so2 && so2.card ? { c: so2.card } : null; };   // mágica alvo na pilha (Kozilek: "valor de mana X" = o da mágica)
      const pick = { Targeted: tgtC(), ParentTargeted: tgtC(), Tapped: ctx.so && ctx.so.tapped && { c: ctx.so.tapped[0] }, TriggeredCard: ctx.trig && ctx.trig.card && { c: ctx.trig.card }, Sacrificed: ctx.sac && { c: ctx.sac[0] }, Remembered: ctx.rem && { c: ctx.rem[0] }, RememberedLKI: (ctx.rem && ctx.rem[0] && { c: ctx.rem[0] }) || (ctx.targets || []).find(t => t.c), Discarded: ctx.disc && { c: ctx.disc[0] }, Exiled: ctx.exiled && { c: ctx.exiled[0] }, Revealed: ctx.revealed && { c: ctx.revealed[0] }, Imprinted: ctx.imp && { c: ctx.imp[0] } }[m[1]];
      const c = pick && card(G, pick.c); if (!c) return 0;
      const lk = (ctx.trig && ctx.trig.lki && ctx.trig.card === c.id) ? ctx.trig.lki : ch(G, c);
      return m[2] === 'ManaCost' ? F.manaValue(c.def.cost) + (c.zone === 'stack' && c.xPaid ? c.xPaid : 0) : (m[2] === 'Power' ? lk.p : lk.t) || 0;
    }
    if (s === 'TriggerCount$DamageAmount' || s === 'TriggerCount$LifeAmount' || s === 'TriggerCount$Amount') return (ctx.trig && ctx.trig.amount) || 0;
    if (s === 'Count$Converge' || s === 'Count$Sunburst') return ctx.colorsSpent || 0;
    return null;
  }
  /* contas a mais (auditoria de todas as cartas): o que aconteceu no turno, domínio, grupo, chutes… */
  function evalMore(G, ctx, s) {
    let m; const you = ctx.you; const ev = turnEv(G);
    const lifeEv = (pid, gain) => ev.filter(e => e.type === 'life' && e.pid === pid && !!e.gain === gain).reduce((a, e) => a + (e.amount || 0), 0);
    const zoneEv = (from, to, valid, cause) => ev.filter(e => e.type === 'zone' && (!from || e.from === from) && (!to || e.to === to) && (!cause || e.cause === cause) && (!valid || (G.cards[e.card] && matchCard(G, card(G, e.card), valid, { ...ctx, you }))));
    const ab = (a, b, cond) => cond ? +a : +b;
    switch (s) {
      case 'Count$AttackersDeclared': case 'TriggerObjectsAttackers$Amount': return G.combat ? Object.keys(G.combat.att).length : 0;
      case 'Count$LifeYouGainedThisTurn': return lifeEv(you, true);
      case 'Count$LifeYouLostThisTurn': case 'PlayerCountPropertyYou$LifeLostThisTurn': return ((G.flags.lifeLostN || {})[you]) || 0;
      case 'Count$LifeOppsLostThisTurn': return opps(G, you).reduce((a, p) => a + (((G.flags.lifeLostN || {})[p]) || 0), 0);
      case 'Count$YouDrewThisTurn': return ((G.flags.drawnN || {})[you]) || 0;
      case 'Count$YourStartingLife': return G.mode === '2hg' ? 30 : 20;
      case 'Count$RememberedSize': case 'Count$RememberedNumber': return (ctx.rem || []).length;
      case 'Count$TotalOppPoisonCounters': return opps(G, you).reduce((a, p) => a + (teamOf(G, p).poison || 0), 0);
      case 'Count$Domain': { const ts = new Set(); G.bf.map(id => card(G, id)).filter(c => c.ctl === you && hasType(G, c, 'Land')).forEach(c => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].forEach(t => { if (hasType(G, c, t)) ts.add(t); })); return ts.size; }
      case 'Count$Party': { const cs = G.bf.map(id => card(G, id)).filter(c => c.ctl === you && isCreature(G, c)); const roles = ['Cleric', 'Rogue', 'Warrior', 'Wizard']; let best = 0;
        const rec = (i, used, n) => { if (i === roles.length) { best = Math.max(best, n); return; } rec(i + 1, used, n); for (const c of cs) if (!used.has(c.id) && hasType(G, c, roles[i])) { used.add(c.id); rec(i + 1, used, n + 1); used.delete(c.id); break; } }; rec(0, new Set(), 0); return best; }
      case 'Count$CastTotalManaSpent': return (ctx.so && ctx.so.manaSpent != null) ? ctx.so.manaSpent : (ctx.src ? F.manaValue(ctx.src.def.cost) + (ctx.x || 0) : 0);
      case 'Count$TimesKicked': return ctx.kicked ? 1 : 0;
      case 'Count$TotalDamageDoneByThisTurn': return ev.filter(e => e.type === 'damage' && ctx.src && e.src === ctx.src.id).reduce((a, e) => a + (e.amount || 0), 0);
      case 'Count$MostProminentCreatureType': { const cnt = {}; G.bf.map(id => card(G, id)).filter(c => c.ctl === you && isCreature(G, c)).forEach(c => ch(G, c).sub.forEach(t => { cnt[t] = (cnt[t] || 0) + 1; })); return Math.max(0, ...Object.values(cnt)); }
      case 'Count$CardNumColors': return ctx.src ? colorsOf(G, ctx.src).length : 0;
      case 'Count$ResolvedThisTurn': return 1;
      case 'Double': { const t = (ctx.targets || []).find(x => x.c && G.cards[x.c]); return t ? Math.max(0, ch(G, card(G, t.c)).p || 0) : 0; }
      case 'Count$NumDamageThisTurn': return ev.filter(e => e.type === 'damage').length;
      case 'Count$LeftGraveyardThisTurn': return ev.filter(e => e.type === 'zone' && e.from === 'gy' && G.cards[e.card] && card(G, e.card).own === you).length;
      case 'TargetedObjects$Amount': return (ctx.targets || []).length;
      case 'Count$IfCastInOwnMainPhase.2.1': return isActive(G, you) && /main/.test(G.turn.step) ? 2 : 1;
      case 'PlayerCountPropertyYou$CardsDiscardedThisTurn': return zoneEv('hand', 'gy', null, 'discard').filter(e => G.cards[e.card] && card(G, e.card).own === you).length;
      case 'PlayerCountPropertyYou$SacrificedThisTurn': return zoneEv('bf', null, null, 'sac').filter(e => e.ctl === you).length;
      case 'TargetedPlayer$LifeTotal': { const t = (ctx.targets || []).find(x => x.p); return t ? teamOf(G, t.p).life : 0; }
      case 'TargetedController$CardsInHand': case 'TargetedController$CardsInLibrary': { const t = (ctx.targets || []).find(x => x.c); const pid = t && G.cards[t.c] ? card(G, t.c).ctl : null; return pid ? P(G, pid)[/Hand/.test(s) ? 'hand' : 'lib'].length : 0; }
    }
    if ((m = s.match(/^Count\$(Morbid|Void|Kicked|Delirium|wasCastFromGraveyard|CommittedCrimeThisTurn|Hellbent|Metalcraft|Threshold|Ferocious|Raid|FatefulHour|Landfall|Formidable|Coven|IfCastInOwnMainPhase|Spectacle|Corrupted)\.(\w+)\.(\w+)$/))) {
      const A = MTG.evalNum(G, ctx, m[2]) ?? 0, B = MTG.evalNum(G, ctx, m[3]) ?? 0;
      const cond = { Morbid: () => ev.some(e => e.type === 'zone' && e.from === 'bf' && e.to === 'gy' && (e.lkiT ? e.lkiT.includes('Creature') : G.cards[e.card] && card(G, e.card).def.types.types.includes('Creature'))),
        Void: () => ev.some(e => e.type === 'zone' && e.from === 'bf' && G.cards[e.card] && !card(G, e.card).def.types.types.includes('Land')) || ev.some(e => e.type === 'cast' && ctx.src && G.cards[e.card] && card(G, e.card).castFrom === 'exile'),
        Kicked: () => !!ctx.kicked, Delirium: () => { const ts = new Set(); P(G, you).gy.forEach(id => card(G, id).def.types.types.forEach(t => ts.add(t))); return ts.size >= 4; },
        wasCastFromGraveyard: () => !!(ctx.src && ctx.src.castFrom === 'gy'),
        Hellbent: () => P(G, you).hand.filter(id => !ctx.src || id !== ctx.src.id).length === 0,
        Metalcraft: () => G.bf.filter(id => card(G, id).ctl === you && hasType(G, card(G, id), 'Artifact')).length >= 3,
        Threshold: () => P(G, you).gy.length >= 7,
        Ferocious: () => G.bf.some(id => card(G, id).ctl === you && isCreature(G, card(G, id)) && (ch(G, card(G, id)).p || 0) >= 4),
        Raid: () => G.bf.some(id => card(G, id).ctl === you && card(G, id).attackedT === G.turn.n) || ev.some(e => e.type === 'attack' && G.cards[e.card] && card(G, e.card).ctl === you),
        FatefulHour: () => teamOf(G, you).life <= 5,
        Landfall: () => ev.some(e => e.type === 'zone' && e.to === 'bf' && G.cards[e.card] && card(G, e.card).ctl === you && hasType(G, card(G, e.card), 'Land')),
        Formidable: () => G.bf.filter(id => card(G, id).ctl === you && isCreature(G, card(G, id))).reduce((a, id) => a + (ch(G, card(G, id)).p || 0), 0) >= 8,
        Coven: () => new Set(G.bf.filter(id => card(G, id).ctl === you && isCreature(G, card(G, id))).map(id => ch(G, card(G, id)).p)).size >= 3,
        IfCastInOwnMainPhase: () => isActive(G, you) && /main/.test(G.turn.step),
        Spectacle: () => opps(G, you).some(p => ((G.flags.lifeLostN || {})[p] || 0) > 0),
        Corrupted: () => opps(G, you).some(p => (teamOf(G, p).poison || 0) >= 3), CommittedCrimeThisTurn: () => ev.some(e => e.type === 'target' && e.so && e.so.ctl === you && e.tgt && ((e.tgt.p && opps(G, you).includes(e.tgt.p)) || (e.tgt.c && G.cards[e.tgt.c] && opps(G, you).includes(card(G, e.tgt.c).ctl)))) }[m[1]];
      return ab(A, B, cond()); }
    if ((m = s.match(/^Count\$Compare (\S+) (LT|LE|EQ|NE|GE|GT)(\S+?)\.(\w+)\.(\w+)$/))) { const a = MTG.evalNum(G, ctx, m[1]); if (a == null) return null; const T = MTG.evalNum(G, ctx, m[4]) ?? 0, Fv = MTG.evalNum(G, ctx, m[5]) ?? 0; return cmp(a, m[2] + m[3], G, ctx) ? T : Fv; }
    if ((m = s.match(/^(?:This)?TargetedPlayer\$Valid (.+)$/))) { const t = (ctx.targets || []).find(x => x.p); return t ? countValid(G, m[1], { ...ctx, you: t.p }) : 0; }
    if ((m = s.match(/^(?:CastSA>)?Count\$Adamant(?:_\d+)?\.\w+\.(\w+)\.(\w+)$/))) { return MTG.evalNum(G, ctx, m[2]) ?? 0; }   // adamante: o simulador não guarda as cores gastas — usa o valor sem o bônus
    if (s === 'ChosenCard$Amount') { const chs = ctx.chosen || (ctx.src && ctx.src.chosen); return chs && chs.cards ? chs.cards.length : (chs && chs.card ? 1 : 0); }
    if ((m = s.match(/^Count\$ThisTurnEntered_(\w+?)(?:_from_(\w+?))?_(.+)$/))) { const Z = { Battlefield: 'bf', Graveyard: 'gy', Hand: 'hand', Exile: 'exile', Library: 'lib' }; return zoneEv(m[2] ? Z[m[2]] : null, Z[m[1]], m[3]).length; }
    if ((m = s.match(/^Count\$ThisTurnCast_(.+)$/))) return ev.filter(e => e.type === 'cast' && G.cards[e.card] && matchCard(G, card(G, e.card), m[1].replace(/wasCastFromYourHandByYou/, 'wasCastFromHand'), { ...ctx, you: e.pid === you ? you : ctx.you }) && (!/YouCtrl|ByYou/.test(m[1]) || e.pid === you)).length;
    if ((m = s.match(/^(Targeted|Sacrificed)\$Valid (.+)$/))) { const ids = m[1] === 'Targeted' ? (ctx.targets || []).filter(t => t.c).map(t => t.c) : (ctx.sac || []); return ids.filter(id => G.cards[id] && matchCard(G, card(G, id), m[2], ctx)).length; }
    if ((m = s.match(/^Count\$DevotionDual\.(\w+)\.(\w+)$/))) { const cols = [m[1], m[2]].map(w => ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' })[w]); let n = 0; G.bf.forEach(id => { const c = card(G, id); if (c.ctl !== you) return; c.def.cost.s.forEach(sym => { if (cols.some(x => sym.split('/').includes(x))) n++; }); }); return n; }
    if ((m = s.match(/^TriggeredCard\$CardCounters\.(\w+)$/))) { const c = ctx.trig && ctx.trig.card && G.cards[ctx.trig.card] ? card(G, ctx.trig.card) : null; const l = ctx.trig && ctx.trig.lki; return (l && l.ctr ? l.ctr[m[1]] : c && c.ctr[m[1]]) || 0; }
    if ((m = s.match(/^PlayerCount(Opponents|Players)\$Highest(CardsInHand|CardsInGraveyard|CardsInLibrary|Counters\.Poison|LifeTotal)$/))) { const ps = m[1] === 'Players' ? MTG.alive(G).map(p => p.id) : opps(G, you); const f = pid => m[2] === 'CardsInHand' ? P(G, pid).hand.length : m[2] === 'CardsInGraveyard' ? P(G, pid).gy.length : m[2] === 'CardsInLibrary' ? P(G, pid).lib.length : m[2] === 'LifeTotal' ? teamOf(G, pid).life : teamOf(G, pid).poison || 0; return ps.length ? Math.max(...ps.map(f)) : 0; }
    if ((m = s.match(/^PlayerCountRemembered\$LifeTotal$/))) { const pid = ctx.remP; return pid ? teamOf(G, pid).life : 0; }
    return null;
  }
  /* regeneração: escudo até o fim do turno — em vez de ser destruída, vira, tira o dano e sai do combate */
  function regenerate(G, c, noRegen) {
    if (!c || !c.regen || noRegen) return false;
    c.regen--; c.tap = true; c.dmg = 0; c.dt = false;
    if (G.combat) { delete G.combat.att[c.id]; delete G.combat.blk[c.id]; Object.values(G.combat.blk).forEach(l => { const i = (l || []).indexOf(c.id); if (i >= 0) l.splice(i, 1); }); }
    log(G, `${nm(c)} regenerou`); G.ver++; return true;
  }
  MTG.regenerate = regenerate;
  MTG.cmp = cmp;

  /* ---------- zonas ---------- */
  function zoneArr(G, c, z) { const p = P(G, c.own); return { lib: p.lib, hand: p.hand, gy: p.gy, exile: p.ex, cmd: p.cmd, bf: G.bf }[z]; }
  function removeFromZone(G, c) { if (!c.zone || c.zone === 'stack') { if (c.zone === 'stack') G.stack = G.stack.filter(s => s.card !== c.id); return; } const a = zoneArr(G, c, c.zone); const i = a ? a.indexOf(c.id) : -1; if (i >= 0) a.splice(i, 1); }
  /* move sem perguntas; para o campo de batalha use enterBF (pode perguntar) */
  const ZMAP = { Battlefield: 'bf', Graveyard: 'gy', Hand: 'hand', Exile: 'exile', Library: 'lib', Stack: 'stack', Command: 'cmd' };
  function selfMoveRepl(G, c) {
    const out = [];
    for (const s of staticSources(G)) { if (s.fd || ch(G, s).noAb) continue; for (const st of s.def.S) { const p = st.p; if (p.Mode !== 'Continuous' || !p.AddReplacementEffect) continue;
      if (!matchCard(G, c, p.Affected || 'Card.Self', { src: s, you: s.ctl })) continue;
      p.AddReplacementEffect.split(' & ').forEach(k => { const l = s.def.SVar[k.trim()]; if (l) { const rl = F.parseLine(l); if (rl.p.Event === 'Moved' && /Card\.Self/.test(rl.p.ValidCard || '')) out.push({ rl, sv: s.def.SVar, src: s }); } }); } }
    return out;
  }
  MTG.selfMoveRepl = selfMoveRepl;
  /* pergunta antes de destruir/sacrificar se a substituição opcional vale (Fragmentado Pulmonar); sem pergunta, aplica */
  function* askOptRepl(G, c, to) {
    if (!c || c.zone !== 'bf') return; const rs = selfMoveRepl(G, c).filter(({ rl }) => rl.p.Optional && ZMAP[rl.p.Destination] === to); if (!rs.length) return;
    const a = yield ask(c.ctl, { kind: 'yesno', text: `${nm(c)} iria para o cemitério: colocá-la no topo do grimório do dono em vez disso?`, card: c.id });
    c._optRep = !!(a && a.v);
  }
  MTG.askOptRepl = askOptRepl;
  function replaceMove(G, c, from, to) {
    if (from === 'bf' && to === 'gy' && c.exileIfDies === G.turn.n) { c.exileIfDies = 0; log(G, `${nm(c)} é exilada em vez de ir para o cemitério`); return 'exile'; }
    if (c.blitzed && from === 'bf') { c.blitzed = false; if (to === 'gy') { log(G, `${nm(c)} morreu (investida): ${P(G, c.ctl).name} compra uma carta`); draw(G, c.ctl, 1); } }
    if (from === 'bf' && c.bestowed) c.bestowed = false;
    if (c.unearthed && from === 'bf' && to !== 'exile') { c.unearthed = false; log(G, `${nm(c)} é exilado (desenterrar)`); return 'exile'; }
    if (to !== 'gy' && to !== 'bf') return to;
    // substituição própria ou concedida ("se este permanente fosse para o cemitério, você pode colocá-lo no topo do grimório": Fragmentado Pulmonar)
    if (from === 'bf') for (const { rl, sv } of selfMoveRepl(G, c)) { const p = rl.p;
      if (!p.Destination || ZMAP[p.Destination] !== to || (p.Origin && !p.Origin.split(',').some(o => ZMAP[o] === from))) continue;
      const rep = sv[p.ReplaceWith] && F.parseLine(sv[p.ReplaceWith]); if (!rep || rep.api !== 'ChangeZone' || !/ReplacedCard|Self/.test(rep.p.Defined || 'Self')) continue;
      if (p.Optional && c._optRep === false) continue;
      const d = ZMAP[rep.p.Destination] || 'exile'; c._optRep = undefined;
      log(G, `${nm(c)} vai para ${d === 'lib' ? 'o topo do grimório' : d === 'exile' ? 'o exílio' : d} em vez do cemitério`); return d; }
    for (const id of G.bf) {
      const r = card(G, id); if (!r || !r.def.R.length) continue;
      for (const rl of r.def.R) {
        const p = rl.p; if (p.Event !== 'Moved' || (p.ActiveZones && p.ActiveZones !== 'Battlefield')) continue;
        if (!p.Destination || ZMAP[p.Destination] !== to) continue;
        if (p.Origin && !p.Origin.split(',').some(o => ZMAP[o] === from)) continue;
        const v = p.ValidLKI || p.ValidCard; if (!v || (/Card\.Self/.test(v) && r.id === c.id)) continue;
        if (!matchCard(G, c, v, { src: r, you: r.ctl })) continue;
        if (p.Prevent) { log(G, `${nm(r)} impede que ${nm(c)} entre no campo de batalha`); return null; }
        const rep = svarLine(r.def, p.ReplaceWith); if (!rep || rep.api !== 'ChangeZone') continue;
        const d = ZMAP[rep.p.Destination] || 'exile';
        if (rep.p.SubAbility) { const sub = svarLine(r.def, rep.p.SubAbility); if (sub) G.repQ.push({ src: r.id, ctl: r.ctl, ab: sub }); }
        if (rep.p.WithCountersType) c._repCtr = rep.p.WithCountersType;
        log(G, `${nm(r)}: ${nm(c)} vai para o ${d === 'exile' ? 'exílio' : d} em vez disso`);
        return d;
      }
    }
    return to;
  }
  function effectsOnMove(G, c, from) {
    cmdEffects(G).forEach(e => {
      if (!e.rem) return;
      if (e.exileOn && from === e.exileOn && e.rem.includes(c.id)) { removeFromZone(G, e); e.zone = 'gone'; return; }
      if (e.forget && from === e.forget) e.rem = e.rem.filter(x => x !== c.id);
      if ((e.until === 'host' || e.hostEnd) && e.host === c.id && from === 'bf') { removeFromZone(G, e); e.zone = 'gone'; }
    });
  }
  function moveCard(G, c, to, opt) {
    opt = opt || {};
    if (opt.cause === 'discard' && to === 'gy' && c.zone === 'hand') { const mk = c.def.K.find(k => /^Madness:/.test(k)); if (mk) { to = 'exile'; opt = { ...opt, madness: mk.slice(8) }; } }
    if (c.def.effect && to !== 'cmd') { removeFromZone(G, c); c.zone = 'gone'; G.ver = (G.ver || 0) + 1; return c; }
    if (c._realDef && to !== 'stack') { c.def = c._realDef; c._realDef = null; }
    const bfDef = c.zone === 'bf' ? c.def : null;   // face que estava no campo (gatilhos de "sair do campo" olham para ela)
    if (c.mut && c.zone === 'bf' && to !== 'bf') { const mu = c.mut; c.mut = null; c.def = mu.own; const others = mu.order.filter(id => id !== c.id);
      others.forEach(id => { const m = card(G, id); if (m && m.zone === 'merged') { m.zone = null; m.mergedInto = null; moveCard(G, m, to === 'stack' ? 'gy' : to, { ...opt, noRepl: true }); } }); }   // as cartas mutadas vão juntas
    if (c.frontDef && c.zone === 'bf' && to !== 'bf') { c.def = c.frontDef; c.frontDef = null; c.transformed = false; }   // saiu do campo: volta à face da frente
    if (c.fdDef && c.zone === 'bf' && to !== 'bf') { c.def = c.fdDef; c.fdDef = null; }   // virada para baixo saiu do campo: é revelada
    if (!opt.noRepl) { const r2 = replaceMove(G, c, c.zone, to); if (r2 === null) return c; to = r2; if (c._repCtr) { opt = { ...opt, ctr: { ...(opt.ctr || {}), [c._repCtr]: 1 } }; c._repCtr = null; } }
    if (c.zone === 'hand' && to !== 'hand' && G.known && G.known[c.own]) delete G.known[c.own][c.id];   // saiu da mão: deixa de estar revelada
    if (c.zone === 'lib' && to !== 'hand' && to !== 'lib' && G.known && G.known[c.own]) delete G.known[c.own][c.id];   // revelada no grimório: comprada continua conhecida na mão; indo para outro lugar fica pública
    const from = c.zone; const lki = from === 'bf' ? { ...ch(G, c), ctl: c.ctl, ctr: { ...c.ctr }, att: c.att, tok: c.tok, def: bfDef } : null;
    if (from === 'bf' && to !== 'bf') {
      if (c.ctl !== undefined) (G.flags.revolt || (G.flags.revolt = {}))[c.ctl] = true;
      G.bf.filter(id => card(G, id).att === c.id).forEach(id => { card(G, id).att = null; });
      if (G.combat) { delete G.combat.att[c.id]; delete G.combat.blk[c.id]; Object.values(G.combat.blk).forEach(a => { const i = a.indexOf(c.id); if (i >= 0) a.splice(i, 1); }); }
      G.fx = G.fx.filter(e => !(e.until === 'leaves' && e.src === c.id));
      G.fx.forEach(e => { if (e.ids && e.ids.includes(c.id) && !e.revert) e.ids = e.ids.filter(x => x !== c.id); });
      if (c.champ) { G.repQ.push({ kind: 'return', id: c.champ }); c.champ = null; }
    }
    if (from && from !== to) effectsOnMove(G, c, from);
    removeFromZone(G, c);
    const prevCtl = c.ctl;
    if (from === 'exile' && to !== 'exile') c.exiledWith = null;
    if (from !== 'stack' && to !== 'stack') { c.castFrom = null; c.castBy = null; c.castHow = null; c.kicked = false; }   // "foi conjurada de…" só vale para a permanente que acabou de sair da pilha
    if (to !== 'bf' && to !== 'stack') { c.tap = false; c.ctr = opt.ctr ? { ...opt.ctr } : {}; c.dmg = 0; c.dt = false; c.att = null; c.ctl = c.own; c.fd = !!opt.fd; c.xPaid = 0; c.chosen = null; if (to !== 'exile') { c.onAdv = false; c.warpExiled = false; } }
    if (to === 'stack' && c.fd && !c.fdDef) c.fd = false;   // prenunciada sendo conjurada: revelada
    if (c.tok && to !== 'bf' && to !== 'stack') { c.zone = 'gone'; }
    else {
      c.zone = to;
      if (to === 'lib') { const a = P(G, c.own).lib; if (opt.pos === 'bottom' || opt.pos === -1) a.push(c.id); else if (typeof opt.pos === 'number') a.splice(Math.min(opt.pos, a.length), 0, c.id); else a.unshift(c.id); }
      else if (to !== 'stack') zoneArr(G, c, to).push(c.id);
    }
    G.ver = (G.ver || 0) + 1;
    if (to === 'hand' && from === 'lib') { /* comprar é tratado em draw */ }
    // resultado da jogada que está resolvendo (aparece no histórico: "Vidente → exilou X")
    if (G.curPlay && c.id !== G.curPlay.src && from !== to && to !== 'stack' && !(from === 'lib' && (to === 'hand' || to === 'lib'))) { const h = G.curPlay.hit || (G.curPlay.hit = []); if (h.length < 8) h.push({ c: c.id, from: from || 'nova', to, fd: !!opt.fd }); }
    emit(G, { type: 'zone', card: c.id, from, to, lki, ctl: prevCtl, cause: opt.cause || null });
    if (opt.madness && c.zone === 'exile') { c.madness = true; G.trigQ.push({ src: c.id, ctl: c.own, kw: 'Madness', cost: opt.madness, ev: { type: 'madness', card: c.id } }); log(G, `${nm(c)} foi descartada para o exílio (loucura)`); }
    return c;
  }
  /* ---------- virada para baixo (manifestar) ----------
     Enquanto está virada, a carta usa FD_DEF: criatura 2/2 sem nome, sem cor, sem custo e sem habilidades. A face real fica em c.fdDef. */
  const FD_DEF = { name: '', pt: 'Criatura virada para baixo', cost: { g: 0, x: 0, s: [] }, types: { sup: [], types: ['Creature'], sub: [] }, P: '2', T: '2', loyalty: null, defense: null,
    K: [], A: [], Tr: [], S: [], R: [], SVar: {}, oracle: '', colors: [], faces: [{ Name: '', ManaCost: 'no cost', Types: 'Creature', PT: '2/2' }], mode: '', ptOracle: '', ptType: 'Criatura', fpt: null, faceDown: true };
  function* manifest(G, c, pid) {
    if (!c || c.zone === 'bf' || c.zone === 'gone' || c.tok) return null;
    if (c._realDef) { c.def = c._realDef; c._realDef = null; }
    if (c.frontDef) { c.def = c.frontDef; c.frontDef = null; c.transformed = false; }
    c.fdDef = c.def; c.def = FD_DEF; c.fd = true;
    yield* enterBF(G, c, { ctl: pid });
    if (c.zone !== 'bf') { if (c.fdDef) { c.def = c.fdDef; c.fdDef = null; } c.fd = false; return null; }
    c.fd = true; G.ver = (G.ver || 0) + 1; return c;
  }
  /* custo para desvirar: o custo de mana impresso, se for criatura (regra do manifestar) */
  function faceUpCost(c) {
    const d = c.fdDef; if (!c.fd || !d || !d.types.types.includes('Creature')) return null;
    const mc = String((d.faces && d.faces[0] && d.faces[0].ManaCost) || '').trim(); if (!mc || /no cost/i.test(mc)) return null; return mc;
  }
  function turnFaceUp(G, c, pid) {
    if (!c || !c.fd || !c.fdDef) return false;
    c.def = c.fdDef; c.fdDef = null; c.fd = false; G.ver = (G.ver || 0) + 1;
    log(G, `${P(G, pid || c.ctl).name} desvirou para cima uma criatura manifestada: ${nm(c)}`);
    emit(G, { type: 'faceup', card: c.id, ctl: c.ctl }); return true;
  }
  /* Diurno/Noturno (702.145 e 726): G.dayNight fica undefined (nem dia nem noite), 'day' ou 'night' */
  const isDB = c => !!c && (c.def.K || []).includes('Daybound'), isNB = c => !!c && (c.def.K || []).includes('Nightbound');
  function dnFlip(G, c) {
    if (!c || c.fd) return false; const was = c.n;
    if (c.transformed && c.frontDef) { c.def = c.frontDef; c.frontDef = null; c.transformed = false; }
    else { const back = MTG.backDef(c); if (!back) return false; c.frontDef = c.def; c.def = back; c.transformed = true; }
    log(G, `${was} transformou em ${nm(c)}`); emit(G, { type: 'transformed', card: c.id, ctl: c.ctl }); return true;
  }
  function setDayNight(G, v) {
    if (!v || G.dayNight === v) return false; const was = G.dayNight; G.dayNight = v; G.ver = (G.ver || 0) + 1;
    log(G, v === 'night' ? 'Agora é noite (Noturno)' : 'Agora é dia (Diurno)');
    for (const id of G.bf.slice()) { const c = card(G, id); if (!c || c.zone !== 'bf' || c.fd) continue; if ((v === 'night' && isDB(c)) || (v === 'day' && isNB(c))) dnFlip(G, c); }
    emit(G, { type: 'daynight', v, was }); return true;
  }
  MTG.setDayNight = setDayNight; MTG.isDaybound = c => isDB(c) || isNB(c);
  MTG.FD_DEF = FD_DEF; MTG.manifest = manifest; MTG.turnFaceUp = turnFaceUp; MTG.faceUpCost = faceUpCost;
  function* enterBF(G, c, opt) {
    opt = opt || {}; const ctl = opt.ctl || c.ctl;
    if (opt.transformed && MTG.backDef(c)) { c.frontDef = c.frontDef || c.def; c.def = MTG.backDef(c); c.transformed = true; }
    else if (G.dayNight === 'night' && !c.fd && isDB(c) && MTG.backDef(c)) { c.frontDef = c.def; c.def = MTG.backDef(c); c.transformed = true; }   // diurno entra transformado à noite
    let tapped = !!opt.tapped; const ctr = {};
    for (const k of c.def.K) {
      let m;
      if (/enters (the battlefield )?tapped/i.test(k)) tapped = true;
      if ((m = k.match(/^etbCounter:([A-Z0-9]+):(\w+)/))) ctr[m[1]] = (ctr[m[1]] || 0) + (num(G, m[2], { src: c, you: ctl, ab: { svars: c.def.SVar }, x: c.xPaid }) || 0);
    }
    for (const r of c.def.R) {
      const p = r.p; if (p.Event !== 'Moved' || p.Destination !== 'Battlefield' || !/Self/.test(p.ValidCard || '')) continue;
      let rep = svarLine(c.def, p.ReplaceWith); if (!rep) continue;
      const ectx = { G, src: c, you: ctl, ab: { svars: c.def.SVar }, rem: [] };   // contexto comum da cadeia (o que foi revelado fica lembrado para a condição do virar)
      for (let guard = 0; rep && guard < 6; guard++) {
      if (rep.api === 'Reveal') { rep.svars = c.def.SVar; ectx.ab = rep; yield* MTG.EFFECTS.Reveal(G, ectx, rep); ectx.ab = { svars: c.def.SVar }; }
      else if (rep.api === 'Cleanup') { }
      else if (rep.api === 'ChooseType' && rep.p.ETB) { rep.svars = c.def.SVar; yield* MTG.EFFECTS.ChooseType(G, { G, src: c, you: ctl, ab: rep }, rep); }
      else if (rep.api === 'Tap' && rep.p.ETB) {
        const ctx = ectx;
        let cond = true, skip = false;
        if (rep.p.ConditionCheckSVar) cond = cmp(num(G, rep.p.ConditionCheckSVar, ctx) || 0, rep.p.ConditionSVarCompare || 'GE1', G, ctx);
        if (rep.p.ConditionPresent) { const n = G.bf.filter(id => id !== c.id && matchCard(G, card(G, id), rep.p.ConditionPresent, ctx)).length; cond = cmp(n, rep.p.ConditionCompare || 'GE1', G, ctx); }
        if (cond && rep.p.UnlessCost) {
          const uc = F.parseCost(rep.p.UnlessCost); const life = uc.parts.find(x => x.k === 'PayLife'); const bh = uc.parts.find(x => x.k === 'Behold');
          if (life && teamOf(G, ctl).life >= +life.n) { const a = yield ask(ctl, { kind: 'yesno', text: `${nm(c)}: pagar ${life.n} de vida para entrar desvirado?`, card: c.id }); if (a && a.v) { loseLife(G, ctl, +life.n); log(G, `${P(G, ctl).name} pagou ${life.n} de vida: ${nm(c)} entra desvirado`, ctl); skip = true; } }
          if (bh && beholdCands(G, ctl, bh.v || 'Jace', c).length) { const a = yield ask(ctl, { kind: 'yesno', text: `${nm(c)}: contemplar um ${bh.v || 'Jace'} (seu, ou revelar da mão) para entrar desvirado?`, card: c.id }); if (a && a.v) { yield* payBehold(G, ctl, bh.v || 'Jace', c, null); skip = true; } }
        }
        if (cond && !skip) tapped = true;
      } else if (rep.api === 'PutCounter' && rep.p.ETB) { ctr[rep.p.CounterType] = (ctr[rep.p.CounterType] || 0) + num(G, rep.p.CounterNum || 1, { src: c, you: ctl, ab: { svars: c.def.SVar }, x: c.xPaid }); }
      else noteUnsupported(G, c, 'Ao entrar: ' + (p.Description || rep.api));
      rep = rep.p.SubAbility ? svarLine(c.def, rep.p.SubAbility) : null;
      }
    }
    // "as criaturas dos seus oponentes entram viradas" (Autoridade dos Cônsules, Thalia Herética, Obediência Cega…)
    for (const s of staticSources(G)) {
      if (!s || s.id === c.id || s.fd) continue;
      for (const r of s.def.R) {
        const p = r.p; if (p.Event !== 'Moved' || !/Battlefield/.test(p.Destination || '') || (p.ActiveZones && p.ActiveZones !== 'Battlefield' && !(p.ActiveZones === 'Command' && s.zone === 'cmd')) || !p.ValidCard || /Self/.test(p.ValidCard)) continue;
        const rep = svarLine(s.def, p.ReplaceWith); if (!rep || !['Tap', 'PutCounter'].includes(rep.api) || !rep.p.ETB) continue;
        const old = c.ctl; c.ctl = ctl; let hit = false; try { hit = matchCard(G, c, p.ValidCard, { src: s, you: s.ctl }); } finally { c.ctl = old; }
        if (hit && rep.api === 'PutCounter') { const k = rep.p.CounterType || 'P1P1'; ctr[k] = (ctr[k] || 0) + (num(G, rep.p.CounterNum || '1', { src: s, you: s.ctl, ab: { svars: s.def.SVar } }) || 1); log(G, `${nm(c)} entra com marcador a mais (${nm(s)})`); continue; }
        if (hit && !tapped) { tapped = true; log(G, `${nm(c)} entra virada por causa de ${nm(s)}`); }
      }
    }
    if (c.def.K.includes('Sunburst')) { const n = c.colorsSpent || 0; if (c.def.types.types.includes('Creature')) ctr.P1P1 = (ctr.P1P1 || 0) + n; else ctr.CHARGE = (ctr.CHARGE || 0) + n; }
    for (const k of c.def.K) { const m = k.match(/^ETBReplacement:(\w+):(\w+)/); if (m && svarLine(c.def, m[2]) && svarLine(c.def, m[2]).api === 'NameCard') { const a = yield ask(ctl, { kind: 'text', text: `${nm(c)}: diga o nome de uma carta (em português ou inglês)`, card: c.id }); c.chosen = { ...(c.chosen || {}), name: (a && a.v) || '' }; log(G, `${P(G, ctl).name} nomeou "${(a && a.v) || ''}" com ${nm(c)}`); continue; } if (m) { const ab0 = svarLine(c.def, m[2]);
      if (ab0 && ab0.api === 'ChooseCard') { const choices = G.bf.filter(id => id !== c.id && matchCard(G, card(G, id), ab0.p.Choices || 'Card', { src: c, you: ctl })); if (choices.length) { const ids = yield* askCards(ctl, { text: `${nm(c)}: escolha ${MTG.vPt(ab0.p.Choices) || 'uma carta'}`, from: choices, min: ab0.p.Mandatory ? 1 : 0, max: 1, always: true }); if (ids.length) { c.chosen = { ...(c.chosen || {}), card: ids[0] }; log(G, `${P(G, ctl).name} escolheu ${nm(card(G, ids[0]))} para ${nm(c)}`, ctl); } } continue; }
      if (ab0 && ab0.api === 'ChoosePlayer') { const ps = MTG.alive(G).map(x => x.id).filter(x => matchPlayer(G, x, ab0.p.Choices || 'Player', { src: c, you: ctl })); let pick = ps[0]; if (ps.length > 1) { const a = yield ask(ctl, { kind: 'targets', text: `${nm(c)}: escolha um jogador`, cands: ps.map(x => ({ p: x })), min: 1, max: 1, src: c.id }); const t = a && a.tg && a.tg[0]; if (t && ps.includes(t.p)) pick = t.p; } if (pick) { c.chosen = { ...(c.chosen || {}), player: pick }; log(G, `${P(G, ctl).name} escolheu ${P(G, pick).name} para ${nm(c)}`, ctl); } continue; }
      const ab = ab0; if (ab && ab.api === 'ChooseType') { const a = yield ask(ctl, { kind: 'text', ctype: true, text: `${nm(c)}: escolha um tipo de ${ab.p.Defined === 'Creature' || /Creature/.test(ab.p.Type || '') ? 'criatura' : 'carta'}`, card: c.id }); c.chosen = { type: (a && a.v) || '' }; } else if (ab && ab.api !== 'Tap') noteUnsupported(G, c, 'Ao entrar: ' + (ab.api || m[2])); } }
    if (c.def.loyalty != null && !(c.ctr && c.ctr.LOYALTY) && !ctr.LOYALTY) ctr.LOYALTY = +c.def.loyalty || 0;   // lealdade inicial também são marcadores (Vorinclex dobra)
    Object.keys(ctr).forEach(k => { if (ctr[k] > 0) ctr[k] = counterRepl(G, c, ctl, ctr[k], ctl, k); });
    c.ctl = ctl; c.tap = tapped; c.sick = true; c.echoDue = true; c.ctr = { ...ctr, ...(c.ctr && c.zone === 'stack' ? {} : {}) };
    if (c.def.loyalty != null && !c.ctr.LOYALTY) c.ctr.LOYALTY = c.def.loyalty;
    if (c.def.defense != null && !c.ctr.DEFENSE) c.ctr.DEFENSE = c.def.defense;
    c.ts = ++G.ts;
    if (opt.att && G.cards[opt.att] && card(G, opt.att).zone === 'bf') c.att = opt.att;
    moveCard(G, c, 'bf', opt);
    if (c.zone !== 'bf') return c;
    if (opt.attacking && G.combat) G.combat.att[c.id] = opt.attacking;
    const chap = c.def.K.find(k => /^Chapter:/.test(k));
    if (chap) { c.ctr.LORE = (c.ctr.LORE || 0) + 1; G.trigQ.push({ src: c.id, ctl: ctl, kw: 'Chapter', n: c.ctr.LORE, ev: { type: 'lore', card: c.id } }); }
    if (c.def.K.includes('For Mirrodin')) G.trigQ.push({ src: c.id, ctl, kw: 'ForMirrodin', ev: { type: 'etb', card: c.id } });
    if (c.def.K.includes('Living Weapon')) G.trigQ.push({ src: c.id, ctl, kw: 'LivingWeapon', ev: { type: 'etb', card: c.id } });
    const champ = c.def.K.find(k => /^Champion:/.test(k)); if (champ) G.trigQ.push({ src: c.id, ctl, kw: 'Champion', cost: champ.split(':')[1], ev: { type: 'etb', card: c.id } });
    return c;
  }
  /* estáticas que afetam jogadores: sem limite de mão, terrenos a mais, não pode comprar / ganhar vida, dano não pode ser prevenido, dano como murchar */
  function playerStatics(G, mode) {
    const out = [];
    for (const id of G.bf) { const s = card(G, id); if (!s || s.fd || ch(G, s).noAb) continue;
      for (const st of s.def.S) { if (String(st.p.Mode).split(',').includes(mode) && condOk(G, s, st.p, s.ctl)) out.push({ s, st }); } }
    return out;
  }
  /* "a criatura encantada/equipada não pode atacar/bloquear" (Visões de Brutalidade, Pacifismo): estática de OUTRA permanente com ValidCard */
  function forbidBy(G, c, mode) {
    return playerStatics(G, mode).some(({ s, st }) => s.id !== c.id && st.p.ValidCard && !/^(Card\.)?Self$/.test(st.p.ValidCard) && !st.p.ValidAttacker && !st.p.ValidBlocker && !st.p.UnlessCost && matchCard(G, c, st.p.ValidCard, { src: s, you: s.ctl }));
  }
  const pAffects = (G, s, st, pid) => { const v = st.p.ValidPlayer || st.p.Affected || 'Player'; return v === 'You' ? pid === s.ctl : /Opponent/.test(v) ? opps(G, s.ctl).includes(pid) : v === 'Player' || v === 'Player.Other' && pid !== s.ctl; };
  function maxHand(G, pid) { let m = 7; for (const { s, st } of playerStatics(G, 'Continuous')) if (st.p.SetMaxHandSize && pAffects(G, s, st, pid)) m = st.p.SetMaxHandSize === 'Unlimited' ? Infinity : Math.min(m, +st.p.SetMaxHandSize || 7); return m; }
  function landLimit(G, pid) { let n = 1; for (const { s, st } of playerStatics(G, 'Continuous')) if (st.p.AdjustLandPlays && pAffects(G, s, st, pid)) n += +st.p.AdjustLandPlays || 0; return n; }
  const cantDraw = (G, pid) => playerStatics(G, 'CantDraw').some(({ s, st }) => pAffects(G, s, st, pid));
  const cantGain = (G, pid) => playerStatics(G, 'CantGainLife').some(({ s, st }) => pAffects(G, s, st, pid));
  const noPrevent = G => playerStatics(G, 'CantPreventDamage').length > 0;
  const witherAll = G => playerStatics(G, 'WitherDamage').length > 0;
  MTG.maxHand = maxHand; MTG.landLimit = landLimit; MTG.cantDraw = cantDraw;
  /* marcadores a mais (Constritor Serpenteante, Escamas Endurecidas, Estação de Dobrar): "+1 de cada" ou "o dobro" */
  /* substituições de marcadores (Escamas Endurecidas +1, Corpo de Bronze ×2, Vorinclex ×2 para você e ½ para oponentes).
     who = jogador que põe os marcadores (por padrão quem controla o permanente) */
  const srcOk = (G, s, p, who) => !p.ValidSource || (p.ValidSource === 'You' ? who === s.ctl : p.ValidSource === 'Opponent' ? opps(G, s.ctl).includes(who) : true);
  function counterMods(G, test, who, type) {
    let add = 0, mul = 1, half = 0;
    for (const id of G.bf) { const s = card(G, id); if (!s || s.fd || ch(G, s).noAb) continue;
      for (const r of s.def.R) { const p = r.p; if (p.Event !== 'AddCounter' || (p.ActiveZones && p.ActiveZones !== 'Battlefield')) continue;
        if (!srcOk(G, s, p, who) || !test(s, p)) continue;
        if (p.ValidCounterType && type && !String(p.ValidCounterType).split(',').includes(type)) continue;   // Escamas Endurecidas: só +1/+1
        const rw = svarLine(s.def, p.ReplaceWith); if (!rw) continue; const x = String(s.def.SVar[rw.p.Amount] || s.def.SVar[rw.p.VarValue] || ''); let m;
        if ((m = x.match(/CounterNum\/Plus\.(\d+)/))) add += +m[1]; else if (/CounterNum\/Twice/.test(x)) mul *= 2; else if (/CounterNum\/HalfDown/.test(x)) half++; } }
    return n => { let k = (n + add) * mul; for (let i = 0; i < half; i++) k = Math.floor(k / 2); return k; };
  }
  function counterRepl(G, c, ctl, n, who, type) {
    if (n <= 0) return n;
    return counterMods(G, (s, p) => { const v = p.ValidCard || p.ValidObject; if (!v) return false;
      const old = c.ctl; c.ctl = ctl; try { return String(v).split(',').filter(x => !/^Player/.test(x)).some(x => matchCard(G, c, x.replace(/\+inZoneBattlefield|\.inZoneBattlefield/g, ''), { src: s, you: s.ctl })); } finally { c.ctl = old; } }, who || ctl, type)(n);
  }
  /* "se você fosse receber marcadores, recebe +1" (Constritor): vale para veneno do jogador */
  function playerCounterRepl(G, pid, n, who, type) {
    if (n <= 0) return n;
    return counterMods(G, (s, p) => p.ValidPlayer ? ((p.ValidPlayer === 'You' && pid === s.ctl) || p.ValidPlayer === 'Player') : String(p.ValidObject || '').split(',').some(x => x === 'Player' || (x === 'Player.You' && pid === s.ctl)), who || pid, type || 'POISON')(n);
  }
  MTG.playerCounterRepl = playerCounterRepl;
  function addCounters(G, c, t, n, ctl, who) { if (!c || n <= 0) return 0; const k = counterRepl(G, c, ctl || c.ctl, n, who, t); c.ctr[t] = (c.ctr[t] || 0) + k; emit(G, { type: 'counters', card: c.id, ctype: t, n: k }); G.ver = (G.ver || 0) + 1; return k; }
  MTG.addCounters = addCounters; MTG.counterRepl = counterRepl;
  /* virar um permanente e avisar ("sempre que fica virado": Magda, Depala) */
  function tapC(G, c) { if (c && !c.tap) { c.tap = true; emit(G, { type: 'tapped', card: c.id, ctl: c.ctl }); } }
  MTG.tapC = tapC;
  function draw(G, pid, n) {
    const p = P(G, pid); const got = [];
    if (cantDraw(G, pid)) { if ((n == null ? 1 : n) > 0) log(G, `${p.name} não pode comprar cartas`); return got; }
    for (let i = 0; i < (n == null ? 1 : n); i++) {
      const lich = G.bf.map(id => card(G, id)).find(x => x.ctl === pid && x.def.R.some(r => r.p.Event === 'Draw' && (!r.p.ValidPlayer || r.p.ValidPlayer === 'You')));
      if (lich && !G._inRep) { const r = lich.def.R.find(r => r.p.Event === 'Draw'); const ab = svarLine(lich.def, r.p.ReplaceWith); if (ab) { G.repQ.push({ src: lich.id, ctl: pid, ab }); log(G, `${nm(lich)} substitui a compra de ${p.name}`); continue; } }
      if (!p.lib.length) { p.drewEmpty = true; break; }
      const c = card(G, p.lib[0]); moveCard(G, c, 'hand', { cause: 'draw' }); got.push(c.id);
      const dn = G.flags.drawnN || (G.flags.drawnN = {}); dn[pid] = (dn[pid] || 0) + 1;
      const firstStep = !!G._drawStep && !G._drawStepUsed; if (G._drawStep) G._drawStepUsed = true;
      emit(G, { type: 'draw', pid, card: c.id, nth: dn[pid], firstInDrawStep: firstStep });
    }
    return got;
  }
  /* cartas da mão que os oponentes já viram (ficam à mostra até saírem da mão) */
  /* filtro do Forge em português para os textos de escolha (ex.: Card.Colorless+cmcGE7 → "carta incolor de valor de mana 7 ou mais"); desconhecido → '' */
  MTG.vPt = function (v) {
    const T = { Card: 'carta', Creature: 'criatura', Artifact: 'artefato', Land: 'terreno', Permanent: 'permanente', Instant: 'mágica instantânea', Sorcery: 'feitiço', Enchantment: 'encantamento', Planeswalker: 'planeswalker', Battle: 'batalha', Spell: 'mágica' };
    const CMP = { GE: 'ou mais', LE: 'ou menos', EQ: '', LT: null, GT: null };
    const one = s => { const [ty, ...pr] = String(s).trim().split('.'); const props = pr.join('.').split('+').filter(Boolean); let base = T[ty]; if (!base) return null; const adj = [];
      for (const q of props) { let m;
        if (/^(YouCtrl|YouOwn|Other|OppCtrl|OppOwn)$/.test(q)) { if (q === 'Other') base = 'outro(a) ' + base; if (q === 'OppCtrl') adj.push('de um oponente'); continue; }
        if (q === 'Colorless') { adj.push('incolor'); continue; } if (q === 'nonLand') { adj.push('que não seja terreno'); continue; } if (q === 'nonCreature') { adj.push('que não seja criatura'); continue; }
        if (q === 'nonToken') { adj.push('que não seja ficha'); continue; } if (q === 'token') { adj.push('ficha'); continue; } if (q === 'Basic') { adj.push('básico'); continue; } if (q === 'untapped') { adj.push('desvirado(a)'); continue; }
        if ((m = q.match(/^cmc(GE|LE|EQ)(\d+)$/))) { adj.push(`de valor de mana ${m[2]}${CMP[m[1]] ? ' ' + CMP[m[1]] : ''}`); continue; }
        if (T[q]) { base += ' ' + T[q]; continue; }
        if ((m = q.match(/^(White|Blue|Black|Red|Green)$/))) { adj.push({ White: 'branco(a)', Blue: 'azul', Black: 'preto(a)', Red: 'vermelho(a)', Green: 'verde' }[m[1]]); continue; }
        return null; }
      return [base, ...adj].join(' '); };
    const parts = String(v || '').split(',').map(one); return parts.every(Boolean) ? parts.join(' ou ') : '';
  };
  MTG.know = function (G, pid, ids) { const k = (G.known || (G.known = {}))[pid] || (G.known[pid] = {}); (ids || []).forEach(id => { const c = card(G, id); if (c && (c.zone === 'hand' || c.zone === 'lib')) k[id] = true; }); G.ver++; };
  MTG.draw = draw; MTG.moveCard = moveCard; MTG.enterBF = enterBF;

  /* ---------- vida e dano ---------- */
  function gainLife(G, pid, n) { if (n <= 0) return; if (cantGain(G, pid)) { log(G, `${P(G, pid).name} não pode ganhar vida`); return; }
    const tr = G.bf.map(id => card(G, id)).find(c => c.def.R.some(r => r.p.Event === 'GainLife' && /Opponent/.test(r.p.ValidPlayer || '') && (svarLine(c.def, r.p.ReplaceWith) || {}).api === 'LoseLife') && opps(G, c.ctl).includes(pid));
    if (tr) { log(G, `${nm(tr)}: em vez de ganhar ${n} de vida, ${P(G, pid).name} perde ${n}`); return loseLife(G, pid, n); }
    n = lifeGainRepl(G, pid, n);
    teamOf(G, pid).life += n; emit(G, { type: 'life', pid, amount: n, gain: true }); }
  /* "se você fosse ganhar vida, ganha esse tanto mais 1 / o dobro": somas primeiro, depois as multiplicações (o jogador escolheria assim) */
  function lifeGainRepl(G, pid, n) {
    const adds = [], muls = [];
    for (const id of G.bf) { const c = card(G, id); if (!c || c.fd) continue;
      for (const r of c.def.R) { const p = r.p; if (p.Event !== 'GainLife' || (p.ActiveZones && p.ActiveZones !== 'Battlefield')) continue;
        const vp = p.ValidPlayer || 'You'; if (!(vp === 'Player' || (vp === 'You' && pid === c.ctl) || (/Opponent/.test(vp) && opps(G, c.ctl).includes(pid)))) continue;
        const rw = svarLine(c.def, p.ReplaceWith); if (!rw || rw.api !== 'ReplaceEffect' || rw.p.VarName !== 'LifeGained') continue;
        const x = String(c.def.SVar[rw.p.VarValue] || ''); let m;
        if ((m = x.match(/LifeGained\/Plus\.(\d+)/))) adds.push([c, +m[1]]); else if (/LifeGained\/Twice/.test(x)) muls.push([c, 2]); else if ((m = x.match(/LifeGained\/Times\.(\d+)/))) muls.push([c, +m[1]]);
      } }
    if (!adds.length && !muls.length) return n;
    const n0 = n; adds.forEach(([c, k]) => { n += k; }); muls.forEach(([c, k]) => { n *= k; });
    log(G, `${[...adds, ...muls].map(([c]) => nm(c)).join(', ')}: ${P(G, pid).name} ganha ${n} em vez de ${n0}`); return n;
  }
  function loseLife(G, pid, n) { if (n <= 0) return; teamOf(G, pid).life -= n; (G.flags.lostLife || (G.flags.lostLife = {}))[pid] = true; const ll = G.flags.lifeLostN || (G.flags.lifeLostN = {}); ll[pid] = (ll[pid] || 0) + n; emit(G, { type: 'life', pid, amount: n, gain: false }); }
  function protectedFrom(G, tgt, src) {
    const kws = kwList(G, tgt).filter(k => /^Protection/.test(k)); if (!kws.length || !src) return false;
    const cols = colorsOf(G, src);
    return kws.some(k => { const m = k.match(/Protection from (\w+)/) || k.match(/^Protection:Card\.(\w+)/) || k.match(/^Protection:(\w+)/);
      if (!m) return false; const w = m[1].toLowerCase();
      if (w === 'each' || w === 'all' || /everything/.test(k)) return /color/.test(k) ? cols.length > 0 : true;
      if (COLORWORD[w] !== undefined) return w === 'colorless' ? cols.length === 0 : cols.includes(COLORWORD[w]);
      return hasType(G, src, m[1]) || hasType(G, src, m[1].replace(/s$/, ''));
    });
  }
  // tóxico N: soma de todas as instâncias da palavra-chave
  function toxicN(G, c) { return kwList(G, c).reduce((a, k) => { const m = /^Toxic:(\d+)/.exec(k); return a + (m ? +m[1] : 0); }, 0); }
  MTG.toxicN = toxicN;
  /* alvo: {p: playerId} ou {c: cardId} */
  /* efeitos que previnem dano (Gideon, Aliado de Zendikar: "previna todo o dano que seria causado a ele neste turno") */
  function dmgPrevented(G, tgt, src, combat) {
    return cmdEffects(G).some(e => (e.def.R || []).some(r => { const p = r.p; if (p.Event !== 'DamageDone' || !p.Prevent) return false;
      if (p.IsCombat === 'True' && !combat) return false;
      const ctx = { src: e, you: e.ctl };
      if (p.ValidTarget && !(tgt.c ? matchCard(G, card(G, tgt.c), p.ValidTarget, ctx) : matchPlayer(G, tgt.p, p.ValidTarget, ctx))) return false;
      if (p.ValidSource && !(src && matchCard(G, src, p.ValidSource, ctx))) return false;
      return true; }));
  }
  function dmgRepl(G, src, tgt, n) {
    if (!src) return n;
    for (const id of G.bf) { const s = card(G, id); if (!s || s.fd || ch(G, s).noAb) continue;
      for (const r of s.def.R) { const p = r.p; if (p.Event !== 'DamageDone' || (p.ActiveZones && p.ActiveZones !== 'Battlefield')) continue;
        const rw = svarLine(s.def, p.ReplaceWith); if (!rw || rw.api !== 'ReplaceEffect' || rw.p.VarName !== 'DamageAmount' || !/DamageAmount\/Twice/.test(s.def.SVar[rw.p.VarValue] || '')) continue;
        const cx = { src: s, you: s.ctl }; if (p.ValidSource && !String(p.ValidSource).split(',').some(v => !/^Emblem/.test(v) && matchCard(G, src, v, cx))) continue;
        if (p.ValidTarget) { const vt = String(p.ValidTarget).split(','); const ok = tgt.p ? vt.some(v => v === 'Player' || (/Opponent/.test(v) && opps(G, s.ctl).includes(tgt.p)) || (v === 'You' && tgt.p === s.ctl)) : vt.some(v => v !== 'Player' && card(G, tgt.c) && matchCard(G, card(G, tgt.c), v, cx)); if (!ok) continue; }
        n *= 2; } }
    return n;
  }
  function dealDamage(G, src, tgt, n, combat) {
    if (n <= 0 || !tgt) return 0;
    n = dmgRepl(G, src, tgt, n);
    const srcCh = src ? ch(G, src) : null;
    if (tgt.c) {
      const c = card(G, tgt.c); if (!c || c.zone !== 'bf') return 0;
      if (!noPrevent(G) && protectedFrom(G, c, src)) { log(G, `${nm(c)} tem proteção: dano prevenido`); return 0; }
      if (!noPrevent(G) && dmgPrevented(G, tgt, src, combat)) { log(G, `Dano em ${nm(c)} prevenido`); return 0; }
      if (isCreature(G, c)) { if (witherAll(G) || (src && (hasKw(G, src, 'Infect') || hasKw(G, src, 'Wither')))) c.ctr.M1M1 = (c.ctr.M1M1 || 0) + n; else c.dmg += n; if (src && hasKw(G, src, 'Deathtouch')) c.dt = true; }
      else if (hasType(G, c, 'Planeswalker')) c.ctr.LOYALTY = Math.max(0, (c.ctr.LOYALTY || 0) - n);
      else if (hasType(G, c, 'Battle')) c.ctr.DEFENSE = Math.max(0, (c.ctr.DEFENSE || 0) - n);
    } else if (tgt.p) {
      if (!noPrevent(G) && dmgPrevented(G, tgt, src, combat)) { log(G, `Dano em ${P(G, tgt.p).name} prevenido`); return 0; }   // Brumas Lunares, Névoa: vale para jogadores também
      if (src && hasKw(G, src, 'Infect')) teamOf(G, tgt.p).poison += playerCounterRepl(G, tgt.p, n, src.ctl); else loseLife(G, tgt.p, n);
      const tox = combat && src ? toxicN(G, src) : 0;
      if (tox) { teamOf(G, tgt.p).poison += playerCounterRepl(G, tgt.p, tox, src.ctl); log(G, `${nm(src)} (tóxico ${tox}): ${P(G, tgt.p).name} recebe ${tox} marcador(es) de veneno`); }
    }
    if (src && hasKw(G, src, 'Lifelink')) gainLife(G, src.ctl, n);
    G.ver = (G.ver || 0) + 1;
    emit(G, { type: 'damage', src: src && src.id, srcCtl: src && src.ctl, tgt, amount: n, combat: !!combat });
    return n;
  }
  MTG.dealDamage = dealDamage; MTG.gainLife = gainLife; MTG.loseLife = loseLife; MTG.cantGain = (G, pid) => cantGain(G, pid);

  /* ---------- gatilhos ---------- */
  function emit(G, ev) { (G.events || (G.events = [])).push(ev); if (G.events.length > 400) G.events.splice(0, 200); if (G.flags) { const tl = G.flags.ev || (G.flags.ev = []); if (tl.length < 600) tl.push(ev.lki ? { ...ev, lki: null, lkiT: ev.lki && ev.lki.types } : ev); } collectTriggers(G, ev); }
  function trigMatches(G, t, src, ev) {
    const p = t.p; const ctx = { src, you: src.ctl, rem: src.rem, imp: src.imp };
    const zoneMap = { Battlefield: 'bf', Graveyard: 'gy', Hand: 'hand', Exile: 'exile', Library: 'lib', Stack: 'stack', Command: 'cmd' };
    switch (p.Mode) {
      case 'ChangesZone': {
        if (ev.type !== 'zone') return false;
        if (p.Origin && p.Origin !== 'Any' && !p.Origin.split(',').some(o => zoneMap[o] === ev.from)) return false;
        if (p.Destination && p.Destination !== 'Any' && !p.Destination.split(',').some(o => zoneMap[o] === ev.to)) return false;
        if (p.ExcludedDestinations && p.ExcludedDestinations.split(',').some(o => zoneMap[o] === ev.to)) return false;
        const c = card(G, ev.card);
        if (p.ValidCard) { const save = c.zone; if (ev.lki) { c.zone = 'bf'; c.ctl = ev.ctl; } const ok = matchCard(G, c, p.ValidCard, ctx); c.zone = save; if (ev.lki) c.ctl = c.own; if (!ok) return false; }
        return true;
      }
      case 'SpellCast': {
        if (ev.type !== 'cast') return false;
        const c = card(G, ev.card);
        if (p.ValidCard && !matchCard(G, c, p.ValidCard, { ...ctx, spell: true })) return false;
        if (p.ValidActivatingPlayer && !matchPlayer(G, ev.pid, p.ValidActivatingPlayer, ctx)) return false;
        if (p.ValidSA) { const so = ev.so || G.stack.find(x => x.card === ev.card) || {}; const ok = String(p.ValidSA).split(',').some(alt => { const [ty, ...pr] = alt.trim().split('.'); if (ty === 'Spell' && so.kind && so.kind !== 'spell') return false;
          return pr.join('.').split('+').filter(Boolean).every(x => { const mm = /^ManaSpent ?(LT|LE|EQ|NE|GE|GT)(\d+)$/.exec(x); if (mm) return cmp(so.manaSpent || 0, mm[1] + mm[2], G, ctx); return propOk(G, c, x, ctx); }); }); if (!ok) return false; }
        return true;
      }
      case 'Attacks': return ev.type === 'attack' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx)) && (!p.FirstAttack || (card(G, ev.card).atkN || 0) <= 1);
      case 'ChangesZoneAll': {
        if (ev.type !== 'zone') return false;
        if (p.Origin && p.Origin !== 'Any' && !p.Origin.split(',').some(o => zoneMap[o] === ev.from)) return false;
        if (p.Destination && p.Destination !== 'Any' && !p.Destination.split(',').some(o => zoneMap[o] === ev.to)) return false;
        const c = card(G, ev.card); if (!c) return false;
        if (p.ValidCards) { const save = c.zone; if (ev.lki) { c.zone = 'bf'; c.ctl = ev.ctl; } const ok = String(p.ValidCards).split(',').some(f => matchCard(G, c, f.trim(), ctx)); c.zone = save; if (ev.lki) c.ctl = c.own; if (!ok) return false; }
        return true;
      }
      case 'AttackersDeclared': return ev.type === 'attackers' && (!p.AttackingPlayer || matchPlayer(G, ev.pid, p.AttackingPlayer, ctx));
      case 'Blocks': return ev.type === 'block' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'Cycled': return ev.type === 'cycled' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'Mutates': return ev.type === 'mutates' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'LosesGame': return ev.type === 'losegame' && (!p.ValidPlayer || matchPlayer(G, ev.pid, p.ValidPlayer, ctx));
      case 'AttackerUnblocked': return ev.type === 'unblocked' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx)) && (!p.ValidDefender || (p.ValidDefender === 'Player' ? !!(ev.tgt && ev.tgt.p) : true));
      case 'AttackerBlocked': return ev.type === 'blocked' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'Phase': {
        if (ev.type !== 'phase') return false;
        const ph = { Upkeep: 'upkeep', Draw: 'draw', 'End of Turn': 'end', Main1: 'main1', Main2: 'main2', 'BeginCombat': 'begincombat', 'EndCombat': 'endcombat' }[p.Phase];
        if (ph !== ev.step) return false;
        if (p.ValidPlayer) { const act = G.players.filter(x => isActive(G, x.id)).map(x => x.id); if (!act.some(a => matchPlayer(G, a, p.ValidPlayer, ctx))) return false; }
        return true;
      }
      case 'Drawn': {
        if (ev.type !== 'draw') return false;
        if (p.ValidCard && !matchCard(G, card(G, ev.card), p.ValidCard, ctx)) return false;
        if (p.ValidPlayer && !matchPlayer(G, ev.pid, p.ValidPlayer, ctx)) return false;
        if (p.Number && +p.Number !== ev.nth) return false;                    // "a segunda carta que compra no turno"
        if (p.FirstCardInDrawStep === 'False' && ev.firstInDrawStep) return false;   // "exceto a primeira da etapa de compra"
        if (p.FirstCardInDrawStep === 'True' && !ev.firstInDrawStep) return false;
        return true;
      }
      case 'LifeGained': return ev.type === 'life' && ev.gain && (!p.ValidPlayer || matchPlayer(G, ev.pid, p.ValidPlayer, ctx));
      case 'LifeLost': return ev.type === 'life' && !ev.gain && (!p.ValidPlayer || matchPlayer(G, ev.pid, p.ValidPlayer, ctx));
      case 'DamageDone': {
        if (ev.type !== 'damage') return false;
        if (p.CombatDamage === 'True' && !ev.combat) return false;
        if (p.ValidSource && !(ev.src && matchCard(G, card(G, ev.src), p.ValidSource, ctx))) return false;
        if (p.ValidTarget) { const t = ev.tgt; const ok = t.p ? matchPlayer(G, t.p, p.ValidTarget, ctx) : matchCard(G, card(G, t.c), p.ValidTarget, ctx); if (!ok) return false; }
        return true;
      }
      case 'BecomesTarget': {
        if (ev.type !== 'target') return false;
        const t = ev.tgt; if (!t.c) return false;
        if (p.ValidTarget && !matchCard(G, card(G, t.c), p.ValidTarget, ctx)) return false;
        if (p.ValidSource) { const so = ev.so; const sc = card(G, so.card || so.src); const isSpell = so.kind === 'spell';
          const ok = String(p.ValidSource).split(',').some(alt => { const [ty, ...pr] = alt.split('.'); if (ty === 'Spell' && !isSpell) return false; if (ty === 'Activated' && so.kind !== 'ability') return false;
            return pr.join('.').split('+').filter(Boolean).every(x => x === 'OppCtrl' ? opps(G, src.ctl).includes(so.ctl) : x === 'YouCtrl' ? so.ctl === src.ctl : propOk(G, sc, x, ctx)); });
          if (!ok) return false; }
        return true;
      }
      case 'Sacrificed': return ev.type === 'zone' && ev.cause === 'sac' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'Championed': return ev.type === 'championed' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx)) && (!p.ValidSource || matchCard(G, card(G, ev.src), p.ValidSource, ctx));
      case 'DamageDealtOnce': {   // "toda vez que [fonte] causa dano" (a um ou mais ao mesmo tempo: um gatilho com o total)
        if (ev.type !== 'damage' || !ev.src) return false;
        if (p.CombatDamage === 'True' && !ev.combat) return false; if (p.CombatDamage === 'False' && ev.combat) return false;
        const sc = card(G, ev.src); if (p.ValidSource && !(sc && matchCard(G, Object.assign(Object.create(sc), { zone: sc.zone === 'bf' ? 'bf' : (ev.srcZone || 'bf'), ctl: ev.srcCtl || sc.ctl }), p.ValidSource, ctx))) return false;
        if (p.ValidTarget) { const t = ev.tgt; const okT = t.p ? matchPlayer(G, t.p, p.ValidTarget, ctx) : matchCard(G, card(G, t.c), p.ValidTarget, ctx); if (!okT) return false; }
        return true;
      }
      case 'DamageDoneOnce': return ev.type === 'damage' && !!(ev.tgt && ev.tgt.c) && !!card(G, ev.tgt.c) && (!p.ValidTarget || matchCard(G, card(G, ev.tgt.c), p.ValidTarget, ctx)) && (!p.ValidSource || (ev.src && matchCard(G, card(G, ev.src), p.ValidSource, ctx)));
      case 'Taps': return ev.type === 'tapped' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'Crewed': return ev.type === 'crewed' && (!p.ValidCrew || (ev.crew || []).some(id => matchCard(G, card(G, id), p.ValidCrew, ctx))) && (!p.ValidVehicle || matchCard(G, card(G, ev.card), p.ValidVehicle, ctx));
      case 'BecomeRenowned': return ev.type === 'renowned' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'DayTimeChanges': return ev.type === 'daynight' && !!ev.was;
      case 'Transformed': return ev.type === 'transformed' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx));
      case 'CounterAddedOnce': case 'CounterAdded': return ev.type === 'counters' && (!p.ValidCard || matchCard(G, card(G, ev.card), p.ValidCard, ctx)) && (!p.CounterType || p.CounterType === ev.ctype);
      default: return false;
    }
  }
  const SUPPORTED_TRIG = ['ChangesZone', 'ChangesZoneAll', 'SpellCast', 'Attacks', 'AttackersDeclared', 'Blocks', 'AttackerBlocked', 'Phase', 'Drawn', 'LifeGained', 'LifeLost', 'DamageDone', 'DamageDealtOnce', 'BecomesTarget', 'Sacrificed', 'Championed', 'CounterAddedOnce', 'CounterAdded', 'TapsForMana', 'Transformed', 'DamageDoneOnce', 'Crewed', 'BecomeRenowned', 'Taps', 'DayTimeChanges', 'AttackerUnblocked', 'LosesGame', 'Mutates', 'Cycled'];
  function grantHit(G, s, p, c) { if (p.AffectedDefined) return (p.AffectedDefined === 'Self' && s.id === c.id) || (p.AffectedDefined === 'Equipped' && s.att === c.id); return c.zone === 'bf' && !!p.Affected && matchCard(G, c, p.Affected, { src: s, you: s.ctl }); }
  function trigsOf(G, c) { const g = []; G.fx.forEach(e => { if (e.trs && appliesTo(G, e, c)) g.push(...e.trs); });
    if (c.zone === 'bf' && !G._grTr) { G._grTr = 1; try { for (const { c: s, s: st } of staticEffects(G)) { const p = st.p; if (!p.AddTrigger || !condOk(G, s, p, s.ctl) || !grantHit(G, s, p, c)) continue;
      const cache = s.def._grTr || (s.def._grTr = {}); p.AddTrigger.split(' & ').forEach(k => { if (!cache[k] && s.def.SVar[k]) { cache[k] = F.parseLine(s.def.SVar[k]); cache[k]._sv = s.def.SVar; } if (cache[k]) g.push(cache[k]); }); } } finally { G._grTr = 0; } }
    if (c.zone === 'bf' && c.def.K.some(k => /^Class:/.test(k))) { const cache = c.def._classTr || (c.def._classTr = {}); c.def.K.forEach(k => { const m = k.match(/^Class:(\d+):[^:]+:AddTrigger\$ ?(\w+)/); if (m && (c.classLv || 1) >= +m[1] && c.def.SVar[m[2]]) g.push(cache[m[2]] || (cache[m[2]] = F.parseLine(c.def.SVar[m[2]]))); }); }
    if (landTypeSet(G, c)) return g;
    return g.length ? c.def.Tr.concat(g) : c.def.Tr; }
  MTG.SUPPORTED_TRIG = SUPPORTED_TRIG;
  /* quantas vezes a mágica tem cascata (a própria carta + "suas mágicas Fragmentadas têm cascata") */
  function cascadeCount(G, c) {
    let n = c.def.K.filter(k => k === 'Cascade').length;
    for (const id of G.bf) { const s = card(G, id); if (!s || s.fd) continue;
      for (const st of s.def.S) { const p = st.p; if (p.Mode !== 'Continuous' || p.AffectedZone !== 'Stack' || !/\bCascade\b/.test(p.AddKeyword || '')) continue;
        const aff = String(p.Affected || 'Card').replace(/\+wasCast/g, ''); if (c.castBy === s.ctl && matchCard(G, c, aff, { src: s, you: s.ctl })) n++; } }
    return n;
  }
  function collectTriggers(G, ev) {
    const seen = new Set(); const cand = [];
    G.bf.forEach(id => cand.push(card(G, id)));
    if (ev.type === 'zone' && ev.lki) cand.push(card(G, ev.card));
    if (ev.type === 'cast') cand.push(card(G, ev.card));   // "quando você conjura esta mágica"
    if (ev.type === 'cycled') cand.push(card(G, ev.card));   // a carta reciclada (já no cemitério) dispara o próprio gatilho
    if (ev.type === 'phase' && ev.step === 'upkeep') G.bf.forEach(id => { const c = card(G, id); if (c && c.echoDue && MTG.isActive(G, c.ctl) && kwVal(G, c, 'Echo')) { c.echoDue = false; G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Echo', cost: kwVal(G, c, 'Echo'), ev }); } });
    if (ev.type === 'zone' && G.delayedZone && G.delayedZone.length) {   // Sangue Escaldante: "quando aquela criatura morrer neste turno"
      G.delayedZone = G.delayedZone.filter(d => !d.thisTurn || d.turn === G.turn.n);
      const hit = G.delayedZone.filter(d => d.rem.includes(ev.card) && (!d.from || d.from === ev.from) && (!d.to || d.to === ev.to));
      hit.forEach(d => { G.delayedZone = G.delayedZone.filter(x => x !== d); const ab = d.svars && d.svars[d.exec] ? F.parseLine(d.svars[d.exec]) : null; if (ab) { ab.svars = d.svars; G.trigQ.push({ src: d.src, ctl: d.ctl, kw: 'Delayed', ab, text: d.text, rem: d.rem.slice(), ev }); } });
    }
    if (ev.type === 'cast' && G.delayedCast && G.delayedCast.length) {   // gatilho atrasado de conjuração (Golpe Duplo): dispara uma vez
      G.delayedCast = G.delayedCast.filter(d => !d.thisTurn || d.turn === G.turn.n);
      const c = card(G, ev.card); const d = G.delayedCast.find(d => { const sc = card(G, d.src) || c; const cx = { src: sc, you: d.ctl };
        return (!d.valid || matchCard(G, c, d.valid, { ...cx, spell: true })) && (!d.validAct || matchPlayer(G, ev.pid, d.validAct, cx)); });
      if (d) { G.delayedCast = G.delayedCast.filter(x => x !== d); const ab = d.svars && d.svars[d.exec] ? F.parseLine(d.svars[d.exec]) : null; if (ab) { ab.svars = d.svars; G.trigQ.push({ src: d.src, ctl: d.ctl, kw: 'Delayed', ab, text: d.text, rem: [], ev }); } }
    }
    G.players.forEach(p => p.gy.forEach(id => { const c = card(G, id); if (c.def.Tr.some(t => /Graveyard/.test(t.p.TriggerZones || ''))) cand.push(c); }));
    cmdEffects(G).forEach(e => cand.push(e));
    if (ev.type === 'zone' && ev.to === 'bf') { const ent = card(G, ev.card); for (const s of staticSources(G)) if (s.def.S.some(st => st.p.Mode === 'DisableTriggers' && (!(st.p.ValidCard || st.p.ValidCause) || String(st.p.ValidCard || st.p.ValidCause).split(',').some(v => matchCard(G, ent, v, { src: s, you: s.ctl }))))) return; }
    for (const c of cand) {
      if (!c || seen.has(c.id)) continue; seen.add(c.id);
      if (ev.type === 'cast' && ev.card === c.id && c.zone === 'stack' && (c.def.K || []).includes('Storm')) { const n = Object.values(G.flags.castCount || {}).reduce((a, b) => a + b, 0) - 1; if (n > 0) G.trigQ.push({ src: c.id, ctl: ev.pid || c.ctl, kw: 'Storm', ev, n }); }   // Tempestade: uma cópia para cada mágica conjurada antes neste turno
      if (ev.type === 'cast' && ev.card === c.id && c.zone === 'stack') { const n = cascadeCount(G, c); for (let k = 0; k < n; k++) G.trigQ.push({ src: c.id, ctl: ev.pid || c.ctl, kw: 'Cascade', ev }); }
      if (ev.type === 'zone' && ev.card === c.id && ev.lki && ev.from === 'bf' && ev.to === 'gy' && (ev.lki.kw || []).includes('Undying') && !((ev.lki.ctr || {}).P1P1 > 0)) G.trigQ.push({ src: c.id, ctl: ev.ctl || c.own, kw: 'Undying', ev });
      const leaving = ev.type === 'zone' && ev.card === c.id && ev.lki;
      const inZone = c.zone === 'bf' ? 'Battlefield' : c.zone === 'gy' ? 'Graveyard' : c.zone === 'cmd' ? 'Command' : null;
      if (!leaving && c.zone === 'bf' && ch(G, c).noAb) continue;
      const tc = leaving && ev.lki.def && ev.lki.def !== c.def ? Object.assign(Object.create(c), { def: ev.lki.def, zone: 'bf' }) : c;   // transformada (aura do Estrangulador): só os gatilhos da face que estava no campo
      trigsOf(G, tc).forEach((t, i) => {
        if (t.p.Mode === 'TapsForMana') return;
        const tz = t.p.TriggerZones || (c.zone === 'cmd' ? 'Command' : 'Battlefield');
        if (leaving) { if (!(t.p.Mode === 'ChangesZone' && /Battlefield/.test(t.p.Origin || '') && ev.card === c.id)) { if (!tz.includes('Battlefield') || t.p.Mode !== 'ChangesZone') return; } }
        else if (!inZone || !tz.includes(inZone)) {
          const selfCast = (t.p.Mode === 'SpellCast' && ev.type === 'cast' && ev.card === c.id && c.zone === 'stack' && /Card\.Self|^Self/.test(t.p.ValidCard || '')) || (t.p.Mode === 'Cycled' && ev.type === 'cycled' && ev.card === c.id && /Card\.Self|^Self/.test(t.p.ValidCard || ''));
          if (!selfCast && !(t.p.Mode === 'ChangesZone' && ev.type === 'zone' && ev.card === c.id && ev.to === 'bf' && /Self/.test(t.p.ValidCard || ''))) return;
        }
        try {
          const sv = leaving ? Object.assign(Object.create(c), { zone: 'bf', ctl: ev.ctl }) : c;
          if (trigMatches(G, t, sv, ev)) {
            if (t.p.IsPresent) { const n = countValid(G, t.p.IsPresent, { src: sv, you: sv.ctl, rem: c.rem, imp: c.imp }, t.p.PresentZone); if (!cmp(n, t.p.PresentCompare || 'GE1', G, { src: sv, you: sv.ctl })) return; }
            if (t.p.WerewolfTransformCondition || t.p.WerewolfUntransformCondition) { const pc = Object.values(G.prevCast || {}); const tot = pc.reduce((a, b) => a + b, 0);
              if (t.p.WerewolfTransformCondition && (tot !== 0 || G.turn.n <= 1)) return; if (t.p.WerewolfUntransformCondition && !pc.some(n => n >= 2)) return; }
            if (t.p.Delirium) { const ts = new Set(); P(G, sv.ctl).gy.forEach(id => card(G, id).def.types.types.forEach(x => ts.add(x))); if (ts.size < 4) return; }
            if (t.p.Mode === 'ChangesZoneAll' && G.trigQ.some(q => q.src === c.id && q.t === t)) return;   // "uma ou mais ao mesmo tempo": dispara uma vez só
            if (t.p.CheckSVar) { const tctx = { src: sv, you: sv.ctl, ab: { svars: c.def.SVar }, trig: trigInfo(G, { ev }), rem: c.rem }; const v = num(G, t.p.CheckSVar, tctx); if (!cmp(v, t.p.SVarCompare || 'GE1', G, tctx)) return; }
            if (t.p.ActivationLimit) { const u = c._trigUse && c._trigUse.turn === G.turn.n ? c._trigUse : (c._trigUse = { turn: G.turn.n }); const k = (t.p.Mode || '') + '|' + (t.p.Execute || ''); if ((u[k] || 0) >= +t.p.ActivationLimit) return; u[k] = (u[k] || 0) + 1; }   // "só dispara uma vez por turno"
            if (t.p.Mode === 'DamageDealtOnce') { const q0 = G.trigQ.find(q => q.src === c.id && q.t === t && q.ev && q.ev.type === 'damage' && q.ev.src === ev.src && !!q.ev.combat === !!ev.combat); if (q0) { q0.ev = { ...q0.ev, amount: (q0.ev.amount || 0) + (ev.amount || 0) }; return; } }
            if (t.p.Mode === 'DamageDoneOnce' && ev.combat) { const q0 = G.trigQ.find(q => q.src === c.id && q.t === t && q.ev && q.ev.combat && q.ev.tgt && q.ev.tgt.c === ev.tgt.c); if (q0) { q0.ev = { ...q0.ev, amount: (q0.ev.amount || 0) + (ev.amount || 0) }; return; } }
            G.trigQ.push({ src: c.id, ctl: leaving ? ev.ctl : c.ctl, t, i, ev });
            if (t.p.OneOff && c.def.effect) { removeFromZone(G, c); c.zone = 'gone'; }
          }
        } catch (e) { /* gatilho com dado estranho */ }
      });
      // palavras-chave que são gatilhos
      if (!leaving && c.zone === 'bf') {
        if (ev.type === 'cast' && ev.pid === c.ctl && hasKw(G, c, 'Extort')) { const n = Math.max(1, c.def.K.filter(k => k === 'Extort').length); for (let k = 0; k < n; k++) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Extort', ev }); }
        if (ev.type === 'damage' && ev.combat && ev.src === c.id && ev.tgt && ev.tgt.p && !c.renowned) { const rn = kwVal(G, c, 'Renown'); if (rn) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Renown', n: +rn || 1, ev }); }
        if (ev.type === 'zone' && ev.to === 'bf' && ev.card !== c.id && hasKw(G, c, 'Evolve') && isCreature(G, c)) { const e = card(G, ev.card); if (e && e.zone === 'bf' && e.ctl === c.ctl && isCreature(G, e)) { const a = ch(G, e), b = ch(G, c); if ((a.p || 0) > (b.p || 0) || (a.t || 0) > (b.t || 0)) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Evolve', ent: e.id, ev }); } }
        if (ev.type === 'cast' && ev.pid === c.ctl && hasKw(G, c, 'Prowess') && !hasType(G, card(G, ev.card), 'Creature')) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Prowess', ev });
        if (ev.type === 'attack' && ev.card === c.id && hasKw(G, c, 'Battle cry')) { const k0 = G.trigQ.findIndex(x => x.src === c.id && x.ev === ev); G.trigQ.splice(k0 >= 0 ? k0 : G.trigQ.length, 0, { src: c.id, ctl: c.ctl, kw: 'BattleCry', ev }); }   // fica por baixo: as fichas que entram atacando também recebem o bônus
        if (ev.type === 'attack' && ev.card === c.id) { const an = kwVal(G, c, 'Annihilator'); if (an) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Annihilator', n: +an, ev }); }
        if (ev.type === 'attack' && ev.card === c.id) { const mb = kwVal(G, c, 'Mobilize'); if (mb) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Mobilize', n: +mb || 1, ev }); }
        if (ev.type === 'target' && ev.tgt.c === c.id && opps(G, c.ctl).includes(ev.so.ctl)) { const w = kwVal(G, c, 'Ward'); if (w) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Ward', cost: w, ev }); }
        if (ev.type === 'damage' && ev.combat && ev.src === c.id && ev.tgt.p && hasKw(G, c, 'Ingest')) G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Ingest', ev });
      }
    }
  }

  /* ---------- perguntas ---------- */
  function ask(who, req) { if (req && typeof req.text === 'string') req.text = pl(req.text); return { __ask: true, who, req }; }
  MTG.ask = ask;
  function advance(G, answer) {
    let r;
    try { r = G.gen.next(answer); }
    catch (e) { G.crash = String(e && e.stack || e); log(G, 'Erro interno do motor: ' + (e && e.message)); throw e; }
    while (!r.done) {
      const y = r.value;
      if (y && y.__ask) { G.pending = { who: y.who, ...y.req, seq: ++G.askSeq }; return; }
      r = G.gen.next();
    }
    G.pending = null; G.over = true;
  }
  MTG.start = function (G) { G.gen = gameFlow(G); advance(G, undefined); return G; };
  /* cópia independente da partida no ponto atual: mesma semente e mesmas jogadas (o motor é determinístico) */
  MTG.fork = function (G) {
    const R = MTG.newGame(G.cfg); R.forked = true; MTG.start(R);
    if (G.lifeBonus) { R.lifeBonus = G.lifeBonus; for (const tid in G.lifeBonus) { const t = R.teams.find(x => x.id === tid); if (t) t.life += G.lifeBonus[tid]; } }   // vida extra dada fora do motor (bot nível Eldrazi)
    for (const [pid, a] of (G.hist || [])) MTG.act(R, pid, a);
    return R;
  };
  /* aplica uma jogada; jogadas inválidas são ignoradas (todos os clientes ignoram igual) */
  MTG.act = function (G, pid, a) {
    if (!a || G.over) return false;
    if (G.hist !== false) (G.hist || (G.hist = [])).push([pid, a]);   // histórico: MTG.fork refaz a partida (o bot simula jogadas numa cópia)

    if (a.t === 'm') { MTG.manual(G, pid, a); return true; }
    if (a.t === 'automode') { (G.manualPay = G.manualPay || {})[pid] = !!a.manual; return true; }   // botão Auto/Manual: só muda escolhas deste jogador
    if (a.t === 'concede') { const t = teamOf(G, pid); if (t && !t.lost) { t.lost = true; log(G, `${P(G, pid).name} desistiu`); checkWinner(G); if (G.over) G.pending = null; } return true; }
    if (!G.pending || G.pending.who !== pid) return false;
    if (a.seq != null && a.seq !== G.pending.seq) return false;
    G.pending = null; advance(G, a); return true;
  };

  /* ---------- fluxo do jogo ---------- */
  const STEPS = ['untap', 'upkeep', 'draw', 'main1', 'begincombat', 'attackers', 'blockers', 'damage', 'endcombat', 'main2', 'end', 'cleanup'];
  MTG.STEP_PT = { untap: 'Desvirar', upkeep: 'Manutenção', draw: 'Compra', main1: 'Fase principal 1', begincombat: 'Início do combate', attackers: 'Declarar atacantes', blockers: 'Declarar bloqueadores', damage: 'Dano de combate', firstdamage: 'Dano de primeiro ataque', endcombat: 'Fim do combate', main2: 'Fase principal 2', end: 'Etapa final', cleanup: 'Limpeza', mulligan: 'Mulligan' };
  function seatOrder(G, startTeam) {
    const ts = G.teams.filter(t => !t.lost); const i = Math.max(0, ts.findIndex(t => t.id === startTeam));
    return [...ts.slice(i), ...ts.slice(0, i)].flatMap(t => t.players);
  }
  function* gameFlow(G) {
    // quem começa
    let firstTeam;
    if (G.cfg.first != null) firstTeam = teamOf(G, G.cfg.first).id;
    else {   // D20: cada time rola um dado de 20 faces; o maior começa (empate: os empatados rolam de novo)
      const rounds = []; let cand = G.teams.map(t => t.id); let win = null; let guard = 0;
      while (!win && guard++ < 12) { const r = cand.map(t => ({ t, v: 1 + Math.floor(rnd(G) * 20) })); rounds.push(r); const mx = Math.max(...r.map(x => x.v)); const top = r.filter(x => x.v === mx); if (top.length === 1) win = top[0].t; else cand = top.map(x => x.t); }
      firstTeam = win || cand[0]; G.d20 = { rounds, winner: firstTeam };
      const tn = id => G.teams.find(t => t.id === id).players.map(pid => P(G, pid).name).join(' e ');
      rounds.forEach((r, i) => log(G, `🎲 D20${rounds.length > 1 ? ` (rodada ${i + 1})` : ''}: ${r.map(x => `${tn(x.t)} tirou ${x.v}`).join(', ')}`));
    }
    G.turn.first = firstTeam; G.turn.step = 'mulligan';
    log(G, `${G.teams.find(t => t.id === firstTeam).players.map(id => P(G, id).name).join(' e ')} começa${G.mode === '2hg' ? 'm' : ''}`);
    yield* mulligans(G);
    let team = firstTeam;
    while (!G.over) {
      yield* takeTurn(G, team);
      if (G.over) break;
      if (G.extraTurns && G.extraTurns.length) { const xt = G.extraTurns.shift(); if (G.teams.some(t => t.id === xt && !t.lost)) { log(G, `${G.teams.find(t => t.id === xt).players.map(id => P(G, id).name).join(' e ')} joga um turno extra`); team = xt; continue; } }
      const ts = G.teams.filter(t => !t.lost); const i = ts.findIndex(t => t.id === team);
      team = ts[(i + 1) % ts.length].id;
    }
  }
  /* mão inicial "quase perfeita" (bot da ranqueada): embaralha algumas vezes e fica com a ordem cujas 7 primeiras cartas formam a melhor mão.
     Usa o mesmo sorteio da partida, então a reprodução das jogadas continua igual. */
  function landColors(def) { const out = new Set(); (def.A || []).forEach(a => { if (a.api !== 'Mana') return; String(a.p.Produced || '').split(/\s+/).forEach(t => { if (t === 'Any' || t === 'Combo') return; if (/^[WUBRGC]$/.test(t)) out.add(t); }); if (/Any/.test(a.p.Produced || '') || /Combo Any/.test(a.p.Produced || '')) 'WUBRG'.split('').forEach(x => out.add(x)); }); return out; }
  function handScore(G, ids) {
    const cs = ids.map(id => card(G, id)).filter(Boolean); const isLand = c => (c.def.types.types || []).includes('Land');
    const lands = cs.filter(isLand), spells = cs.filter(c => !isLand(c)); const L = lands.length;
    let sc = [-40, -14, 2, 8, 6, -2, -12, -24][Math.min(7, L)];
    const cols = new Set(); lands.forEach(l => landColors(l.def).forEach(x => cols.add(x)));
    const okCol = sym => sym.split('/').some(x => /P|\d|X|S/.test(x) || cols.has(x) || (x === 'C' && L > 0));
    let early = 0, big = 0;
    spells.forEach(c => { const cost = c.def.cost || { g: 0, s: [] }; const mv = (cost.g || 0) + (cost.s || []).length; const colOk = (cost.s || []).every(okCol);
      if (colOk && mv <= L + 1) { sc += 3; if (mv <= 2) early++; } else if (!colOk) sc -= 2; else sc += 1;
      if (mv >= 5) big++; if ((c.def.A || []).some(a => a.api === 'Mana')) sc += 1; });
    sc += Math.min(early, 2) * 2; sc -= Math.max(0, big - 1) * 2;
    return sc;
  }
  function bestOpening(G, pid, tries) {
    const p = P(G, pid); if (p.lib.length < 8) return;
    let best = p.lib.slice(), bs = handScore(G, best.slice(0, 7));
    for (let k = 1; k < tries; k++) { const o = p.lib.slice(); shuffle(G, o); const v = handScore(G, o.slice(0, 7)); if (v > bs) { bs = v; best = o; } }
    p.lib = best;
  }
  MTG.handScore = handScore;
  function* mulligans(G) {
    const order = seatOrder(G, G.turn.first); const free = G.mode === '2hg' || G.teams.length > 2 || G.players.length > 2;
    for (const pid of order) {
      const p = P(G, pid); if (p.goodHand) bestOpening(G, pid, p.goodHand); draw(G, pid, 7); p.mull = 0;
      for (;;) {
        const a = yield ask(pid, { kind: 'mulligan', n: p.mull, free });
        if (a && a.t === 'mull' && p.mull < 7) {
          p.hand.slice().forEach(id => moveCard(G, card(G, id), 'lib')); shuffle(G, p.lib); p.mull++; draw(G, pid, 7);
          log(G, `${p.name} fez mulligan`, pid); continue;
        }
        break;
      }
      const toBottom = Math.min(p.hand.length, Math.max(0, p.mull - (free ? 1 : 0)));   // nunca pede mais cartas do que há na mão
      if (toBottom > 0) {
        const a = yield* askCards(pid, { text: `Escolha ${toBottom} ${toBottom > 1 ? 'cartas' : 'carta'} para o fundo do grimório`, from: p.hand.slice(), min: toBottom, max: toBottom, hiddenFromOthers: true });
        a.forEach(id => moveCard(G, card(G, id), 'lib', { pos: 'bottom' }));
      }
      log(G, `${p.name} ficou com ${p.hand.length} cartas`, pid);
    }
    for (const pid of order) {
      const p = P(G, pid);
      for (const id of p.hand.slice()) {
        const c = card(G, id); if (!c || c.zone !== 'hand') continue;
        const k = c.def.K.find(x => /^MayEffectFromOpeningHand:/.test(x)); if (!k) continue;
        const [, sv, cond] = k.split(':');
        if (cond === '!PlayFirst' && teamOf(G, pid).id === G.turn.first) continue;
        const ab = svarLine(c.def, sv); if (!ab) continue; ab.svars = c.def.SVar;
        const a = yield ask(pid, { kind: 'yesno', text: `${nm(c)} está na sua mão inicial: começar a partida com ela em jogo?`, card: c.id });
        if (!a || !a.v) continue;
        const so = { id: 's' + (++G.nid), kind: 'ability', src: c.id, ctl: pid, ab, targets: [] };
        yield* MTG.runChain(G, mkCtx(G, so), ab);
        log(G, `${p.name} começa com ${nm(c)} em jogo`, pid);
      }
    }
    G.trigQ = [];
    G.events = [];
  }
  function* takeTurn(G, team) {
    const prevTeam = G.turn.n > 0 ? G.turn.team : null;
    G.prevCast = { ...((G.flags && G.flags.castCount) || {}) };   // mágicas conjuradas no turno anterior (lobisomens)
    G.turn.n++; G.turn.team = team; (G.turnsOf || (G.turnsOf = {}))[team] = (G.turnsOf[team] || 0) + 1; G.turn.step = 'untap'; G.flags = { revolt: {}, castCount: {}, attacked: false };
    const act = G.teams.find(t => t.id === team).players.filter(id => !teamOf(G, id).lost);
    act.forEach(id => { P(G, id).landsPlayed = 0; P(G, id).pwUsed = {}; });
    log(G, `— Turno ${G.turn.n}: ${act.map(id => P(G, id).name).join(' e ')} —`);
    // Emrakul, o Fim Prometido: quem a conjurou controla este turno do oponente; depois o oponente joga um turno extra
    G.ctlNow = null;
    if (G.ctlNext && G.ctlNext.length) { const i = G.ctlNext.findIndex(x => act.includes(x.p)); if (i >= 0) { const c = G.ctlNext.splice(i, 1)[0]; if (!teamOf(G, c.by).lost) { G.ctlNow = c; (G.extraTurns = G.extraTurns || []).unshift(team); log(G, `${P(G, c.by).name} controla ${P(G, c.p).name} durante este turno`); } } }
    G.extraCombat = 0;
    const steps = STEPS.slice();
    for (let si = 0; si < steps.length; si++) {
      const step = steps[si];
      if (G.over) return;
      // fase de combate adicional (Medo de Ficar de Fora): entra antes da segunda fase principal
      if (step === 'main2' && G.extraCombat > 0) { G.extraCombat--; steps.splice(si, 0, 'begincombat', 'attackers', 'blockers', 'damage', 'endcombat'); si--; log(G, '— Fase de combate adicional —'); continue; }
      G.turn.step = step;
      if (step === 'untap') {
        // dia/noite (726.3a): o jogador ativo do turno anterior não conjurou mágicas → noite; conjurou duas ou mais → dia
        if (G.dayNight && prevTeam != null) { const tm = G.teams.find(t => t.id === prevTeam); const n = tm ? tm.players.reduce((a, id) => a + ((G.prevCast || {})[id] || 0), 0) : 0;
          if (G.dayNight === 'day' && n === 0) setDayNight(G, 'night'); else if (G.dayNight === 'night' && n >= 2) setDayNight(G, 'day'); }
        G.fx = G.fx.filter(e => !(e.until && act.some(pid => e.until === 'next:' + pid)));
        cmdEffects(G).forEach(e => { if (e.until && act.some(pid => e.until === 'next:' + pid)) { removeFromZone(G, e); e.zone = 'gone'; } });   // "até o seu próximo turno" (Arlinn)
        const keepTap = new Set();
        for (const c of G.bf.map(id => card(G, id)).filter(c => act.includes(c.ctl) && c.tap && !c.ctr.STUN && !c.skipUntap && !c.noUntap && (c.def.K || []).some(k => /^You may choose not to untap CARDNAME during your untap step/.test(k)))) {
          const live = G.fx.filter(e => e.until === 'untap' && e.host === c.id && (e.ids || []).some(id => { const x = card(G, id); return x && x.zone === 'bf'; }));
          const a = yield ask(c.ctl, { kind: 'yesno', text: `Desvirar ${nm(c)}?${live.length ? ` (se desvirar, ${live.flatMap(e => e.ids).map(id => nm(card(G, id))).join(', ')} deixa de ser criatura)` : ''}`, card: c.id, untapChoice: true });
          if (a && a.v === false) { keepTap.add(c.id); log(G, `${P(G, c.ctl).name} escolheu não desvirar ${nm(c)}`, c.ctl); }
        }
        G.bf.map(id => card(G, id)).filter(c => act.includes(c.ctl)).forEach(c => { if (keepTap.has(c.id)) { c.sick = false; return; } if (c.tap && c.ctr.STUN) { c.ctr.STUN--; } else if (c.skipUntap) { c.skipUntap = false; } else if (!c.noUntap) c.tap = false; c.sick = false; });
        G.bf.map(id => card(G, id)).filter(c => !act.includes(c.ctl) && c.def.S.some(st => st.p.Mode === 'UntapOtherPlayer')).forEach(c => { c.tap = false; });
        G.ver++; continue;
      }
      if (step === 'main1') G.bf.map(id => card(G, id)).filter(c => act.includes(c.ctl) && c.def.K.some(k => /^Chapter:/.test(k))).forEach(c => { c.ctr.LORE = (c.ctr.LORE || 0) + 1; G.trigQ.push({ src: c.id, ctl: c.ctl, kw: 'Chapter', n: c.ctr.LORE, ev: { type: 'lore', card: c.id } }); });
      if (step === 'end') G.bf.map(id => card(G, id)).forEach(c => {
        if (c.warped && c.warpTurn === G.turn.n) { c.warped = false; moveCard(G, c, 'exile'); c.warpExiled = true; c.warpTurn = G.turn.n; log(G, `${nm(c)} volta para o exílio (warp) — poderá ser conjurada de novo depois`); }
        else if (c.unearthed) moveCard(G, c, 'exile');
        else if (c.blitzed && c.blitzTurn === G.turn.n) { log(G, `${nm(c)} é sacrificada (investida)`); moveCard(G, c, 'gy', { cause: 'sac' }); }
        else if (c.sacEnd) { log(G, `${nm(c)} é sacrificada no fim do turno`); moveCard(G, c, 'gy', { cause: 'sac' }); }
        else if (c.exileEnd) { log(G, `${nm(c)} é exilada no fim do turno`); moveCard(G, c, 'exile'); }
      });
      if (step === 'upkeep') G.players.forEach(p => p.ex.forEach(id => { const c = card(G, id); if (c && c.rebound && act.includes(c.rebound.pid) && G.turn.n > c.rebound.turn) G.trigQ.push({ src: c.id, ctl: c.rebound.pid, kw: 'Rebound', ev: { type: 'phase', step: 'upkeep' } }); }));
      if (step === 'draw') { const skip = G.turn.n === 1; if (!skip) act.forEach(id => { G._drawStep = true; G._drawStepUsed = false; draw(G, id, 1); G._drawStep = false; }); }
      if (step === 'begincombat') { G.combat = { att: {}, blk: {}, order: {} }; }
      if (step === 'attackers') {
        const declared = yield* declareAttackers(G, act);
        if (!declared) { G.combat = null; G.turn.step = 'endcombat'; emit(G, { type: 'phase', step: 'endcombat' }); yield* priority(G); clearPools(G); continue; }
      }
      if (step === 'blockers') { if (!G.combat) continue; yield* declareBlockers(G, act); }
      if (step === 'damage') { if (!G.combat) continue; yield* combatDamage(G); }
      if (step === 'endcombat') { if (!G.combat) continue; }
      if (step === 'cleanup') { yield* cleanup(G, act); clearPools(G, true); continue; }
      emit(G, { type: 'phase', step });
      if (G.delayed && G.delayed.length) {   // gatilhos atrasados (Bijuteria de Mishra: compra na manutenção do próximo turno)
        // "Player.controlsCard.IsTriggerRemembered": na vez de quem controla a carta lembrada (Gideon, Forjado em Batalha +2)
        const ctlsRem = d => (d.rem || []).some(id => { const c = card(G, id); return c && c.zone === 'bf' && act.includes(c.ctl); });
        G.delayed = G.delayed.filter(d => !/controlsCard\.IsTriggerRemembered/.test(d.validPlayer || '') || (d.rem || []).some(id => { const c = card(G, id); return c && c.zone === 'bf'; }));   // a lembrada saiu do campo: não há mais o que aplicar
        const due = G.delayed.filter(d => d.step === step && G.turn.n >= d.minTurn && (!d.validPlayer || /^Player$/.test(d.validPlayer) || (/controlsCard\.IsTriggerRemembered/.test(d.validPlayer) ? ctlsRem(d) : (/You/.test(d.validPlayer) && act.includes(d.ctl)))));
        G.delayed = G.delayed.filter(d => !due.includes(d));
        due.forEach(d => { const src = card(G, d.src); const ab = src && d.svars && d.svars[d.exec] ? F.parseLine(d.svars[d.exec]) : null; if (!ab) return; ab.svars = d.svars; G.trigQ.push({ src: d.src, ctl: d.ctl, kw: 'Delayed', ab, text: d.text, rem: d.rem, ev: { type: 'phase', step } }); });
      }
      yield* priority(G);
      if (step === 'endcombat') G.combat = null;
      clearPools(G);
    }
    G.fx = G.fx.filter(e => e.until !== 'eot' && e.until !== 'eotNext');
  }
  function clearPools(G, all) { G.players.forEach(p => { G.pool[p.id] = all ? [] : (G.pool[p.id] || []).filter(m => m.keep === G.turn.n); }); }   // mana persistente (Naturalista de Kessig) fica até o fim do turno
  function* cleanup(G, act) {
    for (const id of act) {
      const p = P(G, id); const mh = maxHand(G, id); const extra = mh === Infinity ? 0 : p.hand.length - mh;
      if (extra > 0) { const a = yield* askCards(id, { text: `Descarte ${extra} carta(s) (limite de ${mh} na mão)`, from: p.hand.slice(), min: extra, max: extra, hiddenFromOthers: true }); a.forEach(cid => { moveCard(G, card(G, cid), 'gy', { cause: 'discard' }); }); }
    }
    G.bf.forEach(id => { const c = card(G, id); c.dmg = 0; c.dt = false; c.regen = 0; });
    G.fx.filter(e => e.until === 'eot' && e.ctlBack).forEach(e => { const c = card(G, e.ctlBack.id); if (c && c.zone === 'bf' && c.ctl === e.ctlBack.to) { c.ctl = e.ctlBack.from; c.sick = true; log(G, `${nm(c)} volta para o controle de ${P(G, c.ctl).name}`); } });
    G.fx.filter(e => e.until === 'eot' && e.revert).forEach(e => { const c = card(G, e.revert); if (c && c._origDef) { c.def = c._origDef; c._origDef = null; } });
    G.fx = G.fx.filter(e => e.until !== 'eot');
    cmdEffects(G).forEach(e => { if (e.until === 'eot') { removeFromZone(G, e); e.zone = 'gone'; } });
    G.ver++;
  }
  function priorityOrder(G) { return seatOrder(G, G.turn.team).filter(id => !teamOf(G, id).lost); }
  function* priority(G) {
    let order = priorityOrder(G), idx = 0, passes = 0;
    for (;;) {
      yield* stateCheck(G); if (G.over) return;
      order = priorityOrder(G); if (idx >= order.length) idx = 0;
      const pid = order[idx];
      const a = yield ask(pid, { kind: 'priority' });
      if (G.over) return;
      if (!a || a.t === 'pass') {
        passes++;
        if (passes >= order.length) {
          if (!G.stack.length) return;
          yield* resolveTop(G); passes = 0; idx = 0; continue;
        }
        idx = (idx + 1) % order.length; continue;
      }
      const ok = yield* doAction(G, pid, a);
      if (ok) passes = 0;
    }
  }
  /* ações de estado + gatilhos para a pilha, até estabilizar */
  function* runRep(G, q) {
    if (q.kind === 'return') { const c = card(G, q.id); if (c && c.zone === 'exile') { yield* enterBF(G, c, { ctl: c.own }); log(G, `${nm(c)} volta ao campo de batalha`); } return; }
    const src = card(G, q.src); if (!src) return; q.ab.svars = src.def.SVar;
    const so = { id: 's' + (++G.nid), kind: 'ability', src: src.id, ctl: q.ctl, ab: q.ab, targets: [] };
    const ctx = mkCtx(G, so);
    const ok = yield* chooseTargetsChain(G, ctx, q.ab, so, true); if (!ok) return;
    G._inRep = true; try { yield* MTG.runChain(G, ctx, q.ab); } finally { G._inRep = false; }
  }
  function* stateCheck(G) {
    for (let guard = 0; guard < 200; guard++) {
      if (G.repQ.length) { yield* runRep(G, G.repQ.shift()); continue; }
      const changed = yield* sba(G); if (G.over) return;
      if (G.trigQ.length) { yield* putTriggers(G); continue; }
      if (!changed) return;
    }
  }
  function checkWinner(G) {
    if (G.over) return;
    G.teams.forEach(t => { const was = t.lost; if (!t.lost && (t.life <= 0 || t.poison >= (G.mode === '2hg' ? 15 : 10) || t.players.some(id => P(G, id).drewEmpty || P(G, id).lostGame))) { t.lost = true; log(G, `${t.players.map(id => P(G, id).name).join(' e ')} perde${t.players.length > 1 ? 'm' : ''} o jogo`); if (!was) t.players.forEach(pid => emit(G, { type: 'losegame', pid })); } });
    const left = G.teams.filter(t => !t.lost);
    if (left.length <= 1) { G.over = true; G.winner = left[0] ? left[0].id : null; if (left[0]) log(G, `Vitória de ${left[0].players.map(id => P(G, id).name).join(' e ')}!`); }
  }
  function* sba(G) {
    let changed = false;
    if (G.fx.some(e => e.until === 'untap')) G.fx = G.fx.filter(e => { if (e.until !== 'untap') return true; const h = card(G, e.host); return !!(h && h.zone === 'bf' && h.tap); });   // desvirou ou saiu: acabou de vez
    checkWinner(G); if (G.over) return true;
    for (const p of G.players) if (!p.blessing && G.bf.some(id => { const c = card(G, id); return c.ctl === p.id && (c.def.K || []).includes('Ascend'); }) && G.bf.filter(id => card(G, id).ctl === p.id).length >= 10) { p.blessing = true; log(G, `${p.name} recebeu a bênção da cidade (10 permanentes)`); G.ver++; }
    if (!G.dayNight && G.bf.some(id => isDB(card(G, id)) || isNB(card(G, id)))) { setDayNight(G, G.bf.some(id => isDB(card(G, id))) ? 'day' : 'night'); changed = true; }
    for (let loop = 0; loop < 30; loop++) {
      let any = false;
      for (const id of G.bf.slice()) {
        const c = card(G, id); if (!c || c.zone !== 'bf') continue;
        if (c.ctr.P1P1 && c.ctr.M1M1) { const k = Math.min(c.ctr.P1P1, c.ctr.M1M1); c.ctr.P1P1 -= k; c.ctr.M1M1 -= k; any = true; }
        if (isCreature(G, c)) {
          const o = ch(G, c);
          if (o.t <= 0) { yield* askOptRepl(G, c, 'gy'); log(G, `${nm(c)} vai para o cemitério (resistência 0)`); moveCard(G, c, 'gy'); any = true; continue; }
          if ((c.dmg >= o.t || (c.dt && c.dmg > 0)) && !hasKw(G, c, 'Indestructible') && !regenerate(G, c)) { yield* askOptRepl(G, c, 'gy'); log(G, `${nm(c)} morreu`); moveCard(G, c, 'gy', { cause: 'destroy' }); any = true; continue; }
        }
        if (hasType(G, c, 'Planeswalker') && (c.ctr.LOYALTY || 0) <= 0) { log(G, `${nm(c)} ficou sem lealdade`); moveCard(G, c, 'gy'); any = true; continue; }
        if (hasType(G, c, 'Battle') && c.def.defense != null && (c.ctr.DEFENSE || 0) <= 0) { moveCard(G, c, 'gy'); any = true; continue; }
        if (c.bestowed && (!c.att || !card(G, c.att) || card(G, c.att).zone !== 'bf' || !isCreature(G, card(G, c.att)))) { c.bestowed = false; c.att = null; G.ver++; log(G, `${nm(c)} deixa de estar concedida e vira criatura`); any = true; continue; }
        if (hasType(G, c, 'Aura') && (!c.att || !card(G, c.att) || card(G, c.att).zone !== 'bf')) { moveCard(G, c, 'gy'); any = true; continue; }
        if (c.att && !c.bestowed && isCreature(G, c) && !hasType(G, c, 'Aura')) { c.att = null; any = true; G.ver++; }   // criatura não fica presa a nada (Elbrus vira Withengar)
        if (hasType(G, c, 'Equipment') && c.att && (!card(G, c.att) || card(G, c.att).zone !== 'bf' || !isCreature(G, card(G, c.att)))) { c.att = null; any = true; }
        const chap = c.def.K.find(k => /^Chapter:/.test(k));
        if (chap && (c.ctr.LORE || 0) >= +chap.split(':')[1] && !G.stack.some(x => x.src === c.id && x.kw === 'Chapter') && !G.trigQ.some(x => x.src === c.id && x.kw === 'Chapter')) { log(G, `${nm(c)} terminou e foi sacrificada`); moveCard(G, c, 'gy', { cause: 'sac' }); any = true; continue; }
      }
      // regra das lendas
      const byCtl = {};
      G.bf.forEach(id => { const c = card(G, id); if (hasType(G, c, 'Legendary')) { const k = c.ctl + '|' + c.n; (byCtl[k] || (byCtl[k] = [])).push(id); } });
      for (const k in byCtl) if (byCtl[k].length > 1) {
        const pid = card(G, byCtl[k][0]).ctl;
        const keep = yield* askCards(pid, { text: `Regra das lendas: escolha qual ${nm(card(G, byCtl[k][0]))} fica`, from: byCtl[k], min: 1, max: 1 });
        byCtl[k].filter(id => id !== keep[0]).forEach(id => moveCard(G, card(G, id), 'gy'));
        any = true;
      }
      // fichas fora do campo deixam de existir
      G.players.forEach(p => ['hand', 'gy', 'ex', 'lib'].forEach(z => { const before = p[z].length; p[z] = p[z].filter(id => !card(G, id).tok); if (p[z].length !== before) any = true; }));
      checkWinner(G); if (G.over) return true;
      if (!any) break; changed = true;
    }
    return changed;
  }
  function* putTriggers(G) {
    const q = G.trigQ; G.trigQ = [];
    const order = priorityOrder(G);
    q.sort((a, b) => order.indexOf(a.ctl) - order.indexOf(b.ctl));
    for (const tr of q) {
      const src = card(G, tr.src); if (!src) continue;
      if (tr.kw) { yield* putKeywordTrigger(G, tr, src); continue; }
      const ab = tr.t._sv ? (tr.t._sv[tr.t.p.Execute] ? F.parseLine(tr.t._sv[tr.t.p.Execute]) : null) : svarLine(src.def, tr.t.p.Execute);
      if (!ab) { noteUnsupported(G, src, 'Gatilho sem efeito definido'); continue; }
      ab.svars = tr.t._sv || src.def.SVar;
      const so = { id: 's' + (++G.nid), kind: 'trigger', src: src.id, ctl: tr.ctl, ab, trig: trigInfo(G, tr), targets: [], text: tr.t.p.TriggerDescription || '', optional: tr.t.p.OptionalDecider };
      const ctx = mkCtx(G, so);
      const ok = ab.api === 'Charm' ? yield* chooseTrigModes(G, ctx, ab, so, src) : yield* chooseTargetsChain(G, ctx, ab, so, true);
      if (!ok) { log(G, `Gatilho de ${nm(src)} sem alvo válido`); continue; }
      G.stack.push(so); log(G, `Gatilho: ${nm(src)}`, tr.ctl); so.play = play(G, { k: 'trig', who: tr.ctl, src: src.id, tg: so.targets.slice(), text: so.text });
      for (const t of so.targets) if (t.c) emit(G, { type: 'target', so, tgt: t });
    }
  }
  function trigInfo(G, tr) { const ev = tr.ev; return { card: ev.card || ev.src || null, lki: ev.lki || null, player: ev.pid || (ev.tgt && ev.tgt.p) || (ev.type === 'phase' ? (G.players.find(x => isActive(G, x.id)) || {}).id || null : null), amount: ev.amount || 0, ev, so: ev.so || null, target: ev.tgt || null }; }
  function* putKeywordTrigger(G, tr, src) {
    const so = { id: 's' + (++G.nid), kind: 'trigger', src: src.id, ctl: tr.ctl, kw: tr.kw, n: tr.n, cost: tr.cost, ent: tr.ent, trig: trigInfo(G, tr), targets: [], text: '' };
    if (tr.kw === 'Echo') so.text = `Eco ${String(tr.cost || '').trim().split(/\s+/).map(t => '{' + t + '}').join('')}: pague ou sacrifique ${nm(src)}`;
    if (tr.kw === 'Chapter') {
      const chap = src.def.K.find(k => /^Chapter:/.test(k)); const names = chap ? chap.split(':')[2].split(',') : [];
      const ab = svarLine(src.def, names[tr.n - 1]); if (!ab) return; ab.svars = src.def.SVar; so.ab = ab;
      so.text = `Capítulo ${tr.n}: ${ab.p.SpellDescription || ab.api}`;
      const ok = yield* chooseTargetsChain(G, mkCtx(G, so), ab, so, true); if (!ok) return;
    }
    if (tr.kw === 'LivingWeapon') so.text = 'Arma viva: cria uma ficha Germe 0/0 e equipa nela';
    if (tr.kw === 'Champion') so.text = `Campeão: exile outro(a) ${tr.cost} seu ou sacrifique esta carta`;
    if (tr.kw === 'Annihilator') so.text = `Aniquilador ${tr.n}: o jogador defensor sacrifica ${tr.n} permanente(s)`;
    if (tr.kw === 'Mobilize') so.text = `Mobilizar ${tr.n}: cria ${tr.n} Guerreiro(s) 1/1 vermelho(s) virado(s) e atacando, sacrificados na próxima etapa final`;
    if (tr.kw === 'Delayed') { so.ab = tr.ab; so.text = tr.text || (tr.ab && tr.ab.p.SpellDescription) || 'efeito atrasado'; so.rem = tr.rem; const ok = yield* chooseTargetsChain(G, mkCtx(G, so), tr.ab, so, true); if (!ok) return; }
    if (tr.kw === 'Prowess') so.text = 'Destreza: +1/+1 até o fim do turno';
    if (tr.kw === 'Extort') so.text = 'Extorquir: pode pagar {W/B} para drenar 1 de cada oponente';
    if (tr.kw === 'BattleCry') so.text = 'Grito de guerra: as outras criaturas atacantes recebem +1/+0';
    if (tr.kw === 'Ward') so.text = `Resguardo ${tr.cost}: anula a menos que pague`;
    if (tr.kw === 'Ingest') so.text = 'Ingerir: o jogador exila a carta do topo do grimório';
    G.stack.push(so); log(G, `Gatilho: ${nm(src)} (${so.text})`, tr.ctl); so.play = play(G, { k: 'trig', who: tr.ctl, src: src.id, tg: (so.targets || []).slice(), text: so.text });
  }

  /* ---------- perguntas utilitárias ---------- */
  function* askCards(pid, req) {
    if (req.from.length < (req.min || 0)) req = { ...req, min: req.from.length, max: Math.min(req.max, req.from.length) };   // não trava pedindo mais do que existe
    for (;;) {
      if (req.from.length <= req.min && req.min === req.max && req.min === req.from.length && !req.always) return req.from.slice();
      const a = yield ask(pid, { kind: 'cards', ...req });
      const ids = (a && a.ids) || [];
      if (ids.length >= req.min && ids.length <= req.max && ids.every(id => req.from.includes(id)) && new Set(ids).size === ids.length) return ids;
    }
  }
  MTG.askCards = askCards;
  /* ordem das cartas: devolve os ids na ordem escolhida (o primeiro fica no topo) */
  function* askOrder(pid, ids, text, partial) {
    if (!ids || (ids.length < 2 && !partial) || !ids.length) return (ids || []).slice();
    const a = yield ask(pid, { kind: 'order', from: ids.slice(), text: text || 'Escolha a ordem: a 1ª fica no topo', hiddenFromOthers: true, partial: !!partial });
    const got = (a && a.ids) || [];
    const okSet = new Set(got).size === got.length && got.every(id => ids.includes(id));
    if (partial) return okSet ? got : ids.slice();   // vidência: as escolhidas ficam no topo nessa ordem; o resto vai para o fundo
    return got.length === ids.length && okSet ? got : ids.slice();
  }
  function putOnTop(G, pid, ids) { const lib = P(G, pid).lib; ids.forEach(id => { const i = lib.indexOf(id); if (i >= 0) lib.splice(i, 1); }); lib.unshift(...ids); G.ver = (G.ver || 0) + 1; }
  MTG.askOrder = askOrder; MTG.putOnTop = putOnTop;

  /* ---------- ações do jogador com prioridade ---------- */
  function canSorcery(G, pid) { return isActive(G, pid) && (G.turn.step === 'main1' || G.turn.step === 'main2') && !G.stack.length; }
  const splitSecond = G => G.stack.some(so => so.kind === 'spell' && card(G, so.card || so.src) && hasKw(G, card(G, so.card || so.src), 'Split second'));
  MTG.splitSecond = splitSecond;
  function* doAction(G, pid, a) {
    try {
      if (splitSecond(G) && (a.t === 'cast' || (a.t === 'act' && !['faceup', 'foretell'].includes(String(a.i)) && !((abilityList(G, card(G, a.id)).find(e => String(e.i) === String(a.i)) || { a: {} }).a.api === 'Mana')))) throw cancel('Segundo dividido: enquanto essa mágica está na pilha, ninguém conjura mágicas nem ativa habilidades (só de mana)');
      if (a.t === 'land') return yield* playLand(G, pid, a.id);
      if (a.t === 'cast') return yield* castSpell(G, pid, a.id, a);
      if (a.t === 'act') return yield* activate(G, pid, a.id, a.i, a);
      if (a.t === 'mana') return tapForMana(G, pid, a.id, a.i, a.color, false, a.tapId || null);
    } catch (e) { if (e && e.cancel) { log(G, e.msg || 'Jogada cancelada', pid); return false; } throw e; }
    return false;
  }
  const cancel = msg => { const e = new Error(msg || 'cancelado'); e.cancel = true; e.msg = msg; return e; };
  function* playLand(G, pid, id) {
    const c = card(G, id), p = P(G, pid);
    const back = c && !hasType(G, c, 'Land') ? MTG.landBack(c) : null;
    const fromElse = c && c.zone !== 'hand' && c.own === pid && hasType(G, c, 'Land') && landFromElsewhere(G, pid, c);   // terreno do exílio/topo do grimório com "você pode jogar" (Iluminar o Palco)
    if (!c || (c.zone !== 'hand' && !fromElse) || c.own !== pid || (!hasType(G, c, 'Land') && !back)) throw cancel('Não é um terreno na sua mão');
    if (!canSorcery(G, pid)) throw cancel('Só dá para jogar terreno na sua fase principal, com a pilha vazia');
    if (p.landsPlayed >= landLimit(G, pid)) throw cancel(p.landsPlayed > 1 ? 'Você já jogou todos os terrenos permitidos neste turno' : 'Você já jogou um terreno neste turno');
    p.landsPlayed++;
    yield* enterBF(G, c, { ctl: pid, transformed: !!back });
    log(G, `${p.name} jogou ${nm(c)}${fromElse ? (fromElse === 'lib' ? ' do topo do grimório' : fromElse === 'gy' ? ' do cemitério' : ' do exílio') : ''}`, pid); play(G, { k: 'land', who: pid, src: c.id, tg: [] }); return true;
  }

  /* custos, reduções e pagamento */
  function spellAbility(G, c, alt) {
    const sp = c.def.A.find(a => a.kind === 'SP');
    if (sp) { sp.svars = c.def.SVar; return sp; }
    return { kind: 'SP', api: 'PermanentCreature', p: {}, svars: c.def.SVar, implicit: true };
  }
  function costMods(G, pid, c, cost, isSpell, ab) {
    const out = { g: cost.g, x: cost.x, s: cost.s.slice() };
    let reduce = 0, raise = 0;
    if (isSpell) {
      const aff = c.def.K.find(k => /^Affinity:/.test(k)); if (aff) reduce += countValid(G, aff.split(':')[1].replace(/s$/, '') + '.YouCtrl', { src: c, you: pid });
      const sources = G.bf.map(id => card(G, id)).concat(cmdEffects(G), [c]);
      for (const s of sources) {
        if (!s) continue;
        s.def.S.forEach(st => {
          const p = st.p; if (p.Mode !== 'ReduceCost' && p.Mode !== 'RaiseCost') return;
          if (s.id === c.id && p.EffectZone !== 'All' && s.zone !== 'bf') return;
          if (s.id !== c.id && s.zone !== 'bf' && !s.def.effect) return;
          if (p.Type && p.Type !== 'Spell') return;
          if (p.Activator === 'You' && s.ctl !== pid && s.id !== c.id) return;
          if (p.Activator === 'Opponent' && !opps(G, s.ctl).includes(pid)) return;
          if (p.ValidCard && !matchCard(G, c, p.ValidCard, { src: s, you: s.id === c.id ? pid : s.ctl, spell: true })) return;
          // "a primeira mágica de criatura que você conjura a cada turno"
          if (p.OnlyFirstSpell) { const done = ((G.flags.castIds || {})[pid] || []).filter(id => id !== c.id && G.cards[id] && (!p.ValidCard || matchCard(G, card(G, id), p.ValidCard, { src: s, you: s.ctl, spell: true }))).length; if (done > 0) return; }
          // custo que depende do alvo (Disputa Mística, Não Deste Mundo): no "dá para conjurar?" conta o melhor caso
          const tg0 = G._costTargets;
          if (p.ValidTarget) { if (tg0) { const okT = tg0.some(t => { const sc = t.s ? G.stack.find(x => x.id === t.s) : null; const tc = t.c ? card(G, t.c) : sc ? card(G, sc.card || sc.src) : null; return tc && matchCard(G, tc, String(p.ValidTarget).replace(/^Spell\b/, "Card"), { src: s, you: s.ctl }); }); if (!okT) return; } }
          if (p.Relative && !tg0) { const mx = /\.(\d+)\.0$/.exec(String(s.def.SVar[p.Amount] || '')); if (mx) { reduce += +mx[1]; return; } }
          const n = num(G, p.Amount || 1, { src: s, you: s.id === c.id || (p.Relative && p.Activator === 'Player') ? pid : s.ctl, ab: { svars: s.def.SVar }, targets: tg0 || [] });
          if (p.Mode === 'ReduceCost') reduce += n; else raise += n;
        });
      }
    }
    out.g = Math.max(0, out.g + raise - reduce);
    if (isSpell) for (const s of staticSources(G)) for (const st of s.def.S) {
      const p = st.p; if (p.Mode !== 'SetCost' || !p.RaiseTo) continue;
      if (p.IsPresent && !matchCard(G, s, p.IsPresent, { src: s, you: s.ctl })) continue;
      if (p.ValidCard && !matchCard(G, c, p.ValidCard, { src: s, you: s.ctl, spell: true })) continue;
      const want = num(G, p.Amount || 3, { src: s, you: s.ctl }); const mv = out.g + out.s.reduce((a, x) => a + (/^2\//.test(x) ? 2 : 1), 0);
      if (mv < want) out.g += want - mv;
    }
    return out;
  }
  function addMana(c1, c2) { return { g: c1.g + c2.g, x: c1.x + c2.x, s: c1.s.concat(c2.s) }; }
  /* fontes de mana: habilidades Mana com custo só {T} */
  /* habilidades: as impressas + as ganhas por efeitos (animar, estáticas AddAbility) */
  const BL_AB = {};
  function grantedAbilities(G, c) {
    const out = [];
    if (c.zone !== 'bf') return out;
    G.fx.forEach(e => { if (e.abs && appliesTo(G, e, c)) e.abs.forEach((a, j) => out.push({ i: `fx${e.id}_${j}`, a })); });
    // tipo básico de terreno ganho (Urborg): ganha a habilidade de mana do tipo
    { const BL = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' }; const sub = baseTypes(G, c).sub;
      const lost = landTypeSet(G, c); for (const [t, col] of Object.entries(BL)) if (sub.includes(t) && (lost || !c.def.types.sub.includes(t)) && (lost || !c.def.A.some(a => a.api === 'Mana' && String(a.p.Produced || '').split(' ').includes(col)))) out.push({ i: 'bl' + col, a: { ...(BL_AB[col] || (BL_AB[col] = F.parseLine(`AB$ Mana | Cost$ T | Produced$ ${col} | SpellDescription$ Adiciona {${col}}.`))), svars: c.def.SVar } }); }
    for (const st of c.def.S) { const p = st.p; if (p.Mode !== 'Continuous' || !p.GainsAbilitiesOf || p.AffectedDefined !== 'Self') continue;
      const top = card(G, P(G, c.ctl).lib[0]); if (!top) continue;
      const ctx = { src: c, you: c.ctl };
      if (p.TopCardOfLibraryIs && !matchCard(G, top, p.TopCardOfLibraryIs, ctx)) continue;
      if (!matchCard(G, top, String(p.GainsAbilitiesOf).replace(/\.?TopLibrary\+?/, '.').replace(/\.$/, '').replace(/\.\+/, '.'), ctx)) continue;
      (top.def.A || []).forEach((a, j) => { if (a.kind !== 'AB') return; const a2 = Object.assign(Object.create(Object.getPrototypeOf(a)), a, { svars: top.def.SVar }); out.push({ i: `ga${top.id}_${j}`, a: a2, from: top.id }); });
    }
    for (const { c: s, s: st } of staticEffects(G)) {
      if (!st.p.AddAbility) continue;
      const ctx = { src: s, you: s.ctl, rem: s.rem, imp: s.imp };
      const hit = st.p.AffectedDefined === 'Self' ? s.id === c.id : (st.p.Affected && matchCard(G, c, st.p.Affected, ctx));
      if (!hit || !condOk(G, s, st.p, s.ctl)) continue;
      st.p.AddAbility.split(' & ').forEach(k => { const l = s.def.SVar[k]; if (l) { const a = F.parseLine(l); a.svars = s.def.SVar; out.push({ i: `st${s.id}_${k}`, a }); } });
    }
    return out;
  }
  function allAbilities(G, c) { const l = []; if (landTypeSet(G, c)) return grantedAbilities(G, c); c.def.A.forEach((a, i) => { if (a.kind === 'AB') { a.svars = a.svars || c.def.SVar; l.push({ i, a }); } }); return l.concat(grantedAbilities(G, c)); }
  const manaAbilities = (G, c) => allAbilities(G, c).filter(x => x.a.api === 'Mana');
  function findAbility(G, c, i) { return abilityList(G, c).find(e => String(e.i) === String(i)) || allAbilities(G, c).find(e => String(e.i) === String(i)); }
  function cmdEffects(G) { const out = []; G.players.forEach(p => p.cmd.forEach(id => { const c = card(G, id); if (c && c.def.effect) out.push(c); })); return out; }
  function staticSources(G) { return G.bf.map(id => card(G, id)).filter(Boolean).concat(cmdEffects(G)); }
  /* "não pode ser ativada" (Pithing Needle, Karn) */
  function abilityBlocked(G, c, isMana) {
    for (const s of staticSources(G)) for (const st of s.def.S) {
      if (st.p.Mode !== 'CantBeActivated') continue;
      if (isMana && /!ManaAbility|nonManaAbility/.test(st.p.ValidSA || '')) continue;
      if (!st.p.ValidCard || matchCard(G, c, st.p.ValidCard, { src: s, you: s.ctl, rem: s.rem, imp: s.imp })) return true;
    }
    return false;
  }
  /* mana extra ao virar (Monumento Abandonado: {C} a mais; Espectro da Cripta: Pântano dá {B} a mais) */
  function tapExtra(G, pid, src, col) {
    let n = 0;
    G.bf.forEach(id => { const h = card(G, id); if (!h || h.fd || ch(G, h).noAb) return;
      h.def.Tr.forEach(t => { if (t.p.Mode !== 'TapsForMana') return;
        const act = t.p.Activator; if (!(act === 'Opponent' ? opps(G, h.ctl).includes(pid) : act === 'You' ? h.ctl === pid : true)) return;
        if (t.p.Produced && !String(t.p.Produced).split(/\s+/).includes(col)) return;
        if (t.p.ValidCard && !matchCard(G, src, t.p.ValidCard, { src: h, you: h.ctl })) return;
        const ex = svarLine(h.def, t.p.Execute); if (!ex) return;
        if (ex.api === 'Mana') { if (h.ctl !== pid || String(ex.p.Produced || 'C').split(/\s+/)[0] !== col) return; n += +(ex.p.Amount || 1); }
        else if (ex.api === 'ManaReflected' && /^Produced/.test(ex.p.ReflectProperty || '')) {   // "adicione uma mana de qualquer tipo que aquele terreno produziu" (Vorinclex, Voz da Fome)
          const to = ex.p.Defined === 'You' ? h.ctl : pid; if (to === pid) n += 1; }
        else if (ex.api === 'Pump' && /doesn't untap during your next untap step/.test(ex.p.KW || '') && src.ctl === pid) { src.skipUntap = true; log(G, `${nm(src)} não desvira no próximo turno (${nm(h)})`); }
      }); });
    return n;
  }
  /* mana efetiva de uma habilidade (condição tipo Gemstone Caverns) */
  function effMana(G, c, a, pid) {
    const ctx = { src: c, you: pid, ab: { svars: c.def.SVar } };
    const ok = x => !x.p.ConditionCheckSVar || cmp(num(G, x.p.ConditionCheckSVar, ctx), x.p.ConditionSVarCompare || 'GE1', G, ctx);
    let ab = a;
    if (!ok(a)) { const sub = a.p.SubAbility && svarLine(c.def, a.p.SubAbility); if (sub && sub.api === 'Mana' && ok(sub)) ab = sub; else return null; }
    const n = ab.p.Amount ? num(G, ab.p.Amount, ctx) : 1;   // Cofres da Cabala sem pântanos: 0
    const res = { ab, opts: manaOptions(G, c, ab), amt: Number.isFinite(n) ? Math.max(0, n) : 1 };
    if (res.amt >= 2 && manaDamped(G, c)) return { ab, opts: ['C'], amt: 1, damped: true };
    return res;
  }
  /* "se um terreno for virado para gerar duas ou mais manas, ele gera {C}" (Esfera de Amortecimento) */
  function manaDamped(G, c) {
    for (const s of staticSources(G)) for (const r of (s.def.R || [])) { const p = r.p;
      if (p.Event !== 'ProduceMana' || !/^GE2$/.test(p.ManaAmount || '')) continue; const rep = svarLine(s.def, p.ReplaceWith); if (!rep || rep.api !== 'ReplaceMana') continue;
      if (matchCard(G, c, p.ValidCard || 'Land', { src: s, you: s.ctl })) return true; }
    return false;
  }
  MTG.manaDamped = manaDamped;
  function pickTapper(G, cands) {
    const score = x => (manaAbilities(G, x).length ? 2 : 0) + (x.sick ? 0 : 1);
    return cands.slice().sort((a, b) => score(a) - score(b))[0] || null;
  }
  function manaSources(G, pid, spellCtx, allowSac) {
    const out = [];
    G.bf.forEach(id => {
      const c = card(G, id); if (c.ctl !== pid) return;
      if (spellCtx && spellCtx.exclude && spellCtx.exclude.has(id)) return;
      if (spellCtx && spellCtx.only && !spellCtx.only.has(id)) return;   // modo manual: só as fontes que o jogador escolheu
      if (ch(G, c).noAb || abilityBlocked(G, c, true)) return;
      manaAbilities(G, c).forEach(({ i, a }) => {
        const cost = F.parseCost(a.p.Cost); if (cost.mana || cost.unknown.length || a.p.Planeswalker) return;
        let tapX = null, sac = false, life = 0;
        for (const part of cost.parts) { if (part.k === 'tapXType') tapX = part.v; else if (part.k === 'Sac' && /CARDNAME/.test(part.v)) sac = true; else if (part.k === 'PayLife') life += +part.n || 1; else return; }
        if (life && teamOf(G, pid).life <= life) return;   // Ruínas de Ramunap: {T}, pague 1 de vida: {R} (sem se matar)
        if (!cost.tap && !sac) return;
        if (sac && !allowSac) return;   // fichas como Cria Eldrazi e Tesouro: só como último recurso
        if (cost.tap && c.tap) return;
        if (cost.tap && isCreature(G, c) && c.sick && !hasKw(G, c, 'Haste')) return;
        const em = effMana(G, c, a, pid); if (!em) return;
        let amt = em.amt; if (cost.tap && em.opts.length === 1) amt += tapExtra(G, pid, c, em.opts[0]); if (amt <= 0) return;
        out.push({ id, i, opts: em.opts, amt, r: em.ab.p.RestrictValid || null, nc: !!em.ab.p.AddsNoCounter, ct: c.chosen && c.chosen.type, tapX, sac, life });
      });
    });
    // Improvisar: artefatos desvirados pagam {1} cada
    if (spellCtx && spellCtx.spell && spellCtx.card && spellCtx.card.def.K.includes('Improvise'))
      G.bf.forEach(id => { const c = card(G, id); if (c.ctl === pid && !c.tap && hasType(G, c, 'Artifact')) out.push({ id, i: 'improv', opts: ['I'], amt: 1, r: null, improv: true }); });
    return out;
  }
  /* fontes que pedem mana para gerar mana (Cofres da Cabala: {2},{T}: {B} por pântano) */
  function converters(G, pid, spellCtx) {
    const out = [];
    G.bf.forEach(id => {
      const c = card(G, id); if (c.ctl !== pid || (spellCtx && spellCtx.exclude && spellCtx.exclude.has(id))) return;
      if (ch(G, c).noAb || abilityBlocked(G, c, true)) return;
      manaAbilities(G, c).forEach(({ i, a }) => {
        const cost = F.parseCost(a.p.Cost); if (!cost.mana || cost.mana.x || cost.unknown.length || cost.parts.length || a.p.Planeswalker || !cost.tap) return;
        if (c.tap || (isCreature(G, c) && c.sick && !hasKw(G, c, 'Haste'))) return;
        const em = effMana(G, c, a, pid); if (!em) return;
        let amt = em.amt; if (em.opts.length === 1) amt += tapExtra(G, pid, c, em.opts[0]);
        if (amt < F.manaValue(cost.mana)) return;   // só se não perder mana
        out.push({ id, i, cost: cost.mana, opts: em.opts, amt, r: em.ab.p.RestrictValid || null, nc: !!em.ab.p.AddsNoCounter, ct: c.chosen && c.chosen.type });
      });
    });
    return out.sort((a, b) => (b.amt - F.manaValue(b.cost)) - (a.amt - F.manaValue(a.cost)));
  }
  function manaOptions(G, c, a) {
    const pr = String(a.p.Produced || 'C');
    if (/^Combo /.test(pr)) { const r = pr.slice(6); if (/Any|ColorIdentity/.test(r)) return ['W', 'U', 'B', 'R', 'G']; return r.split(/\s+/).filter(x => 'WUBRGC'.includes(x)); }
    if (pr === 'Any' || pr === 'Chosen') return ['W', 'U', 'B', 'R', 'G'];
    const first = pr.split(/\s+/)[0];
    return 'WUBRGC'.includes(first) && first ? [first] : ['C'];
  }
  /* pagamento: devolve plano {pool:[índices], srcs:[{id,i,color,tapId}], life} ou null */
  function planPayment(G, pid, cost, spellCtx) {
    const need = []; let generic = cost.g;
    cost.s.forEach(s => {
      if (/\/P$/.test(s)) need.push({ any: [s[0]], phy: true });
      else if (/^2\//.test(s)) need.push({ any: [s[2]], two: true });
      else if (s.includes('/')) need.push({ any: s.split('/') });
      else if (s === 'S') need.push({ any: ['W', 'U', 'B', 'R', 'G', 'C'] });
      else need.push({ any: [s] });
    });
    const allowed = u => {
      if (u.c === 'I') return !!(spellCtx && spellCtx.spell && spellCtx.card && spellCtx.card.def.K.includes('Improvise'));
      if (u.r === 'CantCastNonArtifactSpells') return !(spellCtx && spellCtx.spell) || hasType(G, spellCtx.card, 'Artifact');   // Pedra de Energia
      return !u.r || (spellCtx && matchCard(G, spellCtx.card, u.r, { you: pid, spell: !!spellCtx.spell, activated: !!spellCtx.activated, src: spellCtx.src, chosenType: u.ct }));
    };
    const skip = spellCtx && spellCtx.poolSkip;
    const pool = (G.pool[pid] || []).map((m, i) => ({ c: m.c, r: m.r, ct: m.ct, nc: m.nc, pool: i, flex: 0 })).filter(u => !(skip && skip.has(u.pool)));
    const units0 = pool.concat(((spellCtx && spellCtx.extra) || []).map(u => ({ ...u, pool: null, flex: 0 }))).filter(allowed);
    function satisfy(units) {
      const used = new Array(units.length).fill(false); let lifePay = 0; let gen = generic;
      const order = need.map((n, i) => i).sort((a, b) => need[a].any.length - need[b].any.length);
      for (const i of order) {
        const n = need[i]; let k = -1;
        for (let j = 0; j < units.length; j++) if (!used[j] && n.any.includes(units[j].c)) { if (k < 0 || units[j].flex < units[k].flex) k = j; }
        if (k >= 0) { used[k] = true; continue; }
        if (n.phy) { lifePay += 2; continue; }
        if (n.two) { gen += 2; continue; }
        return null;
      }
      const free = units.map((u, j) => used[j] ? -1 : j).filter(j => j >= 0);
      if (free.length < gen) return null;
      const pick = free.sort((a, b) => (units[a].r ? 0 : 1) - (units[b].r ? 0 : 1) || units[a].flex - units[b].flex).slice(0, gen);
      pick.forEach(j => used[j] = true);
      return { used, lifePay };
    }
    const r0 = satisfy(units0); if (r0) return { pool: units0.filter((u, j) => r0.used[j]).map(u => u.pool).filter(x => x != null), srcs: [], life: r0.lifePay };
    let usable = [];
    let best = null; let tries = 0;
    const taken = new Set();
    function dfs(k, chosen, units) {
      if (best || ++tries > 20000) return;
      const r = satisfy(units);
      if (r) { best = { chosen: chosen.slice(), r, units }; return; }
      if (k >= usable.length) return;
      const s = usable[k];
      if (taken.has(s.id)) { dfs(k + 1, chosen, units); return; }
      let tapId = null;
      if (s.tapX) {
        const cands = G.bf.map(id => card(G, id)).filter(x => x.ctl === pid && !x.tap && x.id !== s.id && !taken.has(x.id) && !(spellCtx && spellCtx.exclude && spellCtx.exclude.has(x.id)) && matchCard(G, x, s.tapX, { src: card(G, s.id), you: pid }));
        const pref = spellCtx && spellCtx.tapPref && spellCtx.tapPref[s.id];
        const t = (pref && cands.find(x => x.id === pref)) || pickTapper(G, cands); if (!t) { dfs(k + 1, chosen, units); return; } tapId = t.id;
      }
      for (const col of s.opts) {
        const add = []; for (let q = 0; q < s.amt; q++) add.push({ c: col, r: s.r, ct: s.ct, nc: s.nc, src: s.id, flex: s.improv ? 0.5 : s.opts.length });
        taken.add(s.id); if (tapId) taken.add(tapId);
        chosen.push({ id: s.id, i: s.i, color: col, tapId, improv: !!s.improv, sac: !!s.sac, add }); dfs(k + 1, chosen, units.concat(add)); chosen.pop();
        taken.delete(s.id); if (tapId) taken.delete(tapId);
        if (best) return;
      }
      dfs(k + 1, chosen, units);
    }
    // primeiro sem sacrificar nada; se não der, usa fichas que se sacrificam por mana (Cria Eldrazi, Tesouro…)
    for (const withSac of [false, true]) {
      usable = manaSources(G, pid, spellCtx, withSac).filter(s => s.improv ? allowed({ c: 'I' }) : (!s.r || allowed({ r: s.r, ct: s.ct })));
      if (withSac && !usable.some(s => s.sac)) break;
      // mana que deixa a mágica impossível de anular (Caverna das Almas) vem primeiro quando a mágica pode usá-la
      const ncFirst = x => spellCtx && spellCtx.spell && x.nc ? 0 : 1;
      usable.sort((a, b) => ncFirst(a) - ncFirst(b) || (a.sac ? 1 : 0) - (b.sac ? 1 : 0) || (a.life || 0) - (b.life || 0) || (a.improv ? 1 : 0) - (b.improv ? 1 : 0) || a.opts.length - b.opts.length || b.amt - a.amt);
      tries = 0; taken.clear(); dfs(0, [], units0); if (best) break;
    }
    if (!best) {   // ainda falta: tenta antes ativar um conversor (Cofres da Cabala), pagando o custo dele com outras fontes
      const depth = (spellCtx && spellCtx.convDepth) || 0; if (depth >= 2) return null;
      for (const cv of converters(G, pid, spellCtx)) {
        const cc = card(G, cv.id); const ex = new Set([...((spellCtx && spellCtx.exclude) || []), cv.id]);
        const p1 = planPayment(G, pid, { g: cv.cost.g, x: 0, s: cv.cost.s.slice() }, { card: cc, activated: true, src: cc, exclude: ex, poolSkip: skip, convDepth: depth + 1 }); if (!p1) continue;
        const ex2 = new Set([...ex, ...p1.srcs.map(x => x.id), ...p1.srcs.map(x => x.tapId).filter(Boolean)]);
        const skip2 = new Set([...(skip || []), ...p1.pool]);
        for (const col of cv.opts) {
          const add = []; for (let q = 0; q < cv.amt; q++) add.push({ c: col, r: cv.r, ct: cv.ct, nc: cv.nc });
          const p2 = planPayment(G, pid, cost, { ...(spellCtx || {}), exclude: ex2, poolSkip: skip2, extra: [...((spellCtx && spellCtx.extra) || []), ...add], convDepth: depth + 1 });
          if (p2) return { pool: p2.pool, srcs: [{ id: cv.id, i: cv.i, color: col, pre: p1 }, ...p2.srcs], life: p2.life };
        }
      }
      return null;
    }
    // tira as fontes que sobraram no caminho da busca (ex.: virar 3 terrenos quando só precisava de {U})
    for (let j = best.chosen.length - 1; j >= 0; j--) {
      if (spellCtx && spellCtx.spell && best.chosen[j].add && best.chosen[j].add.some(u => u.nc)) continue;   // não abre mão do "não pode ser anulada"
      const trial = best.chosen.filter((x, q) => q !== j); const units = units0.concat(...trial.map(x => x.add));
      const r = satisfy(units); if (r) best = { chosen: trial, r, units };
    }
    best.chosen.forEach(x => delete x.add);
    return { pool: best.units.map((u, j) => best.r.used[j] && u.pool != null ? u.pool : null).filter(x => x != null), srcs: best.chosen, life: best.r.lifePay };
  }
  /* pagar sacrificando fichas (Cria, Rebento, Tesouro…) sempre pede confirmação */
  const manaTxt = m => `${m.g ? '{' + m.g + '}' : ''}${(m.s || []).map(x => '{' + (typeof x === 'string' ? x : (x.c || x.join && x.join('/') || '?')) + '}').join('')}` || '{0}';
  /* modo manual: o jogador escolhe quais permanentes pagam a mana e, quando a fonte vira outra criatura (Tambor da Folha da Primavera), qual criatura vira */
  function* manualPay(G, pid, plan, cost, ctx) {
    if (!(G.manualPay && G.manualPay[pid]) || !cost || !plan || !(plan.srcs || []).length) return;
    const ctx0 = ctx || {};
    const cands = [...new Set(manaSources(G, pid, ctx0, true).map(s => s.id))];
    if (cands.length < 2 && !plan.srcs.some(s => s.tapId)) return;
    const auto = plan.srcs.map(s => nm(card(G, s.id))).join(', ');
    for (let tries = 0; tries < 4; tries++) {
      const a = yield ask(pid, { kind: 'cards', text: `Pague ${manaTxt(cost)}${ctx0.card ? ' por ' + nm(ctx0.card) : ''}: escolha as fontes de mana. Sem escolher nada, paga no automático (${auto}).`, from: cands, min: 0, max: cands.length, manualPay: true });
      const ids = ((a && a.ids) || []).filter(id => cands.includes(id)); if (!ids.length) return;
      const tapPref = {}; const only = new Set(ids);
      for (const s of manaSources(G, pid, { ...ctx0, only }, true)) {
        if (!s.tapX || tapPref[s.id]) continue;
        const cc = G.bf.map(x => card(G, x)).filter(x => x.ctl === pid && !x.tap && x.id !== s.id && !only.has(x.id) && matchCard(G, x, s.tapX, { src: card(G, s.id), you: pid }));
        if (cc.length > 1) { const r = yield* askCards(pid, { text: `${nm(card(G, s.id))}: qual criatura você vira para gerar a mana?`, from: cc.map(x => x.id), min: 1, max: 1 }); tapPref[s.id] = r[0]; }
        else if (cc.length) tapPref[s.id] = cc[0].id;
      }
      const p2 = planPayment(G, pid, cost, { ...ctx0, only, tapPref });
      if (p2) { Object.keys(plan).forEach(k => { if (k !== 'costForRecheck') delete plan[k]; }); Object.assign(plan, p2); return; }
      yield ask(pid, { kind: 'info', text: `Essas fontes não pagam ${manaTxt(cost)}. Escolha de novo (ou confirme sem escolher para pagar no automático).` });
    }
  }
  function* confirmSacPay(G, pid, plan, cost, ctx) {
    yield* manualPay(G, pid, plan, cost, ctx);
    const sacs = (plan.srcs || []).filter(x => x.sac); if (!sacs.length) return;
    // "Sacrificar 5× Prole Eldrazi para pagar {6}?" — agrupa por nome; a tela acende as permanentes (sacIds)
    const cnt = new Map(); sacs.forEach(x => { const n = nm(card(G, x.id)); cnt.set(n, (cnt.get(n) || 0) + 1); });
    const names = [...cnt].map(([n, k]) => k > 1 ? `${k}× ${n}` : n).join(', ');
    // permanentes iguais às do plano que também pagariam (outras Crias, outros Tesouros): dá para escolher quais vão
    const usedIds = new Set((plan.srcs || []).map(x => x.id));
    const okSrc = new Set(manaSources(G, pid, ctx || {}, true).map(x => x.id));
    const alt = {}; for (const [n] of cnt) alt[n] = G.bf.map(x => card(G, x)).filter(c => c && c.ctl === pid && nm(c) === n && okSrc.has(c.id) && (!usedIds.has(c.id) || sacs.some(x => x.id === c.id))).map(c => c.id);
    const canPick = [...cnt].some(([n, k]) => (alt[n] || []).length > k);
    const a = yield ask(pid, { kind: 'yesno', text: `Sacrificar ${names} para pagar ${manaTxt(cost)}?`, card: sacs[0].id, sacIds: sacs.map(x => x.id), pick: canPick });
    if (a && a.v === 'pick' && canPick) {
      // o jogador escolhe, nome por nome, quais permanentes sacrificar; as escolhidas entram no lugar das do plano
      for (const [n, k] of cnt) {
        const from = alt[n] || []; if (from.length <= k) continue;
        const ids = yield* askCards(pid, { text: `Escolha ${k > 1 ? k + ' ' : ''}${n} para sacrificar`, from, min: k, max: k, sacPick: true });
        const mine = sacs.filter(x => nm(card(G, x.id)) === n); const chosen = (ids || []).filter(id => from.includes(id)).slice(0, k);
        if (chosen.length === k) mine.forEach((x, j) => { x.id = chosen[j]; });
      }
      return;
    }
    if (!a || !a.v) throw cancel('Pagamento cancelado');
  }
  function executePayment(G, pid, plan, spellCtx) {
    // ativa as fontes escolhidas (mana vai para a reserva), depois gasta o necessário
    for (const s of plan.srcs) {
      if (s.improv) { const a = card(G, s.id); if (a && !a.tap) { tapC(G, a); G.pool[pid].push({ c: 'I', improv: true, src: s.id }); } continue; }
      tapForMana(G, pid, s.id, s.i, s.color, true, s.tapId, s.pre);
    }
    const again = planPayment(G, pid, plan.costForRecheck, spellCtx);
    if (!again) { G.pool[pid] = G.pool[pid].filter(m => !m.improv); return false; }
    const idx = new Set(again.pool); const used = G.pool[pid].filter((m, i) => idx.has(i));
    G.pool[pid] = G.pool[pid].filter((m, i) => !idx.has(i) && !m.improv);
    if (again.life) loseLife(G, pid, again.life);
    return { colors: new Set(used.map(m => m.c).filter(c => 'WUBRG'.includes(c))).size, nc: used.some(m => m.nc), ncSrc: (used.find(m => m.nc) || {}).src };
  }
  function tapForMana(G, pid, id, i, color, silent, tapId, pre) {
    const c = card(G, id); if (!c || c.ctl !== pid || c.zone !== 'bf') return false;
    const ent = findAbility(G, c, i); const a = ent && ent.a; if (!a || a.api !== 'Mana') return false;
    if (abilityBlocked(G, c, true)) return false;
    const cost = F.parseCost(a.p.Cost);
    if (cost.tap) { if (c.tap) return false; if (isCreature(G, c) && c.sick && !hasKw(G, c, 'Haste')) return false; }
    if (cost.unknown.length || (cost.mana && cost.mana.x)) return false;
    if (a.p.Planeswalker && (!canSorcery(G, pid) || P(G, pid).pwUsed[c.id])) return false;
    let other = null;
    for (const part of cost.parts) {
      if (part.k === 'Sac' && /CARDNAME/.test(part.v)) continue;
      if (part.k === 'PayLife') { if (teamOf(G, pid).life < (+part.n || 1)) return false; continue; }
      if (part.k === 'AddCounter') continue;
      if (part.k === 'SubCounter') { if ((c.ctr[part.v] || 0) < (+part.n || 1)) return false; continue; }
      if (part.k === 'tapXType') { const cands = G.bf.map(x => card(G, x)).filter(x => x.ctl === pid && !x.tap && x.id !== c.id && matchCard(G, x, part.v, { src: c, you: pid })); other = (tapId && cands.find(x => x.id === tapId)) || pickTapper(G, cands); if (!other) return false; continue; }
      return false;
    }
    const em = effMana(G, c, a, pid); if (!em) return false;
    if (cost.mana) {   // conversor: paga o custo de mana com a reserva / outras fontes (nunca com ele mesmo)
      const pctx = { card: c, activated: true, src: c, exclude: new Set([c.id]) };
      const mc = { g: cost.mana.g, x: 0, s: cost.mana.s.slice() };
      const plan = pre || planPayment(G, pid, mc, pctx); if (!plan) return false;
      plan.costForRecheck = mc; if (!executePayment(G, pid, plan, pctx)) return false;
    }
    if (cost.tap) tapC(G, c); if (other) tapC(G, other);
    cost.parts.forEach(part => { const n = +part.n || 0; if (part.k === 'PayLife') loseLife(G, pid, n); if (part.k === 'AddCounter') c.ctr[part.v] = (c.ctr[part.v] || 0) + counterRepl(G, c, c.ctl, n, pid, part.v); if (part.k === 'SubCounter') c.ctr[part.v] -= n || 1; });
    if (a.p.Planeswalker) P(G, pid).pwUsed[c.id] = true;
    const col = em.opts.includes(color) ? color : em.opts[0];
    let amt = em.amt;
    if (cost.tap) amt += tapExtra(G, pid, c, col);
    for (let q = 0; q < amt; q++) G.pool[pid].push({ c: col, r: em.ab.p.RestrictValid || null, src: id, nc: !!em.ab.p.AddsNoCounter, ct: c.chosen && c.chosen.type });
    // dano dos terrenos de dor (subhabilidade DealDamage/LoseLife em você)
    let sub = a.p.SubAbility && em.ab === a ? svarLine(c.def, a.p.SubAbility) : null;
    for (let g = 0; sub && g < 4; g++) {
      if (sub.api === 'DealDamage' && (!sub.p.Defined || sub.p.Defined === 'You')) dealDamage(G, c, { p: pid }, num(G, sub.p.NumDmg || 1, { src: c, you: pid, ab: { svars: c.def.SVar } }));
      else if (sub.api === 'LoseLife') loseLife(G, pid, num(G, sub.p.LifeAmount || 1, { src: c, you: pid, ab: { svars: c.def.SVar } }));
      sub = sub.p.SubAbility ? svarLine(c.def, sub.p.SubAbility) : null;
    }
    if (cost.parts.some(p => p.k === 'Sac')) { moveCard(G, c, 'gy', { cause: 'sac' }); if (silent) log(G, `${nm(c)} sacrificada para gerar {${col}}`, pid); }
    G.ver++;
    if (!silent) log(G, `${nm(c)}${other ? ` (virando ${nm(other)})` : ''}: +{${col}}${amt > 1 ? '×' + amt : ''}`, pid);
    return true;
  }
  MTG.potentialMana = potentialMana; MTG.planPayment = planPayment; MTG.manaSources = manaSources; MTG.costMods = costMods; MTG.tapForMana = tapForMana;

  /* custos não-mana (sacrificar, descartar, vida, marcadores, virar) */
  function* payExtraCosts(G, pid, cost, src, ctx) {
    for (const part of cost.parts) {
      const n = part.n === 'X' ? (ctx.x || 0) : (Number.isNaN(parseInt(part.n, 10)) ? 1 : parseInt(part.n, 10));   // "0" é zero (habilidade 0 de planeswalker), não 1
      if (part.k === 'Behold') { yield* payBehold(G, pid, part.v || 'Jace', src, ctx); continue; }
      if (part.k === 'RemoveAnyCounter') { const t = part.v || 'P1P1'; let left = n; const dsc = String(part.desc || 'Permanent').split('/')[0];
        const has = x => t === 'Any' ? Object.keys(x.ctr).some(k => x.ctr[k] > 0) : (x.ctr[t] || 0) > 0;
        while (left > 0) { const from = /CARDNAME/.test(dsc) ? (src.zone === 'bf' && has(src) ? [src.id] : []) : G.bf.filter(id => card(G, id).ctl === pid && has(card(G, id)) && matchCard(G, card(G, id), dsc, { src, you: pid }));
          if (!from.length) throw cancel('Não há marcadores suficientes');
          const pick = from.length === 1 ? from : yield* askCards(pid, { text: `Remova um marcador${t === 'P1P1' ? ' +1/+1' : ''} (faltam ${left})`, from, min: 1, max: 1 });
          const x = card(G, pick[0]); const k = t === 'Any' ? Object.keys(x.ctr).find(k => x.ctr[k] > 0) : t; x.ctr[k]--; left--; }   // Guardiã de Glen Elendra: qualquer marcador dela mesma
        log(G, `${P(G, pid).name} removeu ${n} marcador(es) ${t === 'P1P1' ? '+1/+1' : t}`, pid); G.ver++; continue; }
      if (part.k === 'CollectEvidence') {
        const from = P(G, pid).gy.filter(id => id !== src.id); if (gyMV(G, pid, src) < n) throw cancel(`Coletar evidências ${n}: o valor de mana do seu cemitério não chega a ${n}`);
        const ids = yield* askCards(pid, { text: `Coletar evidências ${n}: exile cartas do seu cemitério com valor de mana total ${n} ou mais`, from, min: 1, max: from.length, cancel: true });
        const tot = ids.reduce((a, id) => a + F.manaValue(card(G, id).def.cost), 0);
        if (tot < n) throw cancel(`Coletar evidências ${n}: as cartas escolhidas somam só ${tot}`);
        ids.forEach(id => moveCard(G, card(G, id), 'exile')); log(G, `${P(G, pid).name} coletou evidências: exilou ${ids.map(id => nm(card(G, id))).join(', ')}`, pid); continue;
      }
      if (part.k === 'PayLife') { if (teamOf(G, pid).life < n) throw cancel('Vida insuficiente'); loseLife(G, pid, n); }
      else if (part.k === 'Sac') {
        if (/CARDNAME/.test(part.v)) { moveCard(G, src, 'gy', { cause: 'sac' }); ctx.sac = [src.id]; continue; }
        const from = G.bf.filter(id => card(G, id).ctl === pid && matchCard(G, card(G, id), part.v, { src, you: pid }));
        if (from.length < n) throw cancel('Não há permanentes para sacrificar');
        const ids = yield* askCards(pid, { text: `Sacrifique ${n}${part.desc || MTG.vPt(part.v) ? ': ' + (part.desc || MTG.vPt(part.v)) : ''}`, from, min: n, max: n, cancel: true });
        ctx.sac = ids; ids.forEach(id => moveCard(G, card(G, id), 'gy', { cause: 'sac' }));
      } else if (part.k === 'Discard') {
        const hand = P(G, pid).hand.filter(id => id !== src.id && (part.v === 'Card' || part.v === 'Hand' || matchCard(G, card(G, id), part.v, { ...ctx, src, you: pid })));   // ctx com os alvos: "valor de mana X" do Kozilek depende da mágica alvo
        if (part.v === 'Hand') { ctx.disc = P(G, pid).hand.slice(); ctx.disc.forEach(id => moveCard(G, card(G, id), 'gy', { cause: 'discard' })); continue; }
        if (/CARDNAME/.test(part.v)) { moveCard(G, src, 'gy', { cause: 'discard' }); ctx.disc = [src.id]; continue; }
        if (hand.length < n) throw cancel(/X/.test(part.v) ? 'Você não tem na mão uma carta com o valor de mana pedido (X) para descartar' : 'Não há cartas para descartar');
        const xv = /X/.test(part.v) ? num(G, 'X', { ...ctx, src, you: pid }) : null;
        const ids = yield* askCards(pid, { text: `Descarte ${n} ${xv != null && Number.isFinite(xv) ? `carta com valor de mana ${xv}` : MTG.vPt(part.v) && part.v !== 'Card' ? MTG.vPt(part.v) : 'carta(s)'}${src.zone === 'gy' || src.zone === 'stack' ? ` para ${nm(src)}` : ''}`, from: hand, min: n, max: n, hiddenFromOthers: true });
        ctx.disc = ids; ids.forEach(id => moveCard(G, card(G, id), 'gy', { cause: 'discard' }));
      } else if (part.k === 'AddCounter') { const t = part.v || 'P1P1'; src.ctr[t] = (src.ctr[t] || 0) + counterRepl(G, src, src.ctl, n, pid, t); }
      else if (part.k === 'SubCounter') { const t = part.v || 'P1P1'; if ((src.ctr[t] || 0) < n) throw cancel('Marcadores insuficientes'); src.ctr[t] -= n; }
      else if (part.k === 'ExileFromHand') {
        if (/CARDNAME/.test(part.v)) { if (src.zone === 'hand') moveCard(G, src, 'exile'); continue; }
        const from = P(G, pid).hand.filter(id => id !== src.id && matchCard(G, card(G, id), part.v, { src, you: pid }));
        if (from.length < n) throw cancel('Não há carta para exilar da mão');
        const ids = yield* askCards(pid, { text: `Exile ${n} carta(s) da mão${part.desc || MTG.vPt(part.v) ? ': ' + (part.desc || MTG.vPt(part.v)) : ''}`, from, min: n, max: n, hiddenFromOthers: true });
        ids.forEach(id => moveCard(G, card(G, id), 'exile'));
      }
      else if (part.k === 'Exile' || part.k === 'ExileFromGrave') {
        if (/CARDNAME/.test(part.v)) { moveCard(G, src, 'exile'); continue; }
        const zone = part.k === 'ExileFromGrave' ? P(G, pid).gy : G.bf.filter(id => card(G, id).ctl === pid);
        const from = zone.filter(id => matchCard(G, card(G, id), part.v, { src, you: pid }));
        if (from.length < n) throw cancel('Não há cartas para exilar');
        const ids = yield* askCards(pid, { text: `Exile ${n}${MTG.vPt(part.v) ? ': ' + MTG.vPt(part.v) : ''}`, from, min: n, max: n });
        ids.forEach(id => moveCard(G, card(G, id), 'exile'));
      } else if (part.k === 'Reveal') {
        const from = P(G, pid).hand.filter(id => id !== src.id && matchCard(G, card(G, id), part.v, { src, you: pid }));
        if (from.length < n) throw cancel('Não há carta para revelar');
        const ids = yield* askCards(pid, { text: `Revele ${n}${MTG.vPt(part.v) ? ': ' + MTG.vPt(part.v) : ''}`, from, min: n, max: n, hiddenFromOthers: true });
        ctx.revealed = ids; MTG.know(G, pid, ids); log(G, `${P(G, pid).name} revelou ${ids.map(id => nm(card(G, id))).join(', ')}`, pid);
      } else if (part.k === 'tapXType') {
        const from = G.bf.filter(id => card(G, id).ctl === pid && !card(G, id).tap && matchCard(G, card(G, id), part.v, { src, you: pid }));
        if (from.length < n) throw cancel('Não há permanentes desvirados suficientes');
        const ids = yield* askCards(pid, { text: `Vire ${n}${MTG.vPt(part.v) ? ': ' + MTG.vPt(part.v) : ''}`, from, min: n, max: n });
        ids.forEach(id => tapC(G, card(G, id))); ctx.tapped = ids;
      } else if (part.k === 'PutCardToLibFromBattlefield') {   // "coloque no fundo do grimório" (Navegador da Correnteza Temporal)
        if (/CARDNAME/.test(part.desc || part.v)) { if (src.zone !== 'bf') throw cancel('A carta não está mais no campo'); moveCard(G, src, 'lib', { pos: part.v === '0' ? 'top' : 'bottom' }); continue; }
        throw cancel('Custo não suportado');
      } else if (part.k === 'Return') {
        if (/CARDNAME/.test(part.v)) { moveCard(G, src, 'hand'); continue; }
        const from = G.bf.filter(id => card(G, id).ctl === pid && matchCard(G, card(G, id), part.v, { src, you: pid }));
        if (from.length < n) throw cancel('Nada para devolver');
        const ids = yield* askCards(pid, { text: `Devolva ${n}${part.desc || MTG.vPt(part.v) ? ': ' + (part.desc || MTG.vPt(part.v)) : ''}`, from, min: n, max: n }); ids.forEach(id => { if (G.combat && G.combat.att[id]) ctx.retTarget = G.combat.att[id]; moveCard(G, card(G, id), 'hand'); });
      } else {
        const a = yield ask(pid, { kind: 'yesno', text: `Custo que o simulador não paga sozinho: ${part.k} ${part.n}/${part.v}. Pague manualmente e confirme.`, card: src.id });
        if (!a || !a.v) throw cancel('Custo não pago');
      }
    }
  }
  /* custo cujo filtro depende do alvo (Kozilek: descarte carta de valor de mana X, X = valor da mágica alvo): testa cada alvo possível */
  function tgtDepCtxs(G, src, filt, pid, ab) {
    const base = { src, you: pid };
    const vars = String(filt).match(/(?:cmc|power|toughness)(?:LT|LE|EQ|NE|GE|GT)([A-Za-z]\w*)/g); if (!vars) return [base];
    const sv = (src.def && src.def.SVar) || {};
    const dep = vars.some(v => /^Targeted/.test(String(sv[v.replace(/^(?:cmc|power|toughness)(?:LT|LE|EQ|NE|GE|GT)/, '')] || '')));
    if (!dep) return [base];
    const out = G.stack.filter(so => so.kind === 'spell').map(so => ({ ...base, targets: [{ s: so.id }] }));
    if (!(ab && ab.p && ab.p.TargetType === 'Spell')) G.bf.forEach(id => out.push({ ...base, targets: [{ c: id }] }));   // "mágica alvo": só o que está na pilha
    return out;
  }
  /* contemplar um Jace: um Jace seu no campo ou um card Jace revelado da mão */
  function beholdCands(G, pid, type, src) { return [...G.bf.filter(id => card(G, id).ctl === pid && hasType(G, card(G, id), type)), ...P(G, pid).hand.filter(id => id !== (src && src.id) && hasType(G, card(G, id), type))]; }
  const gyMV = (G, pid, src) => P(G, pid).gy.filter(id => id !== (src && src.id)).reduce((a, id) => a + F.manaValue(card(G, id).def.cost), 0);
  MTG.beholdCands = beholdCands;
  function* payBehold(G, pid, type, src, ctx) {
    const from = beholdCands(G, pid, type, src); if (!from.length) throw cancel(`Você não tem um ${type} para contemplar`);
    const ids = from.length === 1 ? from : yield* askCards(pid, { text: `Contemple um ${type}: escolha um ${type} seu ou revele um da mão`, from, min: 1, max: 1, cancel: true });
    const b = card(G, ids[0]); if (ctx) ctx.beheld = b.id;
    log(G, b.zone === 'hand' ? `${P(G, pid).name} revelou ${nm(b)} da mão (contemplar)` : `${P(G, pid).name} contemplou ${nm(b)}`, pid);
  }
  function canPayExtra(G, pid, cost, src, ab) {
    for (const part of cost.parts) {
      const n = parseInt(part.n, 10) || 1;
      if (part.k === 'Behold' && beholdCands(G, pid, part.v || 'Jace', src).length < n) return false;
      if (part.k === 'CollectEvidence' && gyMV(G, pid, src) < n) return false;
      if (part.k === 'PayLife' && teamOf(G, pid).life < n) return false;
      if (part.k === 'Sac' && !/CARDNAME/.test(part.v) && G.bf.filter(id => card(G, id).ctl === pid && matchCard(G, card(G, id), part.v, { src, you: pid })).length < n) return false;
      if (part.k === 'Sac' && /CARDNAME/.test(part.v) && src.zone !== 'bf') return false;
      if (part.k === 'PutCardToLibFromBattlefield' && (!/CARDNAME/.test(part.desc || part.v) || src.zone !== 'bf')) return false;
      if (part.k === 'SubCounter' && (src.ctr[part.v] || 0) < n) return false;
      if (part.k === 'RemoveAnyCounter' && part.n !== 'X') { const t = part.v || 'P1P1'; const dsc = String(part.desc || 'Permanent').split('/')[0]; const cnt = x => t === 'Any' ? Object.values(x.ctr).reduce((a, b) => a + (b > 0 ? b : 0), 0) : (x.ctr[t] || 0);
        const tot = /CARDNAME/.test(dsc) ? (src.zone === 'bf' ? cnt(src) : 0) : G.bf.map(id => card(G, id)).filter(x => x.ctl === pid && matchCard(G, x, dsc, { src, you: pid })).reduce((a, x) => a + cnt(x), 0); if (tot < n) return false; }
      if (part.k === 'ExileFromGrave' && !/CARDNAME/.test(part.v) && P(G, pid).gy.filter(id => matchCard(G, card(G, id), part.v, { src, you: pid })).length < n) return false;
      if (part.k === 'ExileFromHand' && !/CARDNAME/.test(part.v) && P(G, pid).hand.filter(id => id !== src.id && matchCard(G, card(G, id), part.v, { src, you: pid })).length < n) return false;
      if (part.k === 'Return' && !/CARDNAME/.test(part.v) && G.bf.filter(id => card(G, id).ctl === pid && matchCard(G, card(G, id), part.v, { src, you: pid })).length < n) return false;
      if (part.k === 'Reveal' && P(G, pid).hand.filter(id => id !== src.id && matchCard(G, card(G, id), part.v, { src, you: pid })).length < n) return false;
      if (part.k === 'Discard' && part.v !== 'Hand' && !/CARDNAME/.test(part.v) && !tgtDepCtxs(G, src, part.v, pid, ab).some(cx => P(G, pid).hand.filter(id => id !== src.id && (part.v === 'Card' || matchCard(G, card(G, id), part.v, cx))).length >= n)) return false;
    }
    return true;
  }

  /* ---------- alvos ---------- */
  function targetCandidates(G, ctx, ab) {
    const p = ab.p; const out = [];
    const expr = p.ValidTgts; if (!expr) return out;
    if (p.TargetType === 'Spell' || p.TargetType === 'Activated,Triggered' || /Spell|Activated|Triggered/.test(p.TargetType || '')) {
      const types = String(p.TargetType || 'Spell').split(',');
      G.stack.forEach(so => {
        if (so === ctx.self) return;
        if (so.kind === 'spell' && types.includes('Spell') && matchCard(G, card(G, so.card), expr, { ...ctx, spell: true })) out.push({ s: so.id });
        if (so.kind !== 'spell' && (types.includes('Activated') || types.includes('Triggered'))) out.push({ s: so.id });
      });
      return out;
    }
    const zone = tgtZoneOf(ab);
    const anyTerm = String(expr).split(',').some(a => /^Any$/.test(a.trim()));
    if (isPlayerExpr(expr)) {
      G.players.filter(x => !teamOf(G, x.id).lost).forEach(x => { if (anyTerm || matchPlayer(G, x.id, expr, ctx)) out.push({ p: x.id }); });
    }
    const ids = zone === 'Battlefield' ? G.bf : G.players.flatMap(pl => pl[{ Graveyard: 'gy', Exile: 'ex', Hand: 'hand' }[zone] || 'gy']);
    ids.forEach(id => {
      const c = card(G, id);
      const ok = anyTerm ? (zone === 'Battlefield' && (isCreature(G, c) || hasType(G, c, 'Planeswalker') || hasType(G, c, 'Battle'))) : matchCard(G, c, expr, ctx);
      if (!ok) return;
      if (zone === 'Battlefield') {
        if (c.ctl !== ctx.you && (hasKw(G, c, 'Hexproof') || hasKw(G, c, 'Shroud'))) return;
        if (c.ctl === ctx.you && hasKw(G, c, 'Shroud')) return;
        if (ctx.srcCard && protectedFrom(G, c, ctx.srcCard)) return;
      }
      out.push({ c: id });
    });
    return out;
  }
  function tgtZoneOf(ab) { const p = (ab && ab.p) || {}; if (p.TgtZone) return p.TgtZone; if (ab && ab.api === 'ChangeZone' && p.Origin && !p.ChangeType && ['Graveyard', 'Exile'].includes(p.Origin)) return p.Origin; return 'Battlefield'; }
  MTG.tgtZoneOf = tgtZoneOf;
  /* a mágica faria algo neste alvo? (Empurrão Fatal sem revolta não destrói criatura de valor 3+): usa a dica AITgts do Forge
     e a condição "se o alvo for…" (ConditionDefined$ Targeted). Serve para o bot não gastar mágica à toa. */
  function aiUseful(G, you, src, ab, tc) {
    if (!ab || !ab.p || !tc) return true; const p = ab.p;
    const cx = { G, src, you, ab: { ...ab, svars: ab.svars || (src && src.def && src.def.SVar) || {} }, targets: [{ c: tc.id }], x: 0 };
    try {
      if (p.AITgts && !matchCard(G, tc, p.AITgts, cx)) return false;
      if (p.ConditionDefined === 'Targeted' && p.ConditionPresent) { const has = matchCard(G, tc, p.ConditionPresent, cx) ? 1 : 0; if (!cmp(has, p.ConditionCompare || 'GE1', G, cx)) return false; }
      // "se o poder dele for menor ou igual ao da carta revelada" (Presença do Titã): revela a de maior poder que tiver na mão
      if (p.ConditionCheckSVar && /Targeted/.test(cx.ab.svars[p.ConditionCheckSVar] || '')) {
        const rv = F.parseCost(p.Cost || '').parts.find(x => x.k === 'Reveal');
        if (rv) { const from = P(G, you).hand.filter(id => id !== (src && src.id) && matchCard(G, card(G, id), rv.v, { src, you })).sort((a, b) => (ch(G, card(G, b)).p || 0) - (ch(G, card(G, a)).p || 0)); if (!from.length) return false; cx.revealed = [from[0]]; }
        if (!cmp(num(G, p.ConditionCheckSVar, cx), p.ConditionSVarCompare || 'GE1', G, cx)) return false;
      }
    } catch (e) { return true; }
    return true;
  }
  MTG.aiUseful = aiUseful;
  function* chooseTargets(G, ctx, ab, so, optional) {
    const p = ab.p; if (!p.ValidTgts) return true;
    const cands = targetCandidates(G, ctx, ab);
    const min = p.TargetMin != null ? num(G, p.TargetMin, ctx) : 1, max = Math.max(min, p.TargetMax != null ? num(G, p.TargetMax, ctx) : Math.max(1, min));   // nunca pede menos que o mínimo (conta desconhecida não trava)
    if (cands.length < min) return false;
    if (!cands.length && min === 0) { (so.tmap || (so.tmap = {}))[ab.raw || '?'] = []; return true; }
    // escolha óbvia (ex.: "oponente alvo" no X1): escolhe sozinho
    if (min >= 1 && cands.length === min && cands.every(t => t.p)) { (so.tmap || (so.tmap = {}))[ab.raw || '?'] = cands.slice(); so.targets.push(...cands); return true; }
    const useless = (p.AITgts || p.ConditionDefined === 'Targeted' || p.ConditionCheckSVar) ? cands.filter(t => t.c && !aiUseful(G, ctx.you, ctx.src, ab, card(G, t.c))).map(t => t.c) : undefined;
    const a = yield ask(ctx.you, { kind: 'targets', text: (p.TgtPrompt && !/^(Select|Choose|Target)\b/i.test(p.TgtPrompt) ? p.TgtPrompt : `${ctx.src ? nm(ctx.src) + ' — ' : ''}${min === 0 ? (max > 1 ? 'escolha até ' + max + ' alvos (ou nenhum)' : 'escolha até 1 alvo (ou nenhum)') : max > 1 ? 'escolha até ' + max + ' alvos' : 'escolha o alvo'}${tgtDesc(G, ab, ctx)}`), cands, min, max, src: ctx.src && ctx.src.id, useless, cancel: !optional, api: ab.api || null, neg: /^-/.test(String(p.NumAtt || p.NumDef || '')), amt: ab.api === 'DealDamage' ? (() => { try { return num(G, p.NumDmg || 1, ctx); } catch (e) { return null; } })() : null, kws: p.KW || p.KWs || null });
    if (a && a.t === 'cancel') throw cancel('Jogada cancelada');
    const picked = ((a && a.tg) || []).filter(t => cands.some(c => sameT(c, t)));
    if (picked.length < min || picked.length > max) return yield* chooseTargets(G, ctx, ab, so, optional);
    if (p.TargetUnique || p.TargetsWithDifferentControllers) { /* simplificado */ }
    picked.forEach(t => { if (t.c && G.cards[t.c]) t.z = card(G, t.c).zone; });   // zona em que o alvo estava (cemitério, exílio…)
    (so.tmap || (so.tmap = {}))[ab.raw || '?'] = picked; so.targets.push(...picked);
    return true;
  }
  const sameT = (a, b) => (a.p && a.p === b.p) || (a.c && a.c === b.c) || (a.s && a.s === b.s);
  function* chooseTargetsChain(G, ctx, ab, so, optional) {
    let cur = ab; const seen = new Set();
    while (cur && !seen.has(cur.raw)) {
      seen.add(cur.raw); cur.svars = ab.svars;
      if (cur.api !== 'Charm') { const ok = yield* chooseTargets(G, ctx, cur, so, optional); if (!ok && !(cur.p.TargetMin === '0')) return false; }
      cur = cur.p.SubAbility ? linked(ab, cur.p.SubAbility) : null;
    }
    return true;
  }
  /* modo dá para escolher? (os alvos obrigatórios da cadeia existem) */
  function modeOk(G, ctx, l) { let cur = l; const seen = new Set(); while (cur && !seen.has(cur.raw)) { seen.add(cur.raw); cur.svars = l.svars; const p = cur.p;
      if (p.ValidTgts) { const min = p.TargetMin != null ? num(G, p.TargetMin, ctx) : 1; if (min > 0 && !p.UpTo && targetCandidates(G, ctx, cur).length < min) return false; }
      cur = p.SubAbility ? linked(l, p.SubAbility) : null; }
    return true; }
  /* "escolha um" num gatilho (Glissa, a Matadora do Sol etc.): escolhe os modos e os alvos ao pôr na pilha */
  function* chooseTrigModes(G, ctx, ab, so, src) {
    const choices = String(ab.p.Choices || '').split(',').map(x => x.trim()).filter(Boolean);
    const avail = choices.map(k => ({ k, l: linked(ab, k) })).filter(x => x.l && modeOk(G, ctx, x.l));
    if (!avail.length) return false;
    const n = Math.min(num(G, ab.p.CharmNum || 1, ctx), avail.length); const minN = ab.p.MinCharmNum != null ? Math.min(n, num(G, ab.p.MinCharmNum, ctx)) : n;
    let picked = avail.slice(0, n).map(x => x.k);
    if (avail.length > n || minN < n) {
      const a = yield ask(so.ctl, { kind: 'modes', text: `${nm(src)}: escolha ${n > 1 ? n + ' opções' : 'uma opção'}`, options: avail.map(x => ({ k: x.k, d: (MTG.abPt ? MTG.abPt(src, x.l) : '') || x.l.p.SpellDescription || x.k })), min: minN, max: n, card: src.id });
      const v = ((a && a.v) || []).filter(k => avail.some(x => x.k === k)); if (v.length >= minN && v.length <= n) picked = v;
    }
    so.modes = picked;
    for (const k of so.modes) { const l = linked(ab, k); if (l) { const ok = yield* chooseTargetsChain(G, ctx, l, so, true); if (!ok) return false; } }
    log(G, `${nm(src)}: ${so.modes.map(k => (linked(ab, k).p.SpellDescription || k)).join(' / ')}`, so.ctl);
    return true;
  }
  function linked(ab, name) { const s = ab.svars && ab.svars[name]; if (!s) return null; const l = F.parseLine(s); l.svars = ab.svars; return l; }
  function describeAb(G, ab, ctx) { return ab.p.SpellDescription || ab.p.StackDescription || ab.api || ''; }
  /* descrição curta do que o alvo vai sofrer, em português quando a carta tem o texto traduzido (sem frases em inglês no aviso) */
  function tgtDesc(G, ab, ctx) {
    const en = String(ab.p.SpellDescription || ab.p.StackDescription || '').replace(/CARDNAME/g, ctx.src ? nm(ctx.src) : '');
    const d = ctx.src && ctx.src.def; if (!en) return '';
    const pt = d && d.ptOracle ? MTG.ptOf(d, en) : en; if (pt === en && d && d.ptOracle) return '';
    return ': ' + String(pt).replace(/CARDNAME/g, ctx.src ? nm(ctx.src) : '');
  }
  MTG.linked = linked;
  // texto de uma habilidade/modo em português (o trecho correspondente do texto oficial em pt); '' quando não acha
  MTG.abPt = function (card, l) {
    const en = String((l && l.p && (l.p.SpellDescription || l.p.StackDescription)) || '').replace(/CARDNAME/g, card ? nm(card) : ''); const d = card && card.def;
    if (!en || !d || !d.ptOracle || !MTG.ptOf) return '';
    let pt = ''; try { pt = MTG.ptOf(d, en); } catch (e) { pt = ''; }
    return pt && pt !== en ? String(pt).replace(/CARDNAME/g, nm(card)).replace(/^\s*[•·]\s*/, '') : '';
  };

  /* ---------- conjurar ---------- */
  function advDef(c) {
    const base = c._realDef || c.def;
    if (base.mode !== 'Adventure') return null;
    const f = base.faces && base.faces[1]; if (!f) return null;
    const k = 'adv:' + base.name; if (!DEFS[k]) { DEFS[k] = mkDef(f.Name || base.name, f, {}); DEFS[k].pt = f.Name || ''; }
    return DEFS[k];
  }
  function splitDef(c, i) {
    const base = c._realDef || c.def;
    if (base.mode !== 'Split' || !base.faces || !base.faces[i]) return null;
    if (i === 0) return base;
    const f = base.faces[i]; const k = 'split:' + base.name + ':' + i;
    if (!DEFS[k]) { DEFS[k] = mkDef(f.Name || base.name, f, {}); const pts = String(base.pt || '').split(' // '); DEFS[k].pt = pts[i] || f.Name || ''; DEFS[k].splitOf = base.name;
      const fp = base.fpt && base.fpt[i - 1]; if (fp) { DEFS[k].ptOracle = fp[2] || ''; DEFS[k].ptType = fp[1] || ''; } }
    return DEFS[k];
  }
  MTG.splitDef = splitDef;
  /* verso de carta de duas faces (transformar) ou modal (terreno do verso) */
  /* texto em português da linha do oráculo que corresponde a um texto em inglês (gatilhos, perguntas) */
  MTG.ptOf = function (d, en) {
    if (!en || !d || !d.ptOracle) return en || '';
    const nmL = String(d.name || '').toLowerCase(); const nick = nmL.split(',')[0];   // NICKNAME = o nome curto (Kytheon)
    const norm = x => String(x).toLowerCase().replace(/cardname|~/g, nmL).replace(/nickname/g, nick).replace(/[^a-z0-9{}]+/g, ' ').trim();
    const E = String(d.oracle || '').split('\n'); let Pt = d.ptOracle.split('\n');
    // tradução com duas habilidades de lealdade coladas na mesma linha ("…aquela criatura.0: Até…"): separa antes do custo de lealdade
    if (E.length !== Pt.length) Pt = d.ptOracle.replace(/([.)])\s*(?=[+−-]?\d+:\s)/g, '$1\n').split('\n');
    if (E.length !== Pt.length) return en;
    const k = norm(en).slice(0, 36); if (!k) return en;
    const i = E.findIndex(l => norm(l).includes(k) || k.includes(norm(l).slice(0, 36)));
    return i >= 0 ? Pt[i] : en;
  };
  MTG.backDef = function (c) { const base = c.frontDef || c._realDef || c.def; if (!['DoubleFaced', 'Modal'].includes(base.mode) || !base.faces || !base.faces[1]) return null; const k = 'back:' + base.name; if (!DEFS[k]) { const f = base.faces[1]; DEFS[k] = mkDef(f.Name || base.name, f, {}); const fp = base.fpt && base.fpt[0]; DEFS[k].pt = (fp && fp[0]) || String(base.pt || '').split(' // ')[1] || f.Name || ''; if (fp) { DEFS[k].ptOracle = fp[2] || ''; DEFS[k].ptType = fp[1] || ''; } DEFS[k].backOf = base.name; } return DEFS[k]; };
  MTG.landBack = c => { const b = c.zone === 'hand' && (c.def.mode === 'Modal') ? MTG.backDef(c) : null; return b && b.types.types.includes('Land') ? b : null; };
  function castForbidden(G, pid, c) {
    for (const s of staticSources(G)) for (const st of s.def.S) {
      const p = st.p; if (p.Mode !== 'CantBeCast') continue;
      if (p.Caster === 'Opponent' && !opps(G, s.ctl).includes(pid)) continue;
      if (p.Caster === 'You' && pid !== s.ctl) continue;
      if (p.Origin && !p.Origin.split(',').some(o => ZMAP[o] === c.zone)) continue;
      if (p.ValidCard && !matchCard(G, c, p.ValidCard, { src: s, you: s.ctl, spell: true })) continue;
      return true;
    }
    return false;
  }
  function mayPlayFrom(G, pid, c) {
    const out = [];
    for (const s of staticSources(G)) for (const st of s.def.S) {
      const p = st.p; if (p.Mode !== 'Continuous' || !p.MayPlay) continue;
      if (s.ctl !== pid) continue;
      if (({ Exile: 'exile', Graveyard: 'gy', Hand: 'hand', Library: 'lib' })[p.AffectedZone || 'Exile'] !== c.zone) continue;
      if (p.Affected && !matchCard(G, c, p.Affected, { src: s, you: s.ctl, rem: s.rem, imp: s.imp })) continue;
      if (p.Condition && !condOk(G, s, p, s.ctl)) continue;
      const lim = p.MayPlayLimit ? +p.MayPlayLimit : 0; const key = s.id + ':' + G.turn.n;
      if (lim && ((G.flags.mayPlayUsed || {})[key] || 0) >= lim) continue;
      out.push({ how: p.MayPlayWithoutManaCost ? 'free' : 'mayplay', by: lim ? key : null });
    }
    return out;
  }
  function landFromElsewhere(G, pid, c) {
    if (!['exile', 'gy', 'lib'].includes(c.zone)) return null; if (c.zone === 'lib' && P(G, pid).lib[0] !== c.id) return null;
    return mayPlayFrom(G, pid, c).length ? c.zone : null;
  }
  MTG.landFromElsewhere = landFromElsewhere;
  /* "jogue com a carta do topo do grimório revelada" (Bisbilhoteiro Evidente): quem pode ver o topo do grimório de owner */
  MTG.topVisible = function (G, owner, viewer) {
    for (const s of staticSources(G)) { if (s.ctl !== owner || s.fd) continue; for (const st of s.def.S) { const p = st.p;
      if (p.Mode !== 'Continuous' || !p.MayLookAt || p.AffectedZone !== 'Library' || !/TopLibrary/.test(p.Affected || '')) continue;
      if (!condOk(G, s, p, s.ctl)) continue;
      if (/Player/.test(p.MayLookAt) || viewer === owner) return true; } }
    return false;
  };
  function castOptions(G, pid, c) {
    // de onde e como dá para conjurar esta carta agora
    const opts = [];
    if (c.def.effect || hasType(G, c, 'Land')) return opts;
    if (castForbidden(G, pid, c)) return opts;
    const base = c._realDef || c.def;
    const timing = d => d.K.includes('Flash') || d.types.types.includes('Instant') || hasKw(G, c, 'Flash') || canSorcery(G, pid) || flashGranted(G, pid, c);
    const mine = c.own === pid;
    if (c.zone === 'hand' && mine) {
      if (timing(base)) { opts.push({ how: 'normal' }); const ev = kwVal(G, c, 'Evoke'); if (ev) opts.push({ how: 'evoke', cost: ev }); const bz = kwVal(G, c, 'Blitz'); if (bz) opts.push({ how: 'blitz', cost: bz }); const wp = kwVal(G, c, 'Warp'); if (wp) opts.push({ how: 'warp', cost: wp }); }
      if (timing(base)) {
        const sg = kwVal(G, c, 'Surge'); if (sg && surgeOk(G, pid)) opts.push({ how: 'surge', cost: sg });                 // surto: você ou um colega já conjurou outra mágica neste turno
        const ol = kwVal(G, c, 'Overload'); if (ol && overloadAb(spellAbility(G, c))) opts.push({ how: 'overload', cost: ol });   // sobrecarga: "alvo" vira "cada"
        const spc = kwVal(G, c, 'Spectacle'); if (spc && opps(G, pid).some(o => ((G.flags.lifeLostN || {})[o] || 0) > 0)) opts.push({ how: 'spectacle', cost: spc });   // espetáculo: um oponente perdeu vida neste turno
      }
      base.S.forEach(st => { const p = st.p; if (p.Mode !== 'AlternativeCost' || !/Self/.test(p.ValidSA || 'Spell.Self')) return; if (!condOk(G, c, p, pid)) return; if (timing(base)) opts.push({ how: 'alt', cost: p.Cost, desc: p.Description }); });
      const adv = advDef(c); if (adv && timing(adv)) opts.push({ how: 'adventure', name: adv.pt || adv.name });
      const bw = kwVal(G, c, 'Bestow'); if (bw && timing(base)) opts.push({ how: 'bestow', cost: bw, desc: 'Concessão' });
      const mu = kwVal(G, c, 'Mutate'); if (mu && timing(base) && G.bf.some(id => mutateOk(G, card(G, id), c))) opts.push({ how: 'mutate', cost: mu, desc: 'Mutação' });
      if (base.mode === 'Split') {
        if (base.K.includes('Aftermath')) opts.splice(0, opts.length, ...opts.filter(o => o.how !== 'normal'));
        for (let i = 1; i < (base.faces || []).length; i++) { const d = splitDef(c, i); if (d && !d.K.includes('Aftermath') && timing(d)) opts.push({ how: 'split' + i, name: d.pt || d.name }); }
      }
    }
    if (c.zone === 'gy' && mine) {
      const fb = kwVal(G, c, 'Flashback'); if (fb && timing(base)) opts.push({ how: 'flashback', cost: fb });
      // "pode conjurar do cemitério usando concessão" (Fênix Detetive)
      if (base.S.some(st => st.p.Mode === 'Continuous' && st.p.MayPlay && st.p.EffectZone === 'Graveyard' && /Self/.test(st.p.Affected || '') && /Bestow/.test(st.p.ValidSA || ''))) { const bw = kwVal(G, c, 'Bestow'); if (bw && timing(base)) opts.push({ how: 'bestow', cost: bw, desc: 'Concessão' }); }
      const es = kwVal(G, c, 'Escape'); if (es && timing(base)) opts.push({ how: 'escape', cost: es });
      if (base.K.includes('Retrace') && timing(base)) opts.push({ how: 'retrace', addCost: 'Discard<1/Land>' });
      if (base.mode === 'Split') for (let i = 1; i < (base.faces || []).length; i++) { const d = splitDef(c, i); if (d && d.K.includes('Aftermath') && timing(d)) opts.push({ how: 'split' + i, name: d.pt || d.name, aftermath: true }); }
    }
    if (c.zone === 'exile' && mine && c.foretold && G.turn.n > (c.foretoldTurn || 0) && timing(base)) { const fk = (base.K || []).find(k => /^Foretell:/.test(k)); if (fk) opts.push({ how: 'foretell', cost: fk.slice(9) }); }
    if (c.zone === 'exile' && mine && timing(base) && (c.onAdv || (c.warpExiled && G.turn.n > (c.warpTurn || 0)))) opts.push({ how: 'normal' });
    if (c.zone === 'exile' || c.zone === 'gy' || (c.zone === 'lib' && mine && P(G, pid).lib[0] === c.id)) mayPlayFrom(G, pid, c).forEach(o => { if (timing(base) && !opts.some(x => x.how === o.how)) opts.push(o); });
    return opts;
  }
  function surgeOk(G, pid) { const team = teamOf(G, pid); return G.players.some(p => teamOf(G, p.id) === team && ((G.flags.castCount || {})[p.id] || 0) > 0); }
  /* sobrecarga: a mágica afeta cada objeto válido em vez de um alvo (Eletrocutar, Fenda Ciclônica…) */
  const OVERLOAD_API = { DealDamage: 'DamageAll', Destroy: 'DestroyAll', ChangeZone: 'ChangeZoneAll', Pump: 'PumpAll', Tap: 'TapAll', Untap: 'UntapAll', PutCounter: 'PutCounterAll', Animate: 'AnimateAll' };
  function overloadAb(sp) {
    if (!sp || !sp.p || !sp.p.ValidTgts || !OVERLOAD_API[sp.api]) return null;
    const p = { ...sp.p }; const v = p.ValidTgts; delete p.ValidTgts; delete p.TgtPrompt; delete p.TargetMin; delete p.TargetMax;
    if (sp.api === 'ChangeZone') { p.ChangeType = v; p.Origin = p.Origin || 'Battlefield'; } else p.ValidCards = v;
    return Object.assign(Object.create(Object.getPrototypeOf(sp)), sp, { api: OVERLOAD_API[sp.api], p, implicit: true, overloaded: true });
  }
  MTG.overloadAb = overloadAb;
  function altFaceDef(c, how) { if (!how) return null; if (how.how === 'adventure') return advDef(c); const m = /^split(\d)$/.exec(how.how || ''); return m ? splitDef(c, +m[1]) : null; }
  function spellCost(G, pid, c, how) {
    const adv = altFaceDef(c, how);
    const sp = adv ? (adv.A.find(a => a.kind === 'SP') || { p: {} }) : spellAbility(G, c);
    let base = adv ? adv.cost : (c._realDef || c.def).cost;
    let extra = sp.p && sp.p.Cost ? F.parseCost(sp.p.Cost) : null;
    if (how && how.how === 'free') base = { g: 0, x: 0, s: [] };
    if (how && how.cost) { const pc = F.parseCost(how.cost); base = pc.mana || { g: 0, x: 0, s: [] }; if (pc.parts.length) extra = { mana: null, parts: [...(extra ? extra.parts : []), ...pc.parts], unknown: [] }; }
    if (how && how.addCost) { const pc = F.parseCost(how.addCost); extra = { mana: extra && extra.mana, parts: [...(extra ? extra.parts : []), ...pc.parts], unknown: [] }; }
    let mana = { g: base.g, x: base.x, s: base.s.slice() };
    if (extra && extra.mana && !(how && (how.cost || how.how === 'free'))) mana = extra.mana;
    return { mana, extra: extra || { parts: [], unknown: [] } };
  }
  function* castSpell(G, pid, id, a) {
    const c = card(G, id); if (!c) throw cancel('Carta não encontrada');
    const opts = castOptions(G, pid, c);
    const how = opts.find(o => o.how === (a.how || 'normal')) || (a.how ? null : opts[0]);
    if (!how) throw cancel(hasType(G, c, 'Land') ? 'Terrenos são jogados, não conjurados' : 'Não dá para conjurar esta carta agora');
    const costs0 = spellCost(G, pid, c, how);
    if (how.how === 'adventure' || /^split\d$/.test(how.how)) { const d = altFaceDef(c, how); c._realDef = c.def; c.def = d; }
    try { return yield* castSpell2(G, pid, c, how, costs0); }
    catch (e) { if (c._realDef && c.zone !== 'stack') { c.def = c._realDef; c._realDef = null; } throw e; }
  }
  function* castSpell2(G, pid, c, how, costs0) {
    let sp = spellAbility(G, c); if (how.how === 'overload') sp = overloadAb(sp) || sp;
    const so = { id: 's' + (++G.nid), kind: 'spell', card: c.id, ctl: pid, ab: sp, targets: [], how: how.how, x: 0, modes: null };
    const ctx = mkCtx(G, so);
    const { mana } = costs0; let extra = costs0.extra;
    // X
    let x = 0;
    if (mana.x || (sp.p && sp.p.Announce === 'X')) {
      const maxX = mana.x ? maxPayableX(G, pid, c, mana, { card: c, spell: true, src: c }, true, sp) : Math.max(0, potentialMana(G, pid, { card: c, spell: true, src: c }) - F.manaValue(mana));
      const ans = yield ask(pid, { kind: 'number', text: `${nm(c)}: escolha o valor de X`, min: 0, max: Math.max(maxX, 0), card: c.id, cancel: true });
      if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada');
      x = Math.max(0, Math.min(99, (ans && +ans.v) || 0)); so.x = x; ctx.x = x; c.xPaid = x;
    }
    // kicker
    let kickCost = null; const kk = kwVal(G, c, 'Kicker') || kwVal(G, c, 'Multikicker');
    if (kk) { const ans = yield ask(pid, { kind: 'yesno', text: `${nm(c)}: pagar o reforço (${kk})?`, card: c.id }); if (ans && ans.v) { kickCost = F.parseCost(kk).mana; so.kicked = true; ctx.kicked = true; } }
    // custo adicional com duas opções (ex.: sacrificar uma criatura ou pagar {3}{B})
    const aac = c.def.K.find(k => /^AlternateAdditionalCost:/.test(k));
    if (aac) {
      const opts = aac.split(':').slice(1).map((raw, i) => ({ k: 'c' + i, raw, pc: F.parseCost(raw), d: costText(raw) }));
      const ok = opts.filter(o => canPayExtra(G, pid, o.pc, c) && (!o.pc.mana || potentialMana(G, pid, { card: c, spell: true, src: c }) >= F.manaValue(mana) + F.manaValue(o.pc.mana)));
      if (!ok.length) throw cancel('Não dá para pagar o custo adicional');
      let pick = ok[0];
      if (ok.length > 1) { const ans = yield ask(pid, { kind: 'modes', text: `${nm(c)}: escolha o custo adicional`, options: ok.map(o => ({ k: o.k, d: o.d })), min: 1, max: 1, card: c.id, cancel: true }); if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada'); pick = ok.find(o => ((ans && ans.v) || [])[0] === o.k) || ok[0]; }
      if (pick.pc.mana) kickCost = kickCost ? addMana(kickCost, pick.pc.mana) : pick.pc.mana;
      if (pick.pc.parts.length) extra = { ...extra, parts: [...(extra.parts || []), ...pick.pc.parts] };
      so.addCost = pick.d;
    }
    // modos (Charm)
    if (sp.api === 'Charm') {
      const choices = String(sp.p.Choices || '').split(',').map(s => s.trim()).filter(Boolean);
      const n = num(G, sp.p.CharmNum || 1, ctx); const minN = sp.p.MinCharmNum != null ? num(G, sp.p.MinCharmNum, ctx) : n;
      const ent = kwVal(G, c, 'Entwine'); let entwined = false;
      if (ent) { const ans = yield ask(pid, { kind: 'yesno', text: `${nm(c)}: pagar entrelaçar (${ent}) e escolher todos os modos?`, card: c.id }); if (ans && ans.v) { entwined = true; kickCost = F.parseCost(ent).mana; } }
      let modes = choices;
      if (!entwined) {
        const ans = yield ask(pid, { kind: 'modes', text: `${nm(c)}: escolha ${n === minN ? n : minN + ' a ' + n} modo${n > 1 ? 's' : ''}`, options: choices.map(k => { const l = F.parseLine(c.def.SVar[k] || ''); return { k, d: (MTG.abPt ? MTG.abPt(c, l) : '') || l.p.SpellDescription || k }; }), min: minN, max: n, card: c.id, cancel: true });
        if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada');
        modes = ((ans && ans.v) || []).filter(k => choices.includes(k)).slice(0, n);
        if (modes.length < minN) throw cancel('Modos insuficientes');
      }
      so.modes = modes;
      const escl = kwVal(G, c, 'Escalate');
      if (escl && modes.length > 1) { const pc = F.parseCost(escl); const k = modes.length - 1; for (let j = 0; j < k; j++) if (pc.mana) kickCost = kickCost ? addMana(kickCost, pc.mana) : pc.mana; if (pc.parts.length) extra = { ...extra, parts: [...((extra && extra.parts) || []), ...pc.parts.map(x => ({ ...x, n: String((+x.n || 1) * k) }))] }; so.addCost = `escalar ×${k}`; }
    }
    // alvos
    G._casting = c.id;
    if (sp.api === 'Charm') { for (const k of so.modes) { const l = linked(sp, k); if (l) { const ok = yield* chooseTargetsChain(G, ctx, l, so, false); if (!ok) throw cancel('Sem alvos válidos'); } } }
    else if (!sp.implicit) { const ok = yield* chooseTargetsChain(G, ctx, sp, so, false); if (!ok) throw cancel('Sem alvos válidos'); }
    if (sp.implicit && hasType(G, c, 'Aura')) {
      const ench = c.def.K.find(k => /^Enchant /.test(k)); const what = ench ? ench.slice(8) : 'Creature';
      const fake = { p: { ValidTgts: what === 'creature' ? 'Creature' : what.replace(/^(\w)/, m => m.toUpperCase()).replace(/ you control/, '.YouCtrl'), TgtPrompt: `Encantar: ${what}` }, svars: c.def.SVar };
      const ok = yield* chooseTargets(G, ctx, fake, so, false); if (!ok) throw cancel('Sem alvo para a aura'); so.auraTarget = so.targets[so.targets.length - 1];
    }
    if (how.how === 'mutate') {
      const fake = { p: { ValidTgts: 'Creature.nonHuman+YouOwn', TgtPrompt: 'Mutação: escolha a criatura não Humana sua para mutar' }, svars: c.def.SVar };
      const ok = yield* chooseTargets(G, ctx, fake, so, false); if (!ok) throw cancel('Sem criatura para mutar'); so.auraTarget = so.targets[so.targets.length - 1];
    }
    if (how.how === 'bestow') {
      const fake = { p: { ValidTgts: 'Creature', TgtPrompt: 'Concessão: escolha a criatura que vai receber esta carta' }, svars: c.def.SVar };
      const ok = yield* chooseTargets(G, ctx, fake, so, false); if (!ok) throw cancel('Sem criatura para a concessão'); so.auraTarget = so.targets[so.targets.length - 1];
    }
    // Unir (splice): ao conjurar uma mágica Arcana, pode revelar da mão uma carta com "Unir a Arcano" e pagar o custo para somar o efeito dela (Ritual Desesperado)
    if (c.def.types && (c.def.types.types.includes('Instant') || c.def.types.types.includes('Sorcery'))) for (const hid of P(G, pid).hand.slice()) {
      const h = card(G, hid); if (!h || h.id === c.id) continue; const sk = (h.def.K || []).find(k => /^Splice:/.test(k)); if (!sk) continue;
      const [, onto, cost] = sk.split(':'); if (!(c.def.types.sub || []).includes(onto)) continue;
      const sab = (h.def.A || []).find(a => a.kind === 'SP'); if (!sab) continue; const pc = F.parseCost(cost);
      const cur = { g: mana.g + x * mana.x, x: 0, s: mana.s.slice() }; const need = addMana(kickCost ? addMana(cur, kickCost) : cur, pc.mana || { g: 0, x: 0, s: [] });
      if (!planPayment(G, pid, need, { card: c, spell: true, src: c })) continue;
      const ans = yield ask(pid, { kind: 'yesno', text: `Unir ${nm(h)} a ${nm(c)}? (paga mais ${F.manaText ? F.manaText(pc.mana) : cost} e soma o efeito; a carta continua na mão)`, card: h.id }); if (!ans || !ans.v) continue;
      if (pc.mana) kickCost = kickCost ? addMana(kickCost, pc.mana) : pc.mana;
      const sp2 = Object.assign(Object.create(Object.getPrototypeOf(sab)), sab, { svars: h.def.SVar }); const tso = { id: so.id, kind: 'spell', card: c.id, src: c.id, ctl: pid, ab: sp2, targets: [] };
      const ok2 = yield* chooseTargetsChain(G, mkCtx(G, tso), sp2, tso, false); if (!ok2) continue;
      (so.splices = so.splices || []).push({ id: h.id, ab: sp2, targets: tso.targets }); log(G, `${P(G, pid).name} uniu ${nm(h)} a ${nm(c)}`);
    }
    G._casting = null;
    // custo total
    let total = { g: mana.g + x * mana.x, x: 0, s: mana.s.slice() };
    if (kickCost) total = addMana(total, kickCost);
    G._costTargets = so.targets; total = costMods(G, pid, c, total, true, sp); G._costTargets = null;
    if (!canPayExtra(G, pid, extra, c)) throw cancel('Não dá para pagar o custo adicional');
    const spellCtx = { card: c, spell: true, src: c };
    const plan = planPayment(G, pid, total, spellCtx);
    if (!plan) throw cancel(`Mana insuficiente para ${nm(c)}`);
    yield* confirmSacPay(G, pid, plan, total, spellCtx);
    // paga: move para a pilha, mana, custos adicionais
    const from = c.zone;
    removeFromZone(G, c); c.zone = 'stack';
    plan.costForRecheck = total;
    const pay = executePayment(G, pid, plan, spellCtx);
    if (!pay) { c.zone = from; zoneArr(G, c, from).push(c.id); throw cancel('Falha ao pagar'); }
    so.colorsSpent = pay.colors; c.colorsSpent = pay.colors; if (pay.nc) { so.uncounterable = true; const ns = pay.ncSrc && card(G, pay.ncSrc); log(G, `🛡 ${nm(c)} não pode ser anulada${ns ? ` (mana de ${nm(ns)})` : ''}`); }
    so.manaSpent = total.g + total.s.length; c.manaSpent = so.manaSpent;
    { const cl = G.flags.castIds || (G.flags.castIds = {}); (cl[pid] = cl[pid] || []).push(c.id); }
    c.castFrom = from; c.castBy = pid; c.castHow = (how && how.how) || 'normal'; c.kicked = !!so.kicked; c.onAdv = false; c.warpExiled = false; if (c.fd && !c.fdDef) c.fd = false; c.foretold = false;
    if (how.by) { const u = G.flags.mayPlayUsed || (G.flags.mayPlayUsed = {}); u[how.by] = (u[how.by] || 0) + 1; }
    if (how.aftermath || how.exileAfter) so.exileAfter = true;
    yield* payExtraCosts(G, pid, extra, c, ctx);
    so.sac = ctx.sac; so.disc = ctx.disc; so.revealed = ctx.revealed;
    G.stack.push(so); G.ver++;
    G.flags.castCount[pid] = (G.flags.castCount[pid] || 0) + 1;
    so.play = play(G, { k: 'cast', who: pid, src: c.id, tg: so.targets.slice(), x });
    log(G, `${P(G, pid).name} conjurou ${nm(c)}${x ? ` (X=${x})` : ''}${how.how !== 'normal' ? ` [${({ evoke: 'evocar', flashback: 'recapitular', warp: 'warp', adventure: 'aventura', blitz: 'investida', surge: 'surto', overload: 'sobrecarga: afeta todas', spectacle: 'espetáculo', alt: 'custo alternativo', free: 'sem pagar o custo', mayplay: from === 'gy' ? 'do cemitério' : 'do exílio', escape: 'fuga', foretell: 'prenunciada' })[how.how] || (/^split/.test(how.how) ? (how.aftermath ? 'consequências, do cemitério' : 'outra metade') : how.how)}]` : ''}`, pid);
    if (!coverOk(G, c)) noteUnsupportedFromCoverage(G, c);
    emit(G, { type: 'cast', card: c.id, pid, so });
    for (const t of so.targets) if (t.c) emit(G, { type: 'target', so, tgt: t });
    return true;
  }
  MTG.castNow = function* (G, pid, c, how) { const costs0 = spellCost(G, pid, c, how); return yield* castSpell2(G, pid, c, how, costs0); };
  function costText(raw) {
    const pc = F.parseCost(raw); const out = [];
    if (pc.mana) out.push('pagar ' + (pc.mana.g ? '{' + pc.mana.g + '}' : '') + pc.mana.s.map(x => '{' + x + '}').join(''));
    pc.parts.forEach(x => { const n = +x.n || 1; if (x.k === 'Sac') out.push(`sacrificar ${n > 1 ? n + ' ' : 'um(a) '}${({ Creature: 'criatura', Artifact: 'artefato', Land: 'terreno', Permanent: 'permanente' })[x.v] || x.v}`); else if (x.k === 'PayLife') out.push(`pagar ${n} de vida`); else if (x.k === 'Discard') out.push(`descartar ${n} carta(s)`); else out.push(x.k); });
    return out.join(' e ').replace(/^./, m => m.toUpperCase());
  }
  MTG.payManaNow = function* (G, pid, mana, srcCard) {
    const plan = planPayment(G, pid, mana, { card: srcCard, src: srcCard }); if (!plan) return false;
    yield* confirmSacPay(G, pid, plan, mana, { card: srcCard, src: srcCard });
    plan.costForRecheck = mana; for (const s of plan.srcs) tapForMana(G, pid, s.id, s.i, s.color, true);
    const again = planPayment(G, pid, mana, { card: srcCard, src: srcCard }); if (!again) return false;
    for (const i of again.pool.sort((a, b) => b - a)) G.pool[pid].splice(i, 1);
    if (again.life) loseLife(G, pid, again.life);
    return true;
  };
  function potentialMana(G, pid, spellCtx) {
    const okR = r => !r || (spellCtx && spellCtx.card && (r === 'CantCastNonArtifactSpells' ? !spellCtx.spell || hasType(G, spellCtx.card, 'Artifact') : matchCard(G, spellCtx.card, r, { you: pid, spell: !!spellCtx.spell, activated: !!spellCtx.activated, src: spellCtx.src })));
    const best = {};   // uma permanente só vira uma vez: conta só a melhor das habilidades de mana dela
    manaSources(G, pid, spellCtx || null, true).forEach(s => { if (!okR(s.r) && spellCtx) return; const k = s.tapX ? s.id + '|' + s.i : s.id; best[k] = Math.max(best[k] || 0, s.amt); });
    const pool = (G.pool[pid] || []).filter(m => !spellCtx || okR(m.r)).length;
    const conv = converters(G, pid, spellCtx || null).filter(s => !spellCtx || okR(s.r)).reduce((a, s) => a + Math.max(0, s.amt - F.manaValue(s.cost)), 0);
    return pool + Object.values(best).reduce((a, n) => a + n, 0) + conv;
  }
  /* maior X que dá para pagar de verdade (testa o pagamento com cores, restrições como a do Templo Eldrazi e reduções) */
  MTG.maxPayableXf = (...a) => maxPayableX(...a);
  function maxPayableX(G, pid, c, mana, spellCtx, isSpell, ab, extraMana) {
    if (!mana || !mana.x) return 0;
    let hi = Math.max(0, Math.floor((potentialMana(G, pid, spellCtx) - F.manaValue(mana) + 6) / mana.x));
    for (let X = hi; X >= 0; X--) {
      let total = { g: mana.g + X * mana.x, x: 0, s: mana.s.slice() }; if (extraMana) total = addMana(total, extraMana);
      if (isSpell) total = costMods(G, pid, c, total, true, ab);
      if (planPayment(G, pid, total, spellCtx)) return X;
    }
    return 0;
  }

  /* ---------- habilidades ativadas ---------- */
  function abilityList(G, c) {
    const list = [];
    if (c.zone === 'bf' && c.fd) { const fc = faceUpCost(c); if (fc) list.push({ i: 'faceup', a: { kind: 'AB', api: 'TurnFaceUp', special: true, p: { Cost: fc, SpellDescription: `Desvirar para cima: pague ${fc} (custo de mana de ${c.fdDef.pt || c.fdDef.name}). Não usa a pilha.` }, svars: {} } }); }
    if (ch(G, c).noAb && c.zone === 'bf') return list;
    allAbilities(G, c).forEach(e => list.push(e));
    const tc = c.def.K.find(k => /^TypeCycling:/.test(k)); if (tc && c.zone === 'hand') { const [, type, cost, desc] = tc.split(':'); list.push({ i: 'tcycling', a: { kind: 'AB', api: 'ChangeZone', p: { Cost: cost + ' Discard<1/CARDNAME>', ActivationZone: 'Hand', Origin: 'Library', Destination: 'Hand', ChangeType: type, ChangeNum: '1', SpellDescription: `Ciclagem de ${desc || type} {${cost}}: busque e ponha na mão` }, svars: c.def.SVar } }); }
    const nj = kwVal(G, c, 'Ninjutsu'); if (nj && c.zone === 'hand') list.push({ i: 'ninjutsu', a: { kind: 'AB', api: 'Ninjutsu', p: { Cost: nj + ' Return<1/Creature.attacking+unblocked+YouCtrl>', ActivationZone: 'Hand', SpellDescription: `Ninjutsu ${nj}: devolva um atacante não bloqueado e ponha esta carta atacando` }, svars: c.def.SVar } });
    for (const [kw, nmK] of [['Eternalize', 'Eternizar'], ['Embalm', 'Embalsamar']]) { const v = kwVal(G, c, kw); if (v && c.zone === 'gy') list.push({ i: kw.toLowerCase(), a: { kind: 'AB', api: 'Eternalize', mode: kw, p: { Cost: v + ' ExileFromGrave<1/CARDNAME>', ActivationZone: 'Graveyard', SorcerySpeed: 'True', SpellDescription: `${nmK} ${v}: exile esta carta do cemitério e crie uma ficha que é cópia dela${kw === 'Eternalize' ? ', mas é um Zumbi preto 4/4' : ', mas é um Zumbi branco'} sem custo de mana` }, svars: c.def.SVar } }); }
    const ue = kwVal(G, c, 'Unearth'); if (ue && c.zone === 'gy') list.push({ i: 'unearth', a: { kind: 'AB', api: 'Unearth', p: { Cost: ue, ActivationZone: 'Graveyard', SorcerySpeed: 'True', SpellDescription: `Desenterrar ${ue}: volta com ímpeto e é exilada no fim do turno` }, svars: c.def.SVar } });
    const crew = kwVal(G, c, 'Crew'); if (crew && c.zone === 'bf') list.push({ i: 'crew', a: { kind: 'AB', api: 'Animate', crew: +crew || 1, p: { Defined: 'Self', Types: 'Artifact,Creature', SpellDescription: `Tripular ${crew}: vire criaturas suas com poder total ${crew} ou mais — este Veículo vira criatura artefato até o fim do turno` }, svars: c.def.SVar } });
    const eq = kwVal(G, c, 'Equip'); if (eq && c.zone === 'bf') list.push({ i: 'equip', a: { kind: 'AB', api: 'Attach', p: { Cost: eq, ValidTgts: 'Creature.YouCtrl', SorcerySpeed: 'True', TgtPrompt: 'Equipar: escolha uma criatura sua', SpellDescription: `Equipar ${eq}` }, svars: c.def.SVar } });
    { const ft = kwVal(G, c, 'Foretell'); if (ft && c.zone === 'hand') list.push({ i: 'foretell', a: { kind: 'AB', api: 'Foretell', special: true, p: { Cost: '2', ActivationZone: 'Hand', PlayerTurn: 'True', SpellDescription: `Prenunciar: pague {2} e exile esta carta virada para baixo. Num turno seguinte, conjure-a por ${ft}.` }, svars: c.def.SVar } }); }
    if (c.companion && c.zone === 'cmd') list.push({ i: 'companion', a: { kind: 'AB', api: 'CompanionHand', special: true, p: { Cost: '3', ActivationZone: 'Command', SorcerySpeed: 'True', SpellDescription: 'Companheiro: pague {3} para pôr esta carta na sua mão' }, svars: c.def.SVar } });
    if (c.zone === 'bf' && c.def.K.includes('Station')) list.push({ i: 'station', a: { kind: 'AB', api: 'Station', p: { Cost: 'tapXType<1/Creature.Other+YouCtrl>', SorcerySpeed: 'True', SpellDescription: 'Estação: vire outra criatura sua para pôr marcadores de carga iguais ao poder dela' }, svars: c.def.SVar } });
    const lu = kwVal(G, c, 'Level up'); if (lu && c.zone === 'bf') list.push({ i: 'levelup', a: { kind: 'AB', api: 'PutCounter', p: { Cost: lu, CounterType: 'LEVEL', CounterNum: '1', Defined: 'Self', SorcerySpeed: 'True', SpellDescription: `Subir de nível {${lu}}: põe um marcador de nível (agora ${c.ctr.LEVEL || 0})` }, svars: c.def.SVar } });
    if (c.zone === 'bf') c.def.K.forEach(k => { const m = k.match(/^Class:(\d+):([^:]+):/); if (m && (c.classLv || 1) === +m[1] - 1) list.push({ i: 'class' + m[1], a: { kind: 'AB', api: 'ClassLevel', p: { Cost: m[2], SorcerySpeed: 'True', Level: m[1], SpellDescription: `Nível ${m[1]}: ${(c.def.oracle.split(/\n/).find((l, j, all) => /Level\s*\d/.test(all[j - 1] || '') && new RegExp('Level ' + m[1]).test(all[j - 1] || '')) || '').slice(0, 140)}` }, svars: c.def.SVar } }); });
    const cy = kwVal(G, c, 'Cycling'); if (cy && c.zone === 'hand') list.push({ i: 'cycling', a: { kind: 'AB', api: 'Draw', p: { Cost: cy + ' Discard<1/CARDNAME>', ActivationZone: 'Hand', SpellDescription: `Reciclar ${cy}` }, svars: c.def.SVar } });
    return list;
  }
  const crewCands = (G, pid, c) => G.bf.map(id => card(G, id)).filter(x => x && x.id !== c.id && x.ctl === pid && !x.tap && isCreature(G, x));
  const crewPower = (G, x) => Math.max(0, ch(G, x).p || 0);
  MTG.crewCands = crewCands;
  /* "você pode conjurar mágicas de X como se tivessem lampejo" (estática CastWithFlash para mágicas) */
  function flashGranted(G, pid, c) {
    for (const s of staticSources(G)) for (const st of s.def.S) { const p = st.p;
      if (p.Mode !== 'CastWithFlash' || /Activated/.test(p.ValidSA || '')) continue;
      if ((p.Caster || 'You') === 'You' && s.ctl !== pid) continue;
      if (!condOk(G, s, p, s.ctl)) continue;
      if (!p.ValidCard || matchCard(G, c, p.ValidCard, { src: s, you: s.ctl, spell: true })) return true; }
    return false;
  }
  function loyaltyFlash(G, pid, c) {
    for (const s of staticSources(G)) for (const st of s.def.S) { const p = st.p;
      if (p.Mode !== 'CastWithFlash' || !/Activated\.Loyalty|Loyalty/.test(p.ValidSA || '')) continue;
      if (p.Caster === 'You' && s.ctl !== pid) continue;
      if (!p.ValidCard || matchCard(G, c, p.ValidCard, { src: s, you: s.ctl })) return true; }
    return false;
  }
  function canActivateNow(G, pid, c, a) {
    const p = a.p; const zone = p.ActivationZone || 'Battlefield';
    if (a.api !== 'TurnFaceUp' && abilityBlocked(G, c, a.api === 'Mana')) return false;
    if (a.api === 'Ninjutsu' && !(G.combat && G.turn.step === 'blockers' && isActive(G, pid))) return false;
    const zmap = { Battlefield: 'bf', Hand: 'hand', Graveyard: 'gy', Exile: 'exile', Command: 'cmd' };
    if (zmap[zone] !== c.zone) return false;
    if (c.zone === 'bf' ? c.ctl !== pid : c.own !== pid) return false;
    if ((p.SorcerySpeed || p.Planeswalker) && !canSorcery(G, pid) && !(p.Planeswalker && loyaltyFlash(G, pid, c))) return false;
    if (p.Planeswalker && P(G, pid).pwUsed[c.id]) return false;
    if (p.ActivationLimit && ((c.used || {})[a.raw] || 0) >= +p.ActivationLimit) return false;
    if (p.PlayerTurn && !isActive(G, pid)) return false;
    if (p.Activation && !condOk(G, c, { Condition: p.Activation }, pid)) return false;   // Delírio, Limiar…
    if (a.crew && crewCands(G, pid, c).reduce((n, x) => n + crewPower(G, x), 0) < a.crew) return false;   // Tripular: precisa de poder total suficiente
    const cost = F.parseCost(p.Cost);
    if (cost.tap && (c.tap || (isCreature(G, c) && c.sick && !hasKw(G, c, 'Haste')))) return false;
    if (cost.untap && !c.tap) return false;
    return canPayExtra(G, pid, cost, c, a);
  }
  function* activate(G, pid, id, i, act) {
    const c = card(G, id); if (!c) throw cancel('Carta não encontrada');
    const entry = abilityList(G, c).find(e => String(e.i) === String(i)); if (!entry) throw cancel('Habilidade não encontrada');
    const a = entry.a; a.svars = a.svars || c.def.SVar;
    if (a.api === 'Mana') { if (!tapForMana(G, pid, id, i, act.color)) throw cancel('Não deu para gerar mana'); return true; }
    if (!canActivateNow(G, pid, c, a)) throw cancel('Não dá para ativar agora');
    const so = { id: 's' + (++G.nid), kind: 'ability', src: c.id, ctl: pid, ab: a, targets: [], x: 0, chosen: c.chosen ? { ...c.chosen } : null };
    const ctx = mkCtx(G, so);
    const cost = F.parseCost(a.p.Cost);
    if (cost.mana && cost.mana.x) { const ans = yield ask(pid, { kind: 'number', text: `${nm(c)}: escolha X`, min: 0, max: maxPayableX(G, pid, c, cost.mana, { card: c, activated: true, src: c }, false, a), card: c.id, cancel: true }); if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada'); so.x = ctx.x = Math.max(0, +((ans && ans.v) || 0)); }
    else if ((cost.parts || []).some(part => part.k === 'RemoveAnyCounter' && part.n === 'X')) {   // Retribuição dos Antigos: remover X marcadores de entre suas criaturas
      const rc = cost.parts.find(part => part.k === 'RemoveAnyCounter'); const have = G.bf.map(id => card(G, id)).filter(x => x.ctl === pid && matchCard(G, x, rc.desc || 'Permanent', { src: c, you: pid })).reduce((t, x) => t + (x.ctr[rc.v || 'P1P1'] || 0), 0);
      if (!have) throw cancel('Nenhuma das suas criaturas tem marcador para remover');
      const ans = yield ask(pid, { kind: 'number', text: `${nm(c)}: escolha X (remove X marcador(es) +1/+1 de entre suas criaturas)`, min: 1, max: have, card: c.id, cancel: true }); if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada'); so.x = ctx.x = Math.max(1, Math.min(have, +((ans && ans.v) || 1))); }
    else { const xc = (cost.parts || []).find(part => part.k === 'SubCounter' && part.n === 'X');   // −X de planeswalker (Ugin, Sorin): escolher X até a lealdade atual
      if (xc) { const have = c.ctr[xc.v || 'P1P1'] || 0; const ans = yield ask(pid, { kind: 'number', text: `${nm(c)}: escolha X (remove X marcador(es)${xc.v === 'LOYALTY' ? ' de lealdade' : ''})`, min: 0, max: have, card: c.id, loyX: true, abi: String(i), cancel: true }); if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada'); so.x = ctx.x = Math.max(0, Math.min(have, +((ans && ans.v) || 0))); } }
    if (a.api === 'Charm') {
      const choices = String(a.p.Choices || '').split(','); const n = num(G, a.p.CharmNum || 1, ctx);
      const ans = yield ask(pid, { kind: 'modes', text: `${nm(c)}: escolha ${n} modo${n > 1 ? 's' : ''}`, options: choices.map(k => { const l = F.parseLine(c.def.SVar[k] || ''); return { k, d: (MTG.abPt ? MTG.abPt(c, l) : '') || l.p.SpellDescription || k }; }), min: n, max: n, card: c.id, cancel: true });
      if (ans && ans.t === 'cancel') throw cancel('Jogada cancelada'); so.modes = (ans.v || []).slice(0, n);
      for (const k of so.modes) { const l = linked(a, k); if (l) { const ok = yield* chooseTargetsChain(G, ctx, l, so, false); if (!ok) throw cancel('Sem alvos válidos'); } }
    } else { const ok = yield* chooseTargetsChain(G, ctx, a, so, false); if (!ok) throw cancel('Sem alvos válidos'); }
    let mcost = cost.mana ? { g: cost.mana.g + so.x * cost.mana.x, x: 0, s: cost.mana.s.slice() } : null;
    if (mcost) { const plan = planPayment(G, pid, mcost, { card: c, activated: true, src: c }); if (!plan) throw cancel('Mana insuficiente'); yield* confirmSacPay(G, pid, plan, mcost, { card: c, activated: true, src: c }); plan.costForRecheck = mcost; if (!executePayment(G, pid, plan, { card: c, activated: true, src: c })) throw cancel('Falha ao pagar'); }
    if (cost.tap) tapC(G, c); if (cost.untap) c.tap = false;
    yield* payExtraCosts(G, pid, cost, c, ctx);
    if (i === 'cycling' || i === 'tcycling') { G.flags.cycled = (G.flags.cycled || 0) + 1; emit(G, { type: 'cycled', card: c.id, pid }); }   // "quando você recicla" (Deriva Astral, Decreto de Justiça)
    if (a.crew) {   // Tripular N: vire criaturas suas (pode ser com enjoo) com poder total N ou mais
      const from = crewCands(G, pid, c).map(x => x.id);
      const ids = yield* askCards(pid, { text: `Tripular ${a.crew}: escolha criaturas suas para virar (poder total ${a.crew} ou mais)`, from, min: 1, max: from.length, cancel: true, crew: a.crew, card: c.id });
      const tot = ids.reduce((n, id) => n + crewPower(G, card(G, id)), 0);
      if (tot < a.crew) throw cancel(`Poder total ${tot}: precisa de ${a.crew} para tripular`);
      ids.forEach(id => tapC(G, card(G, id))); ctx.tapped = ids; emit(G, { type: 'crewed', card: c.id, crew: ids.slice(), ctl: pid });
      log(G, `${P(G, pid).name} tripulou ${nm(c)} virando ${ids.map(id => nm(card(G, id))).join(', ')}`, pid);
    }
    so.sac = ctx.sac; so.disc = ctx.disc; so.retTarget = ctx.retTarget; so.revealed = ctx.revealed; so.tapped = ctx.tapped;
    if (a.p.Planeswalker) P(G, pid).pwUsed[c.id] = true;
    c.used = c.used || {}; c.used[a.raw] = (c.used[a.raw] || 0) + 1;
    if (a.special && a.api === 'Foretell') { moveCard(G, c, 'exile', { fd: true }); c.foretold = true; c.foretoldTurn = G.turn.n; log(G, `${P(G, pid).name} prenunciou uma carta (exilada virada para baixo)`, pid); play(G, { k: 'act', who: pid, src: c.id, tg: [], text: 'Prenunciou uma carta' }); G.ver++; return true; }
    if (a.special && a.api === 'TurnFaceUp') { turnFaceUp(G, c, pid); play(G, { k: 'act', who: pid, src: c.id, tg: [], text: 'Desvirou para cima' }); G.ver++; return true; }
    if (a.special && a.api === 'CompanionHand') { c.companion = false; moveCard(G, c, 'hand'); log(G, `${P(G, pid).name} pagou {3} e pôs o companheiro ${nm(c)} na mão`, pid); play(G, { k: 'act', who: pid, src: c.id, tg: [], text: 'Companheiro para a mão' }); G.ver++; return true; }
    G.stack.push(so); G.ver++;
    log(G, `${P(G, pid).name} ativou ${nm(c)}: ${String(MTG.ptOf(c.def, a.p.SpellDescription || '') || a.p.SpellDescription || a.api).replace(/CARDNAME/g, nm(c))}`, pid); so.play = play(G, { k: 'act', who: pid, src: c.id, tg: so.targets.slice(), text: a.p.SpellDescription || '' });
    for (const t of so.targets) if (t.c) emit(G, { type: 'target', so, tgt: t });
    return true;
  }

  /* ---------- resolução ---------- */
  function mkCtx(G, so) { const src = card(G, so.card || so.src); return { G, so, self: so, src, srcCard: src, chosen: so.chosen || null, you: so.ctl, x: so.x || 0, ab: so.ab, targets: so.targets, trig: so.trig || null, rem: so.rem ? so.rem.slice() : (src && src.rem ? src.rem.slice() : []), imp: src && src.imp ? src.imp.slice() : [], sac: so.sac, disc: so.disc, kicked: so.kicked, revealed: so.revealed, colorsSpent: so.colorsSpent || 0, retTarget: so.retTarget }; }
  function targetLegal(G, so, t) {
    if (t.p) return !teamOf(G, t.p).lost;
    if (t.s) return G.stack.some(s => s.id === t.s);
    const c = card(G, t.c); if (!c) return false;
    if (c.zone !== 'bf' && t.z && t.z !== 'bf') return c.zone === t.z;   // alvo escolhido no cemitério/exílio: continua válido enquanto estiver lá
    if (c.zone !== 'bf' && !(so.ab && /Graveyard|Exile|Hand/.test(JSON.stringify(so.ab.p.TgtZone || '') + (so.ab.api === 'ChangeZone' ? tgtZoneOf(so.ab) : '')))) return c.zone === 'bf';
    if (c.zone === 'bf' && c.ctl !== so.ctl && (hasKw(G, c, 'Hexproof') || hasKw(G, c, 'Shroud'))) return false;
    if (c.zone === 'bf' && protectedFrom(G, c, card(G, so.card || so.src))) return false;
    return true;
  }
  function* resolveTop(G) {
    const top = G.stack[G.stack.length - 1]; const prev = G.curPlay; G.curPlay = (top && top.play) || null;
    try { yield* resolveTop2(G); } finally { G.curPlay = prev; }
  }
  function* resolveTop2(G) {
    const so = G.stack.pop(); if (!so) return;
    G.ver++;
    const src = card(G, so.card || so.src);
    if (so.targets.length && so.how !== 'mutate' && so.targets.every(t => !targetLegal(G, so, t))) {
      log(G, `${nm(src)} não resolveu: os alvos não são mais válidos`);
      if (so.kind === 'spell' && !so.copy) moveCard(G, src, so.how === 'flashback' || so.exileAfter ? 'exile' : 'gy');
      return;
    }
    so.targets = so.targets.filter(t => targetLegal(G, so, t));
    const ctx = mkCtx(G, so);
    if (so.kw) { yield* MTG.resolveKeywordTrigger(G, so, ctx); return; }
    if (so.optional) { const a = yield ask(so.ctl, { kind: 'yesno', text: `${nm(src)}: usar a habilidade? ${String(MTG.ptOf(src.def, so.text || '')).replace(/CARDNAME/g, nm(src))}`, card: src.id }); if (!a || !a.v) return; }
    if (so.kind === 'spell' && so.copy) { yield* runSpell(G, ctx, so); return; }   // cópia de mágica: resolve e deixa de existir
    if (so.kind === 'spell') {
      const isPerm = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].some(t => hasType(G, src, t));
      if (isPerm) {
        if (so.how === 'mutate') { const t = so.auraTarget && so.auraTarget.c && card(G, so.auraTarget.c);
          if (t && mutateOk(G, t, src) && targetLegal(G, so, so.auraTarget)) { yield* mutateOnto(G, src, t, so.ctl); return; }
          log(G, `${nm(src)}: a criatura alvo não é mais válida — entra como criatura`); }
        if (so.how === 'evoke') src.evoked = true;
        if (so.how === 'blitz') { src.blitzed = true; src.blitzTurn = G.turn.n; }
        src.escaped = so.how === 'escape';
        if (hasType(G, src, 'Aura') && so.auraTarget) { src.att = so.auraTarget.c || null; }
        if (so.how === 'bestow') { const t = so.auraTarget && so.auraTarget.c && card(G, so.auraTarget.c); if (t && t.zone === 'bf' && isCreature(G, t)) { src.bestowed = true; src.att = t.id; } else log(G, `${nm(src)}: a criatura da concessão não está mais lá — entra como criatura`); }
        yield* enterBF(G, src, { ctl: so.ctl });
        if (so.how === 'warp') { src.warped = true; src.warpTurn = G.turn.n; }
        if (src.blitzed && src.zone === 'bf') { G.fx.push({ id: 'f' + (++G.nid), ids: [src.id], kw: ['Haste'], until: 'eot', src: src.id }); log(G, `${nm(src)} entrou com investida: tem ímpeto, compra uma carta quando morrer e é sacrificada no fim do turno`); }
        if (src.evoked) G.trigQ.push({ src: src.id, ctl: so.ctl, kw: 'EvokeSac', ev: { type: 'evoke', card: src.id } });
        log(G, `${nm(src)} entrou no campo de batalha`);
        return;
      }
      yield* runSpell(G, ctx, so);
      if (so.how === 'adventure' && (src.zone === 'stack' || src.zone === null)) { src.zone = 'stack'; moveCard(G, src, 'exile'); src.onAdv = true; log(G, `${nm(src)} vai para o exílio em aventura: pode ser conjurada de lá depois`); return; }
      if ((src.zone === 'stack' || src.zone === null) && src.def.K.includes('Rebound') && src.castFrom === 'hand' && so.how !== 'flashback' && !so.exileAfter) {
        src.zone = 'stack'; moveCard(G, src, 'exile'); src.rebound = { pid: so.ctl, turn: G.turn.n }; log(G, `${nm(src)} vai para o exílio (ricochete): no começo da próxima manutenção de ${P(G, so.ctl).name}, pode ser conjurada de graça`); return; }
      if (src.zone === 'stack' || src.zone === null) { const dest = so.how === 'flashback' || so.exileAfter ? 'exile' : 'gy'; src.zone = 'stack'; moveCard(G, src, dest); }
      return;
    }
    yield* runSpell(G, ctx, so);
    if (!so.kw && src && !src.def.effect && (so.kind === 'trigger' || so.kind === 'ability')) src.rem = (ctx.rem || []).slice();   // o que a habilidade lembrou fica na carta (Queller de Feitiços)
  }
  function* runSpell(G, ctx, so) {
    const ab = so.ab;
    if (ab.api === 'Charm') { for (const k of so.modes || []) { const l = linked(ab, k); if (l) yield* MTG.runChain(G, ctx, l); } }
    else yield* MTG.runChain(G, ctx, ab);
    for (const sp of so.splices || []) { const tg2 = (sp.targets || []).filter(t => targetLegal(G, so, t)); if ((sp.targets || []).length && !tg2.length) continue; yield* MTG.runChain(G, { ...ctx, ab: sp.ab, targets: tg2 }, sp.ab); }   // efeitos unidos (splice)
  }

  /* ---------- combate ---------- */
  function canAttack(G, c) {
    if (!isCreature(G, c) || c.tap) return false;
    if (c.sick && !hasKw(G, c, 'Haste')) return false;
    if (hasKw(G, c, 'Defender') && !c.def.S.some(s => s.p.Mode === 'CanAttackDefender' && (!s.p.ValidCard || matchCard(G, c, s.p.ValidCard, { src: c, you: c.ctl })))) return false;
    const o = ch(G, c); if (o.cantAttack) return false;
    if (c.def.S.some(s => String(s.p.Mode).split(',').includes('CantAttack') && /Self/.test(s.p.ValidCard || 'Card.Self') && condOk(G, c, s.p, c.ctl))) return false;
    if (forbidBy(G, c, 'CantAttack')) return false;
    return true;
  }
  function attackTargets(G, pid) {
    const out = opps(G, pid).map(p => ({ p }));
    G.bf.forEach(id => { const c = card(G, id); if (opps(G, pid).includes(c.ctl) && hasType(G, c, 'Planeswalker')) out.push({ c: id }); });
    return out;
  }
  /* impostos de combate (Arcanjo dos Dízimos, Prisão Fantasmagórica, Propaganda): CantAttackUnless / CantBlockUnless com Cost$ */
  function taxStatics(G, mode) {
    const out = [];
    for (const id of G.bf) { const s = card(G, id); if (!s || s.fd || ch(G, s).noAb) continue;
      for (const st of s.def.S) { if (st.p.Mode !== mode || !st.p.Cost) continue; if (!condOk(G, s, st.p, s.ctl)) continue;
        const v = String(st.p.Cost).trim(); if (!/^\d+$/.test(v) && !(s.def.SVar || {})[v]) continue;   // custo em mana colorida/phyrexiana (Anexo de Norn): ainda à mão
        const per = /^\d+$/.test(v) ? +v : num(G, v, { src: s, you: s.ctl, ab: { svars: s.def.SVar } });
        if (per > 0) out.push({ s, st, per }); } }
    return out;
  }
  function attackTax(G, pid, decl) {
    let tot = 0; const srcs = new Set();
    for (const { s, st, per } of taxStatics(G, 'CantAttackUnless')) {
      const T = String(st.p.Target || 'You').split(',');
      for (const [id, t] of Object.entries(decl || {})) { const a = card(G, id); if (!a || !t) continue;
        if (st.p.ValidCard && !matchCard(G, a, st.p.ValidCard, { src: s, you: s.ctl })) continue;
        const hit = t.p ? T.includes('You') && teamOf(G, t.p) === teamOf(G, s.ctl) : t.c && card(G, t.c) && T.some(x => x !== 'You' && matchCard(G, card(G, t.c), x, { src: s, you: s.ctl }));
        if (hit) { tot += per; srcs.add(s.id); } }
    }
    return { tot, srcs: [...srcs] };
  }
  function blockTax(G, pid, ids) {
    let tot = 0; const srcs = new Set();
    for (const { s, st, per } of taxStatics(G, 'CantBlockUnless')) for (const id of ids) { const b = card(G, id); if (!b) continue;
      if (st.p.ValidCard && !matchCard(G, b, st.p.ValidCard, { src: s, you: s.ctl })) continue; tot += per; srcs.add(s.id); }
    return { tot, srcs: [...srcs] };
  }
  /* tira atacantes/bloqueadores (os mais fracos primeiro) até o imposto caber na mana disponível */
  function trimTax(G, pid, decl, kind) {
    const d = { ...decl }; const cost = () => kind === 'blk' ? blockTax(G, pid, Object.keys(d)).tot : attackTax(G, pid, d).tot;
    const order = Object.keys(d).sort((a, b) => (ch(G, card(G, a)).p || 0) - (ch(G, card(G, b)).p || 0));
    while (Object.keys(d).length && cost() > 0 && !planPayment(G, pid, { g: cost(), x: 0, s: [] }, {})) delete d[order.shift()];
    return d;
  }
  MTG.attackTax = attackTax; MTG.blockTax = blockTax; MTG.trimTax = trimTax;
  function* payCombatTax(G, pid, tax, what) {
    const mana = { g: tax.tot, x: 0, s: [] }; const src = card(G, tax.srcs[0]);
    if (!planPayment(G, pid, mana, { card: src, src })) return false;
    if (!(yield* MTG.payManaNow(G, pid, mana, src))) return false;
    log(G, `${P(G, pid).name} pagou {${tax.tot}} para ${what} (${tax.srcs.map(id => nm(card(G, id))).join(', ')})`, pid); return true;
  }
  /* Mutação (Polvo Velocimarino): a carta junta-se a uma criatura não Humana do mesmo dono — por cima (vira a cara dela) ou por baixo */
  function mutateOk(G, t, m) { return !!t && t.zone === 'bf' && t.id !== m.id && isCreature(G, t) && !hasType(G, t, 'Human') && t.own === m.own && !t.fd; }
  function mergedDef(G, t) {
    const defs = t.mut.order.map(id => id === t.id ? t.mut.own : card(G, id).def); const top = defs[0];
    const uniq = a => [...new Set(a)];
    const d = { ...top, K: uniq(defs.flatMap(x => x.K || [])), SVar: Object.assign({}, ...defs.slice().reverse().map(x => x.SVar || {})),
      A: defs.flatMap(x => (x.A || []).map(a => (a.svars = a.svars || x.SVar, a))), Tr: defs.flatMap(x => (x.Tr || []).map(tr => x === top ? tr : Object.assign(Object.create(Object.getPrototypeOf(tr)), tr, { _sv: x.SVar }))),
      S: defs.flatMap(x => x.S || []), R: defs.flatMap(x => x.R || []), oracle: defs.map(x => x.oracle).filter(Boolean).join('\n'), ptOracle: defs.map(x => x.ptOracle).filter(Boolean).join('\n'), mutated: true };
    return d;
  }
  function* mutateOnto(G, m, t, pid) {
    const a = yield ask(pid, { kind: 'yesno', text: `Mutação: colocar ${nm(m)} POR CIMA de ${nm(t)}? (Sim = a criatura fica com o nome, tipo e P/R de ${nm(m)}; Não = por baixo, só ganha as habilidades)`, card: m.id });
    const over = !!(a && a.v);
    if (!t.mut) t.mut = { own: t.def, order: [t.id] };
    removeFromZone(G, m); m.zone = 'merged'; m.mergedInto = t.id; m.ctl = t.ctl;
    if (over) t.mut.order.unshift(m.id); else t.mut.order.push(m.id);
    t.def = mergedDef(G, t); t.ts = ++G.ts; G.ver++;
    log(G, `${nm(m)} mutou ${over ? 'por cima de' : 'por baixo de'} ${over ? nm(card(G, t.mut.order[1])) : nm(t)}`);
    emit(G, { type: 'mutates', card: t.id, ctl: t.ctl });
  }
  MTG.mutateOk = mutateOk;
  const attacksAlone = (G, c) => !!c && (ch(G, c).kw || c.def.K || []).some(k => /can only attack alone/.test(k));
  MTG.attacksAlone = attacksAlone;
  /* "atribui nenhum dano de combate" (Mestre das Crueldades depois de não ser bloqueado) */
  function noCombatDamage(G, c) { for (const s of staticSources(G)) for (const st of s.def.S) { if (st.p.Mode !== 'AssignNoCombatDamage') continue; if (matchCard(G, c, st.p.ValidCard || 'Card.Self', { src: s, you: s.ctl })) return true; } return false; }
  function* declareAttackers(G, act) {
    let any = false;
    for (const pid of act) {
      const cands = G.bf.filter(id => card(G, id).ctl === pid && canAttack(G, card(G, id)));
      if (!cands.length) continue;
      const targets = attackTargets(G, pid);
      for (;;) {
        const a = yield ask(pid, { kind: 'attackers', cands, targets });
        const decl = (a && a.decl) || {};
        // "ataca em cada combate se puder" (Mestre da Ralé: os outros Goblins; Canalizadora com delírio): entra no ataque mesmo sem ser escolhida
        // obrigada a atacar um planeswalker específico: entra no ataque, ou troca de alvo, apontando para ele
        const aimed = cands.map(id => [id, mustAttackTarget(G, card(G, id), targets)]).filter(([id, t]) => t && !sameT(decl[id] || {}, t) && !attackTax(G, pid, { [id]: t }).tot);
        if (aimed.length) { aimed.forEach(([id, t]) => { decl[id] = t; }); log(G, aimed.map(([id, t]) => `${nm(card(G, id))} ataca ${nm(card(G, t.c))} porque é obrigada a atacá-lo se puder`).join('; '), pid); }
        const forced = cands.filter(id => !decl[id] && mustAttack(G, card(G, id)) && !attackTax(G, pid, { [id]: targets.find(t => t.p) || targets[0] }).tot);
        if (forced.length) { const t0 = targets.find(t => t.p) || targets[0]; forced.forEach(id => { decl[id] = t0; }); log(G, `${forced.map(id => nm(card(G, id))).join(', ')} ${forced.length > 1 ? 'atacam' : 'ataca'} porque ${forced.length > 1 ? 'são obrigadas' : 'é obrigada'} a atacar se puder`, pid); }
        const ids = Object.keys(decl).filter(id => cands.includes(id));
        if (ids.length > 1 && ids.some(id => attacksAlone(G, card(G, id)))) { yield ask(pid, { kind: 'info', text: `${nm(card(G, ids.find(id => attacksAlone(G, card(G, id)))))} só pode atacar sozinha. Escolha só ela ou só as outras.` }); continue; }
        if (ids.every(id => targets.some(t => sameT(t, decl[id])))) {
          let use = ids; const dd = {}; ids.forEach(id => { dd[id] = decl[id]; });
          const tax = attackTax(G, pid, dd);
          if (tax.tot) {
            if (!planPayment(G, pid, { g: tax.tot, x: 0, s: [] }, {})) {
              const key = JSON.stringify(dd);
              if (G._taxBad !== key) { G._taxBad = key; yield ask(pid, { kind: 'info', text: `Atacar com essas criaturas custa {${tax.tot}} (${tax.srcs.map(id => nm(card(G, id))).join(', ')}: {1} por criatura que ataca esse jogador) e você não tem mana para pagar. Ataque com menos criaturas.` }); continue; }
              const t2 = trimTax(G, pid, dd, 'att'); use = Object.keys(t2);
            }
            G._taxBad = null;
            const tx2 = attackTax(G, pid, Object.fromEntries(use.map(id => [id, decl[id]])));
            if (tx2.tot && !(yield* payCombatTax(G, pid, tx2, 'atacar'))) continue;
          }
          use.forEach(id => { G.combat.att[id] = decl[id]; const c = card(G, id); if (!hasKw(G, c, 'Vigilance')) tapC(G, c); });
          if (use.length) { any = true; log(G, `${P(G, pid).name} ataca com ${use.map(id => nm(card(G, id))).join(', ')}`, pid); play(G, { k: 'att', who: pid, src: use[0], all: use.slice(), tg: [...new Map(use.map(id => [JSON.stringify(decl[id]), decl[id]])).values()] }); }
          break;
        }
      }
    }
    if (!any) return false;
    G.flags.attacked = true;
    act.forEach(pid => emit(G, { type: 'attackers', pid }));
    Object.keys(G.combat.att).forEach(id => { const ac = card(G, id); if (ac) { const tg = G.combat.att[id]; if (ac.attackedT !== G.turn.n) ac.atkPl = []; if (tg && tg.p && !(ac.atkPl || (ac.atkPl = [])).includes(tg.p)) ac.atkPl.push(tg.p); } if (ac) { ac.atkN = ac.attackedT === G.turn.n ? (ac.atkN || 0) + 1 : 1; ac.attackedT = G.turn.n; } emit(G, { type: 'attack', card: id, tgt: G.combat.att[id] }); });
    emit(G, { type: 'phase', step: 'attackers' });
    yield* priority(G);
    return true;
  }
  /* "ataca <planeswalker> se puder" (Gideon, Forjado em Batalha +2): devolve o alvo exigido, se ainda for um defensor válido */
  function mustAttackTarget(G, c, targets) {
    if (!c || c.zone !== 'bf') return null;
    for (const s of staticSources(G)) { if (s.fd) continue; for (const st of s.def.S) { const p = st.p;
      if (p.Mode !== 'MustAttack' || p.MustAttack !== 'EffectSource') continue;
      if (!condOk(G, s, p, s.ctl)) continue;
      if (!matchCard(G, c, p.ValidCreature || 'Card.Self', { src: s, you: s.ctl, rem: s.rem || [] })) continue;
      const host = s.host && card(G, s.host); const t = host && targets.find(x => x.c === host.id); if (t) return t; } }
    return null;
  }
  MTG.mustAttackTarget = mustAttackTarget;
  function mustAttack(G, c) {
    if (!c || c.zone !== 'bf') return false;
    for (const s of staticSources(G)) { if (s.fd) continue; for (const st of s.def.S) { const p = st.p;
      if (p.Mode !== 'MustAttack' || p.MustAttack) continue;
      if (!condOk(G, s, p, s.ctl)) continue;
      if (matchCard(G, c, p.ValidCreature || 'Card.Self', { src: s, you: s.ctl, rem: s.rem || [] })) return true; } }
    return false;
  }
  MTG.mustAttack = mustAttack;
  function minBlockers(G, att) {
    let n = hasKw(G, att, 'Menace') ? 2 : 1;
    for (const s of att.def.S) if (s.p.Mode === 'MinMaxBlocker' && /Self/.test(s.p.ValidCard || '') && s.p.Min) n = Math.max(n, +s.p.Min);
    for (const { c: s, s: st } of staticEffects(G)) if (st.p.Mode === 'MinMaxBlocker' && st.p.Min && !/Self/.test(st.p.ValidCard || '') && st.p.ValidCard && matchCard(G, att, st.p.ValidCard, { src: s, you: s.ctl })) n = Math.max(n, +st.p.Min);
    return n;
  }
  MTG.minBlockers = minBlockers;
  function canBlock(G, b, att) {
    if (!isCreature(G, b) || b.tap) return false;
    for (const k of kwList(G, att)) { const m = /^Landwalk:(.+)$/.exec(k); if (m) { const ty = m[1].split(/[.+]/)[0]; if (G.bf.some(id => card(G, id).ctl === b.ctl && hasType(G, card(G, id), 'Land') && hasType(G, card(G, id), ty))) return false; } }
    if (ch(G, b).cantBlock || b.def.S.some(s => String(s.p.Mode).split(',').includes('CantBlock') && /Self/.test(s.p.ValidCard || 'Card.Self') && condOk(G, b, s.p, b.ctl))) return false;
    if (forbidBy(G, b, 'CantBlock')) return false;
    if (hasKw(G, att, 'Flying') && !hasKw(G, b, 'Flying') && !hasKw(G, b, 'Reach')) return false;
    if (hasKw(G, att, 'Unblockable')) return false;
    if (hasKw(G, att, 'Shadow') && !hasKw(G, b, 'Shadow')) return false;
    if (hasKw(G, b, 'Shadow') && !hasKw(G, att, 'Shadow')) return false;   // sombra: só bloqueia criaturas com sombra
    if (hasKw(G, att, 'Fear') && !hasType(G, b, 'Artifact') && !colorsOf(G, b).includes('B')) return false;
    if (hasKw(G, att, 'Intimidate') && !hasType(G, b, 'Artifact') && !colorsOf(G, b).some(x => colorsOf(G, att).includes(x))) return false;
    for (const s of staticSources(G)) for (const st of s.def.S) {
      const p = st.p; if (p.Mode !== 'CantBlockBy' || !(p.ValidAttacker || p.ValidBlocker)) continue;
      const ctx = { src: s, you: s.ctl, rem: s.rem, imp: s.imp };
      if ((!p.ValidAttacker || matchCard(G, att, p.ValidAttacker, ctx)) && (!p.ValidBlocker || matchCard(G, b, p.ValidBlocker, ctx))) return false;
    }
    if (protectedFrom(G, att, b)) return false;
    return true;
  }
  function* declareBlockers(G, act) {
    const attackers = Object.keys(G.combat.att);
    const defenders = G.players.filter(p => !act.includes(p.id) && !teamOf(G, p.id).lost).map(p => p.id);
    for (const pid of defenders) {
      const mine = G.bf.filter(id => card(G, id).ctl === pid && isCreature(G, card(G, id)) && !card(G, id).tap);
      if (!mine.length) continue;
      // em 2HG, bloqueia qualquer atacante que esteja atacando o time
      const attHere = attackers.filter(id => { const t = G.combat.att[id]; return t.p ? teamOf(G, t.p).players.includes(pid) : card(G, t.c) && teamOf(G, card(G, t.c).ctl).players.includes(pid); });
      if (!attHere.length) continue;
      const allowed = {}; mine.forEach(b => { allowed[b] = attHere.filter(a => canBlock(G, card(G, b), card(G, a))); });
      if (!Object.values(allowed).some(x => x.length)) continue;
      for (;;) {
        const a = yield ask(pid, { kind: 'blockers', allowed, attackers: attHere });
        const decl = (a && a.decl) || {};
        const pairs = Object.entries(decl).filter(([b, at]) => allowed[b] && allowed[b].includes(at));
        // ameaça: precisa de 2+ bloqueadores
        const count = {}; pairs.forEach(([b, at]) => count[at] = (count[at] || 0) + 1);
        const bad = Object.entries(count).find(([at, n]) => n < minBlockers(G, card(G, at)));
        if (bad) { const mn = minBlockers(G, card(G, bad[0])); yield ask(pid, { kind: 'info', text: `Bloqueio não vale: ${nm(card(G, bad[0]))} tem ameaça e só pode ser bloqueado por ${mn} ou mais criaturas. Escolha os bloqueios de novo.` }); continue; }
        const btx = blockTax(G, pid, [...new Set(pairs.map(x => x[0]))]);
        if (btx.tot) {
          if (!planPayment(G, pid, { g: btx.tot, x: 0, s: [] }, {})) { const key = JSON.stringify(pairs); if (G._taxBad !== key) { G._taxBad = key; yield ask(pid, { kind: 'info', text: `Bloquear com essas criaturas custa {${btx.tot}} (${btx.srcs.map(id => nm(card(G, id))).join(', ')}: {1} por criatura que bloqueia) e você não tem mana para pagar. Bloqueie com menos criaturas.` }); continue; }
            G._taxBad = null; const keep = new Set(Object.keys(trimTax(G, pid, Object.fromEntries(pairs.map(([b, at]) => [b, at])), 'blk'))); pairs.splice(0, pairs.length, ...pairs.filter(([b]) => keep.has(b))); }
          G._taxBad = null;
          const b2 = blockTax(G, pid, [...new Set(pairs.map(x => x[0]))]); if (b2.tot && !(yield* payCombatTax(G, pid, b2, 'bloquear'))) continue;
        }
        pairs.forEach(([b, at]) => { (G.combat.blk[b] = G.combat.blk[b] || []).push(at); (G.combat.order[at] = G.combat.order[at] || []).push(b); });
        if (pairs.length) { log(G, `${P(G, pid).name} bloqueia: ${pairs.map(([b, at]) => `${nm(card(G, b))} → ${nm(card(G, at))}`).join(', ')}`, pid); play(G, { k: 'blk', who: pid, src: pairs[0][0], pairs: pairs.map(x => x.slice()), tg: [...new Set(pairs.map(x => x[1]))].map(c => ({ c })) }); }
        pairs.forEach(([b, at]) => { emit(G, { type: 'block', card: b, att: at }); });
        break;
      }
    }
    // vários bloqueadores no mesmo atacante: quem recebe dano primeiro. Manual: o dono do atacante escolhe; automático: mata primeiro o que vale mais e dá para matar
    for (const at of Object.keys(G.combat.order)) {
      const ord = (G.combat.order[at] || []).filter(b => card(G, b)); const ac = card(G, at); if (ord.length < 2 || !ac) continue;
      if (G.manualPay && G.manualPay[ac.ctl]) G.combat.order[at] = yield* askOrder(ac.ctl, ord, `${nm(ac)} foi bloqueada por ${ord.length}: escolha a ordem do dano (a 1ª recebe dano primeiro)`);
      else { const pw = ch(G, ac).p, dt = hasKw(G, ac, 'Deathtouch'); const val = b => { const x = card(G, b), o = ch(G, x); return F.manaValue(x.def.cost) * 2 + o.p + o.t; };
        const kill = b => { const x = card(G, b); return dt || ch(G, x).t - (x.dmg || 0) <= pw; };
        G.combat.order[at] = ord.slice().sort((a, b) => (kill(b) - kill(a)) || (val(b) - val(a))); }
      log(G, `Ordem do dano de ${nm(ac)}: ${G.combat.order[at].map(b => nm(card(G, b))).join(' → ')}`, ac.ctl);
    }
    const blkd = new Set(Object.values(G.combat.blk).flat()); blkd.forEach(at => emit(G, { type: 'blocked', card: at }));
    Object.keys(G.combat.att).filter(at => !blkd.has(at) && card(G, at) && card(G, at).zone === 'bf').forEach(at => emit(G, { type: 'unblocked', card: at, tgt: G.combat.att[at] }));
    emit(G, { type: 'phase', step: 'blockers' });
    yield* priority(G);
  }
  function* combatDamage(G) {
    const strikers = id => { const c = card(G, id); return c && (hasKw(G, c, 'First Strike') || hasKw(G, c, 'Double Strike')); };
    const inCombat = () => [...Object.keys(G.combat.att), ...Object.keys(G.combat.blk)].filter(id => card(G, id) && card(G, id).zone === 'bf');
    const first = inCombat().some(strikers);
    if (first) { G.turn.step = 'firstdamage'; dealCombat(G, id => strikers(id)); yield* priority(G); G.turn.step = 'damage'; if (!G.combat) return; }
    dealCombat(G, id => !first || !strikers(id) || hasKw(G, card(G, id), 'Double Strike'));
    emit(G, { type: 'phase', step: 'damage' });
    yield* priority(G);
  }
  function dealCombat(G, deals) {
    const assigns = [];
    for (const at of Object.keys(G.combat.att)) {
      const a = card(G, at); if (!a || a.zone !== 'bf' || !deals(at) || noCombatDamage(G, a)) continue;
      const pw = ch(G, a).p; if (pw <= 0) continue;
      const blockers = (G.combat.order[at] || []).filter(b => card(G, b) && card(G, b).zone === 'bf');
      const wasBlocked = (G.combat.order[at] || []).length > 0;
      if (!wasBlocked) { assigns.push([a, G.combat.att[at], pw]); continue; }
      let left = pw; const dt = hasKw(G, a, 'Deathtouch');
      blockers.forEach((b, i) => {
        const bc = card(G, b); const o = ch(G, bc); const lethal = Math.max(0, dt ? (bc.dmg > 0 || bc.dt ? 0 : 1) : o.t - bc.dmg);
        const give = (i === blockers.length - 1 && !hasKw(G, a, 'Trample')) ? left : Math.min(left, Math.max(lethal, dt ? 1 : lethal));
        if (give > 0) { assigns.push([a, { c: b }, give]); left -= give; }
      });
      if (left > 0 && hasKw(G, a, 'Trample')) assigns.push([a, G.combat.att[at], left]);
    }
    for (const b of Object.keys(G.combat.blk)) {
      const bc = card(G, b); if (!bc || bc.zone !== 'bf' || !deals(b) || noCombatDamage(G, bc)) continue;
      const pw = ch(G, bc).p; if (pw <= 0) continue;
      const at = G.combat.blk[b].find(x => card(G, x) && card(G, x).zone === 'bf'); if (at) assigns.push([bc, { c: at }, pw]);
    }
    assigns.forEach(([src, tgt, n]) => dealDamage(G, src, tgt, n, true));
    if (assigns.length) log(G, 'Dano de combate: ' + assigns.map(([s, t, n]) => `${nm(s)} → ${t.p ? P(G, t.p).name : nm(card(G, t.c))} (${n})`).join(', '));
  }

  /* ---------- jogadas possíveis (para a interface e robôs) ---------- */
  MTG.legal = function (G, pid) {
    const out = { lands: [], casts: [], acts: [], mana: [] };
    if (!G.pending || G.pending.kind !== 'priority' || G.pending.who !== pid) return out;
    const p = P(G, pid);
    p.hand.forEach(id => { const c = card(G, id); if ((hasType(G, c, 'Land') || MTG.landBack(c)) && canSorcery(G, pid) && p.landsPlayed < landLimit(G, pid)) out.lands.push(id); });
    [...p.gy, ...p.ex, ...p.lib.slice(0, 1)].forEach(id => { const c = card(G, id); if (c && hasType(G, c, 'Land') && canSorcery(G, pid) && p.landsPlayed < landLimit(G, pid) && landFromElsewhere(G, pid, c)) out.lands.push(id); });
    const zones = [...p.hand, ...p.gy, ...p.ex, ...p.lib.slice(0, 1)];
    zones.forEach(id => {
      const c = card(G, id);
      castOptions(G, pid, c).forEach(o => {
        const { mana, extra } = spellCost(G, pid, c, o);
        if (!canPayExtra(G, pid, extra, c)) return;
        // mágica com alvo: sem alvo possível não dá para conjurar (Não Deste Mundo com a pilha vazia), e o custo que depende
        // do alvo é conferido com cada alvo de verdade (antes contava o melhor caso, e a carta acendia sem mana para pagar)
        let sp = null; try { const adv = altFaceDef(c, o); sp = adv ? (adv.A.find(a => a.kind === 'SP') || null) : spellAbility(G, c); if (sp && o.how === 'overload') sp = overloadAb(sp) || sp; } catch (e) { sp = null; }
        let cands = null;
        if (sp && !sp.implicit && sp.api !== 'Charm' && sp.p && sp.p.ValidTgts && String(sp.p.TargetMin || '1') !== '0') {
          try { cands = targetCandidates(G, { G, src: c, you: pid, ab: sp, self: null, targets: [], x: 0 }, sp); } catch (e) { cands = null; }
          if (cands && !cands.length) return;
        }
        const payable = tg => { const tg0 = G._costTargets; G._costTargets = tg; try { const total = costMods(G, pid, c, { g: mana.g, x: 0, s: mana.s.slice() }, true); return !!planPayment(G, pid, total, { card: c, spell: true, src: c }); } finally { G._costTargets = tg0; } };
        if (cands ? cands.slice(0, 24).some(t => payable([t])) : payable(null)) out.casts.push({ id, how: o.how, ...(o.cost ? { cost: o.cost } : {}) });
      });
    });
    [...G.bf, ...p.hand, ...p.gy, ...p.cmd].forEach(id => {
      const c = card(G, id); if (!c || c.def.effect) return;
      abilityList(G, c).forEach(({ i, a }) => {
        if (a.api === 'Mana') { const cost = F.parseCost(a.p.Cost); if (c.zone === 'bf' && c.ctl === pid && (!cost.tap || !c.tap) && (!a.p.Planeswalker || (canSorcery(G, pid) && !P(G, pid).pwUsed[c.id])) && !abilityBlocked(G, c, true)) { const em = effMana(G, c, a, pid); if (em && (!cost.mana || (!cost.mana.x && planPayment(G, pid, { g: cost.mana.g, x: 0, s: cost.mana.s.slice() }, { card: c, activated: true, src: c, exclude: new Set([c.id]) })))) out.mana.push({ id, i, opts: em.opts, r: em.ab.p.RestrictValid || null, nc: !!em.ab.p.AddsNoCounter, ct: c.chosen && c.chosen.type, tapX: (F.parseCost(a.p.Cost).parts.find(x => x.k === 'tapXType') || {}).v || null }); } return; }
        if (!canActivateNow(G, pid, c, a)) return;
        const cost = F.parseCost(a.p.Cost);
        if (cost.mana && !planPayment(G, pid, { g: cost.mana.g, x: 0, s: cost.mana.s }, { card: c, activated: true, src: c })) return;
        // sem alvo possível (Eiganjo sem criatura em combate, Júri sem mágica de criatura na pilha): não oferece a habilidade
        if (a.p.ValidTgts && a.api !== 'Charm' && String(a.p.TargetMin || '1') !== '0') { try { if (!targetCandidates(G, { G, src: c, you: pid, ab: a, self: null, targets: [], x: 0 }, a).length) return; } catch (e) { /* na dúvida, oferece */ } }
        out.acts.push({ id, i, d: a.p.SpellDescription || a.api });
      });
    });
    if (splitSecond(G)) { out.casts = []; out.acts = out.acts.filter(x => ['faceup', 'foretell'].includes(String(x.i))); }
    return out;
  };
  MTG.canAttack = canAttack; MTG.canBlock = canBlock; MTG.abilityList = abilityList; MTG.castOptions = castOptions;

  /* ---------- registro do que não é automático ---------- */
  function noteUnsupported(G, c, what) { const k = c.n; (G.unsupported[k] || (G.unsupported[k] = new Set())).add(what); log(G, `✋ ${nm(c)}: "${what}" não é automático — resolva com os controles manuais.`); }
  function coverOk(G, c) { return !MTG.coverage || MTG.coverage(c.def).status !== 'manual'; }
  function noteUnsupportedFromCoverage(G, c) { const cv = MTG.coverage(c.def); cv.missing.forEach(m => (G.unsupported[c.n] || (G.unsupported[c.n] = new Set())).add(m)); }
  MTG.noteUnsupported = noteUnsupported;

  /* exporta helpers para effects.js */
  MTG.mkCard = mkCard; MTG.chooseTargetsChain = chooseTargetsChain; MTG.cmdEffects = cmdEffects; MTG.staticSources = staticSources; MTG.advDef = advDef; MTG.allAbilities = allAbilities;
  Object.assign(MTG, { P, teamOf, opps, mates, card, log, num, ch, hasType, hasKw, kwVal, isCreature, colorsOf, shuffle, rnd, askCards, cancel, emit, svarLine, chooseTargets, mkCtx, protectedFrom, isActive, sameT, enterBFgen: enterBF, removeFromZone, targetLegal, priorityOrder, alive });
})(typeof window !== 'undefined' ? window : globalThis);
