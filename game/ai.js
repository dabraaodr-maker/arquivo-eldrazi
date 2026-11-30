/* Bot adversário: decide cada pedido do motor com regras simples de jogador (sem trapaça: só olha o que um jogador veria). */
(function (root) {
  const MTG = root.MTG;
  const HARM = new Set(['DealDamage', 'Destroy', 'ChangeZone', 'Counter', 'Tap', 'Sacrifice', 'Discard', 'Mill', 'LoseLife', 'Fight', 'Debuff', 'TapAll', 'RevealHand', 'Dig', 'GainControl', 'SetLife', 'PumpAll']);
  const GOOD = new Set(['Pump', 'PutCounter', 'Untap', 'GainLife', 'Draw', 'Regenerate', 'Attach', 'Protection', 'Token', 'Scry', 'Animate']);
  const mine = (G, me, x) => MTG.teamOf(G, x) === MTG.teamOf(G, me);
  const oppsOf = (G, me) => G.players.filter(p => !mine(G, me, p.id)).map(p => p.id);
  const C = (G, id) => MTG.card(G, id);
  function value(G, c) {
    if (!c) return 0; const o = MTG.ch(G, c); let v = o.mv || 0;
    if (MTG.isCreature(G, c)) v += (o.p || 0) * 1.2 + (o.t || 0) * .6 + (o.kw || []).length * .6;
    if (MTG.hasType(G, c, 'Planeswalker')) v += 5 + (c.ctr.LOYALTY || 0) * .5;
    if (MTG.hasType(G, c, 'Land')) v = .8;
    if (c.tok && !MTG.isCreature(G, c)) v = .5;
    return v;
  }
  const spellApis = d => (d.A || []).filter(a => a.kind === 'SP').map(a => a.api);
  const isInstantish = (G, c) => MTG.hasType(G, c, 'Instant') || MTG.hasKw(G, c, 'Flash');
  function lifeOf(G, pid) { return MTG.teamOf(G, pid).life; }
  /* memória curta: jogada que o motor cancelou (sem alvo, sem mana) não é tentada de novo no mesmo passo */
  const MEM = {};
  /* −X de planeswalker: Sorin (devolver criatura de valor X) e Ugin (exilar permanentes coloridas de valor ≤ X) — nunca zera a lealdade sem motivo */
  function loyX(G, me, q) {
    const c = MTG.card(G, q.card); const e = c && MTG.abilityList(G, c).find(x => String(x.i) === String(q.abi)); const p = e ? e.a.p : {}; const top = Math.max(0, q.max - 1);
    const val = x => (MTG.ch(G, x).p || 0) + (MTG.ch(G, x).t || 0) + (MTG.ch(G, x).mv || 0) + 1;
    if (/cmcEQX/.test(p.ValidTgts || '')) { let best = 0, bv = -1; for (const id of MTG.P(G, me).gy) { const x = MTG.card(G, id); if (!MTG.hasType(G, x, 'Creature') || (MTG.ch(G, x).mv || 0) > top) continue; if (val(x) > bv) { bv = val(x); best = MTG.ch(G, x).mv || 0; } } return best; }
    if (/cmcLEX/.test(p.ChangeType || '')) { let best = 0, bs = 0; for (let X = 0; X <= top; X++) { let sc = 0; for (const id of G.bf) { const x = MTG.card(G, id); if ((MTG.ch(G, x).mv || 0) > X || !(MTG.ch(G, x).colors || []).length) continue; sc += (MTG.teamOf(G, x.ctl) === MTG.teamOf(G, me) ? -1.2 : 1) * val(x); } if (sc > bs) { bs = sc; best = X; } } return best; }
    return Math.min(top, 3);
  }
  /* criaturas para tripular: primeiro as com enjoo (não atacariam), depois as mais fracas que bastem */
  function crewPick(G, me, veh, n) {
    const cands = MTG.crewCands(G, me, veh).filter(x => (MTG.ch(G, x).p || 0) > 0).slice(0, 14);
    const pw = x => MTG.ch(G, x).p || 0; const cost = x => x.sick ? 0.1 + pw(x) * 0.01 : 1 + pw(x);   // com enjoo quase não custa (não atacaria mesmo)
    let best = null, bc = Infinity;
    for (let m = 1; m < (1 << cands.length); m++) { let t = 0, c = 0; for (let k = 0; k < cands.length; k++) if (m & (1 << k)) { t += pw(cands[k]); c += cost(cands[k]); } if (t >= n && c < bc) { bc = c; best = m; } }
    return best == null ? [] : cands.filter((x, k) => best & (1 << k));
  }
  function mem(G, me) { const k = G.cfg.seed + '|' + me; const m = MEM[k] || (MEM[k] = { failed: new Set(), last: null, x: {}, modeTry: {} }); const key = G.turn.n + '|' + G.turn.step; if (m.key !== key) { m.key = key; m.failed = new Set(); } return m; }
  /* ---------- prioridade ---------- */
  function priority(G, me, q) {
    const M = mem(G, me);
    if (M.last && M.last.key === M.key) { const c = C(G, M.last.id); if (c && c.zone === M.last.zone) { M.failed.add(M.last.id + '|' + M.last.i); if (M.last.how) M.x[M.last.id] = (M.x[M.last.id] || 0) + 1; M.modeTry[M.last.id] = (M.modeTry[M.last.id] || 0) + 1; } }
    M.last = null;
    const r = priority2(G, me, q, M);
    if (r && (r.t === 'cast' || r.t === 'act')) { const c = C(G, r.id); M.last = { key: M.key, id: r.id, zone: c.zone, i: r.t === 'act' ? r.i : r.how, how: r.how }; if (r.t === 'act' && c.zone === 'bf') M.last.zone = '__act'; }
    return r;
  }
  function priority2(G, me, q, M) {
    const L0 = MTG.legal(G, me);
    const L = { ...L0, casts: L0.casts.filter(x => !M.failed.has(x.id + '|' + x.how)), acts: L0.acts.filter(x => !M.failed.has(x.id + '|' + x.i)) }; const myTurn = MTG.isActive(G, me); const step = G.turn.step;
    const P = MTG.P(G, me); const opps = oppsOf(G, me);
    const top = G.stack[G.stack.length - 1];
    // pilha: só responde a mágica do adversário (anular quando vale a pena)
    if (top) {
      if (mine(G, me, top.ctl)) return { t: 'pass' };
      const tc = C(G, top.card || top.src); const tv = top.kind === 'spell' ? (MTG.ch(G, tc).mv || 0) : 0;
      const ctr = L.casts.find(x => { const c = C(G, x.id); return spellApis(c.def).includes('Counter') && x.how !== 'evoke'; });
      if (ctr && top.kind === 'spell' && tv >= 2) return { t: 'cast', id: ctr.id, how: ctr.how };
      return { t: 'pass' };
    }
    const main = myTurn && (step === 'main1' || step === 'main2');
    if (main) {
      // 1) terreno: o que dá a cor que falta para a mão
      if (L.lands.length) {
        const need = new Set(); P.hand.forEach(id => { const c = C(G, id); if (!MTG.hasType(G, c, 'Land')) (c.def.colors || []).forEach(k => need.add(k)); });
        const score = id => { const d = C(G, id).def; const prod = JSON.stringify(d.A.filter(a => a.api === 'Mana').map(a => a.p.Produced)); let s = 0; need.forEach(k => { if (prod.includes(k) || /Any/.test(prod)) s += 2; }); if (/enters.*tapped|entra virad/i.test(d.oracle + (d.ptOracle || ''))) s -= 1; return s; };
        const best = L.lands.slice().sort((a, b) => score(b) - score(a))[0];
        return { t: 'land', id: best };
      }
      // 2) mágicas: a de maior impacto que faz sentido agora
      const oppCreatures = G.bf.map(id => C(G, id)).filter(c => opps.includes(c.ctl) && MTG.isCreature(G, c));
      const oppPerms = G.bf.map(id => C(G, id)).filter(c => opps.includes(c.ctl) && !MTG.hasType(G, c, 'Land'));
      const scored = L.casts.map(x => {
        const c = C(G, x.id); const d = c.def; const apis = spellApis(d); const o = MTG.ch(G, c); let s = (o.mv || 0) * 2;
        if (x.how === 'evoke' || x.how === 'alt') s -= 6;                    // não queima cartas à toa
        if (apis.includes('Counter')) s = -99;                                // anulações ficam para o turno do adversário
        if (MTG.isCreature(G, c)) s += 3 + (o.p || 0);
        if (MTG.hasType(G, c, 'Planeswalker')) s += 6;
        if (apis.some(a => ['Destroy', 'DealDamage', 'ChangeZone'].includes(a)) && !MTG.isCreature(G, c)) s = oppPerms.length ? s + 4 + Math.max(0, ...oppPerms.map(p => value(G, p))) : -50;
        if (apis.includes('Discard') && !MTG.P(G, opps[0]).hand.length) s = -50;
        if (step === 'main2' && MTG.isCreature(G, c) && MTG.hasKw(G, c, 'Haste')) s -= 2;
        if (isInstantish(G, c) && !MTG.isCreature(G, c) && !apis.some(a => ['Destroy', 'DealDamage', 'ChangeZone', 'Draw', 'Token'].includes(a))) s -= 3;
        return [s, x];
      }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
      if (scored.length) return { t: 'cast', id: scored[0][1].id, how: scored[0][1].how };
      // 3) habilidades úteis: lealdade de planeswalker, equipar, criar fichas, buscar terreno
      const acts = L.acts.map(x => { const c = C(G, x.id); const ab = (MTG.abilityList(G, c).find(a => a.i === x.i) || {}).a; return { x, c, ab }; }).filter(o => o.ab);
      const comp = acts.find(o => o.ab.api === 'CompanionHand');   // companheiro: paga {3} quando não há mágica melhor
      if (comp) { M.failed.add(comp.x.id + '|' + comp.x.i); return { t: 'act', id: comp.x.id, i: comp.x.i }; }
      const pw = acts.filter(o => o.ab.p.Planeswalker);
      if (pw.length) {
        const plus = pw.filter(o => /AddCounter<\d+\/LOYALTY>/.test(o.ab.p.Cost || ''));
        const ult = pw.filter(o => { const m = String(o.ab.p.Cost || '').match(/SubCounter<(\d+)\/LOYALTY>/); return m && +m[1] >= 6 && (o.c.ctr.LOYALTY || 0) >= +m[1]; });
        const kill = pw.filter(o => /SubCounter/.test(o.ab.p.Cost || '') && ['Destroy', 'ChangeZone', 'DealDamage'].includes(o.ab.api) && oppPerms.length && (o.c.ctr.LOYALTY || 0) > 3);
        const pick = ult[0] || kill[0] || plus[0] || pw[0];
        M.failed.add(pick.x.id + '|' + pick.x.i);   // uma por passo (o motor já impede duas no mesmo turno)
        return { t: 'act', id: pick.x.id, i: pick.x.i };
      }
      const myCreatures = G.bf.map(id => C(G, id)).filter(c => c.ctl === me && MTG.isCreature(G, c));
      // Tripular: em main1, se o Veículo bate mais forte do que as criaturas que seriam viradas (as com enjoo não atacariam mesmo)
      const crewA = acts.find(o => o.ab.crew && step === 'main1' && !MTG.isCreature(G, o.c) && !o.c.sick);   // Veículo que acabou de entrar não ataca: não vale virar ninguém
      if (crewA) { const set = crewPick(G, me, crewA.c, crewA.ab.crew); const lost = set.filter(x => !x.sick).reduce((n, x) => n + (MTG.ch(G, x).p || 0), 0);
        if (set.length && (MTG.ch(G, crewA.c).p || 0) > lost) { M.failed.add(crewA.x.id + '|' + crewA.x.i); return { t: 'act', id: crewA.x.id, i: crewA.x.i }; } }
      const equip = acts.find(o => o.ab.api === 'Attach' && !o.c.att && myCreatures.length);
      if (equip && step === 'main1') { M.failed.add(equip.x.id + '|' + equip.x.i); return { t: 'act', id: equip.x.id, i: equip.x.i }; }
      if (step === 'main2') {
        const tok = acts.find(o => o.ab.api === 'Token' && o.c.zone === 'bf' && !/Sac/.test(o.ab.p.Cost || ''));
        if (tok) { M.failed.add(tok.x.id + '|' + tok.x.i); return { t: 'act', id: tok.x.id, i: tok.x.i }; }
        const map = acts.find(o => o.ab.api === 'ChangeZone' && /Land/.test(o.ab.p.ChangeType || '') && !P.hand.some(id => MTG.hasType(G, C(G, id), 'Land')));
        if (map) { M.failed.add(map.x.id + '|' + map.x.i); return { t: 'act', id: map.x.id, i: map.x.i }; }
      }
      return { t: 'pass' };
    }
    // turno do adversário: no fim do turno usa lampejo e mágicas instantâneas de comprar / criar
    if (!myTurn && step === 'end') {
      const fl = L.casts.find(x => { const c = C(G, x.id); const apis = spellApis(c.def); return x.how !== 'evoke' && x.how !== 'alt' && ((MTG.isCreature(G, c) && MTG.hasKw(G, c, 'Flash')) || apis.includes('Draw') || apis.includes('Token')); });
      if (fl) return { t: 'cast', id: fl.id, how: fl.how };
    }
    // combate do adversário: remoção no maior atacante
    if (!myTurn && (step === 'blockers' || step === 'attackers') && G.combat && Object.keys(G.combat.att).length) {
      const rem = L.casts.find(x => { const c = C(G, x.id); return isInstantish(G, c) && !MTG.isCreature(G, c) && spellApis(c.def).some(a => ['Destroy', 'DealDamage', 'ChangeZone'].includes(a)) && x.how !== 'evoke'; });
      if (rem) return { t: 'cast', id: rem.id, how: rem.how };
    }
    return { t: 'pass' };
  }
  /* ---------- alvos ---------- */
  function targets(G, me, q) {
    const api = q.api || ''; const harm = (HARM.has(api) || (api === 'Pump' && q.neg)) && !(api === 'Pump' && !q.neg);
    const src = q.src && C(G, q.src);
    const score = t => {
      if (t.p) { const mineP = mine(G, me, t.p); if (api === 'Token' || api === 'Draw' || api === 'Scry' || api === 'GainLife') return mineP ? 10 : -10; return harm ? (mineP ? -10 : 6) : (mineP ? 5 : -5); }
      if (t.s) { const so = G.stack.find(x => x.id === t.s); return so && !mine(G, me, so.ctl) ? 8 : -10; }
      const c = C(G, t.c); if (!c) return -99; const own = mine(G, me, c.ctl); const v = value(G, c);
      if (harm) { if (own) return -10 - v; let s = v; if (api === 'DealDamage' && MTG.isCreature(G, c)) { const o = MTG.ch(G, c); s += (o.t || 0) <= 3 ? 3 : -4; } return s; }
      if (c.zone !== 'bf') return own ? -v : v;      // cartas em cemitérios etc.
      return own ? 5 + v : -5;
    };
    let cands = q.cands.slice().sort((a, b) => score(b) - score(a));
    if (api === 'DealDamage') {   // queimar: criatura que morre de verdade ou a cara do adversário
      const face = q.cands.find(t => t.p && !mine(G, me, t.p));
      const goodC = cands.find(t => t.c && !mine(G, me, C(G, t.c).ctl) && MTG.isCreature(G, C(G, t.c)) && (MTG.ch(G, C(G, t.c)).t || 9) <= 3);
      if (goodC) cands = [goodC, ...cands.filter(x => x !== goodC)]; else if (face) cands = [face, ...cands.filter(x => x !== face)];
    }
    const good = cands.filter(t => score(t) > 0);
    let n = Math.max(q.min, Math.min(q.max, good.length || q.min)); if (n > cands.length) n = cands.length;
    return { tg: cands.slice(0, n) };
  }
  /* ---------- combate ---------- */
  function attackers(G, me, q) {
    const opps = oppsOf(G, me); const target = q.targets.find(t => t.p && opps.includes(t.p)) || q.targets[0];
    const blockers = G.bf.map(id => C(G, id)).filter(c => opps.includes(c.ctl) && MTG.isCreature(G, c) && !c.tap);
    const atk = q.cands.map(id => C(G, id));
    const totalPow = atk.reduce((a, c) => a + (MTG.ch(G, c).p || 0), 0);
    const lethal = totalPow >= lifeOf(G, opps[0]) && blockers.length === 0;
    const decl = {};
    atk.forEach(c => {
      const o = MTG.ch(G, c); if ((o.p || 0) <= 0) return;
      const fly = MTG.hasKw(G, c, 'Flying'); const canBlockMe = blockers.filter(b => !fly || MTG.hasKw(G, b, 'Flying') || MTG.hasKw(G, b, 'Reach'));
      const deadly = canBlockMe.some(b => { const bo = MTG.ch(G, b); return (bo.p || 0) >= (o.t || 0) && (bo.t || 0) > (o.p || 0); });
      const trade = canBlockMe.some(b => (MTG.ch(G, b).p || 0) >= (o.t || 0));
      if (lethal || !canBlockMe.length || (!deadly && (!trade || (o.p || 0) >= 4)) || MTG.hasKw(G, c, 'Trample') && (o.p || 0) >= 5) decl[c.id] = target;
    });
    // planeswalker do oponente: manda atacantes suficientes para zerar a lealdade (quando não é ataque letal)
    if (!lethal) q.targets.filter(t => t.c).map(t => C(G, t.c)).filter(Boolean).sort((a, b) => (b.ctr.LOYALTY || 0) - (a.ctr.LOYALTY || 0)).forEach(pw => {
      const need = pw.ctr.LOYALTY || 0; let got = 0;
      Object.keys(decl).filter(id => decl[id] === target).map(id => C(G, id)).sort((a, b) => (MTG.ch(G, b).p || 0) - (MTG.ch(G, a).p || 0)).forEach(c => { if (got < need) { decl[c.id] = { c: pw.id }; got += MTG.ch(G, c).p || 0; } });
    });
    return { decl };
  }
  function blockers(G, me, q) {
    const decl = {}; const used = new Set();
    const atks = (q.attackers || [...new Set(Object.values(q.allowed).flat())]).map(id => C(G, id)).filter(Boolean)
      .sort((a, b) => (MTG.ch(G, b).p || 0) - (MTG.ch(G, a).p || 0));
    const incoming = atks.reduce((a, c) => a + (MTG.ch(G, c).p || 0), 0);
    const danger = incoming >= lifeOf(G, me) - 2;
    atks.forEach(a => {
      const ao = MTG.ch(G, a);
      const opts = Object.entries(q.allowed).filter(([b, list]) => !used.has(b) && list.includes(a.id)).map(([b]) => C(G, b));
      let pick = opts.find(b => { const bo = MTG.ch(G, b); return (bo.t || 0) > (ao.p || 0) && !MTG.hasKw(G, a, 'Deathtouch'); })                 // bloqueia e sobrevive
        || opts.find(b => { const bo = MTG.ch(G, b); return (bo.p || 0) >= (ao.t || 0) && value(G, b) <= value(G, a); });                          // troca boa
      if (!pick && danger) pick = opts.sort((x, y) => value(G, x) - value(G, y))[0];                                                                 // bloqueio de sobrevivência
      if (pick && MTG.hasKw(G, a, 'Menace')) {   // ameaça: precisa de 2 bloqueadores — ou dois, ou nenhum
        const second = opts.filter(b => b !== pick).sort((x, y) => value(G, x) - value(G, y))[0];
        if (second && (danger || (MTG.ch(G, pick).p || 0) + (MTG.ch(G, second).p || 0) >= (ao.t || 0))) { decl[second.id] = a.id; used.add(second.id); } else pick = null;
      }
      if (pick) { decl[pick.id] = a.id; used.add(pick.id); }
    });
    return { decl };
  }
  /* ---------- escolhas de cartas ---------- */
  function cards(G, me, q) {
    const txt = String(q.text || '');
    const ids = q.from.slice(); const cs = ids.map(id => C(G, id));
    let want;
    if (/fundo|bottom|coloque.*grim/i.test(txt) && /mulligan|mão inicial|London/i.test(txt + (q.reason || ''))) want = 'worst';
    else if (/descart|discard|sacrifi|exil.*sua|fundo/i.test(txt)) want = 'worst';
    else want = 'best';
    const sorted = ids.slice().sort((a, b) => value(G, C(G, b)) - value(G, C(G, a)));
    if (want === 'worst') {
      // descartar: terrenos sobrando primeiro, depois o mais caro
      const lands = MTG.P(G, me).bf ? 0 : G.bf.filter(id => C(G, id).ctl === me && MTG.hasType(G, C(G, id), 'Land')).length;
      const order = ids.slice().sort((a, b) => { const ca = C(G, a), cb = C(G, b); const la = MTG.hasType(G, ca, 'Land'), lb = MTG.hasType(G, cb, 'Land'); if (la !== lb) return lands >= 4 ? (la ? -1 : 1) : (la ? 1 : -1); return (MTG.ch(G, cb).mv || 0) - (MTG.ch(G, ca).mv || 0); });
      return { ids: order.slice(0, q.min) };
    }
    // escolher: o oponente revela a mão (Vidente, Capturar Pensamento) → a melhor dele; buscar no grimório → a melhor para mim
    const n = Math.max(q.min, Math.min(q.max, q.min || 1));
    const landSearch = cs.every(c => MTG.hasType(G, c, 'Land'));
    if (landSearch) { const have = new Set(G.bf.map(id => C(G, id)).filter(c => c.ctl === me).map(c => c.n)); const pref = ids.slice().sort((a, b) => (have.has(C(G, a).n) ? 1 : 0) - (have.has(C(G, b).n) ? 1 : 0)); return { ids: pref.slice(0, n) }; }
    return { ids: sorted.slice(0, n) };
  }
  function modes(G, me, q) {
    const M = mem(G, me); const tries = (q.card && M.modeTry[q.card]) || 0; const opps = oppsOf(G, me);
    const oppCr = G.bf.some(id => opps.includes(C(G, id).ctl) && MTG.isCreature(G, C(G, id)));
    const oppGy = opps.some(p => MTG.P(G, p).gy.length);
    const sc = o => { const d = String(o.d || o.k); let s = 1;
      if (/Counter target|Anule/i.test(d)) s = G.stack.some(x => !mine(G, me, x.ctl)) ? 6 : -9;
      if (/target creature|criatura alvo/i.test(d)) s = oppCr ? 5 : -9;
      if (/graveyard|cemitério/i.test(d)) s = oppGy ? 2 : -3;
      if (/[Cc]reate|token|ficha/.test(d)) s = 4; if (/[Dd]raw|compr|scry|vidência/.test(d)) s = 3; if (/gain|ganha.*vida/i.test(d)) s = 2;
      if (/sacrifice|sacrifica/i.test(d) && /opponent|oponente/i.test(d)) s = oppCr ? 5 : -2;
      return s; };
    const n = q.max || q.min || 1;
    let ranked = q.options.map(o => [sc(o), o]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    if (tries) ranked = ranked.slice(tries % Math.max(1, ranked.length)).concat(ranked.slice(0, tries % Math.max(1, ranked.length)));
    return ranked.slice(0, Math.max(q.min || 1, n)).map(o => o.k);
  }
  function mulligan(G, me, q) {
    const hand = MTG.P(G, me).hand.map(id => C(G, id)); const lands = hand.filter(c => MTG.hasType(G, c, 'Land')).length;
    const n = hand.length; if (q.n >= 2) return { t: 'keep' };
    return { t: lands >= 2 && lands <= Math.max(4, n - 2) ? 'keep' : 'mull' };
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
          a = { v: !/sacrificar.*para pagar/i.test(q.text || '') || true }; if (/Pagar .* para não ter/.test(q.text || '')) a = { v: /sem mana/.test(q.text) ? false : true }; break;
        case 'number': { if (q.loyX) { a = { v: loyX(G, me, q) }; break; } const M = mem(G, me); const tries = (q.card && M.x[q.card]) || 0; let v = q.max - tries; if (/X/.test(q.text || '') && v > 6) v = 6; a = { v: Math.max(q.min || 0, v) }; break; }
        case 'modes': if (q.generic) { const life = MTG.teamOf(G, me).life; const tag = t => q.options[q.generic.indexOf(t)]; const tokSac = G.bf.some(id => C(G, id).ctl === me && C(G, id).tok && !MTG.hasType(G, C(G, id), 'Land'));
            const o = (tokSac && tag('sac')) || (life > 9 && tag('fallback')) || (MTG.P(G, me).hand.length && tag('discard')) || tag('sac') || tag('fallback') || q.options[0]; a = { v: [o.k] }; break; }
          a = { v: modes(G, me, q) }; break;
        case 'color': if (/Attackers|Protection|MostProminent/.test(q.purpose || '')) { const cnt = {}; G.bf.map(id => C(G, id)).filter(c => oppsOf(G, me).includes(c.ctl)).forEach(c => (MTG.ch(G, c).colors || c.def.colors || []).forEach(k => cnt[k] = (cnt[k] || 0) + 1)); const best = q.options.slice().sort((x, y) => (cnt[y] || 0) - (cnt[x] || 0))[0]; a = { v: best }; break; }
        { const cnt = {}; MTG.P(G, me).hand.forEach(id => (C(G, id).def.colors || []).forEach(k => cnt[k] = (cnt[k] || 0) + 1)); const best = q.options.slice().sort((x, y) => (cnt[y] || 0) - (cnt[x] || 0))[0]; a = { v: best }; break; }
        case 'text': { let v = 'Eldrazi'; if (q.ctype) { const P0 = MTG.P(G, me); const cnt = {}; [...P0.lib, ...P0.hand, ...P0.gy, ...G.bf].forEach(id => { const c = C(G, id); if (!c || c.own !== me || !c.def.types || !c.def.types.types.includes('Creature')) return; c.def.types.sub.forEach(t => cnt[t] = (cnt[t] || 0) + 1); }); const best = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0]; if (best) v = best[0]; } a = { v }; break; }
        case 'order': a = { ids: q.from.slice() }; break;
        default: a = { t: 'ok' };
      }
    } catch (e) { a = q.kind === 'priority' ? { t: 'pass' } : { t: 'ok' }; }
    return { ...a, seq };
  };
})(typeof window !== 'undefined' ? window : globalThis);
