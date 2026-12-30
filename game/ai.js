/* Bot adversário: decide cada pedido do motor como um jogador (sem trapaça: só olha o que um jogador veria).
   Entende o deck que está usando: lê os gatilhos e estáticas das próprias permanentes (morte, entrada, vida, descarte, mágica conjurada…)
   e dá mais valor às jogadas que disparam esses combos (sacrificar com o Artista de Sangue em jogo, descartar com a Cremalheira,
   ganhar vida com a Tenacidade Perene, juntar as peças do Tron…). No combate calcula bloqueios prováveis, ataque letal e
   o contra-ataque do oponente; responde a remoções (sacrificando em resposta, protegendo) e guarda mágicas instantâneas. */
(function (root) {
  const MTG = root.MTG;
  const AIW = Object.assign({ dw: 0.6, dk: 10, bl: 0.6, bh: 0.25 }, (typeof process !== 'undefined' && process.env && process.env.AIW) ? JSON.parse(process.env.AIW) : {});
  const HARM = new Set(['DealDamage', 'Destroy', 'ChangeZone', 'Counter', 'Tap', 'Sacrifice', 'Discard', 'Mill', 'LoseLife', 'Fight', 'Debuff', 'TapAll', 'RevealHand', 'Dig', 'GainControl', 'SetLife', 'PumpAll', 'DestroyAll', 'ChangeZoneAll', 'Exile']);
  const mine = (G, me, x) => MTG.teamOf(G, x) === MTG.teamOf(G, me);
  const oppsOf = (G, me) => G.players.filter(p => !mine(G, me, p.id) && !MTG.teamOf(G, p.id).lost).map(p => p.id);
  const C = (G, id) => MTG.card(G, id);
  const pw = (G, c) => Math.max(0, MTG.ch(G, c).p || 0), tg = (G, c) => Math.max(0, (MTG.ch(G, c).t || 0) - (c.dmg || 0));
  const kw = (G, c, k) => MTG.hasKw(G, c, k);
  const lifeOf = (G, pid) => MTG.teamOf(G, pid).life;
  const svarLine = (c, k) => { const l = c && c.def.SVar && c.def.SVar[k]; return l ? MTG.forge.parseLine(l) : null; };
  const numOf = v => (/^\d+$/.test(String(v || '')) ? +v : (v == null ? 1 : 2));
  const spellApis = d => { const out = []; (d.A || []).filter(a => a.kind === 'SP').forEach(a => { out.push(a.api); let s = a.p.SubAbility, g = 0; while (s && g++ < 4) { const l = d.SVar && d.SVar[s]; if (!l) break; const p = MTG.forge.parseLine(l); out.push(p.api); s = p.p.SubAbility; } }); return out; };
  const isInstantish = (G, c) => MTG.hasType(G, c, 'Instant') || kw(G, c, 'Flash');
  /* ---------- valor de cada carta ---------- */
  function value(G, c) {
    if (!c) return 0; const o = MTG.ch(G, c); let v = (o.mv || 0) * 0.8;
    if (MTG.isCreature(G, c)) {
      v += pw(G, c) * 1.3 + (o.t || 0) * 0.6;
      const K = { Flying: 1.2, Deathtouch: 1, Lifelink: .8, 'First Strike': .8, 'Double Strike': 2, Trample: .5, Hexproof: 1, Indestructible: 2, Infect: 1.5, Menace: .6, Vigilance: .4, Haste: .3, Shadow: 1.2, Unblockable: 1.5 };
      for (const k in K) if (kw(G, c, k)) v += K[k];
    }
    if (MTG.hasType(G, c, 'Planeswalker')) v += 4 + (c.ctr.LOYALTY || 0) * 0.7;
    if (MTG.hasType(G, c, 'Land') && !MTG.isCreature(G, c)) return /^Urza's/.test(c.n) ? 2 : (c.def.A.some(a => a.api !== 'Mana') ? 1.2 : 0.8);
    v += (c.def.Tr || []).length * 1.2 + (c.def.S || []).length * 0.8 + (c.def.A || []).filter(a => a.kind === 'AB' && a.api !== 'Mana').length * 0.6;
    if (c.tok) v -= 0.6;
    for (const k in (c.ctr || {})) if (k === 'P1P1') v += c.ctr[k] * 0.8;
    return Math.max(0.1, v);
  }
  /* ameaça: o quanto vale tirar esta permanente do oponente agora */
  function threat(G, me, c) {
    let v = value(G, c);
    if (MTG.isCreature(G, c) && !c.tap) v += pw(G, c) * 0.4;
    if (G.combat && G.combat.att[c.id]) v += 2 + pw(G, c);
    if (MTG.hasType(G, c, 'Planeswalker')) v += 2;
    if ((c.def.Tr || []).length || (c.def.S || []).length) v += 1.5;   // peças de combo / motores
    return v;
  }
  /* ---------- "imposto" para mirar numa permanente do oponente: Resguardo (Ward) ou "anule a menos que descarte" (Arrebentador da Realidade) ---------- */
  function parseTax(str) {
    const s = String(str || ''); let m;
    if ((m = /Discard<(\d+)/.exec(s))) return { k: 'discard', n: +m[1] };
    if ((m = /PayLife<(\d+)>/.exec(s))) return { k: 'life', n: +m[1], mana: +(/^(\d+)/.exec(s) || [0, 0])[1] };
    if ((m = /^(\d+)/.exec(s.trim()))) return { k: 'mana', n: +m[1] };
    return { k: 'other', n: 1 };
  }
  function tgTax(G, me, c, isSpell) {
    if (!c || c.zone !== 'bf' || mine(G, me, c.ctl)) return null;
    const ward = (MTG.ch(G, c).kw || []).find(k => /^Ward:/.test(k)); if (ward) return parseTax(ward.slice(5));
    for (const t of c.def.Tr || []) { if (t.p.Mode !== 'BecomesTarget' || !/Card\.Self/.test(t.p.ValidTarget || '')) continue;
      if (/^Spell/.test(t.p.ValidSource || '') && !isSpell) continue;
      const ex = svarLine(c, t.p.Execute); if (!ex || ex.api !== 'Counter' || !ex.p.UnlessCost) continue; return parseTax(ex.p.UnlessCost); }
    return null;
  }
  function freeMana(G, me) { return G.bf.map(id => C(G, id)).filter(x => x.ctl === me && !x.tap && (x.def.A || []).some(a => a.api === 'Mana' && /(^|\b)T\b/.test(a.p.Cost || ''))).length; }
  /* dá para pagar o imposto depois de conjurar esta carta? e quanto ele custa (valor da carta descartada, mana, vida) */
  function taxPay(G, me, tax, card) {
    if (!tax) return { ok: true, cost: 0 };
    const hand = MTG.P(G, me).hand.filter(id => id !== (card && card.id)).map(id => C(G, id));
    if (tax.k === 'discard') { if (hand.length < tax.n) return { ok: false };
      const vals = hand.map(h => MTG.hasType(G, h, 'Land') ? (G.bf.filter(id => C(G, id).ctl === me && MTG.hasType(G, C(G, id), 'Land')).length >= 5 ? 0.5 : 2.5) : 1.5 + value(G, h) * 0.6).sort((a, b) => a - b);
      return { ok: true, cost: vals.slice(0, tax.n).reduce((a, b) => a + b, 0) + 1.5 }; }
    const spellMv = card ? ((card.def.cost || {}).g || 0) + ((card.def.cost || {}).s || []).length : 0;
    const left = G._casting && card && G._casting === card.id ? freeMana(G, me) : freeMana(G, me) - spellMv;
    if (tax.k === 'mana') return left >= tax.n ? { ok: true, cost: tax.n * 0.8 } : { ok: false };
    if (tax.k === 'life') return lifeOf(G, me) > tax.n + 4 && left >= (tax.mana || 0) ? { ok: true, cost: tax.n * (lifeOf(G, me) <= 10 ? 1.2 : 0.4) + (tax.mana || 0) * 0.8 } : { ok: false };
    return { ok: false };
  }
  /* perigo real: a criatura me mata logo ou está forte demais (só aí vale pagar caro para tirá-la) */
  function danger(G, me, c) {
    let d = threat(G, me, c); if (!MTG.isCreature(G, c)) return d;
    const life = lifeOf(G, me); const p = pw(G, c); const oppPow = G.bf.map(id => C(G, id)).filter(x => !mine(G, me, x.ctl) && MTG.isCreature(G, x)).reduce((a, x) => a + pw(G, x), 0);
    if (p >= life) d += 12; else if (oppPow >= life) d += 8; else if (p * 2 >= life) d += 5; else if (p >= 5) d += 2;
    return d;
  }
  /* valor de mirar esta permanente com a carta (já descontado o imposto); -Infinity quando a mágica seria anulada */
  function effThreat(G, me, c, card, isSpell) {
    const tax = tgTax(G, me, c, isSpell); if (!tax) return threat(G, me, c);
    const pay = taxPay(G, me, tax, card); if (!pay.ok) return -Infinity;
    const d = danger(G, me, c); const net = d - pay.cost;
    return tax.k === 'discard' && d < 9 ? Math.min(net, 0.5) : net;   // descartar só para tirar algo que mata ou está muito forte
  }
  /* vale gastar esta remoção agora? melhor alvo do oponente já descontado o imposto (e, para dano, só o que morre) */
  function remWorth(G, me, c, attackersOnly) {
    const sp = (c.def.A || []).find(a => a.kind === 'SP'); const api = sp ? sp.api : ''; const n = api === 'DealDamage' ? numOf(sp.p.NumDmg) : null;
    return G.bf.map(id => C(G, id)).filter(p => !mine(G, me, p.ctl) && !MTG.hasType(G, p, 'Land') && (!attackersOnly || (G.combat && G.combat.att[p.id])))
      .filter(p => n == null || (MTG.isCreature(G, p) && tg(G, p) <= n && !kw(G, p, 'Indestructible')) || (MTG.hasType(G, p, 'Planeswalker') && (p.ctr.LOYALTY || 0) <= n))
      .filter(p => !(api === 'Destroy' && kw(G, p, 'Indestructible')) && !kw(G, p, 'Hexproof') && !kw(G, p, 'Shroud') && (!MTG.aiUseful || MTG.aiUseful(G, me, c, sp, p)))
      .reduce((m, p) => Math.max(m, effThreat(G, me, p, c, true) + (attackersOnly ? 2 : 0)), -1);
  }
  /* ---------- perfil do deck (uma vez por partida) ---------- */
  const PROF = {};
  function profile(G, me) {
    const k = G.cfg.seed + '|' + me; if (PROF[k]) return PROF[k];
    const own = Object.values(G.cards).filter(c => c.own === me && !c.tok); const names = new Set(own.map(c => c.n));
    const urza = ["Urza's Tower", "Urza's Mine", "Urza's Power Plant"].filter(n => names.has(n));
    const txt = c => String(c.def.oracle || '');
    const p = {
      tron: urza.length >= 2, temple: names.has('Eldrazi Temple'),
      sac: own.some(c => (c.def.A || []).some(a => /Sac<\d+\/(Creature|Permanent|Artifact)/.test(a.p.Cost || ''))),
      deathPay: own.some(c => (c.def.Tr || []).some(t => t.p.Mode === 'ChangesZone' && t.p.Origin === 'Battlefield' && t.p.Destination === 'Graveyard' && !/^Card\.Self$/.test(t.p.ValidCard || ''))),
      lifePay: own.some(c => (c.def.Tr || []).some(t => t.p.Mode === 'LifeGained')),
      handHate: own.some(c => /cards? in (that player's|their|his or her) hand|for each card in .* hand|fewer than three cards/i.test(txt(c)) && /damage|loses? .* life/i.test(txt(c))) || own.some(c => (c.def.Tr || []).some(t => /Discarded/.test(t.p.Mode || '') || (t.p.Origin === 'Hand' && t.p.Destination === 'Graveyard' && /Opp/.test(t.p.ValidCard || '')))),
      artifacts: own.filter(c => c.def.types.types.includes('Artifact')).length,
      urza
    };
    return (PROF[k] = p);
  }
  /* ---------- quanto valem os gatilhos das minhas permanentes para um acontecimento ---------- */
  function abGain(G, me, host, ab, depth) {   // valor aproximado de resolver uma habilidade (e as subabilidades)
    let v = 0, a = ab, g = 0; const opps = oppsOf(G, me);
    while (a && g++ < 4) {
      const p = a.p; const def = String(p.Defined || '') + String(p.ValidTgts || '') + String(p.Affected || '');
      const toOpp = /Opponent|Player\.Opponent|OppCtrl|Player(?!\.You)|Each/.test(def) || /Opponent/.test(p.Defined || '');
      switch (a.api) {
        case 'DealDamage': v += numOf(p.NumDmg) * (toOpp || /Any|Creature|Planeswalker/.test(def) ? 1.5 : -1); break;
        case 'LoseLife': v += numOf(p.LifeAmount) * (/You$/.test(p.Defined || '') ? -0.5 : 1.5); break;
        case 'GainLife': { const n = numOf(p.LifeAmount); v += n * 0.4 + (depth < 1 ? eventGain(G, me, { type: 'gain', n }, depth + 1) : 0); break; }
        case 'Drain': v += numOf(p.LifeAmount) * 2; break;
        case 'Draw': v += numOf(p.NumCards) * (/Opponent/.test(p.Defined || '') ? -2 : 2.3); break;
        case 'Token': v += numOf(p.TokenAmount) * 2.2; break;
        case 'PutCounter': case 'PutCounterAll': v += numOf(p.CounterNum) * 1; break;
        case 'Pump': case 'PumpAll': v += 0.8; break;
        case 'Mill': v += numOf(p.NumCards) * 0.25; break;
        case 'Discard': v += toOpp || /Opponent|Targeted/.test(p.Defined || '') ? 2 + (profile(G, me).handHate ? 2 : 0) : -1; break;
        case 'Destroy': case 'Sacrifice': v += toOpp ? 4 : 0; break;
        case 'ChangeZone': v += /Battlefield/.test(p.Origin || '') && toOpp ? 4 : (/Battlefield/.test(p.Destination || '') ? 3 : 1); break;
        case 'Scry': case 'Surveil': v += 0.6; break;
        case 'Mana': v += 0.3; break;
        default: v += 0.5;
      }
      a = p.SubAbility ? svarLine(host, p.SubAbility) : null;
    }
    return v;
  }
  function trigMatches(G, me, host, t, ev) {
    const p = t.p; const ctx = { src: host, you: me };
    const okCard = (valid, c) => { if (!valid) return true; if (/^Card\.Self$|^Self$/.test(valid)) return c && c.id === host.id; try { return MTG.matchCard(G, c, valid, ctx); } catch (e) { return false; } };
    switch (ev.type) {
      case 'etb': return p.Mode === 'ChangesZone' && /Battlefield/.test(p.Destination || '') && !/Battlefield/.test(p.Origin || '') && okCard(p.ValidCard, ev.card);
      case 'dies': return p.Mode === 'ChangesZone' && p.Origin === 'Battlefield' && /Graveyard/.test(p.Destination || '') && okCard(p.ValidCard, ev.card);
      case 'cast': return p.Mode === 'SpellCast' && okCard(p.ValidCard, ev.card) && (!p.ValidActivatingPlayer || /You/.test(p.ValidActivatingPlayer));
      case 'gain': return p.Mode === 'LifeGained' && (!p.ValidPlayer || /You/.test(p.ValidPlayer));
      case 'opplose': return p.Mode === 'LifeLost' && /Opponent/.test(p.ValidPlayer || '');
      case 'oppdiscard': return (p.Mode === 'Discarded' || (p.Mode === 'ChangesZone' && p.Origin === 'Hand' && p.Destination === 'Graveyard')) && /Opp/.test(p.ValidCard || '');
      case 'sac': return p.Mode === 'Sacrificed' && okCard(p.ValidCard, ev.card);
    }
    return false;
  }
  function eventGain(G, me, ev, depth) {
    depth = depth || 0; let v = 0;
    const hosts = G.bf.map(id => C(G, id)).filter(c => c && c.ctl === me).concat(MTG.P(G, me).cmd.map(id => C(G, id)).filter(c => c && c.def.effect));
    for (const h of hosts) for (const t of (h.def.Tr || [])) {
      if (!trigMatches(G, me, h, t, ev)) continue;
      const ex = svarLine(h, t.p.Execute); v += ex ? abGain(G, me, h, ex, depth) * (ev.n && ev.type !== 'gain' ? ev.n : 1) : 1;
    }
    // gatilhos do oponente que o mesmo acontecimento dispara (o Artista de Sangue dele também drena quando a minha criatura morre)
    if (depth === 0 && (ev.type === 'dies' || ev.type === 'etb' || ev.type === 'cast' || ev.type === 'sac')) for (const o of oppsOf(G, me)) {
      for (const h of G.bf.map(id => C(G, id)).filter(c => c && c.ctl === o)) for (const t of (h.def.Tr || [])) {
        if (!trigMatches(G, o, h, t, ev)) continue; const ex = svarLine(h, t.p.Execute); if (ex) v -= Math.max(0, abGain(G, o, h, ex, 1));
      }
    }
    return v;
  }
  /* ---------- memória curta: jogada que o motor cancelou não é tentada de novo no mesmo passo ---------- */
  const MEM = {};
  function mem(G, me) { const k = G.cfg.seed + '|' + me; const m = MEM[k] || (MEM[k] = { failed: new Set(), last: null, x: {}, modeTry: {}, uses: {} }); const key = G.turn.n + '|' + G.turn.step; if (m.key !== key) { m.key = key; m.failed = new Set(); m.uses = {}; } return m; }
  /* −X de planeswalker: Sorin (devolver criatura de valor X) e Ugin (exilar permanentes coloridas de valor ≤ X) — nunca zera a lealdade sem motivo */
  function loyX(G, me, q) {
    const c = MTG.card(G, q.card); const e = c && MTG.abilityList(G, c).find(x => String(x.i) === String(q.abi)); const p = e ? e.a.p : {}; const top = Math.max(0, q.max - 1);
    const val = x => (MTG.ch(G, x).p || 0) + (MTG.ch(G, x).t || 0) + (MTG.ch(G, x).mv || 0) + 1;
    if (/cmcEQX/.test(p.ValidTgts || '')) { let best = 0, bv = -1; for (const id of MTG.P(G, me).gy) { const x = MTG.card(G, id); if (!MTG.hasType(G, x, 'Creature') || (MTG.ch(G, x).mv || 0) > top) continue; if (val(x) > bv) { bv = val(x); best = MTG.ch(G, x).mv || 0; } } return best; }
    if (/cmcLEX/.test(p.ChangeType || '')) { let best = 0, bs = 0; for (let X = 0; X <= top; X++) { let sc = 0; for (const id of G.bf) { const x = MTG.card(G, id); if ((MTG.ch(G, x).mv || 0) > X || !(MTG.ch(G, x).colors || []).length) continue; sc += (MTG.teamOf(G, x.ctl) === MTG.teamOf(G, me) ? -1.2 : 1) * val(x); } if (sc > bs) { bs = sc; best = X; } } return best; }
    return Math.min(top, 3);
  }
  /* criaturas para tripular: as com enjoo quase não custam (não atacariam), e o mínimo de poder */
  function crewPick(G, me, veh, n) {
    const cands = MTG.crewCands(G, me, veh).filter(x => (MTG.ch(G, x).p || 0) > 0).slice(0, 14);
    const pwr = x => MTG.ch(G, x).p || 0; const cost = x => x.sick ? 0.1 + pwr(x) * 0.01 : 1 + pwr(x);
    let best = null, bc = Infinity;
    for (let m = 1; m < (1 << cands.length); m++) { let t = 0, c = 0; for (let k = 0; k < cands.length; k++) if (m & (1 << k)) { t += pwr(cands[k]); c += cost(cands[k]); } if (t >= n && c < bc) { bc = c; best = m; } }
    return best == null ? [] : cands.filter((x, k) => best & (1 << k));
  }
  /* ---------- pilha: o que o oponente está fazendo comigo ---------- */
  function threatsOnStack(G, me) {   // minhas permanentes que uma mágica/habilidade do oponente quer remover
    const out = new Set();
    for (const so of G.stack) { if (mine(G, me, so.ctl)) continue; const api = so.ab && so.ab.api; if (!HARM.has(api) && !(api === 'Pump' && /-/.test(String((so.ab.p || {}).NumDef || '')))) continue; (so.targets || []).forEach(t => { if (t.c && C(G, t.c) && C(G, t.c).ctl === me) out.add(t.c); }); }
    return out;
  }
  /* criaturas minhas que vão morrer de qualquer jeito: perdem a luta no combate, ou são emprestadas (controle até o fim do turno) */
  function doomed(G, me) {
    const out = new Set();
    if (G.combat && (G.turn.step === 'blockers' || G.turn.step === 'firstdamage')) {
      for (const [aid] of Object.entries(G.combat.att)) { const a = C(G, aid); if (!a || a.zone !== 'bf') continue;
        const bs = Object.entries(G.combat.blk).filter(([b, l]) => (l || []).includes(aid)).map(([b]) => C(G, b)).filter(Boolean);
        if (a.ctl === me && bs.length && bs.reduce((n, b) => n + pw(G, b), 0) >= tg(G, a) && !kw(G, a, 'Indestructible')) out.add(aid);
        bs.forEach(b => { if (b.ctl === me && fight(G, a, b).bDies) out.add(b.id); }); }
    }
    if (MTG.isActive(G, me) && (G.turn.step === 'main2' || G.turn.step === 'end')) G.bf.forEach(id => { const c = C(G, id); if (c.ctl === me && c.own !== me && MTG.isCreature(G, c)) out.add(id); });
    return out;
  }
  /* quanto o oponente perde quando uma criatura minha morre (Artista de Sangue, Celebrante Cruel…) */
  function drainPerDeath(G, me, dummy0) {
    const dummy = dummy0 || G.bf.map(id => C(G, id)).find(c => c.ctl === me && MTG.isCreature(G, c)); if (!dummy) return 0;
    let n = 0; G.bf.map(id => C(G, id)).filter(c => c.ctl === me).forEach(h => (h.def.Tr || []).forEach(t => { if (!trigMatches(G, me, h, t, { type: 'dies', card: dummy })) return; const ex = svarLine(h, t.p.Execute); if (ex && (ex.api === 'LoseLife' || ex.api === 'DealDamage') && !/You$/.test(ex.p.Defined || '')) n += numOf(ex.p.LifeAmount || ex.p.NumDmg); }));
    return n;
  }
  /* ---------- valor de conjurar cada mágica agora ---------- */
  function castScore(G, me, x, ctx) {
    const c = C(G, x.id); const d = c.def; const apis = spellApis(d); const o = MTG.ch(G, c); const opps = oppsOf(G, me); const prof = profile(G, me);
    let s = 1 + (o.mv || 0) * 1.2;
    if (x.how === 'evoke' || x.how === 'alt') s -= 6;
    if (apis.includes('Counter')) return -99;   // anulações ficam para a vez do adversário
    const oppPerms = G.bf.map(id => C(G, id)).filter(p => opps.includes(p.ctl) && !(MTG.hasType(G, p, 'Land') && !MTG.isCreature(G, p)));
    const spAb = (d.A || []).find(a => a.kind === 'SP'); const useful = p => !MTG.aiUseful || MTG.aiUseful(G, me, c, spAb, p);
    const bestThreat = oppPerms.filter(useful).reduce((m, p) => Math.max(m, effThreat(G, me, p, c, true)), 0);
    const oppCr = oppPerms.filter(p => MTG.isCreature(G, p));
    if (MTG.isCreature(G, c)) { s += value(G, c) + eventGain(G, me, { type: 'etb', card: c }); if (kw(G, c, 'Haste') && G.turn.step === 'main1') s += 2; if (kw(G, c, 'Haste') && G.turn.step === 'main2') s -= 2; }
    else if (MTG.hasType(G, c, 'Planeswalker')) s += 6 + (d.loyalty || 0);
    else if (!MTG.hasType(G, c, 'Instant') && !MTG.hasType(G, c, 'Sorcery')) {   // artefato/encantamento/batalha
      const myCr = G.bf.filter(id => C(G, id).ctl === me && MTG.isCreature(G, C(G, id))).length;
      const anthem = (d.S || []).some(st => st.p.Mode === 'Continuous' && /Creature\.YouCtrl|Creature\.Other\+YouCtrl/.test(st.p.Affected || '') && (st.p.AddPower || st.p.AddKeyword));
      if (anthem) s += myCr * 1.6;
      if (MTG.hasType(G, c, 'Equipment')) s += myCr ? 2 : -1;
      s += (d.Tr || []).length * 1.5 + (d.S || []).length;
      if (prof.handHate && /hand/i.test(d.oracle || '')) s += 3;
    }
    const sp = (d.A || []).find(a => a.kind === 'SP') || null; const spp = sp ? sp.p : {};
    const removal = apis.some(a => ['Destroy', 'DealDamage', 'ChangeZone', 'Sacrifice', 'DestroyAll', 'Fight'].includes(a)) && !MTG.isCreature(G, c) && !MTG.hasType(G, c, 'Planeswalker') && (/Battlefield/.test(spp.Origin || 'Battlefield') || apis[0] !== 'ChangeZone');
    if (removal) {
      if (apis[0] === 'DealDamage' && /Player|Any/.test(spp.ValidTgts || '')) {
        const n = numOf(spp.NumDmg); const face = opps.some(p => lifeOf(G, p) <= n);
        const kill = oppCr.filter(p => tg(G, p) <= n && useful(p)).reduce((m, p) => Math.max(m, effThreat(G, me, p, c, true)), 0);
        s = face ? 60 : (kill ? s + 3 + kill : (lifeOf(G, opps[0]) <= n * 2 ? s : -20));
        if (!face && isInstantish(G, c) && kill < 5) s -= 4;   // queima instantânea: espera um alvo melhor ou o turno do oponente
      } else if (apis.includes('DestroyAll') || /All$/.test(apis[0])) {
        const myV = G.bf.map(id => C(G, id)).filter(p => p.ctl === me && MTG.isCreature(G, p)).reduce((a, p) => a + value(G, p), 0);
        const opV = oppCr.reduce((a, p) => a + value(G, p), 0); s = opV - myV * 1.2 + 2;
      } else s = oppPerms.length && bestThreat > 0 ? s + 3 + bestThreat : -50;
      if (removal && isInstantish(G, c) && s > 0 && s < 60) s -= 3;   // remoção instantânea: prefere usar no combate/fim do turno do oponente
    }
    if (apis.includes('Discard') && apis[0] === 'Discard') { const h = MTG.P(G, opps[0]).hand.length; s = h ? s + 2 + (prof.handHate ? 4 : 0) + eventGain(G, me, { type: 'oppdiscard', n: 1 }) : -50; }
    if (apis[0] === 'Draw') s += 2;
    if (apis[0] === 'GainLife') s += eventGain(G, me, { type: 'gain', n: numOf(spp.LifeAmount) });
    if (apis[0] === 'Token') s += 2 + numOf(spp.TokenAmount) * (1 + (prof.deathPay ? 1 : 0));
    if (apis[0] === 'Pump' && !MTG.isCreature(G, c)) s = -10;   // truques de combate ficam para o combate
    s += eventGain(G, me, { type: 'cast', card: c });
    // motor de combo primeiro: a permanente cujos gatilhos as outras cartas da mão vão disparar (Tremores de Impacto antes das fichas)
    if (!MTG.hasType(G, c, 'Instant') && !MTG.hasType(G, c, 'Sorcery')) { const hand = MTG.P(G, me).hand.filter(id => id !== c.id).map(id => C(G, id));
      (d.Tr || []).forEach(t => { if (/^Card\.Self$/.test(t.p.ValidCard || '')) return;
        const per = Math.max(0.8, abGain(G, me, c, svarLine(c, t.p.Execute) || { api: '', p: {} }, 1));
        if (t.p.Mode === 'ChangesZone' && /Battlefield/.test(t.p.Destination || '') && !/Battlefield/.test(t.p.Origin || '')) s += per * (1 + hand.reduce((n, h) => n + (MTG.isCreature(G, h) ? 1 : spellApis(h.def).includes('Token') ? Math.max(1, numOf(((h.def.A || []).find(a => a.kind === 'SP') || { p: {} }).p.TokenAmount)) : 0), 0));
        if (t.p.Mode === 'SpellCast') s += per * 0.8 * hand.filter(h => !MTG.hasType(G, h, 'Land')).length;
        if (t.p.Mode === 'ChangesZone' && t.p.Origin === 'Battlefield') s += 0.6 * G.bf.filter(id => C(G, id).ctl === me && MTG.isCreature(G, C(G, id))).length; }); }
    if (MTG.isCreature(G, c) && kw(G, c, 'Flash') && MTG.isActive(G, me)) s -= 6;
    // lampejo que anula ao entrar (Sílfide Magioclasta): no meu turno não tem o que anular — guarda para a mágica do oponente
    if (MTG.isCreature(G, c) && kw(G, c, 'Flash') && MTG.isActive(G, me) && (d.Tr || []).some(t => /Self/.test(t.p.ValidCard || '') && /Battlefield/.test(t.p.Destination || '') && (svarLine(c, t.p.Execute) || {}).api === 'Counter') && !G.stack.some(so => !mine(G, me, so.ctl))) s -= 30;   // lampejo: guarda para o fim do turno do oponente
    const lifeCost = sp && /PayLife<(\d+)>/.exec(sp.p.Cost || ''); if (lifeCost) s -= +lifeCost[1] * (lifeOf(G, me) <= 8 ? 2.5 : 0.3);   // Thoughtseize, etc. com pouca vida
    if (x.how === 'phyrexian' || /\/P/.test(JSON.stringify(c.def.cost || {}))) s -= lifeOf(G, me) <= 8 ? 4 : 0;
    return s;
  }
  /* ---------- valor de ativar uma habilidade agora ---------- */
  function actScore(G, me, o, ctx) {
    const { c, ab } = o; const cost = MTG.forge.parseCost(ab.p.Cost); let pen = 0, gain = 0;
    if (ab.api === 'Mana') return -99;
    const sacTarget = ctx.underFire;
    for (const part of cost.parts) {
      if (part.k === 'Sac') {
        if (/CARDNAME/.test(part.v)) { pen += sacTarget.has(c.id) ? 0 : value(G, c); gain += eventGain(G, me, { type: 'dies', card: c }) + eventGain(G, me, { type: 'sac', card: c }); }
        else { const cand = G.bf.map(id => C(G, id)).filter(x => x.ctl === me && x.id !== c.id && (() => { try { return MTG.matchCard(G, x, part.v, { src: c, you: me }); } catch (e) { return false; } })());
          if (!cand.length) return -99; const vict = cand.find(x => sacTarget.has(x.id)) || cand.sort((a, b) => value(G, a) - value(G, b))[0];
          pen += sacTarget.has(vict.id) ? 0 : value(G, vict); gain += eventGain(G, me, { type: 'dies', card: vict }) + eventGain(G, me, { type: 'sac', card: vict }); }
      }
      if (part.k === 'PayLife') pen += (+part.n || 1) * (lifeOf(G, me) <= 6 ? 1.5 : 0.35);
      if (part.k === 'Discard') pen += (+part.n || 1) * 2;
      if (part.k === 'Exile' || part.k === 'ExileFromGrave') pen += 0.3;
    }
    if (cost.tap && MTG.isCreature(G, c) && !c.sick && MTG.isActive(G, me) && G.turn.step === 'main1') pen += pw(G, c) * 0.7;
    if (cost.mana) pen += 0.25 * (cost.mana.g + cost.mana.s.length);
    gain += abGain(G, me, c, ab, 0);
    if (ab.api === 'Animate' && ab.p.ValidTgts && ab.p.Power != null) {   // animar OUTRA permanente (Cajado Negro): vale pelo tamanho que ela ganha, se houver alvo que melhore
      const P0 = numOf(ab.p.Power), T0 = numOf(ab.p.Toughness);
      const cand = G.bf.map(id => C(G, id)).filter(x => x.ctl === me && x.id !== c.id && (() => { try { return MTG.matchCard(G, x, ab.p.ValidTgts, { src: c, you: me }); } catch (e) { return false; } })() && (!MTG.isCreature(G, x) || (MTG.ch(G, x).p || 0) < P0));
      if (!cand.length) return -9;
      const durable = /UntilUntaps|Permanent|UntilHostLeavesPlay/.test(ab.p.Duration || '');
      gain += durable ? P0 * 1.1 + T0 * 0.4 : (G.turn.step === 'main1' && !G.flags.attacked ? P0 * 0.6 : 0);
    }
    if (ab.api === 'DealDamage' && ab.p.ValidTgts) {   // dano: só vale se mata algo, se fecha o jogo ou se o oponente já está baixo (Comandante da Prole sacrificando para nada)
      const n = numOf(ab.p.NumDmg); const v = String(ab.p.ValidTgts); const toCr = /Any|Creature/.test(v), toPw = /Any|Planeswalker/.test(v), toPl = /Any|Player|Opponent/.test(v);
      const opps = oppsOf(G, me); const ol = Math.min(...opps.map(o => lifeOf(G, o)));
      const kill = G.bf.map(id => C(G, id)).filter(x => !mine(G, me, x.ctl) && ((toCr && MTG.isCreature(G, x) && tg(G, x) <= n && !kw(G, x, 'Indestructible')) || (toPw && MTG.hasType(G, x, 'Planeswalker') && (x.ctr.LOYALTY || 0) <= n)) && !kw(G, x, 'Hexproof') && !kw(G, x, 'Shroud'))
        .reduce((m, x) => Math.max(m, threat(G, me, x) + 2), 0);
      const face = toPl ? (ol <= n ? 60 : ol <= 6 ? n * 1.5 : ol <= 10 ? n * 0.8 : n * 0.3) : 0;
      gain += Math.max(kill, face) - n * 1.5;
    }
    if (ab.api === 'Pump' || ab.api === 'PumpAll') gain = G.combat ? gain + 1.5 : -5;   // bombas só no combate
    if (ab.api === 'Regenerate') { const tgt = /Self|CARDNAME/.test(ab.p.Defined || 'Self') ? c : null; return (tgt ? sacTarget.has(tgt.id) : sacTarget.size) ? value(G, tgt || c) + 1 - pen : -9; }   // regenerar só quando vai morrer
    if (ab.api === 'ChangeZone' && /Land/.test(ab.p.ChangeType || '') && /Library/.test(ab.p.Origin || '')) {   // buscar terreno (fetch, mapa): só se a vida aguenta e o terreno faz falta
      const lifeC = cost.parts.filter(p => p.k === 'PayLife').reduce((a, p) => a + (+p.n || 1), 0);
      if (lifeC && lifeOf(G, me) <= 6) return -9;
      gain = 3 + (lifeC ? 0 : 1);
      // Mapa da Expedição e afins: buscar a peça do Tron que falta vale muito; e sacrificar o próprio mapa é o propósito dele
      const prof = profile(G, me); const P0 = MTG.P(G, me);
      const have = new Set([...G.bf.map(id => C(G, id)).filter(x => x.ctl === me).map(x => x.n), ...P0.hand.map(id => C(G, id).n)]);
      const missing = prof.tron && ["Urza's Tower", "Urza's Mine", "Urza's Power Plant"].some(n => !have.has(n) && P0.lib.some(id => C(G, id).n === n)) && (!ab.p.ChangeType || /Land/.test(ab.p.ChangeType));
      const handLands = P0.hand.filter(id => MTG.hasType(G, C(G, id), 'Land')).length;
      if (missing) gain += 9; if (!handLands) gain += 2;
      if (cost.parts.some(p => p.k === 'Sac' && /CARDNAME/.test(p.v)) && !(c.def.types.types || []).includes('Land')) pen -= sacTarget.has(c.id) ? 0 : value(G, c);
    }
    if (ab.api === 'Draw' && MTG.isActive(G, me) && G.turn.step === 'main1' && !cost.parts.some(p => p.k === 'Sac')) gain -= 1;   // comprar: melhor no fim do turno
    return gain - pen;
  }
  /* ---------- prioridade ---------- */
  function priority(G, me, q) {
    const M = mem(G, me);
    if (M.last && M.last.key === M.key) { const c = C(G, M.last.id); if (c && c.zone === M.last.zone) { M.failed.add(M.last.id + '|' + M.last.i); if (M.last.how) M.x[M.last.id] = (M.x[M.last.id] || 0) + 1; M.modeTry[M.last.id] = (M.modeTry[M.last.id] || 0) + 1; } }
    M.last = null;
    const r = priority2(G, me, q, M);
    if (r && (r.t === 'cast' || r.t === 'act')) { const c = C(G, r.id); M.last = { key: M.key, id: r.id, zone: c.zone, i: r.t === 'act' ? r.i : r.how, how: r.how }; if (r.t === 'act' && c.zone === 'bf') M.last.zone = '__act';
      if (r.t === 'act') { const k = r.id + '|' + r.i; M.uses[k] = (M.uses[k] || 0) + 1; if (M.uses[k] >= 4) M.failed.add(k); } }
    return r;
  }
  function priority2(G, me, q, M) {
    const L0 = MTG.legal(G, me);
    const L = { ...L0, casts: L0.casts.filter(x => !M.failed.has(x.id + '|' + x.how)), acts: L0.acts.filter(x => !M.failed.has(x.id + '|' + x.i)) }; const myTurn = MTG.isActive(G, me); const step = G.turn.step;
    const P = MTG.P(G, me); const opps = oppsOf(G, me); const prof = profile(G, me);
    const top = G.stack[G.stack.length - 1];
    const underFire = threatsOnStack(G, me);
    doomed(G, me).forEach(id => underFire.add(id));
    const acts = L.acts.map(x => { const c = C(G, x.id); const ab = (MTG.abilityList(G, c).find(a => String(a.i) === String(x.i)) || {}).a; return { x, c, ab }; }).filter(o => o.ab);
    const ctx = { underFire };
    // burn letal: a qualquer momento
    const burn = L.casts.filter(x => { const c = C(G, x.id); const sp = (c.def.A || []).find(a => a.kind === 'SP'); return sp && sp.api === 'DealDamage' && /Player|Any/.test(sp.p.ValidTgts || '') && (isInstantish(G, c) || (myTurn && (step === 'main1' || step === 'main2') && !top)); });
    const burnTot = burn.reduce((a, x) => a + numOf(((C(G, x.id).def.A || []).find(a => a.kind === 'SP') || { p: {} }).p.NumDmg), 0);
    if (burn.length && opps.some(p => lifeOf(G, p) <= burnTot)) return { t: 'cast', id: burn[0].id, how: burn[0].how };
    // combo de sacrifício letal: drenos por morte × criaturas que dá para sacrificar ≥ vida do oponente
    { const dpd = drainPerDeath(G, me); const oppLife = Math.min(...opps.map(p => lifeOf(G, p)));
      if (dpd > 0) { const outlet = acts.find(o => { const cp = MTG.forge.parseCost(o.ab.p.Cost); return !cp.mana && !cp.tap && cp.parts.some(p => p.k === 'Sac' && /Creature/.test(p.v) && !/CARDNAME/.test(p.v)); });
        const fodder = G.bf.filter(id => C(G, id).ctl === me && MTG.isCreature(G, C(G, id))).length - (outlet ? 1 : 0);
        if (outlet && fodder > 0 && fodder * dpd >= oppLife && (!top || !mine(G, me, top.ctl))) { ctx.lethal = true; return { t: 'act', id: outlet.x.id, i: outlet.x.i }; } } }
    // laço infinito: Basking Broodscale equipado com a Espada do Grão-Vampiro + ficha de Prole Eldrazi (sacrificar → marcador → nova Prole)
    if (!top && myTurn && (step === 'main1' || step === 'main2')) {
      const brood = G.bf.map(id => C(G, id)).find(c => c.ctl === me && (c.def.Tr || []).some(t => t.p.Mode === 'CounterAddedOnce' && /Self/.test(t.p.ValidCard || '')) && G.bf.some(e => C(G, e).att === c.id && (C(G, e).def.Tr || []).some(t => t.p.Origin === 'Battlefield' && t.p.Destination === 'Graveyard' && /Creature/.test(t.p.ValidCard || ''))));
      const spawn = brood && L.mana.find(m => { const c = C(G, m.id); return c && c.tok && c.id !== brood.id && MTG.isCreature(G, c) && /Sac<1\/CARDNAME/.test(((MTG.abilityList(G, c).find(a => String(a.i) === String(m.i)) || {}).a || { p: {} }).p.Cost || ''); });
      if (M.loopT !== G.turn.n) { M.loopT = G.turn.n; M.loop = 0; }
      // cada Prole que morre dispara os drenos do oponente (Artista do Sangue, Celebrante Cruel): o laço me mataria
      const oppDrain = spawn ? opps.reduce((n, o) => n + drainPerDeath(G, o, C(G, spawn.id)), 0) : 0;
      const maxLoop = oppDrain > 0 ? Math.max(0, Math.min(6, Math.floor((lifeOf(G, me) - 12) / oppDrain))) : 24;
      if (spawn && M.loop < Math.min(24, maxLoop)) { M.loop++; return { t: 'mana', id: spawn.id, i: spawn.i }; }
    }
    // Chapeamento Craniano: depois dos bloqueios, passa para o atacante sem bloqueio
    if (!top && myTurn && step === 'blockers' && G.combat) {
      const unb = Object.keys(G.combat.att).filter(id => !Object.values(G.combat.blk).some(l => (l || []).includes(id))).map(id => C(G, id)).filter(c => c && c.zone === 'bf');
      const mov = acts.find(o => o.ab.api === 'Attach' && MTG.forge.parseCost(o.ab.p.Cost).mana && !/Equip/i.test(String(o.x.i)) && unb.length && !unb.some(u => o.c.att === u.id) && (o.c.def.S || []).some(st => /AddPower/.test(JSON.stringify(st.p))));
      if (mov) { M.failed.add(mov.x.id + '|' + mov.x.i); M.plateTo = unb.sort((a, b) => pw(G, b) - pw(G, a))[0].id; return { t: 'act', id: mov.x.id, i: mov.x.i }; }
    }
    // pilha
    if (top) {
      if (mine(G, me, top.ctl)) return { t: 'pass' };
      // remoção do oponente numa permanente minha: sacrificar em resposta (dispara os gatilhos de morte) ou proteger
      if (underFire.size) {
        const regen = acts.find(o => o.ab.api === 'Regenerate' && actScore(G, me, o, ctx) > 0 && !(o.c.regen > 0)); if (regen) return { t: 'act', id: regen.x.id, i: regen.x.i };
        const sacs = acts.filter(o => (MTG.forge.parseCost(o.ab.p.Cost).parts || []).some(p => p.k === 'Sac')).map(o => [actScore(G, me, o, ctx), o]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
        if (sacs.length) return { t: 'act', id: sacs[0][1].x.id, i: sacs[0][1].x.i };
        const prot = L.casts.find(x => { const c = C(G, x.id); const sp = (c.def.A || []).find(a => a.kind === 'SP'); return sp && isInstantish(G, c) && /Pump|Protection|ProtectionAll/.test(sp.api) && /Hexproof|Indestructible|Protection|Shroud/.test(JSON.stringify(sp.p)); });
        if (prot) return { t: 'cast', id: prot.id, how: prot.how };
      }
      const tc = C(G, top.card || top.src); const tv = top.kind === 'spell' && tc ? (MTG.ch(G, tc).mv || 0) : 0;
      const ctr = L.casts.find(x => { const c = C(G, x.id); return (spellApis(c.def).includes('Counter') || (kw(G, c, 'Flash') && (c.def.Tr || []).some(t => /Self/.test(t.p.ValidCard || '') && t.p.Destination === 'Battlefield' && (svarLine(c, t.p.Execute) || {}).api === 'Counter'))) && x.how !== 'evoke'; });
      const bad = top.kind === 'spell' && (tv >= 3 || underFire.size || (tc && (MTG.isCreature(G, tc) || MTG.hasType(G, tc, 'Planeswalker')) && value(G, tc) >= 5));
      if (ctr && top.kind === 'spell' && (tv >= 2 || bad)) return { t: 'cast', id: ctr.id, how: ctr.how };
      // habilidade que anula (Kozilek, a Grande Distorção: descarte carta de valor X → anula mágica de valor X)
      const actr = top.kind === 'spell' && (tv >= 2 || bad) && acts.find(o => o.ab.api === 'Counter' && o.ab.p.TargetType === 'Spell' && !M.failed.has(o.x.id + '|' + o.x.i + '|' + top.id));
      if (actr) { M.failed.add(actr.x.id + '|' + actr.x.i + '|' + top.id); M.ctrTop = top.id; return { t: 'act', id: actr.x.id, i: actr.x.i }; }
      return { t: 'pass' };
    }
    const main = myTurn && (step === 'main1' || step === 'main2');
    if (main) {
      // 0) antes de baixar terreno: se um Mapa/busca acha a peça do Tron que falta, busca primeiro (para baixar a peça neste turno)
      if (L.lands.length && prof.tron) {
        const haveT = new Set([...G.bf.map(id => C(G, id)).filter(c => c.ctl === me).map(c => c.n), ...P.hand.map(id => C(G, id).n)]);
        const miss = ["Urza's Tower", "Urza's Mine", "Urza's Power Plant"].filter(n => !haveT.has(n) && P.lib.some(id => C(G, id).n === n));
        if (miss.length) { const tut = acts.find(o => o.ab.api === 'ChangeZone' && /Library/.test(o.ab.p.Origin || '') && /Hand/.test(o.ab.p.Destination || '') && /Land/.test(o.ab.p.ChangeType || '') && actScore(G, me, o, ctx) > 0);
          if (tut) return { t: 'act', id: tut.c.id, i: tut.x.i }; }
      }
      // 1) terreno: peça do Tron que falta, Templo com Eldrazi na mão, a cor que falta
      if (L.lands.length) {
        const need = new Set(); P.hand.forEach(id => { const c = C(G, id); if (!MTG.hasType(G, c, 'Land')) (c.def.colors || []).forEach(k => need.add(k)); });
        const have = new Set(G.bf.map(id => C(G, id)).filter(c => c.ctl === me).map(c => c.n));
        const score = id => { const c = C(G, id); const d = c.def; const prod = JSON.stringify(d.A.filter(a => a.api === 'Mana').map(a => a.p.Produced)); let s = 0;
          need.forEach(k => { if (prod.includes(k) || /Any|Combo/.test(prod)) s += 2; });
          if (/^Urza's/.test(c.n) && !have.has(c.n)) s += 5;
          if (c.n === 'Eldrazi Temple' && P.hand.some(h => /Eldrazi/.test((C(G, h).def.types.sub || []).join(' ')))) s += 3;
          if (/enters.*tapped|entra virad/i.test(d.oracle + (d.ptOracle || ''))) s -= G.turn.n > 3 ? 1.5 : 0.5;
          if (d.A.some(a => a.api !== 'Mana')) s += 0.5;
          return s; };
        const best = L.lands.slice().sort((a, b) => score(b) - score(a))[0];
        return { t: 'land', id: best };
      }
      // 2) mágicas: a de maior valor agora (gatilhos das minhas permanentes contam)
      const scored = L.casts.map(x => { let s; try { s = castScore(G, me, x, ctx); } catch (e) { s = 0; } return [s, x]; }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
      // 3) habilidades: planeswalker, tripular, equipar, motores de combo
      const pwA = acts.filter(o => o.ab.p.Planeswalker);
      if (pwA.length && (!scored.length || scored[0][0] < 8)) {
        const oppAtk = G.bf.map(id => C(G, id)).filter(c => opps.includes(c.ctl) && MTG.isCreature(G, c)).reduce((a, c) => a + pw(G, c), 0);
        const oppPerms = G.bf.map(id => C(G, id)).filter(p => opps.includes(p.ctl) && !MTG.hasType(G, p, 'Land'));
        const sc = o => { const cost = String(o.ab.p.Cost || ''); const mP = cost.match(/AddCounter<(\d+)\/LOYALTY>/), mM = cost.match(/SubCounter<(\w+)\/LOYALTY>/); const loy = o.c.ctr.LOYALTY || 0;
          let v = abGain(G, me, o.c, o.ab, 0);
          if (mP) v += 1.5 + (oppAtk >= loy ? 1.5 : 0);
          if (mM) { const n = mM[1] === 'X' ? Math.max(1, loy - 1) : +mM[1]; if (n >= loy && !o.ab.p.Ultimate) v -= 4; else if (o.ab.p.Ultimate) v += 8; else v -= n * 0.5; if (['Destroy', 'ChangeZone', 'DealDamage', 'ChangeZoneAll', 'DestroyAll'].includes(o.ab.api)) v += oppPerms.length ? 3 : -6; }
          if (/0\/LOYALTY/.test(cost)) v += 0.5;
          // virar criatura (Gideon): só vale antes do combate e se puder atacar neste turno
          if (o.ab.api === 'Animate' && /Self/.test(o.ab.p.Defined || 'Self') && o.ab.p.Power && (step !== 'main1' || G.flags.attacked || o.c.sick)) v -= 6;
          return v; };
        const best = pwA.map(o => [sc(o), o]).sort((a, b) => b[0] - a[0])[0];
        if (best) { M.failed.add(best[1].x.id + '|' + best[1].x.i); return { t: 'act', id: best[1].x.id, i: best[1].x.i }; }
      }
      // mana bem usada: duas mágicas de 2 valem mais que uma de 3 deixando mana parada
      if (scored.length > 1 && AIW.knap !== 0) { try {
        const avail = MTG.potentialMana(G, me, {}); const cand = scored.slice(0, 8).map(([sc, x]) => [sc, x, MTG.ch(G, C(G, x.id)).mv || 0]).filter(([, , mv]) => mv <= avail);
        let best = [scored[0][0], [scored[0][1]]];
        const rec = (i, left, tot, set) => { if (tot > best[0] + 1.5 && set.length) best = [tot, set.slice()]; if (i >= cand.length) return; const [sc, x, mv] = cand[i];
          if (mv <= left && !set.some(y => y.id === x.id)) { set.push(x); rec(i + 1, left - mv, tot + sc, set); set.pop(); } rec(i + 1, left, tot, set); };
        rec(0, avail, 0, []);
        if (best[1][0] !== scored[0][1]) { const pick = best[1].slice().sort((a, b) => (MTG.isCreature(G, C(G, b.id)) ? 1 : 0) - (MTG.isCreature(G, C(G, a.id)) ? 1 : 0))[0]; if (pick) return { t: 'cast', id: pick.id, how: pick.how }; }
      } catch (e) { } }
      if (scored.length) return { t: 'cast', id: scored[0][1].id, how: scored[0][1].how };
      const fu = acts.find(o => o.ab.api === 'TurnFaceUp' && o.c.fdDef && value(G, Object.assign(Object.create(o.c), { def: o.c.fdDef, fd: false })) > value(G, o.c) + 0.5);
      if (fu) { M.failed.add(fu.x.id + '|' + fu.x.i); return { t: 'act', id: fu.x.id, i: fu.x.i }; }   // desvirar a manifestada que vale mais que uma 2/2
      const comp = acts.find(o => o.ab.api === 'CompanionHand');
      if (comp) { M.failed.add(comp.x.id + '|' + comp.x.i); return { t: 'act', id: comp.x.id, i: comp.x.i }; }
      const myCreatures = G.bf.map(id => C(G, id)).filter(c => c.ctl === me && MTG.isCreature(G, c));
      const crewA = acts.find(o => o.ab.crew && step === 'main1' && !MTG.isCreature(G, o.c) && !o.c.sick);
      if (crewA) { const set = crewPick(G, me, crewA.c, crewA.ab.crew); const lost = set.filter(x => !x.sick).reduce((n, x) => n + (MTG.ch(G, x).p || 0), 0);
        if (set.length && (MTG.ch(G, crewA.c).p || 0) > lost) { M.failed.add(crewA.x.id + '|' + crewA.x.i); return { t: 'act', id: crewA.x.id, i: crewA.x.i }; } }
      const equip = acts.find(o => o.ab.api === 'Attach' && /Equip/i.test(String(o.x.i) + (o.ab.p.SpellDescription || '')) && !o.c.att && myCreatures.length);
      if (equip && step === 'main1') { M.failed.add(equip.x.id + '|' + equip.x.i); return { t: 'act', id: equip.x.id, i: equip.x.i }; }
      const gen = acts.filter(o => !o.ab.p.Planeswalker && !o.ab.crew && o.ab.api !== 'Attach' && o.ab.api !== 'CompanionHand').map(o => { let s; try { s = actScore(G, me, o, ctx); } catch (e) { s = -9; } return [s, o]; }).filter(([s]) => s > 1).sort((a, b) => b[0] - a[0]);
      if (gen.length && (step === 'main1' ? !/Draw|Token/.test(gen[0][1].ab.api) || gen[0][0] > 3 : true)) return { t: 'act', id: gen[0][1].x.id, i: gen[0][1].x.i };
      return { t: 'pass' };
    }
    // vez do oponente / combate
    const inCombat = G.combat && Object.keys(G.combat.att).length;
    if (!myTurn && inCombat && (step === 'blockers' || step === 'attackers')) {   // remoção no atacante mais perigoso
      const rem = L.casts.find(x => { const c = C(G, x.id); return isInstantish(G, c) && !MTG.isCreature(G, c) && spellApis(c.def).some(a => ['Destroy', 'DealDamage', 'ChangeZone'].includes(a)) && x.how !== 'evoke' && remWorth(G, me, c, true) > 0; });
      if (rem) return { t: 'cast', id: rem.id, how: rem.how };
    }
    if (inCombat && step === 'blockers') { const regen = acts.find(o => o.ab.api === 'Regenerate' && !(o.c.regen > 0) && actScore(G, me, o, ctx) > 0); if (regen) return { t: 'act', id: regen.x.id, i: regen.x.i }; }
    if (inCombat && step === 'blockers') {   // truque de combate: bomba na minha criatura bloqueada / que bloqueia e perderia a luta
      const mineFight = Object.keys(G.combat.att).concat(Object.keys(G.combat.blk)).map(id => C(G, id)).filter(c => c && c.ctl === me && c.zone === 'bf');
      const losing = mineFight.some(c => { const foes = G.combat.att[c.id] ? Object.entries(G.combat.blk).filter(([b, l]) => (l || []).includes(c.id)).map(([b]) => C(G, b)) : (G.combat.blk[c.id] || []).map(id => C(G, id)); return foes.some(f => f && pw(G, f) >= tg(G, c)); });
      if (losing) { const pump = L.casts.find(x => { const c = C(G, x.id); const sp = (c.def.A || []).find(a => a.kind === 'SP'); return sp && sp.api === 'Pump' && isInstantish(G, c) && !/^-/.test(String(sp.p.NumAtt || '')); }); if (pump) return { t: 'cast', id: pump.id, how: pump.how }; }
      const pumpAct = acts.filter(o => (o.ab.api === 'Pump' || o.ab.api === 'PumpAll') && losing).map(o => [actScore(G, me, o, ctx), o]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
      if (pumpAct.length) return { t: 'act', id: pumpAct[0][1].x.id, i: pumpAct[0][1].x.i };
    }
    if (!myTurn && step === 'end') {   // fim do turno do oponente: lampejo, comprar, criar fichas, remoção que sobrou, motores
      const fl = L.casts.map(x => { const c = C(G, x.id); const apis = spellApis(c.def); let s = -1;
        if (x.how === 'evoke' || x.how === 'alt') return [s, x];
        if (MTG.isCreature(G, c) && kw(G, c, 'Flash')) s = 5 + value(G, c);
        else if (apis[0] === 'Draw' || apis[0] === 'Token') s = 4;
        else if (['Destroy', 'ChangeZone', 'DealDamage'].includes(apis[0])) { const best = remWorth(G, me, c, false); s = best >= 4 ? best : -1; }
        return [s, x]; }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
      if (fl.length) return { t: 'cast', id: fl[0][1].id, how: fl[0][1].how };
      const gen = acts.filter(o => !o.ab.p.Planeswalker && !o.ab.crew && o.ab.api !== 'Attach' && !/Pump/.test(o.ab.api)).map(o => { let s; try { s = actScore(G, me, o, ctx); } catch (e) { s = -9; } return [s, o]; }).filter(([s]) => s > 1).sort((a, b) => b[0] - a[0]);
      if (gen.length) return { t: 'act', id: gen[0][1].x.id, i: gen[0][1].x.i };
    }
    return { t: 'pass' };
  }
  /* ---------- alvos ---------- */
  function targets(G, me, q) {
    const api = q.api || ''; let harm = (HARM.has(api) || (api === 'Pump' && q.neg)) && !(api === 'Pump' && !q.neg);
    // Aura que é maldição / rouba controle / prende (AttachAILogic do script: Visões de Brutalidade, Controlar a Mente…): vai no adversário
    { const asrc = q.src && C(G, q.src); const al = asrc && asrc.def && (asrc.def.SVar || {}).AttachAILogic; if (asrc && MTG.hasType(G, asrc, 'Aura') && /^(Curse|GainControl|KeepTapped)$/.test(al || '')) harm = true; }
    const inFight = id => G.combat && (G.combat.att[id] || G.combat.blk[id] || Object.values(G.combat.blk).some(l => (l || []).includes(id)));
    const underFire = threatsOnStack(G, me);
    // alvos do oponente que uma mágica/habilidade minha já na pilha vai remover: não desperdiça o segundo efeito no mesmo alvo
    const myHit = new Set(); G.stack.forEach(so => { if (!mine(G, me, so.ctl) || !so.ab || (q.src && (so.card === q.src || so.src === q.src) && !so.targets)) return; const ap = so.ab.api;
      if (!['Destroy', 'DealDamage', 'ChangeZone', 'Sacrifice'].includes(ap)) return;
      (so.targets || []).forEach(t => { const tc = t.c && C(G, t.c); if (!tc || mine(G, me, tc.ctl) || tc.zone !== 'bf') return;
        if (ap === 'DealDamage') { const n = numOf((so.ab.p || {}).NumDmg); if (!(MTG.isCreature(G, tc) && n >= tg(G, tc))) return; }
        myHit.add(tc.id); }); });
    const score = t => {
      if (t.p) { const mineP = mine(G, me, t.p); if (api === 'Manifest') return t.p === me ? 10 : mineP ? 2 : 6;   // Kozilek: eu (viram 5/4) e um oponente (perde cards da mão); compro por card
        if (['Token', 'Draw', 'Scry', 'GainLife', 'Surveil'].includes(api)) return mineP ? 10 : -10; if (api === 'Mill') return mineP ? -3 : 4; return harm ? (mineP ? -10 : 6) : (mineP ? 5 : -5); }
      if (t.s) { const so = G.stack.find(x => x.id === t.s); return so && !mine(G, me, so.ctl) ? 8 + (underFire.size ? 4 : 0) : -10; }
      const c = C(G, t.c); if (!c) return -99; const own = mine(G, me, c.ctl);
      if (harm && !own && q.useless && q.useless.includes(c.id)) return -60;   // a mágica não faria nada nele (Empurrão Fatal sem revolta)
      if (harm) {
        if (c.zone !== 'bf') return own ? -value(G, c) : value(G, c);   // exilar do cemitério do oponente
        if (own) return -10 - value(G, c) + (c.tok ? 4 : 0);
        if (myHit.has(c.id) && AIW.myhit !== 0) return -7;
        const srcC = q.src ? C(G, q.src) : null; const et = effThreat(G, me, c, srcC, !!(srcC && G._casting === srcC.id));
        if (et === -Infinity) return -60;   // a mágica seria anulada (não tenho carta para descartar / mana para o resguardo)
        let s = et;
        if (api === 'DealDamage' || (api === 'Pump' && q.neg)) {
          const n = q.amt != null ? q.amt : 3;
          if (MTG.isCreature(G, c)) { if (tg(G, c) <= n && !kw(G, c, 'Indestructible')) s += 3; else if (!inFight(c.id)) return -6; else s -= 8; }   // dano que não mata (Ulamog 10/10) fora do combate: melhor no rosto
          else if (MTG.hasType(G, c, 'Planeswalker')) s += (c.ctr.LOYALTY || 0) <= n ? 4 : 1;
        }
        if (api === 'Destroy' && kw(G, c, 'Indestructible')) s -= 20;
        return s;
      }
      if (c.zone !== 'bf') return own ? value(G, c) : -value(G, c);   // devolver do meu cemitério
      if (!own) return -5;
      let s = 5 + value(G, c); if (inFight(c.id)) s += 4; if (underFire.has(c.id)) s += 6;
      if (api === 'Attach') { const M = mem(G, me); if (M.plateTo === c.id) s += 30; if (G.combat && G.combat.att[c.id] && !Object.values(G.combat.blk).some(l => (l || []).includes(c.id))) s += 8; if (c.sick && !kw(G, c, 'Haste') && !G.combat) s -= 3; if (kw(G, c, 'Flying') || kw(G, c, 'Unblockable')) s += 2; }
      return s;
    };
    let cands = q.cands.slice().sort((a, b) => score(b) - score(a));
    if (api === 'DealDamage') {   // queimar: criatura que morre de verdade, planeswalker que zera, ou a cara do adversário
      const n = q.amt != null ? q.amt : 3;
      const face = q.cands.find(t => t.p && !mine(G, me, t.p));
      const lethalFace = face && lifeOf(G, face.p) <= n;
      const goodC = cands.find(t => t.c && !mine(G, me, C(G, t.c).ctl) && score(t) > 4);
      if (lethalFace) cands = [face, ...cands.filter(x => x !== face)];
      else if (goodC) cands = [goodC, ...cands.filter(x => x !== goodC)];
      else if (face) cands = [face, ...cands.filter(x => x !== face)];
    }
    const good = cands.filter(t => score(t) > 0);
    let n = Math.max(q.min, Math.min(q.max, good.length || q.min)); if (n > cands.length) n = cands.length;
    return { tg: cands.slice(0, n) };
  }
  /* ---------- combate ---------- */
  const firstS = (G, c) => kw(G, c, 'First Strike') || kw(G, c, 'Double Strike');
  function fight(G, a, b) {   // a ataca, b bloqueia: quem morre
    const pa = pw(G, a), pb = pw(G, b), ta = tg(G, a), tb = tg(G, b);
    const kills = (x, px, y, ty) => (px >= ty || (kw(G, x, 'Deathtouch') && px > 0)) && !kw(G, y, 'Indestructible');
    let aDies = kills(b, pb, a, ta), bDies = kills(a, pa, b, tb);
    if (firstS(G, a) && !firstS(G, b) && bDies) aDies = false;
    if (firstS(G, b) && !firstS(G, a) && aDies) bDies = false;
    return { aDies, bDies };
  }
  function attackers(G, me, q) {
    if (AIW.noatk) return { decl: {} };
    const opps = oppsOf(G, me); const target = q.targets.find(t => t.p && opps.includes(t.p)) || q.targets[0];
    const oppCr = G.bf.map(id => C(G, id)).filter(c => opps.includes(c.ctl) && MTG.isCreature(G, c));
    const blockers = oppCr.filter(c => !c.tap);
    const atk = q.cands.map(id => C(G, id)).filter(c => pw(G, c) > 0 || kw(G, c, 'Infect'));
    const canB = (b, a) => { try { return MTG.canBlock(G, b, a); } catch (e) { return true; } };
    const oppLife = lifeOf(G, target && target.p ? target.p : opps[0]);
    const infect = c => kw(G, c, 'Infect');
    // dano que passa se o oponente bloquear do melhor jeito (cada bloqueador para o maior atacante que consegue)
    const through = list => { const used = new Set(); let dmg = 0, poison = 0;
      list.slice().sort((x, y) => pw(G, y) - pw(G, x)).forEach(a => { const b = blockers.find(b => !used.has(b.id) && canB(b, a) && !(kw(G, a, 'Menace'))); if (b) { used.add(b.id); if (kw(G, a, 'Trample')) dmg += Math.max(0, pw(G, a) - tg(G, b)); } else if (infect(a)) poison += pw(G, a); else dmg += pw(G, a) * (kw(G, a, 'Double Strike') ? 2 : 1); });
      return { dmg, poison }; };
    const tm = MTG.teamOf(G, target && target.p ? target.p : opps[0]);
    const allIn = through(atk); const lethal = allIn.dmg >= oppLife || tm.poison + allIn.poison >= (G.mode === '2hg' ? 15 : 10);
    const decl = {};
    atk.forEach(a => {
      const bs = blockers.filter(b => canB(b, a));
      if (lethal || !bs.length) { decl[a.id] = target; return; }
      let ok = true;
      const ahead = lifeOf(G, me) >= oppLife + 6 || blockers.length + 1 < atk.length;
      for (const b of bs) { const f = fight(G, a, b); if (f.aDies && !f.bDies) { ok = false; break; } if (f.aDies && f.bDies && value(G, b) * (ahead ? 1.6 : 1) + 0.5 < value(G, a)) { ok = false; break; } }
      if (bs.length >= 2 && !kw(G, a, 'Menace')) { const two = bs.slice().sort((x, y) => pw(G, y) - pw(G, x)).slice(0, 2); if (pw(G, two[0]) + pw(G, two[1]) >= tg(G, a) && !kw(G, a, 'Indestructible') && value(G, a) > 4 && !two.some(b => fight(G, a, b).bDies)) ok = false; }
      if (ok) decl[a.id] = target;
    });
    // ataque em grupo: simula os bloqueios do oponente (com a mesma lógica de bloqueio do bot) e acrescenta/retira atacantes
    // enquanto o resultado melhora — com mais atacantes que bloqueadores, alguns passam mesmo que cada um sozinho fosse barrado
    if (!lethal && atk.length && !root.__aiNoGroup) {
      const oppId = target && target.p ? target.p : opps[0];
      const simScore = set => {
        const ids = Object.keys(set); if (!ids.length) return 0;
        const allowed = {}; blockers.forEach(b => { const l = ids.filter(id => canB(b, C(G, id))); if (l.length) allowed[b.id] = l; });
        let bd = {}; try { bd = blockersFn(G, oppId, { kind: 'blockers', allowed, attackers: ids }).decl || {}; } catch (e) { bd = {}; }
        const byAt = {}; Object.entries(bd).forEach(([b, at]) => { (byAt[at] = byAt[at] || []).push(C(G, b)); });
        let dmg = 0, myLoss = 0, opLoss = 0;
        ids.forEach(id => { const a = C(G, id); const bs = byAt[id] || [];
          if (!bs.length) { dmg += pw(G, a) * (kw(G, a, 'Double Strike') ? 2 : 1); return; }
          let left = pw(G, a); let aDead = false; const tot = bs.reduce((x, b) => x + pw(G, b), 0);
          if ((tot >= tg(G, a) || bs.some(b => kw(G, b, 'Deathtouch'))) && !kw(G, a, 'Indestructible') && !(firstS(G, a) && bs.every(b => fight(G, a, b).bDies && !firstS(G, b)))) aDead = true;
          bs.forEach(b => { const need = kw(G, a, 'Deathtouch') ? 1 : tg(G, b); if (left >= need && !kw(G, b, 'Indestructible')) { opLoss += value(G, b); left -= need; } });
          if (kw(G, a, 'Trample')) dmg += Math.max(0, left);
          if (aDead) myLoss += value(G, a); });
        const ol = Math.max(1, oppLife); const dw = AIW.dw + AIW.dk / ol;   // dano vale mais quanto mais perto de matar
        // quem atacou e virou não bloqueia no turno do oponente: pesa o contra-ataque
        const myLife = lifeOf(G, me); const def = G.bf.map(id => C(G, id)).filter(c => c.ctl === me && MTG.isCreature(G, c) && !c.tap && (!set[c.id] || kw(G, c, 'Vigilance')));
        const used = new Set(); let back = 0; oppCr.slice().sort((x, y) => pw(G, y) - pw(G, x)).forEach(o => { const b = def.find(b => !used.has(b.id) && canB(b, o)); if (b) used.add(b.id); else back += pw(G, o); });
        const backPen = back >= myLife ? 99 : back * (myLife <= 10 ? AIW.bl : AIW.bh);
        return dmg * dw + opLoss - myLoss * 1.05 - backPen;
      };
      const climb = start => { let cur = { ...start }, best = simScore(cur);
        for (let round = 0; round < 3; round++) { let moved = false;
          for (const a of atk) { const t2 = { ...cur }; if (t2[a.id]) delete t2[a.id]; else t2[a.id] = target; const sc = simScore(t2); if (sc > best + 0.25) { best = sc; cur = t2; moved = true; } }
          if (!moved) break; }
        return [best, cur]; };
      const allD = {}; atk.forEach(a => { allD[a.id] = target; });
      const r0 = climb(decl); const r1 = atk.length <= 8 ? climb(allD) : r0; const r2 = atk.length <= 8 ? climb({}) : r0;
      const cur = [r0, r1, r2].sort((x, y) => y[0] - x[0])[0][1];
      Object.keys(decl).forEach(k => delete decl[k]); Object.assign(decl, cur);
    }
    // defesa: não deixa o contra-ataque do oponente me matar
    if (!lethal) {
      const myLife = lifeOf(G, me);
      const keep = () => G.bf.map(id => C(G, id)).filter(c => c.ctl === me && MTG.isCreature(G, c) && !c.tap && (!decl[c.id] || kw(G, c, 'Vigilance')));
      const danger = () => { const def = keep(); const used = new Set(); let dmg = 0; oppCr.slice().sort((x, y) => pw(G, y) - pw(G, x)).forEach(o => { const b = def.find(b => !used.has(b.id) && canB(b, o)); if (b) used.add(b.id); else dmg += pw(G, o); }); return dmg; };
      let guard = 0;
      while (danger() >= myLife && guard++ < 20) {
        const list = Object.keys(decl).map(id => C(G, id)).filter(c => !kw(G, c, 'Vigilance')).sort((x, y) => (tg(G, y) + pw(G, y) * 0.5) - (tg(G, x) + pw(G, x) * 0.5));
        if (!list.length) break; delete decl[list[0].id];
      }
    }
    // planeswalker do oponente: manda atacantes suficientes para zerar a lealdade (quando não é ataque letal)
    if (!lethal) q.targets.filter(t => t.c).map(t => C(G, t.c)).filter(Boolean).sort((a, b) => (b.ctr.LOYALTY || 0) - (a.ctr.LOYALTY || 0)).forEach(p => {
      const need = p.ctr.LOYALTY || 0; let got = 0;
      Object.keys(decl).filter(id => decl[id] === target).map(id => C(G, id)).sort((a, b) => pw(G, b) - pw(G, a)).forEach(c => { if (got < need) { decl[c.id] = { c: p.id }; got += pw(G, c); } });
    });
    return { decl };
  }
  function blockersFn(G, me, q) { return blockers(G, me, q); }
  function blockers(G, me, q) {
    const decl = {}; const used = new Set();
    const atks = (q.attackers || [...new Set(Object.values(q.allowed).flat())]).map(id => C(G, id)).filter(Boolean).sort((a, b) => pw(G, b) - pw(G, a));
    const tm = MTG.teamOf(G, me);
    const dmgOf = a => (kw(G, a, 'Infect') ? 0 : pw(G, a) * (kw(G, a, 'Double Strike') ? 2 : 1));
    let incoming = atks.reduce((s, a) => s + dmgOf(a), 0);
    const poisonIn = atks.filter(a => kw(G, a, 'Infect')).reduce((s, a) => s + pw(G, a), 0);
    const life = lifeOf(G, me);
    const optsFor = a => Object.entries(q.allowed).filter(([b, list]) => !used.has(b) && list.includes(a.id)).map(([b]) => C(G, b)).filter(Boolean);
    const assign = (b, a) => { decl[b.id] = a.id; used.add(b.id); };
    // corrida: se o que passa agora me deixa ao alcance do próximo ataque do oponente, aceito trocas piores e bloqueios de sacrifício com o que vale pouco
    const oppsB = oppsOf(G, me); const oppPow = G.bf.map(id => C(G, id)).filter(c => oppsB.includes(c.ctl) && MTG.isCreature(G, c)).reduce((t, c) => t + dmgOf(c), 0);
    const pressed = AIW.race !== 0 && life - incoming <= oppPow;
    // 1) bloqueios bons: mata e sobrevive, ou segura (parede), ou troca favorável
    atks.forEach(a => {
      const opts = optsFor(a); if (!opts.length) return;
      const win = opts.filter(b => { const f = fight(G, a, b); return f.bDies === false && f.aDies; }).sort((x, y) => value(G, x) - value(G, y))[0];
      const wall = opts.filter(b => !fight(G, a, b).bDies).sort((x, y) => value(G, x) - value(G, y))[0];
      const trade = opts.filter(b => { const f = fight(G, a, b); return f.aDies && f.bDies && value(G, b) <= value(G, a) * (pressed ? 1.6 : 1); }).sort((x, y) => value(G, x) - value(G, y))[0];
      const pick = win || (wall && (dmgOf(a) >= (AIW.wall || 1) || kw(G, a, 'Infect')) && !kw(G, a, 'Trample') ? wall : null) || (wall && (dmgOf(a) >= 3 || kw(G, a, 'Infect')) ? wall : null) || trade;
      if (!pick) return;
      if (kw(G, a, 'Menace')) { const second = opts.filter(b => b !== pick).sort((x, y) => value(G, x) - value(G, y))[0]; if (!second) return; assign(second, a); }
      assign(pick, a); incoming -= dmgOf(a);
    });
    // 2) bloqueio duplo para matar um atacante grande (quando nenhum dos dois morre, ou só o menor)
    atks.filter(a => !Object.values(decl).includes(a.id) && value(G, a) >= 5).forEach(a => {
      const opts = optsFor(a).sort((x, y) => pw(G, y) - pw(G, x)); if (opts.length < 2) return;
      const [b1, b2] = opts; if (pw(G, b1) + pw(G, b2) < tg(G, a) || kw(G, a, 'Indestructible')) return;
      const lose = Math.min(value(G, b1), value(G, b2)); if (lose < value(G, a) && !firstS(G, a)) { assign(b1, a); assign(b2, a); incoming -= dmgOf(a); }
    });
    // 3) sobreviver: se o dano que sobra me mata (ou o veneno), bloqueia os maiores com as criaturas que valem menos
    const deadly = () => incoming >= life || tm.poison + poisonIn >= (G.mode === '2hg' ? 15 : 10);
    if (deadly()) atks.filter(a => !Object.values(decl).includes(a.id)).forEach(a => {
      if (!deadly()) return; const opts = optsFor(a).sort((x, y) => value(G, x) - value(G, y)); if (!opts.length) return;
      if (kw(G, a, 'Menace')) { if (opts.length < 2) return; assign(opts[1], a); }
      assign(opts[0], a); incoming -= dmgOf(a);
    });
    // 4) corrida perdida: ainda ao alcance do próximo ataque → fichas e criaturas baratas seguram os maiores atacantes
    if (AIW.race !== 0 && !deadly()) { const after = () => life - incoming;
      atks.filter(a => !Object.values(decl).includes(a.id) && !kw(G, a, 'Trample')).forEach(a => {
        if (after() > oppPow - dmgOf(a) * 0 && after() > oppPow) return;
        const opts = optsFor(a).filter(b => value(G, b) <= Math.max(2.5, dmgOf(a) * 0.6)).sort((x, y) => value(G, x) - value(G, y)); if (!opts.length || kw(G, a, 'Menace')) return;
        if (dmgOf(a) < 2) return; assign(opts[0], a); incoming -= dmgOf(a); }); }
    // atacante que exige 2+ (ameaça) ou 3+ (Troll de Khazad-dûm) bloqueadores: se não deu para juntar o mínimo, não bloqueia ele
    if (MTG.minBlockers) { const cnt = {}; Object.values(decl).forEach(at => { cnt[at] = (cnt[at] || 0) + 1; }); Object.keys(decl).forEach(b => { const at = decl[b]; if (cnt[at] < MTG.minBlockers(G, C(G, at))) delete decl[b]; }); }
    return { decl };
  }
  /* ---------- escolhas de cartas ---------- */
  function cards(G, me, q) {
    const txt = String(q.text || ''); const ids = q.from.slice(); const cs = ids.map(id => C(G, id)); const prof = profile(G, me);
    const underFire = threatsOnStack(G, me);
    const fromOppHand = cs.length && cs.every(c => c && c.zone === 'hand' && c.own !== me);
    let want;
    if (/fundo|bottom|coloque.*grim/i.test(txt) && /mulligan|mão inicial|London/i.test(txt + (q.reason || ''))) want = 'worst';
    else if (q.manifest) {   // manifestar: terreno sobrando e criaturas (dá para desvirar depois) antes de mágicas que se perderiam
      const lands = G.bf.filter(id => C(G, id).ctl === me && MTG.hasType(G, C(G, id), 'Land')).length;
      const sc = c => MTG.hasType(G, c, 'Land') ? (lands >= 5 ? 0 : 3) : MTG.isCreature(G, c) ? 1 + (MTG.ch(G, c).mv || 0) * 0.1 : 5 + value(G, c);
      return { ids: ids.slice().sort((a, b) => sc(C(G, a)) - sc(C(G, b))).slice(0, q.min) };
    }
    else if (/Campeão|Champion/i.test(txt)) return { ids: ids.slice().sort((a, b) => value(G, C(G, a)) - value(G, C(G, b))).slice(0, Math.max(1, q.min)) };   // campeão: exila a menos valiosa em vez de perder a carta
    else if (/sacrifi/i.test(txt)) want = 'sac';
    else if (fromOppHand) want = 'best';
    else if (/descart|discard|exil.*sua|fundo/i.test(txt)) want = 'worst';
    else want = 'best';
    const n = Math.max(q.min, Math.min(q.max, q.min || 1));
    if (want === 'sac') {   // sacrificar: a que vai morrer de qualquer jeito, depois fichas e o que vale menos
      const order = ids.slice().sort((a, b) => (underFire.has(b) ? 1 : 0) - (underFire.has(a) ? 1 : 0) || value(G, C(G, a)) - value(G, C(G, b)));
      return { ids: order.slice(0, q.min || 0) };
    }
    if (want === 'worst') {   // descartar: terreno sobrando quando já tem 5+, senão o mais caro que não dá para conjurar logo
      const lands = G.bf.filter(id => C(G, id).ctl === me && MTG.hasType(G, C(G, id), 'Land')).length;
      const srcC = q.src && C(G, q.src); const wantNonland = srcC && /unless .*discard(ed)? a nonland|discards? a nonland card/i.test(srcC.def.oracle || '');
      const order = ids.slice().sort((a, b) => { const ca = C(G, a), cb = C(G, b); const la = MTG.hasType(G, ca, 'Land'), lb = MTG.hasType(G, cb, 'Land'); if (la !== lb) return wantNonland ? (la ? 1 : -1) : lands >= 5 ? (la ? -1 : 1) : (la ? 1 : -1); return (MTG.ch(G, cb).mv || 0) - (MTG.ch(G, ca).mv || 0) || value(G, ca) - value(G, cb); });
      return { ids: order.slice(0, q.min) };
    }
    if (fromOppHand) {   // escolher na mão do oponente (Thoughtseize, Kitesail): a ameaça que ele conjura logo
      const theirLands = G.bf.filter(id => C(G, id).ctl === cs[0].own && MTG.hasType(G, C(G, id), 'Land')).length;
      const sc = c => (MTG.hasType(G, c, 'Land') ? -5 : value(G, c) + ((MTG.ch(G, c).mv || 0) <= theirLands + 1 ? 3 : 0) + (spellApis(c.def).some(a => ['Destroy', 'DealDamage', 'ChangeZone', 'Counter'].includes(a)) ? 2 : 0));
      return { ids: ids.slice().sort((a, b) => sc(C(G, b)) - sc(C(G, a))).slice(0, n) };
    }
    const landSearch = cs.every(c => MTG.hasType(G, c, 'Land'));
    if (landSearch) {
      const have = new Set(G.bf.map(id => C(G, id)).filter(c => c.ctl === me).map(c => c.n).concat(MTG.P(G, me).hand.map(id => C(G, id).n)));
      const sc = c => (/^Urza's/.test(c.n) && !have.has(c.n) ? 10 : 0) + (have.has(c.n) ? -1 : 0) + (MTG.hasType(G, c, 'Basic') ? 0.5 : 0);
      return { ids: ids.slice().sort((a, b) => sc(C(G, b)) - sc(C(G, a))).slice(0, n) };
    }
    // olhar o topo / buscar: terreno quando faltam, senão a melhor mágica que dá para conjurar logo
    const lands = G.bf.filter(id => C(G, id).ctl === me && MTG.hasType(G, C(G, id), 'Land')).length + MTG.P(G, me).hand.filter(id => MTG.hasType(G, C(G, id), 'Land')).length;
    const sc = c => { if (!c) return -9; if (MTG.hasType(G, c, 'Land')) return lands < 4 ? 8 : (/^Urza's/.test(c.n) && prof.tron ? 7 : 1); const mv = MTG.ch(G, c).mv || 0; return value(G, c) + (mv <= lands + 1 ? 2 : -1); };
    return { ids: ids.slice().sort((a, b) => sc(C(G, b)) - sc(C(G, a))).slice(0, n) };
  }
  function order(G, me, q) {
    const lands = G.bf.filter(id => C(G, id).ctl === me && MTG.hasType(G, C(G, id), 'Land')).length + MTG.P(G, me).hand.filter(id => MTG.hasType(G, C(G, id), 'Land')).length;
    const sc = id => { const c = C(G, id); if (!c) return 0; if (MTG.hasType(G, c, 'Land')) return lands < 5 ? 6 : 0; const mv = MTG.ch(G, c).mv || 0; return value(G, c) + (mv <= lands + 1 ? 2 : -2); };
    const sorted = q.from.slice().sort((a, b) => sc(b) - sc(a));
    if (q.partial) return { ids: sorted.filter(id => sc(id) >= 2) };   // vidência: o que serve fica no topo, o resto vai pro fundo
    if (/FUNDO/.test(q.text || '')) return { ids: sorted.slice().reverse() };
    return { ids: sorted };
  }
  function modes(G, me, q) {
    // tipo de terreno básico (Passagem Multiversal): a cor que mais aparece nos custos das cartas da mão e do grimório
    if (/tipo de terreno básico/.test(q.text || '')) {
      const col = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' }; const P = MTG.P(G, me); const need = {};
      [...P.hand, ...P.lib.slice(0, 20)].forEach(id => { const c = C(G, id); if (c && c.def.cost) (c.def.cost.s || []).forEach(sym => String(sym).split('').forEach(ch => { if ('WUBRG'.includes(ch)) need[ch] = (need[ch] || 0) + 1; })); });
      const best = q.options.slice().sort((a, b) => (need[col[b.k]] || 0) - (need[col[a.k]] || 0))[0];
      return { v: [best.k] };
    }
    const M = mem(G, me); const tries = (q.card && M.modeTry[q.card]) || 0; const opps = oppsOf(G, me);
    const oppCr = G.bf.some(id => opps.includes(C(G, id).ctl) && MTG.isCreature(G, C(G, id)));
    const oppGy = opps.some(p => MTG.P(G, p).gy.length);
    const sc = o => { const d = String(o.d || o.k); let s = 1;
      if (/Counter target|Anule/i.test(d)) s = G.stack.some(x => !mine(G, me, x.ctl)) ? 6 : -9;
      if (/target creature|criatura alvo/i.test(d)) s = oppCr ? 5 : -9;
      if (/graveyard|cemitério/i.test(d)) s = oppGy ? 2 : -3;
      if (/[Cc]reate|token|ficha/.test(d)) s = 4; if (/[Dd]raw|compr|scry|vidência/.test(d)) s = 3; if (/gain|ganha.*vida/i.test(d)) s = 2 + (profile(G, me).lifePay ? 3 : 0);
      if (/discard|descart/i.test(d) && /opponent|oponente/i.test(d)) s = MTG.P(G, opps[0]).hand.length ? 4 + (profile(G, me).handHate ? 3 : 0) : -3;
      if (/sacrifice|sacrifica/i.test(d) && /opponent|oponente/i.test(d)) s = oppCr ? 5 : -2;
      return s; };
    const n = q.max || q.min || 1;
    let ranked = q.options.map(o => [sc(o), o]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    if (tries) ranked = ranked.slice(tries % Math.max(1, ranked.length)).concat(ranked.slice(0, tries % Math.max(1, ranked.length)));
    return ranked.slice(0, Math.max(q.min || 1, n)).map(o => o.k);
  }
  function mulligan(G, me, q) {
    const hand = MTG.P(G, me).hand.map(id => C(G, id)); const landsC = hand.filter(c => MTG.hasType(G, c, 'Land')); const lands = landsC.length;
    const n = hand.length; if (q.n >= 2) return { t: 'keep' };
    if (AIW.keepall) return { t: "keep" };
    const prod = new Set(); landsC.forEach(c => (c.def.A || []).filter(a => a.api === 'Mana').forEach(a => { const pr = String(a.p.Produced || ''); if (/Any|Combo|Chosen/.test(pr)) 'WUBRG'.split('').forEach(k => prod.add(k)); pr.split(/\s+/).forEach(k => prod.add(k)); }));
    landsC.forEach(c => { if (/Search your library for an? .*(Plains|Island|Swamp|Mountain|Forest)/i.test(c.def.oracle || '')) { const o = c.def.oracle; [['Plains', 'W'], ['Island', 'U'], ['Swamp', 'B'], ['Mountain', 'R'], ['Forest', 'G']].forEach(([t, k]) => { if (o.includes(t)) prod.add(k); }); } });
    const castable = c => { const cost = c.def.cost || { s: [] }; return (cost.s || []).every(sym => String(sym).split('/').some(k => k === 'C' ? true : prod.has(k[0]) || k === 'P')); };
    const cheap = hand.filter(c => !MTG.hasType(G, c, 'Land') && (MTG.ch(G, c).mv || 0) <= Math.max(2, lands + 1) && castable(c)).length;
    const anyColor = hand.filter(c => !MTG.hasType(G, c, 'Land')).some(castable);
    const keep = lands >= 2 && lands <= Math.max(4, n - 2) && anyColor && (cheap >= 1 || lands >= 3);
    return { t: keep || (q.n >= 1 && lands >= 1 && lands <= 4 && anyColor) ? 'keep' : 'mull' };
  }
  MTG.aiDecide = function (G, me) {
    const q = G.pending; if (!q || q.who !== me) return null; const seq = q.seq;
    let a;
    try {
      switch (q.kind) {
        case 'priority': a = priority(G, me, q); break;
        case 'mulligan': a = mulligan(G, me, q); break;
        case 'targets': a = targets(G, me, q); break;
        case 'attackers': a = attackers(G, me, q); break;
        case 'blockers': a = blockers(G, me, q); break;
        case 'cards': a = q.crew ? { ids: crewPick(G, me, MTG.card(G, q.card), q.crew).map(x => x.id) } : cards(G, me, q); break;
        case 'yesno': if (q.piles) { const val = l => l.reduce((t, id) => t + value(G, C(G, id)), 0); a = { v: val(q.piles[0]) <= val(q.piles[1]) }; break; }
          { const kk = String(q.text || '').match(/pagar (?:o reforço|entrelaçar) \(([^)]+)\)/); if (kk && q.card) { const c = C(G, q.card); const extra = MTG.forge.parseCost(kk[1]).mana; const base = c.def.cost || { g: 0, x: 0, s: [] };
              let ok = false; try { ok = !!(extra && MTG.planPayment(G, me, { g: (base.g || 0) + extra.g, x: 0, s: (base.s || []).concat(extra.s) }, { card: c, spell: true, src: c })); } catch (e) { ok = false; } a = { v: ok }; break; } }
          { const m = String(q.text || '').match(/pagar (\d+) de vida/i); a = { v: true }; if (m && lifeOf(G, me) <= +m[1] + 4) a = { v: false }; if (/Pagar .* para não ter/.test(q.text || '')) a = { v: !/sem mana/.test(q.text) }; } break;
        case 'number': { if (q.loyX) { a = { v: loyX(G, me, q) }; break; } const M = mem(G, me); const tries = (q.card && M.x[q.card]) || 0; let v = q.max - tries; if (/X/.test(q.text || '') && v > 12) v = 12; a = { v: Math.max(q.min || 0, v) }; break; }
        case 'modes': if (q.generic) { const life = MTG.teamOf(G, me).life; const tag = t => q.options[q.generic.indexOf(t)]; const tokSac = G.bf.some(id => C(G, id).ctl === me && C(G, id).tok && !MTG.hasType(G, C(G, id), 'Land'));
            const o = (tokSac && tag('sac')) || (life > 9 && tag('fallback')) || (MTG.P(G, me).hand.length && tag('discard')) || tag('sac') || tag('fallback') || q.options[0]; a = { v: [o.k] }; break; }
          a = { v: modes(G, me, q) }; break;
        case 'color': if (/Attackers|Protection|MostProminent/.test(q.purpose || '')) { const cnt = {}; G.bf.map(id => C(G, id)).filter(c => oppsOf(G, me).includes(c.ctl)).forEach(c => (MTG.ch(G, c).colors || c.def.colors || []).forEach(k => cnt[k] = (cnt[k] || 0) + 1)); const best = q.options.slice().sort((x, y) => (cnt[y] || 0) - (cnt[x] || 0))[0]; a = { v: best }; break; }
        { const cnt = {}; MTG.P(G, me).hand.forEach(id => (C(G, id).def.colors || []).forEach(k => cnt[k] = (cnt[k] || 0) + 1)); const best = q.options.slice().sort((x, y) => (cnt[y] || 0) - (cnt[x] || 0))[0]; a = { v: best }; break; }
        case 'text': { let v = 'Eldrazi'; if (q.ctype) { const P0 = MTG.P(G, me); const cnt = {}; [...P0.lib, ...P0.hand, ...P0.gy, ...G.bf].forEach(id => { const c = C(G, id); if (!c || c.own !== me || !c.def.types || !c.def.types.types.includes('Creature')) return; c.def.types.sub.forEach(t => cnt[t] = (cnt[t] || 0) + 1); }); const best = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0]; if (best) v = best[0]; } a = { v }; break; }
        case 'order': a = order(G, me, q); break;
        default: a = { t: 'ok' };
      }
    } catch (e) { if (root.__aiDebug) console.log('aiDecide', q.kind, e.stack); a = q.kind === 'priority' ? { t: 'pass' } : (q.kind === 'targets' ? { tg: q.cands.slice(0, q.min) } : q.kind === 'cards' ? { ids: q.from.slice(0, q.min) } : { t: 'ok' }); }
    return { ...a, seq };
  };
  MTG.aiValue = value; MTG.aiProfile = profile;
  /* impostos de combate (Arcanjo dos Dízimos): só ataca/bloqueia com o que dá para pagar; prenunciar no fim do turno com mana sobrando */
  { const _ad = MTG.aiDecide; MTG.aiDecide = function (G, me) {
    const q = G.pending; let a = _ad(G, me);
    if (q && q.kind === 'yesno' && /para não perder o jogo/.test(q.text || '')) return { v: true, seq: a && a.seq };
    if (q && q.kind === 'yesno' && q.untapChoice) {   // Cajado Negro: mantém virado enquanto a estátua animada ainda está no campo
      const live = (G.fx || []).some(e => e.until === 'untap' && e.host === q.card && (e.ids || []).some(id => { const x = C(G, id); return x && x.zone === 'bf' && x.ctl === me; }));
      return { v: !live, seq: a && a.seq }; }   // Pactos: sempre paga se puder
    if (q && q.kind === 'cards' && /^Revele/.test(q.text || '') && q.who === me) {   // revelar como custo: a de maior poder (Presença do Titã compara com ela)
      const ids = q.from.slice().sort((x, y) => (MTG.ch(G, MTG.card(G, y)).p || 0) - (MTG.ch(G, MTG.card(G, x)).p || 0)); return { ids: ids.slice(0, q.min || 1), seq: a && a.seq }; }
    try {
      if (q && q.kind === 'attackers' && a && a.decl && MTG.trimTax) a = { ...a, decl: MTG.trimTax(G, me, a.decl, 'att') };
      if (q && q.kind === 'attackers' && a && a.decl && MTG.attacksAlone) { const ids = Object.keys(a.decl); const al = ids.filter(id => MTG.attacksAlone(G, MTG.card(G, id)));
        if (ids.length > 1 && al.length) {   // "só ataca sozinha" (Mestre das Crueldades): sozinha quando o oponente não tem quem bloqueie e a vida dele está alta
          const t = a.decl[al[0]]; const opp = t && t.p; const blockers = opp ? G.bf.map(id => MTG.card(G, id)).filter(c => c.ctl !== me && MTG.isCreature(G, c) && !c.tap) : [];
          const solo = opp && !blockers.length && MTG.teamOf(G, opp).life > 4;
          a = { ...a, decl: solo ? { [al[0]]: t } : Object.fromEntries(ids.filter(id => !al.includes(id)).map(id => [id, a.decl[id]])) }; } }
      if (q && q.kind === 'blockers' && a && a.decl && MTG.blockTax) { const ids = Object.keys(a.decl); const tx = MTG.blockTax(G, me, ids); if (tx.tot && !MTG.planPayment(G, me, { g: tx.tot, x: 0, s: [] }, {})) a = { ...a, decl: MTG.trimTax(G, me, a.decl, 'blk') }; }
      if (q && q.kind === 'priority' && a && a.t === 'pass' && !G.stack.length && G.turn.step === 'main2' && MTG.isActive(G, me)) {
        const ft = MTG.P(G, me).hand.map(id => MTG.card(G, id)).find(c => MTG.abilityList(G, c).some(e => e.a.api === 'Foretell') && MTG.planPayment(G, me, { g: 2, x: 0, s: [] }, {}));
        if (ft) a = { t: 'act', id: ft.id, i: 'foretell', seq: a.seq };
      }
    } catch (e) { if (root.__aiDebug) console.log('aiTax', e.stack); }
    return a;
  }; }

  /* ---------- planejamento por simulação ----------
     Nas decisões que mais pesam (o que fazer na fase principal do meu turno e com quem atacar) o bot copia a partida (MTG.fork),
     testa cada opção e joga o resto do turno e o turno seguinte do oponente com as próprias heurísticas, depois compara as posições.
     Sem trapaça: na simulação o oponente não conjura nem ativa nada (não usa a mão escondida dele), só ataca e bloqueia com o que está na mesa. */
  const SR = { on: !(typeof process !== 'undefined' && process.env && process.env.AISEARCH === '0'), depth: 0, ms: 0, turnKey: null, turnMs: 0 };
  MTG.aiSearch = SR;
  const lifeTerm = l => (AIW.lw || 20) * Math.log(1 + Math.max(0, l) / 4);
  function evalPos(R, me) {
    const myT = MTG.teamOf(R, me);
    if (R.over) return R.winner === myT.id ? 1e4 : (R.winner ? -1e4 : 0);
    if (myT.lost) return -1e4;
    const opps = oppsOf(R, me); const oT = opps.map(o => MTG.teamOf(R, o)).filter(Boolean);
    if (oT.length && oT.every(t => t.lost)) return 1e4;
    let e = lifeTerm(myT.life) - Math.min(...oT.map(t => lifeTerm(t.life)));
    const pmax = R.mode === '2hg' ? 15 : 10; e -= (myT.poison || 0) * 30 / pmax; e += Math.max(...oT.map(t => t.poison || 0)) * 30 / pmax;
    for (const id of R.bf) { const c = C(R, id); if (!c) continue; let v = value(R, c); if (MTG.isCreature(R, c) && c.tap && !kw(R, c, 'Vigilance')) v *= 0.97; e += mine(R, me, c.ctl) ? v : -v; }
    R.players.forEach(p => { const n = p.hand.length + (p.ex || []).filter(id => { const c = C(R, id); return c && (c.foretold || c.onAdv); }).length; e += (mine(R, me, p.id) ? 1 : -1) * (AIW.hw || 3.2) * n; });
    return e;
  }
  function rollout(R, me, T0, hz) {
    SR.depth++; let k = 0;
    try {
      while (!R.over && R.pending && k++ < 700 && R.turn.n < T0 + (hz || 2)) {
        if (SR.deadline && (k & 15) === 0 && Date.now() > SR.deadline) { SR.depth--; return null; }
        const q = R.pending; const w = q.who; let d;
        if (q.kind === 'priority' && (!mine(R, me, w) || R.turn.n >= T0 + 2)) d = { t: 'pass', seq: q.seq };   // no meu próximo turno só ataco (a carta comprada não entra na conta)
        else d = MTG.aiDecide(R, w);
        if (!MTG.act(R, w, d)) { if (q.kind === 'priority') MTG.act(R, w, { t: 'pass', seq: q.seq }); else break; }
      }
    } catch (e) { if (root.__aiDebug) console.log('rollout', e.stack); SR.depth--; return null; }
    SR.depth--; return evalPos(R, me);
  }
  function tryOpt(G, me, a, hz) {
    let R; const tf = Date.now(); try { R = MTG.fork(G); } catch (e) { return null; } SR.forks = (SR.forks || 0) + 1; SR.forkMs = (SR.forkMs || 0) + Date.now() - tf;
    const q = R.pending; if (!q || q.who !== me) return null;
    const T0 = G.turn.n; const ok = MTG.act(R, me, { ...a, seq: q.seq }); if (!ok) return null;
    return rollout(R, me, T0, hz);
  }
  const keyOf = a => JSON.stringify({ ...a, seq: 0 });
  function searchPick(G, me, cands, h, hz) {
    if (!hz && AIW.ext) hz = 3;
    const seen = new Set(); const list = [];
    [h, ...cands].forEach(a => { if (!a) return; const k = keyOf(a); if (seen.has(k)) return; seen.add(k); list.push(a); });
    if (list.length < 2) return h;
    let best = h, bestV = -Infinity, hv = null;
    const t0 = Date.now(); const cap = AIW.cap || (typeof window !== 'undefined' ? 250 : 1e9);   // no navegador: no máximo ~0,25 s por decisão
    SR.deadline = typeof window !== 'undefined' ? t0 + cap * 2 : 0;   // e nenhuma simulação passa do dobro disso (computador lento)
    for (const a of list) { if (hv != null && Date.now() - t0 > cap) break; const v = tryOpt(G, me, a, hz); if (v == null) continue; if (a === h) hv = v; if (v > bestV) { bestV = v; best = a; } }
    if (hv != null && bestV < hv + (AIW.margin != null ? AIW.margin : 1.5)) return h;   // só troca a jogada da heurística se a simulação mostrar ganho claro
    return best;
  }
  function mainCands(G, me, h) {
    const L = MTG.legal(G, me); if (L.lands.length && h && h.t === 'land') return [];
    const out = [{ t: 'pass' }]; const ctx = { underFire: threatsOnStack(G, me) };
    L.casts.map(x => { let s; try { s = castScore(G, me, x, ctx); } catch (e) { s = -99; } return [s, x]; }).filter(([s]) => s > -40).sort((a, b) => b[0] - a[0]).slice(0, AIW.wc || 3).forEach(([, x]) => out.push({ t: 'cast', id: x.id, how: x.how }));
    const acts = L.acts.map(x => { const c = C(G, x.id); const ab = (MTG.abilityList(G, c).find(a => String(a.i) === String(x.i)) || {}).a; return { x, c, ab }; }).filter(o => o.ab && o.ab.api !== 'Mana');
    acts.map(o => { let s; try { s = o.ab.p.Planeswalker ? 1 : actScore(G, me, o, ctx); } catch (e) { s = -9; } return [s, o]; }).filter(([s]) => s > -3).sort((a, b) => b[0] - a[0]).slice(0, 2).forEach(([, o]) => out.push({ t: 'act', id: o.x.id, i: o.x.i }));
    return out;
  }
  function attackCands(G, me, q, h) {
    const tgt = (h && h.decl && Object.values(h.decl)[0]) || (() => { const opps = oppsOf(G, me); return q.targets.find(t => t.p && opps.includes(t.p)) || q.targets[0]; })();
    const ids = q.cands.slice(); const hd = (h && h.decl) || {};
    const mk = list => ({ decl: Object.fromEntries(list.map(id => [id, hd[id] || tgt])) });
    const out = [mk([]), mk(ids)];
    const inH = ids.filter(id => hd[id]), outH = ids.filter(id => !hd[id]);
    outH.slice(0, 3).forEach(id => out.push(mk(inH.concat([id]))));
    if (inH.length > 1) inH.slice(0, 2).forEach(id => out.push(mk(inH.filter(x => x !== id))));
    return out.slice(0, 6);
  }
  function oppTurnCands(G, me) {   // vez do oponente: responder, remover no combate, jogar no fim do turno — ou guardar
    const L = MTG.legal(G, me); const out = [{ t: 'pass' }];
    L.casts.filter(x => x.how !== 'evoke').slice(0, 4).forEach(x => out.push({ t: 'cast', id: x.id, how: x.how }));
    const acts = L.acts.map(x => { const c = C(G, x.id); const ab = (MTG.abilityList(G, c).find(a => String(a.i) === String(x.i)) || {}).a; return { x, c, ab }; }).filter(o => o.ab && o.ab.api !== 'Mana' && !o.ab.p.Planeswalker);
    const ctx = { underFire: threatsOnStack(G, me) };
    acts.map(o => { let s; try { s = actScore(G, me, o, ctx); } catch (e) { s = -9; } return [s, o]; }).filter(([s]) => s > -2).sort((a, b) => b[0] - a[0]).slice(0, 2).forEach(([, o]) => out.push({ t: 'act', id: o.x.id, i: o.x.i }));
    return out.length > 1 ? out : [];
  }
  function blockCands(G, me, q, h) {
    const hd = (h && h.decl) || {}; const out = [{ decl: {} }];
    const atks = [...new Set(Object.values(q.allowed || {}).flat())].map(id => C(G, id)).filter(Boolean).sort((a, b) => pw(G, b) - pw(G, a));
    const free = Object.keys(q.allowed || {}).filter(b => !hd[b]);
    for (const a of atks.slice(0, 3)) {
      if (Object.values(hd).includes(a.id) || kw(G, a, 'Menace')) continue;
      const opts = free.filter(b => (q.allowed[b] || []).includes(a.id)).map(b => C(G, b)).filter(Boolean);
      if (!opts.length) continue;
      const cheap = opts.slice().sort((x, y) => value(G, x) - value(G, y))[0];
      out.push({ decl: { ...hd, [cheap.id]: a.id } });
      const killer = opts.filter(b => pw(G, b) >= tg(G, a)).sort((x, y) => value(G, x) - value(G, y))[0];
      if (killer && killer !== cheap) out.push({ decl: { ...hd, [killer.id]: a.id } });
    }
    Object.keys(hd).slice(0, 2).forEach(b => { const d = { ...hd }; delete d[b]; out.push({ decl: d }); });
    return out.slice(0, 6);
  }
  MTG.aiWantsSearch = function (G, me) {
    const q = G.pending; if (!q || q.kind !== 'priority' || G.stack.length) return false;
    const myTurn = MTG.isActive(G, me); const st = G.turn.step;
    if (!(myTurn && (st === 'main1' || st === 'main2')) && !(!myTurn && st === 'end')) return false;
    let L; try { L = MTG.legal(G, me); } catch (e) { return false; }
    return L.casts.length > 0 || L.acts.some(x => { const c = C(G, x.id); const ab = c && (MTG.abilityList(G, c).find(a => String(a.i) === String(x.i)) || {}).a; return ab && ab.api !== 'Mana'; });
  };
  { const _ad = MTG.aiDecide; MTG.aiDecide = function (G, me) {
    const a = _ad(G, me); const q = G.pending;
    if (!SR.on || SR.depth || !q || !a || G.forked || !G.hist || !G.cfg || AIW.nosearch) return a;
    try {
      const tk = G.turn.n + ':' + me; if (SR.turnKey !== tk) { SR.turnKey = tk; SR.turnMs = 0; }
      if (SR.turnMs > (AIW.budget || (typeof window !== 'undefined' ? 900 : 4000))) return a;   // limite de tempo pensando por turno
      const myTurn = MTG.isActive(G, me); let pick = a; const t0 = Date.now();
      // sem jogada pela heurística: passa na hora, a não ser nos dois momentos em que a simulação costuma achar jogada
      // (fase principal do próprio turno e fim do turno do oponente, com algo para conjurar/ativar)
      if (q.kind === 'priority' && a.t === 'pass' && !MTG.aiWantsSearch(G, me)) return a;
      if (q.kind === 'priority' && myTurn && !G.stack.length && (G.turn.step === 'main1' || G.turn.step === 'main2')) {
        const cands = a.i === 'foretell' ? [] : mainCands(G, me, a); if (cands.length) pick = searchPick(G, me, cands, a);
      } else if (q.kind === 'attackers' && q.cands && q.cands.length) pick = searchPick(G, me, attackCands(G, me, q, a), a);
      else if (q.kind === 'priority' && !myTurn && AIW.opp !== 0 && (G.turn.step === 'end' || (G.stack.length && !mine(G, me, G.stack[G.stack.length - 1].ctl)) || (G.combat && G.turn.step === 'blockers' && !G.stack.length))) {
        const cands = oppTurnCands(G, me); if (cands.length) pick = searchPick(G, me, cands, a, 1);
      }
      else if (q.kind === 'blockers' && !myTurn && AIW.blk !== 0 && Object.keys(q.allowed || {}).length) pick = searchPick(G, me, blockCands(G, me, q, a), a, 1);
      const dt = Date.now() - t0; SR.turnMs += dt; SR.ms += dt;
      return pick === a ? a : { ...pick, seq: a.seq };
    } catch (e) { if (root.__aiDebug) console.log('search', e.stack); return a; }
  }; }
})(typeof window !== 'undefined' ? window : globalThis);
