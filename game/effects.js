/* Efeitos (ApiType do Forge), gatilhos de palavra-chave, controles manuais e cobertura de automação. */
(function (root) {
  const MTG = root.MTG; const F = MTG.forge;
  const { P, teamOf, opps, card, log, num, ch, hasType, hasKw, isCreature, shuffle, askCards, ask, emit, cancel, protectedFrom, sameT } = MTG;
  const nm = MTG.nm;
  const ZONE = { Battlefield: 'bf', Graveyard: 'gy', Hand: 'hand', Exile: 'exile', Library: 'lib', Stack: 'stack', Command: 'cmd', Sideboard: 'side' };
  /* cartas de fora do jogo (sideboard): uma carta de verdade por nome, criada só quando alguma habilidade procura lá */
  function sideCards(G, pid) { const p = P(G, pid); const tmp = G.sideTmp || (G.sideTmp = {}); return (p.side || []).filter(e => e[0] > 0 && MTG.DEFS[e[1]]).map(e => { const k = pid + '|' + e[1]; let c = tmp[k] && card(G, tmp[k]); if (!c || c.zone !== 'side') { c = MTG.mkCard(G, e[1], pid); if (!c) return null; c.zone = 'side'; tmp[k] = c.id; } return c.id; }).filter(Boolean); }
  function takeFromSide(G, c) { const p = P(G, c.own); const e = (p.side || []).find(x => x[1] === c.n && x[0] > 0); if (e) { e[0]--; if (e[0] <= 0) p.side.splice(p.side.indexOf(e), 1); } if (G.sideTmp) delete G.sideTmp[c.own + '|' + c.n]; c.zone = 'outside'; }
  const pzone = { lib: 'lib', hand: 'hand', gy: 'gy', exile: 'ex', cmd: 'cmd' };

  /* ---------- alvos e "Defined" ---------- */
  function tg(G, ctx, ab) {
    const so = ctx.so; const list = so && so.tmap ? so.tmap[ab.raw || '?'] : null;
    return (list || []).filter(t => MTG.targetLegal(G, so, t));
  }
  function players(G, ctx, ab, key) {
    key = key || 'Defined';
    if (ab.p.ValidTgts && key === 'Defined' && !ab.p.Defined) { const t = tg(G, ctx, ab); const ps = t.filter(x => x.p).map(x => x.p); if (ps.length) return ps; const cs = t.filter(x => x.c).map(x => card(G, x.c).ctl); if (cs.length && /Player|Opponent/.test(ab.p.ValidTgts) === false) return cs; if (ps.length || t.length) return ps; }
    const d = ab.p[key];
    if (!d) return [ctx.you];
    const out = [];
    d.split(' & ').forEach(term => {
      if (term === 'You') out.push(ctx.you);
      else if (term === 'Opponent' || term === 'Player.Opponent' || term === 'OppNonTeam') out.push(...opps(G, ctx.you));
      else if (term === 'Player') out.push(...MTG.alive(G).map(p => p.id));
      else if (term === 'ChosenPlayer') { const chs = ctx.chosen || (ctx.src && ctx.src.chosen); if (chs && chs.player) out.push(chs.player); }
      else if (term === 'Player.Other') out.push(...MTG.alive(G).map(p => p.id).filter(x => x !== ctx.you));
      else if (term === 'Targeted' || term === 'TargetedPlayer' || term === 'ParentTarget') { const t = (ctx.targets || []).filter(x => x.p).map(x => x.p); out.push(...t); if (!t.length) out.push(...(ctx.targets || []).filter(x => x.c).map(x => card(G, x.c).ctl)); }
      else if (term === 'TargetedController' || term === 'TargetedOwner') out.push(...(ctx.targets || []).filter(x => x.c).map(x => term === 'TargetedOwner' ? card(G, x.c).own : card(G, x.c).ctl));
      else if (term === 'Player.attackedBySourceThisTurn') { const s = ctx.src; if (s && s.attackedT === G.turn.n) out.push(...(s.atkPl || [])); }
      else if (term === 'TriggeredPlayer' || term === 'TriggeredTarget') { if (ctx.trig && ctx.trig.player) out.push(ctx.trig.player); }
      else if (term === 'TriggeredSourceController') { const ev = ctx.trig && ctx.trig.ev; const c = ev && card(G, ev.src); if (ev && (ev.srcCtl || c)) out.push(ev.srcCtl || c.ctl); }   // quem controlava a fonte do dano
      else if (term === 'TriggeredCardController' || term === 'TriggeredCardOwner') { const c = ctx.trig && card(G, ctx.trig.card); if (c) out.push(ctx.trig.lki ? (ctx.trig.ev.ctl || c.own) : c.ctl); }
      else if (term === 'TriggeredSourceSAController') { if (ctx.trig && ctx.trig.so) out.push(ctx.trig.so.ctl); }
      else if (term === 'TriggeredDefender' && ctx.trig && ctx.trig.target && ctx.trig.target.p) out.push(ctx.trig.target.p);
      else if (term === 'DefendingPlayer' || term === 'TriggeredDefendingPlayer') { const att = G.combat && G.combat.att[ctx.src.id]; if (att && att.p) out.push(att.p); else out.push(...opps(G, ctx.you).slice(0, 1)); }
      else if (term === 'RememberedController') out.push(...(ctx.rem || []).map(id => card(G, id).ctl));
      else if (term === 'Player.IsRemembered' || term === 'Remembered' || term === 'RememberedPlayer') { if (ctx.remP != null) out.push(ctx.remP); }
    });
    return [...new Set(out)];
  }
  function cards(G, ctx, ab, key) {
    key = key || 'Defined';
    if (ab.p.ValidTgts && !ab.p[key]) { const t = tg(G, ctx, ab).filter(x => x.c).map(x => x.c); return t; }
    const d = ab.p[key]; if (!d) return ctx.src ? [ctx.src.id] : [];
    const out = [];
    d.split(' & ').forEach(term => {
      if (term === 'Self' || term === 'CorrectedSelf') out.push(ctx.src.id);
      else if (term === 'Targeted' || term === 'ParentTarget' || term === 'ThisTargetedCard') out.push(...(ctx.targets || []).filter(x => x.c).map(x => x.c));
      else if (/^TriggeredCard/.test(term) || term === 'TriggeredNewCardLKICopy' || term === 'TriggeredAttacker' || term === 'TriggeredBlocker') { if (ctx.trig && ctx.trig.card) out.push(ctx.trig.card); }
      else if (term === 'Remembered' || term === 'RememberedLKI' || term === 'DirectRemembered' || term === 'DelayTriggerRemembered' || term === 'DelayTriggerRememberedLKI') out.push(...(ctx.rem || []));
      else if (/^Remembered\./.test(term)) { const f = term.slice(11); out.push(...(ctx.rem || []).filter(id => G.cards[id] && MTG.matchCard(G, card(G, id), 'Card.' + f, ctx))); }   // Remembered.ExiledWithSource (Queller de Feitiços)
      else if (term === 'ChosenCard') { const chs = ctx.chosen || (ctx.src && ctx.src.chosen); if (chs && chs.card) out.push(chs.card); }
      else if (term === 'Imprinted') out.push(...(ctx.imp || []));
      else if (term === 'ExiledWith' || term === 'ExiledCards') G.players.forEach(pl => pl.ex.forEach(id => { if (card(G, id).exiledWith === ctx.src.id) out.push(id); }));
      else if (term === 'Equipped' || term === 'Enchanted') { if (ctx.src.att) out.push(ctx.src.att); }
      else if (term === 'Sacrificed') out.push(...(ctx.sac || []));
      else if (term === 'Discarded') out.push(...(ctx.disc || []));
      else if (term === 'Valid' || /^Valid /.test(term)) out.push(...G.bf.filter(id => MTG.matchCard(G, card(G, id), term.replace(/^Valid ?/, ''), ctx)));
    });
    return [...new Set(out)];
  }
  const stackTargets = (G, ctx, ab) => {
    const t = tg(G, ctx, ab).filter(x => x.s).map(x => G.stack.find(s => s.id === x.s)).filter(Boolean);
    if (t.length) return t;
    if ((ab.p.Defined === 'TriggeredSpellAbility' || ab.p.Defined === 'TriggeredSA') && ctx.trig) { const s = (ctx.trig.so && G.stack.find(s => s.id === ctx.trig.so.id)) || G.stack.find(s => s.card === ctx.trig.card); return s ? [s] : []; }
    if (ab.p.Defined === 'TriggeredSourceSA' && ctx.trig && ctx.trig.so) { const s = G.stack.find(s => s.id === ctx.trig.so.id); return s ? [s] : []; }
    if (ab.p.Defined === 'Parent' || ab.p.Defined === 'ParentTarget') return (ctx.targets || []).filter(x => x.s).map(x => G.stack.find(s => s.id === x.s)).filter(Boolean);
    return [];
  };
  const amt = (G, ctx, v, d) => { if (v == null) return d == null ? 1 : d; if (v === 'AFLifeLost' && ctx.afLifeLost != null) return ctx.afLifeLost; const r = num(G, String(v).replace(/^\+/, ''), ctx); return r; };

  /* ---------- condições ---------- */
  function conditionOk(G, ctx, ab) {
    const p = ab.p;
    if (p.ConditionPresent) {
      let n;
      if (p.ConditionDefined) { const ids = p.ConditionDefined === 'Targeted' ? (ctx.targets || []).filter(x => x.c).map(x => x.c) : cards(G, ctx, { p: { Defined: p.ConditionDefined } }); n = ids.filter(id => MTG.matchCard(G, card(G, id), p.ConditionPresent, ctx)).length; }
      else n = MTG.countValid(G, p.ConditionPresent, ctx, p.ConditionZone);
      if (!MTG.cmp(n, p.ConditionCompare || 'GE1', G, ctx)) return false;
    }
    if (p.ConditionNotPresent) { const n = MTG.countValid(G, p.ConditionNotPresent, ctx, p.ConditionZone); if (n > 0) return false; }
    if (p.ConditionCheckSVar) { const v = num(G, p.ConditionCheckSVar, ctx); if (!MTG.cmp(v, p.ConditionSVarCompare || 'GE1', G, ctx)) return false; }
    if (p.Condition === 'Kicked' && !ctx.kicked) return false;
    if (p.Condition === 'Blessing' && !P(G, ctx.you).blessing) return false;
    if (p.Condition === 'Metalcraft' && MTG.countValid(G, 'Artifact.YouCtrl', ctx) < 3) return false;
    if (p.Condition === 'Threshold' && P(G, ctx.you).gy.length < 7) return false;
    if (p.ConditionTargetValidTargeting) return true;
    return true;
  }

  /* ---------- corrente de efeitos ---------- */
  MTG.runChain = function* (G, ctx, ab) {
    let cur = ab; let guard = 0;
    if (ab && ab.p && ab.p.Cost && ctx.so && ctx.so.kind === 'trigger' && !/^Draw</.test(String(ab.p.Cost))) {   // "você pode pagar {X}/{N}" num gatilho (Depala)
      const pc = F.parseCost(ab.p.Cost); if (pc.mana && !pc.parts.length) { const src = ctx.src; let X = 0;
        if (pc.mana.x) { const mx = MTG.maxPayableXf(G, ctx.you, src, pc.mana, { card: src, activated: true, src }, false, ab); if (mx <= 0) return;
          const a = yield ask(ctx.you, { kind: 'number', text: `${nm(src)}: pagar X? (0 = não paga) ${ab.p.SpellDescription || ''}`.trim(), min: 0, max: mx, card: src && src.id }); X = (a && +a.v) || 0; if (!X) return; }
        else { const can = !!MTG.planPayment(G, ctx.you, pc.mana, { card: src, src }); const a = can ? yield ask(ctx.you, { kind: 'yesno', text: `${nm(src)}: pagar ${F.manaText ? F.manaText(pc.mana) : ab.p.Cost}?`, card: src && src.id }) : null; if (!a || !a.v) return; }
        const mana = { g: pc.mana.g + X * (pc.mana.x || 0), x: 0, s: pc.mana.s.slice() };
        if (!(yield* MTG.payManaNow(G, ctx.you, mana, src))) return; ctx.x = X; if (ctx.so) ctx.so.x = X; } }
    if (ab && ab.p && ab.p.Cost && ctx.so && ctx.so.kind === 'trigger') { const dm = String(ab.p.Cost).match(/^Draw<(\d+)\/You>$/); if (dm) { const a = yield ask(ctx.you, { kind: 'yesno', text: `${nm(ctx.src)}: comprar ${dm[1]} card(s)? ${ab.p.SpellDescription || ''}`, card: ctx.src && ctx.src.id }); if (!a || !a.v) return; MTG.draw(G, ctx.you, +dm[1]); } }
    while (cur && guard++ < 30) {
      cur.svars = cur.svars || ab.svars;
      if (conditionOk(G, ctx, cur)) {
        const fx = EFFECTS[cur.api];
        if (fx) yield* fx(G, ctx, cur);
        else yield* manualStep(G, ctx, cur);
        if (cur.p.RememberObjects === 'Targeted') ctx.rem.push(...(ctx.targets || []).filter(x => x.c).map(x => x.c));
        if (cur.p.RememberTargets && cur.p.ValidTgts) { const tt = (tg(G, ctx, cur).length ? tg(G, ctx, cur) : (ctx.targets || [])).filter(x => x.c).map(x => x.c); tt.forEach(id => { if (!ctx.rem.includes(id)) ctx.rem.push(id); }); }
      }
      cur = cur.p.SubAbility ? MTG.linked(cur, cur.p.SubAbility) : null;
    }
  };
  function* manualStep(G, ctx, ab) {
    const src = ctx.src; const what = ab.p.SpellDescription || ab.p.StackDescription || (src && src.def.oracle) || ab.api;
    MTG.noteUnsupported(G, src, `${ab.api}: ${String(what).slice(0, 120)}`);
    yield ask(ctx.you, { kind: 'manual', text: `${nm(src)} — esta parte não é automática:\n"${what}"\nUse os controles manuais (mover cartas, vida, marcadores, fichas) e clique em Concluir.`, card: src && src.id });
  }

  /* ---------- efeitos ---------- */
  function* moveTo(G, c, dest, opt) {
    opt = opt || {};
    if (dest === 'bf') return yield* MTG.enterBFgen(G, c, { ctl: opt.ctl || c.own, tapped: opt.tapped, transformed: opt.transformed, att: opt.att });
    MTG.moveCard(G, c, dest, opt);
    if (dest === 'exile' && opt.by && c.zone === 'exile') c.exiledWith = opt.by;   // "exilada com" (Labirinto de Ugin, Karn…)
  }
  // "volta com um efeito": Animate das SVars (ex.: Tenacidade Duradoura volta como encantamento, não criatura)
  function applyStaticEffect(G, ctx, key, c) {
    const raw = (ctx.ab && ctx.ab.svars && ctx.ab.svars[key]) || (ctx.src && ctx.src.def.SVar[key]); if (!raw) return;
    const st = F.parseLine(raw).p; const e = { id: 'f' + (++G.nid), ids: [c.id], ts: c.ts, until: 'perm', src: ctx.src.id };
    if (st.AddType) e.types = st.AddType.split(' & '); if (st.RemoveCardTypes) e.removeCardTypes = true;
    if (st.AddKeyword) e.kw = st.AddKeyword.split(' & ');
    G.fx.push(e); G.ver++;
  }
  const EFFECTS = {
    *DealDamage(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.NumDmg, 0);
      const src = ab.p.DamageSource ? card(G, cards(G, ctx, { p: { Defined: ab.p.DamageSource } })[0]) || ctx.src : ctx.src;
      const t = ab.p.ValidTgts ? tg(G, ctx, ab) : [...players(G, ctx, { p: { Defined: ab.p.Defined } }).map(p => ({ p })), ...(ab.p.DefinedCards ? cards(G, ctx, { p: { Defined: ab.p.DefinedCards } }).map(c => ({ c })) : [])];
      if (!ab.p.ValidTgts && /Self|Targeted|Remembered|Equipped|Enchanted|TriggeredCard/.test(ab.p.Defined || '') ) cards(G, ctx, ab).forEach(c => t.push({ c }));
      t.forEach(x => { const d = MTG.dealDamage(G, src, x, n, false); if (x.c && d > 0 && ab.p.RememberDamaged) ctx.rem.push(x.c); });
      if (ab.p.ReplaceDyingDefined) t.forEach(x => { if (x.c && card(G, x.c)) card(G, x.c).exileIfDies = G.turn.n; });
      if (t.length) log(G, `${nm(src)} causa ${n} de dano`);
    },
    *DamageAll(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.NumDmg, 0);
      const cs = ab.p.ValidCards ? G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards, ctx)) : [];
      const ps = ab.p.ValidPlayers ? MTG.alive(G).map(p => p.id).filter(id => MTG.matchPlayer(G, id, ab.p.ValidPlayers, ctx)) : [];
      cs.forEach(id => MTG.dealDamage(G, ctx.src, { c: id }, n)); ps.forEach(id => MTG.dealDamage(G, ctx.src, { p: id }, n));
      log(G, `${nm(ctx.src)} causa ${n} de dano a vários`);
    },
    *Draw(G, ctx, ab) { const n = Math.max(0, amt(G, ctx, ab.p.NumCards, 1)); players(G, ctx, ab).forEach(pid => { MTG.draw(G, pid, n); log(G, `${P(G, pid).name} comprou ${n}`); }); },
    *Discard(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.NumCards, 1); const mode = ab.p.Mode || 'TgtChoose'; const allDisc = [];
      for (const pid of players(G, ctx, ab)) {
        const hand = P(G, pid).hand.slice(); if (!hand.length) continue;
        const valid = hand.filter(id => !ab.p.DiscardValid || MTG.matchCard(G, card(G, id), ab.p.DiscardValid, ctx));
        let ids = [];
        if (mode === 'Hand') ids = hand;
        else if (mode === 'Random') { const pool = valid.slice(); while (ids.length < n && pool.length) ids.push(pool.splice(Math.floor(MTG.rnd(G) * pool.length), 1)[0]); }
        else if (mode === 'RevealYouChoose' || mode === 'RevealTgtChoose' || mode === 'LookYouChoose') {
          G.revealed[pid] = hand.slice(); MTG.know(G, pid, hand);
          log(G, `${P(G, pid).name} revelou a mão: ${hand.map(id => nm(card(G, id))).join(', ')}`);
          const chooser = mode === 'RevealTgtChoose' ? pid : ctx.you;
          ids = valid.length ? yield* askCards(chooser, { text: `Escolha ${Math.min(n, valid.length)} carta(s) para ${P(G, pid).name} descartar`, from: valid, min: Math.min(n, valid.length), max: Math.min(n, valid.length), show: hand }) : [];
          delete G.revealed[pid];
        } else if (ab.p.UnlessType && hand.some(id => MTG.matchCard(G, card(G, id), ab.p.UnlessType, ctx))) {
          const alt = hand.filter(id => MTG.matchCard(G, card(G, id), ab.p.UnlessType, ctx));
          const what = MTG.vPt(ab.p.UnlessType) || 'carta'; const a = yield ask(pid, { kind: 'yesno', text: `${nm(ctx.src)}: descartar só 1 ${what} em vez de ${n} cartas?`, card: ctx.src.id });
          if (a && a.v) ids = yield* askCards(pid, { text: `Descarte 1 ${what}`, from: alt, min: 1, max: 1, hiddenFromOthers: true });
          else { const k = Math.min(n, valid.length); ids = k ? yield* askCards(pid, { text: `Descarte ${k} carta(s)`, from: valid, min: k, max: k, hiddenFromOthers: true, src: ctx.src && ctx.src.id }) : []; }
        } else { const k = Math.min(n, valid.length); ids = k ? yield* askCards(pid, { text: `Descarte ${k} carta(s)`, from: valid, min: k, max: k, hiddenFromOthers: true, src: ctx.src && ctx.src.id }) : []; }
        ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'discard' })); allDisc.push(...ids); ctx.disc = allDisc.slice(); if (ab.p.RememberDiscarded) ctx.rem.push(...ids);
        if (ids.length) log(G, `${P(G, pid).name} descartou ${ids.map(id => nm(card(G, id))).join(', ')}`);
      }
    },
    *Destroy(G, ctx, ab) {
      const list = cards(G, ctx, ab).map(id => card(G, id)).filter(c => c && c.zone === 'bf'); const ind = new Set(list.filter(c => hasKw(G, c, 'Indestructible')).map(c => c.id));
      for (const c of list) { if (ind.has(c.id)) { log(G, `${nm(c)} é indestrutível`); continue; } if (c.zone !== 'bf') continue; if (MTG.regenerate(G, c, !!ab.p.NoRegen)) continue; yield* MTG.askOptRepl(G, c, 'gy'); MTG.moveCard(G, c, 'gy', { cause: 'destroy' }); log(G, `${nm(c)} foi destruído`); }
    },
    *DestroyAll(G, ctx, ab) {
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx));
      const doomed = ids.filter(id => !hasKw(G, card(G, id), 'Indestructible'));   // tudo ao mesmo tempo: quem era indestrutível no momento fica
      for (const id of doomed) yield* MTG.askOptRepl(G, card(G, id), 'gy');
      doomed.forEach(id => { const c = card(G, id); if (c.zone === 'bf' && !MTG.regenerate(G, c, !!ab.p.NoRegen)) MTG.moveCard(G, c, 'gy', { cause: 'destroy' }); });
      log(G, `${nm(ctx.src)} destruiu ${ids.length} permanente(s)`);
    },
    *ChangeZone(G, ctx, ab) {
      const p = ab.p; const dest = ZONE[p.Destination] || 'gy';
      const origin = String(p.Origin || '').split(',').map(o => ZONE[o.trim()]).filter(Boolean);
      const hidden = p.Hidden || p.ChangeType || (origin.includes('lib') && !p.ValidTgts && !p.Defined);
      const opt = { pos: p.LibraryPosition === '-1' ? 'bottom' : p.LibraryPosition != null ? +p.LibraryPosition : undefined, tapped: !!p.Tapped, transformed: p.Transformed === 'True', ctl: p.GainControl ? ctx.you : undefined };
      if (origin.includes('stack') && p.ValidTgts) {   // mágica alvo na pilha vai para outra zona (Queller de Feitiços exila; Remand devolve)
        const sos = tg(G, ctx, ab).filter(x => x.s).map(x => G.stack.find(z => z.id === x.s)).filter(Boolean);
        for (const so of sos) { const c = card(G, so.card || so.src); G.stack = G.stack.filter(z => z !== so); if (so.kind !== 'spell' || so.copy || !c) continue;
          c.zone = 'stack'; yield* moveTo(G, c, dest === 'bf' ? 'gy' : dest, { ...opt, by: ctx.src && ctx.src.id }); if (p.RememberChanged) ctx.rem.push(c.id); log(G, `${nm(c)} saiu da pilha (${dest === 'exile' ? 'exilada' : dest === 'hand' ? 'para a mão' : dest})`); }
        if (sos.length) { G.ver++; return; }
      }
      if (p.AttachedTo && dest === 'bf') { const at = cards(G, ctx, { p: { Defined: p.AttachedTo } }).find(id => G.cards[id] && card(G, id).zone === 'bf'); if (at) opt.att = at; }   // volta presa a… (Estrangulador Vingativo vira aura na criatura alvo)
      if (hidden && !p.ValidTgts && (!p.Defined || p.DefinedPlayer)) {
        const who = p.DefinedPlayer ? players(G, ctx, { p: { Defined: p.DefinedPlayer } }) : [ctx.you];
        for (const pid of who) {
          const zones = origin.length ? origin : ['lib'];
          const pool = zones.flatMap(z => z === 'side' ? sideCards(G, pid) : z === 'bf' ? G.bf.filter(id => card(G, id).ctl === pid) : (P(G, pid)[pzone[z]] || []).filter(id => z !== 'exile' || !card(G, id).fd));
          const valid = pool.filter(id => MTG.matchCard(G, card(G, id), p.ChangeType || 'Card', { ...ctx, you: pid === ctx.you ? ctx.you : ctx.you }));
          const nmax = p.ChangeNum === 'All' ? valid.length : amt(G, ctx, p.ChangeNum, 1);
          const chooser = p.Chooser === 'You' ? ctx.you : pid;   // "esse jogador procura no próprio grimório" (Maralen, Caminho para o Exílio); Chooser$ You = você procura no dele
          if (zones.includes('hand') && pid !== chooser) { G.revealed[pid] = P(G, pid).hand.slice(); MTG.know(G, pid, P(G, pid).hand); }
          const k = Math.min(nmax, valid.length);
          if (!valid.length && zones.includes('side')) log(G, `${nm(ctx.src)}: não há carta válida no sideboard${zones.includes('exile') ? ' nem no exílio' : ''} de ${P(G, chooser).name} (sideboard com ${sideCards(G, chooser).length} carta(s))`);
          const ids = k ? yield* askCards(chooser, { text: `${nm(ctx.src)}: escolha até ${k}${zones.includes('side') ? ` — do seu sideboard${zones.includes('exile') ? ' ou do exílio' : ''}` : ''}${dest === 'bf' ? ' (vai para o campo)' : dest === 'hand' ? ' (vai para a mão)' : ''}`, from: valid, min: (p.Mandatory || (zones.includes('hand') && !p.Optional && pid !== chooser)) ? k : 0, max: k, show: pool, always: true, hiddenFromOthers: zones.includes('lib') }) : [];
          delete G.revealed[pid];
          const shuf = zones.includes('lib') && p.Shuffle !== 'False';
          if (shuf && dest === 'lib') shuffle(G, P(G, pid).lib);   // "embaralhe e ponha a carta no topo"
          let order = ids;
          if (p.Reorder && dest === 'lib' && ids.length > 1) order = (yield* MTG.askOrder(chooser, ids, `${nm(ctx.src)}: ordem em que voltam para o topo (a nº 1 fica por cima)`)).slice().reverse();
          for (const id of order) { const sc = card(G, id); if (sc.zone === 'side') { takeFromSide(G, sc); if (dest === 'hand') { sc.zone = 'hand'; P(G, sc.own).hand.push(sc.id); MTG.know(G, sc.own, [sc.id]); if (p.RememberChanged) ctx.rem.push(id); continue; } }
            yield* moveTo(G, card(G, id), dest, { ...opt, by: ctx.src && ctx.src.id, ctl: opt.ctl || (dest === 'bf' ? (p.GainControl ? ctx.you : chooser === ctx.you && pid === ctx.you ? ctx.you : card(G, id).own) : undefined) }); if (p.RememberChanged) ctx.rem.push(id); if (p.Imprint) (ctx.imp = ctx.imp || []).push(id); if (p.StaticEffect && card(G, id).zone === 'bf') applyStaticEffect(G, ctx, p.StaticEffect, card(G, id)); }
          if (ids.length) log(G, `${P(G, chooser).name} pegou ${ids.map(id => nm(card(G, id))).join(', ')} → ${({ bf: 'campo', hand: 'mão', gy: 'cemitério', exile: 'exílio', lib: 'grimório' })[dest]}`);
          if (shuf && dest !== 'lib') shuffle(G, P(G, pid).lib);
          // "procure … revele-a … coloque na mão / no topo": todos continuam vendo a carta (como a mão revelada)
          if (ids.length && (dest === 'hand' || dest === 'lib') && zones.includes('lib') && !p.NoLooking && (p.Reveal || /search(?:es)? (?:your|their|his or her|that player's) library for [^.]*?reveal/i.test((ctx.src && ctx.src.def.oracle) || ''))) {
            const shown = ids.filter(id => { const sc = card(G, id); return sc.zone === dest; }); shown.forEach(id => MTG.know(G, card(G, id).own, [id]));
            const onTop = dest === 'lib' && String(p.LibraryPosition) === '0';
            if (shown.length) log(G, `${P(G, chooser).name} revelou ${shown.map(id => nm(card(G, id))).join(', ')}${onTop ? ' e colocou no topo do grimório (fica à mostra)' : dest === 'hand' ? ' e colocou na mão (fica à mostra)' : ''}`);
          }
        }
        return;
      }
      const ids = cards(G, ctx, ab);
      for (const id of ids) {
        const c = card(G, id); if (!c) continue;
        if (origin.length && !origin.includes(c.zone)) continue;
        if (c.zone === 'stack') { G.stack = G.stack.filter(s => s.card !== c.id); c.zone = 'stack'; }
        let o2 = opt;
        if (p.AlternativeDecider && p.DestinationAlternative === 'Library' && dest === 'lib') {   // o dono escolhe topo ou fundo (Sutileza)
          const dec = p.AlternativeDecider === 'TargetedOwner' ? c.own : ctx.you;
          const a = yield ask(dec, { kind: 'yesno', text: `${nm(c)} volta para o grimório: colocar no TOPO? (Não = no fundo)`, card: c.id });
          o2 = { ...opt, pos: a && a.v ? 0 : 'bottom' };
        }
        yield* moveTo(G, c, dest, { ...o2, by: ctx.src && ctx.src.id });
        log(G, `${nm(c)} → ${({ bf: 'campo de batalha', hand: 'mão do dono', gy: 'cemitério', exile: 'exílio', lib: 'grimório' })[dest]}`);
        if (p.RememberChanged) ctx.rem.push(id);
        if (p.Imprint) (ctx.imp = ctx.imp || []).push(id);
        if (p.StaticEffect && c.zone === 'bf') applyStaticEffect(G, ctx, p.StaticEffect, c);
      }
    },
    *ChangeZoneAll(G, ctx, ab) {
      const p = ab.p; const dest = ZONE[p.Destination] || 'gy';
      const origin = String(p.Origin || 'Battlefield').split(',').map(o => ZONE[o.trim()]);
      let who = MTG.alive(G).map(x => x.id);
      if (p.ValidTgts || p.Defined) { const ps = players(G, ctx, ab); if (ps.length) who = ps; }
      const ids = [];
      origin.forEach(z => { if (z === 'bf') ids.push(...G.bf.filter(id => who.includes(card(G, id).ctl))); else if (pzone[z]) who.forEach(pid => ids.push(...P(G, pid)[pzone[z]])); else MTG.noteUnsupported(G, ctx.src, 'Mover todas as cartas de ' + z); });
      const sel = ids.filter(id => MTG.matchCard(G, card(G, id), p.ChangeType || 'Card', ctx));
      for (const id of sel) yield* moveTo(G, card(G, id), dest, { by: ctx.src && ctx.src.id, tapped: !!p.Tapped });
      if (origin.includes('lib') && p.Shuffle !== 'False') who.forEach(pid => shuffle(G, P(G, pid).lib));
      log(G, `${nm(ctx.src)}: ${sel.length} carta(s) → ${({ bf: 'campo', hand: 'mão', gy: 'cemitério', exile: 'exílio', lib: 'grimório' })[dest]}`);
    },
    *Counter(G, ctx, ab) {
      for (const so of stackTargets(G, ctx, ab)) {
        const c = card(G, so.card || so.src);
        if (so.kind === 'spell' && c && (c.def.K.some(k => /can't be countered/i.test(k)) || so.uncounterable || c.def.R.some(r => r.p.Event === 'Counter' && /Self/.test(r.p.ValidCard || '')) || MTG.uncounterableBy(G, c))) { log(G, `${nm(c)} não pode ser anulada`); continue; }
        if (ab.p.UnlessCost) {
          const payer = ab.p.UnlessPayer ? (players(G, { ...ctx, targets: [{ c: so.card || so.src }] }, { p: { Defined: ab.p.UnlessPayer.replace('TriggeredSourceSAController', 'TargetedController') } })[0] || so.ctl) : so.ctl;
          const paid = yield* payUnless(G, payer, ab.p.UnlessCost, ctx, c);
          if (paid) { log(G, `${P(G, payer).name} pagou e evitou a anulação`); continue; }
        }
        G.stack = G.stack.filter(s => s !== so);
        { const pl = (G.plays || []).slice().reverse().find(x => (x.k === 'cast' || x.k === 'act' || x.k === 'trig') && x.src === (so.card || so.src)); if (pl) { pl.res = 'anulada'; pl.by = ctx.src && ctx.src.id; } }
        if (so.kind === 'spell' && c && !so.copy) { c.zone = 'stack'; MTG.moveCard(G, c, ZONE[ab.p.Destination] || (so.how === 'flashback' || so.exileAfter ? 'exile' : 'gy')); }
        log(G, `${nm(c)} foi anulada`);
      }
    },
    *GainLife(G, ctx, ab) { const n = amt(G, ctx, ab.p.LifeAmount, 1); players(G, ctx, ab).forEach(pid => { MTG.gainLife(G, pid, n); log(G, `${P(G, pid).name} ganhou ${n} de vida`); }); },
    *LoseLife(G, ctx, ab) { const n = amt(G, ctx, ab.p.LifeAmount, 1); ctx.afLifeLost = 0; players(G, ctx, ab).forEach(pid => { const t = MTG.teamOf(G, pid), l0 = t.life; MTG.loseLife(G, pid, n); ctx.afLifeLost += Math.max(0, l0 - t.life); log(G, `${P(G, pid).name} perdeu ${n} de vida`); }); },
    *SetLife(G, ctx, ab) { const n = amt(G, ctx, ab.p.LifeAmount, 0); players(G, ctx, ab).forEach(pid => { teamOf(G, pid).life = n; }); },
    *Pump(G, ctx, ab) {
      const p = amt(G, ctx, ab.p.NumAtt, 0), t = amt(G, ctx, ab.p.NumDef, 0); const kw = ab.p.KW ? ab.p.KW.split(' & ') : null;
      const ids = cards(G, ctx, ab).filter(id => card(G, id).zone === 'bf');
      if (ids.length) G.fx.push({ id: 'f' + (++G.nid), ids, p, t, kw, until: ab.p.Duration === 'Permanent' ? 'perm' : ab.p.Duration === 'UntilYourNextTurn' ? 'next:' + ctx.you : 'eot', src: ctx.src.id });
      if (ab.p.ReplaceDyingDefined) ids.forEach(id => { card(G, id).exileIfDies = G.turn.n; });
      if (ids.length) log(G, `${ids.map(id => nm(card(G, id))).join(', ')} ganha ${p >= 0 ? '+' : ''}${p}/${t >= 0 ? '+' : ''}${t}${kw ? ' e ' + kw.join(', ') : ''}`);
      G.ver++;
    },
    *PumpAll(G, ctx, ab) {
      const p = amt(G, ctx, ab.p.NumAtt, 0), t = amt(G, ctx, ab.p.NumDef, 0); const kw = ab.p.KW ? ab.p.KW.split(' & ') : null;
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Creature', ctx));
      G.fx.push({ ids, p, t, kw, until: 'eot', src: ctx.src.id }); G.ver++;
    },
    *PutCounter(G, ctx, ab) {
      if (ab.p.Monstrosity) { const c = ctx.src; if (!c || c.zone !== 'bf') return; if (c.monstrous) { log(G, `${nm(c)} já é monstruoso`); return; } const k = MTG.addCounters(G, c, 'P1P1', amt(G, ctx, ab.p.Monstrosity, 1)); c.monstrous = true; log(G, `${nm(c)} ficou monstruoso: ${k} marcador(es) +1/+1`); G.ver++; return; }
      const t = ab.p.CounterType || 'P1P1'; const n = ab.p.Adapt ? amt(G, ctx, ab.p.Adapt, 1) : amt(G, ctx, ab.p.CounterNum, 1);
      cards(G, ctx, ab).forEach(id => { const c = card(G, id); if (c.zone !== 'bf' || n <= 0) return;
        if (ab.p.Adapt && (c.ctr.P1P1 || 0) > 0) { log(G, `${nm(c)} já tem marcador +1/+1: adaptar não faz nada`); return; } const nn = MTG.addCounters(G, c, t, n, c.ctl); log(G, `${nm(c)} recebe ${nn} marcador(es) ${t === 'P1P1' ? '+1/+1' : t === 'M1M1' ? '-1/-1' : t}`);  });
      G.ver++;
    },
    *PutCounterAll(G, ctx, ab) {
      const t = ab.p.CounterType || 'P1P1'; const n = amt(G, ctx, ab.p.CounterNum, 1); if (n <= 0) return;
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Creature.YouCtrl', ctx));
      ids.forEach(id => { const c = card(G, id); const k = MTG.counterRepl(G, c, c.ctl, n, ctx.you, t); c.ctr[t] = (c.ctr[t] || 0) + k; MTG.emit(G, { type: 'counters', card: c.id, ctype: t, n: k, pid: ctx.you }); });
      if (ids.length) log(G, `${ids.length} permanente(s) recebem ${n} marcador(es) ${t === 'P1P1' ? '+1/+1' : t}`); G.ver++;
    },
    *RemoveCounter(G, ctx, ab) {
      const t = ab.p.CounterType || 'P1P1'; const n = ab.p.CounterNum === 'All' ? 1e9 : amt(G, ctx, ab.p.CounterNum, 1); const upTo = !!ab.p.UpTo;   // All: tira todos (Mapa do Tesouro)
      const CN = { LOYALTY: 'lealdade', P1P1: '+1/+1', M1M1: '−1/−1', LORE: 'saga', CHARGE: 'carga', VOID: 'vazio', LEVEL: 'nível', OIL: 'óleo', POISON: 'veneno' };
      for (const id of cards(G, ctx, ab)) { const c = card(G, id); if (!c) continue;
        const types = t === 'Any' ? Object.keys(c.ctr).filter(k => c.ctr[k] > 0) : [t];
        let rem = n;
        for (const k of types) { const have = c.ctr[k] || 0; if (!have || rem <= 0) continue;
          let take = Math.min(have, rem);
          if (upTo || types.length > 1) { const a = yield ask(ctx.you, { kind: 'number', text: `${nm(ctx.src)}: quantos marcadores de ${CN[k] || k} tirar de ${nm(c)}? (até ${take})`, min: 0, max: take, card: c.id }); take = Math.max(0, Math.min(take, +((a && a.v) ?? take))); }
          c.ctr[k] = have - take; if (!c.ctr[k]) delete c.ctr[k]; rem -= take;
          if (take) log(G, `${nm(c)} perdeu ${take} marcador(es) de ${CN[k] || k}`); }
      }
      G.ver++;
    },
    *Token(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.TokenAmount, 1);
      const owners = ab.p.TokenOwner ? players(G, ctx, { p: { Defined: ab.p.TokenOwner.replace('TargetedPlayer', 'Targeted') }, raw: ab.raw }) : [ctx.you];
      const owner2 = ab.p.ValidTgts && /Player/.test(ab.p.ValidTgts) && ab.p.TokenOwner ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : owners;
      const scripts = String(ab.p.TokenScript || '').split(',').map(s => s.trim()).filter(Boolean);
      if (!scripts.length) { yield* manualStep(G, ctx, ab); return; }
      if (!owners.length && !owner2.length) return;   // "o controlador dele cria…" sem alvo (até um alvo, nenhum escolhido)
      for (const pid of (owner2.length ? owner2 : owners)) for (let i = 0; i < n; i++) for (const sc of scripts) {
        const tk = MTG.mkToken(G, sc, pid); if (!tk) { MTG.noteUnsupported(G, ctx.src, 'Ficha desconhecida: ' + sc); continue; }
        if (ab.p.TokenPower != null || ab.p.TokenToughness != null) { const tp = ab.p.TokenPower != null ? amt(G, ctx, ab.p.TokenPower, 0) : null, tt = ab.p.TokenToughness != null ? amt(G, ctx, ab.p.TokenToughness, 0) : null; G.fx.push({ id: 'f' + (++G.nid), ids: [tk.id], setP: tp, setT: tt, until: 'perm', src: ctx.src && ctx.src.id }); }   // fichas X/X
        yield* MTG.enterBFgen(G, tk, { ctl: pid, tapped: !!ab.p.TokenTapped, attacking: ab.p.TokenAttacking && G.combat ? (Object.values(G.combat.att)[0] || null) : null });
        if (ab.p.RememberTokens) ctx.rem.push(tk.id); if (ab.p.ImprintTokens) ctx.imp.push(tk.id);
      }
      log(G, `${P(G, owners[0] || owner2[0]).name} cria ${n * scripts.length} ficha(s) ${scripts.map(s => { const d = MTG.tokenDef(s); return d ? (d.pt || d.name) : s; }).join(', ')}`);
    },
    *Investigate(G, ctx, ab) { const n = amt(G, ctx, ab.p.Num, 1); for (const pid of players(G, ctx, ab)) { for (let i = 0; i < n; i++) { const tk = MTG.mkToken(G, 'c_a_clue_draw', pid); if (tk) yield* MTG.enterBFgen(G, tk, { ctl: pid }); } log(G, `${P(G, pid).name} investigou (ficha de Pista)`); } },
    *Amass(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.Num, 1); let army = G.bf.map(id => card(G, id)).find(c => c.ctl === ctx.you && hasType(G, c, 'Army'));
      if (!army) { army = MTG.mkToken(G, 'b_0_0_' + String(ab.p.Type || 'orc').toLowerCase() + '_army', ctx.you) || MTG.mkToken(G, 'b_0_0_zombie_army', ctx.you); if (army) yield* MTG.enterBFgen(G, army, { ctl: ctx.you }); }
      if (army) army.ctr.P1P1 = (army.ctr.P1P1 || 0) + n;
    },
    *Mana(G, ctx, ab) {
      const pr = String(ab.p.Produced || 'C'); const n = amt(G, ctx, ab.p.Amount, 1);
      let col = pr.split(' ')[0]; if (/Combo|Any/.test(pr)) { const a = yield ask(ctx.you, { kind: 'color', text: 'Escolha a cor da mana', options: /Any/.test(pr) ? ['W', 'U', 'B', 'R', 'G'] : pr.replace('Combo ', '').split(' ') }); col = (a && a.v) || 'C'; }
      for (let i = 0; i < n; i++) G.pool[ctx.you].push({ c: col, r: ab.p.RestrictValid || null, src: ctx.src.id, keep: ab.p.PersistentMana ? G.turn.n : undefined });
    },
    *Scry(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.ScryNum, 1);
      for (const pid of players(G, ctx, ab)) {
        const top = P(G, pid).lib.slice(0, n); if (!top.length) continue;
        // uma escolha só: clique na ordem das que ficam no topo; as não escolhidas vão para o fundo
        const keep = yield* MTG.askOrder(pid, top, `Vidência ${n}: clique, na ordem, nas que ficam no TOPO — as outras vão para o fundo`, true);
        const bottom = top.filter(id => !keep.includes(id));
        bottom.forEach(id => MTG.moveCard(G, card(G, id), 'lib', { pos: 'bottom' }));
        if (keep.length) MTG.putOnTop(G, pid, keep);
        log(G, `${P(G, pid).name} fez vidência ${n} (${bottom.length} para o fundo)`);
      }
    },
    *Surveil(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.Amount || ab.p.SurveilNum, 1);
      for (const pid of players(G, ctx, ab)) {
        const top = P(G, pid).lib.slice(0, n); if (!top.length) continue;
        const gy = yield* askCards(pid, { text: `Vigiar ${n}: escolha as que vão para o CEMITÉRIO`, from: top, min: 0, max: top.length, always: true, hiddenFromOthers: true });
        gy.forEach(id => MTG.moveCard(G, card(G, id), 'gy'));
        const keep = top.filter(id => !gy.includes(id));
        if (keep.length > 1) MTG.putOnTop(G, pid, yield* MTG.askOrder(pid, keep, `Vigiar: ordem das cartas que ficam no TOPO (a 1ª é a próxima compra)`));
        log(G, `${P(G, pid).name} vigiou ${n} (${gy.length} para o cemitério)`);
      }
    },
    *Mill(G, ctx, ab) { const n = amt(G, ctx, ab.p.NumCards, 1);
      if (ab.p.Optional) { const a = yield ask(ctx.you, { kind: 'yesno', text: `${nm(ctx.src)}: moer ${n}?`, card: ctx.src.id }); if (!a || !a.v) return; }
      players(G, ctx, ab).forEach(pid => { const ids = P(G, pid).lib.slice(0, n); ids.forEach(id => MTG.moveCard(G, card(G, id), ab.p.Destination === 'Exile' ? 'exile' : 'gy')); log(G, `${P(G, pid).name} moeu ${ids.length}`); }); },
    *Dig(G, ctx, ab) {
      const p = ab.p; const n = amt(G, ctx, p.DigNum, 1);
      for (const pid of players(G, ctx, ab)) {
        const top = P(G, pid).lib.slice(0, n); if (!top.length) continue;
        const valid = top.filter(id => !p.ChangeValid || MTG.matchCard(G, card(G, id), p.ChangeValid, ctx));
        const cnum = p.ChangeNum === 'All' ? valid.length : p.ChangeNum === 'Any' || p.AnyNumber ? valid.length : amt(G, ctx, p.ChangeNum, 1);
        const k = Math.min(cnum, valid.length);
        const optional = p.Optional || p.AnyNumber || p.ChangeNum === 'Any';
        if (p.Reveal) log(G, `${P(G, pid).name} revelou ${top.map(id => nm(card(G, id))).join(', ')}`);
        const chooserExpr = p.Choser || p.Chooser; const chooser = chooserExpr && /Opponent/.test(chooserExpr) ? (opps(G, ctx.you)[0] || ctx.you) : ctx.you;
        const ids = k ? yield* askCards(chooser, { text: `${nm(ctx.src)}: ${chooser !== ctx.you ? `${P(G, chooser).name} escolhe` : 'escolha'} ${optional ? 'até ' : ''}${k} das ${top.length} cartas do topo de ${P(G, pid).name}${p.DestinationZone ? ' (vai para ' + ({ Hand: 'a mão', Battlefield: 'o campo', Exile: 'o exílio', Graveyard: 'o cemitério' })[p.DestinationZone] + ')' : ' (vai para a mão)'}`, from: valid, min: optional ? 0 : k, max: k, show: top, always: optional || valid.length > k || chooser !== ctx.you, hiddenFromOthers: !p.Reveal && chooser === ctx.you }) : [];
        const d1 = ZONE[p.DestinationZone || 'Hand'], d2 = ZONE[p.DestinationZone2 || 'Library'];
        for (const id of ids) yield* moveTo(G, card(G, id), d1, { by: ctx.src && ctx.src.id, tapped: !!p.Tapped, ctl: ctx.you, pos: p.LibraryPosition === '-1' ? 'bottom' : undefined, fd: d1 === 'exile' && !!p.ExileFaceDown });
        if (p.RememberChanged) ctx.rem.push(...ids);
        // "revele um card incolor dentre eles e coloque na mão": o oponente vê qual foi
        if ((p.Reveal || (p.ChangeValid && /reveal/i.test((ctx.src && ctx.src.def.oracle) || ''))) && (d1 === 'hand' || d1 === 'lib') && ids.length) { ids.forEach(id => MTG.know(G, card(G, id).own, [id])); log(G, `${P(G, ctx.you).name} revelou ${ids.map(id => nm(card(G, id))).join(', ')} e colocou na mão`); }
        let rest = top.filter(id => !ids.includes(id));
        // "coloque o restante no fundo em qualquer ordem"
        if (d2 === 'lib' && p.LibraryPosition2 !== '0' && rest.length > 1 && /any order/i.test((ctx.src && ctx.src.def.oracle) || '') && P(G, pid).lib.length > rest.length) rest = yield* MTG.askOrder(chooser, rest, `${nm(ctx.src)}: ordem das cartas que vão para o FUNDO do grimório (a 1ª fica mais acima; a última é a carta do fundo)`);
        for (const id of rest) yield* moveTo(G, card(G, id), d2, { by: ctx.src && ctx.src.id, pos: p.LibraryPosition2 === '0' ? 0 : 'bottom', ctr: d2 === 'exile' && p.ExileWithCounters ? { [p.ExileWithCounters]: 1 } : null });
        if (p.Reveal || chooser !== ctx.you) log(G, `${P(G, chooser).name} escolheu ${ids.map(id => nm(card(G, id))).join(', ') || 'nada'}${rest.length && d2 === 'exile' ? `; ${rest.map(id => nm(card(G, id))).join(', ')} foi exilada${p.ExileWithCounters ? ' com marcador ' + ({ SILVER: 'prateado' })[p.ExileWithCounters] || p.ExileWithCounters : ''}` : ''}`);
      }
    },
    *Sacrifice(G, ctx, ab) {
      const p = ab.p;
      if ((!p.SacValid || p.SacValid === 'Self') && (p.Defined === 'Self' || !p.Defined)) { const c = ctx.src; if (c && c.zone === 'bf') { MTG.moveCard(G, c, 'gy', { cause: 'sac' }); log(G, `${nm(c)} foi sacrificado`); } return; }
      const n = amt(G, ctx, p.Amount, 1);
      for (const pid of players(G, ctx, ab)) {
        const valid = G.bf.filter(id => card(G, id).ctl === pid && MTG.matchCard(G, card(G, id), p.SacValid || 'Permanent', { ...ctx, you: pid }));
        const k = Math.min(n, valid.length); if (!k) continue;
        const ids = yield* askCards(pid, { text: `${P(G, pid).name}: ${p.Optional ? 'pode sacrificar' : 'sacrifique'} ${k} — ${p.SacMessage || p.SacValid || 'permanente'}`, from: valid, min: p.Optional ? 0 : k, max: k, always: !!p.Optional });
        ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); ctx.sac = ids; if (p.RememberSacrificed) ctx.rem.push(...ids);
        log(G, `${P(G, pid).name} sacrificou ${ids.map(id => nm(card(G, id))).join(', ')}`);
      }
    },
    *SacrificeAll(G, ctx, ab) { const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); },
    *Tap(G, ctx, ab) { cards(G, ctx, ab).forEach(id => MTG.tapC(G, card(G, id))); G.ver++; },
    *Untap(G, ctx, ab) { cards(G, ctx, ab).forEach(id => { card(G, id).tap = false; }); G.ver++; },
    *TapAll(G, ctx, ab) { let ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)); if (ab.p.ValidTgts) { const ps = tg(G, ctx, ab).filter(x => x.p).map(x => x.p); ids = ids.filter(id => ps.includes(card(G, id).ctl)); } ids.forEach(id => MTG.tapC(G, card(G, id))); if (ids.length) log(G, `${ids.length} permanente(s) virado(s)`); G.ver++; },
    *UntapAll(G, ctx, ab) { G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)).forEach(id => { card(G, id).tap = false; }); G.ver++; },
    /* Revelar: RevealDefined revela cartas já definidas; senão o(s) jogador(es) (Defined ou alvo, padrão você) revelam da mão —
       ao acaso (Random), quantas quiserem (AnyNumber), opcional (Optional) ou NumCards escolhidas; RevealValid filtra; RememberRevealed lembra */
    *Reveal(G, ctx, ab) {
      const p = ab.p; ctx.rem = ctx.rem || []; const all = G.players.map(x => x.id);
      const show = (pid, ids) => { all.forEach(q => MTG.know(G, q, ids)); log(G, `${P(G, pid).name} revelou ${ids.map(id => nm(card(G, id))).join(', ')}`); if (p.RememberRevealed) ids.forEach(id => { if (!ctx.rem.includes(id)) ctx.rem.push(id); }); };
      if (p.RevealDefined) { const ids = cards(G, ctx, { p: { Defined: p.RevealDefined } }); if (ids.length) show(ctx.you, ids); return; }
      for (const pid of players(G, ctx, ab)) {
        let pool = P(G, pid).hand.slice(); if (p.RevealValid) pool = pool.filter(id => MTG.matchCard(G, card(G, id), p.RevealValid, ctx));
        if (!pool.length) { if (!p.RevealValid) log(G, `${P(G, pid).name} não tem cartas na mão para revelar`); continue; }
        const n = Math.max(1, amt(G, ctx, p.NumCards, 1)); let ids = [];
        if (p.Random) { const pl = pool.slice(); while (ids.length < n && pl.length) ids.push(pl.splice(Math.floor(MTG.rnd(G) * pl.length), 1)[0]); }
        else {
          const min = p.AnyNumber || p.Optional ? 0 : Math.min(n, pool.length), max = p.AnyNumber ? pool.length : Math.min(n, pool.length);
          const a = yield ask(pid, { kind: 'cards', text: `${nm(ctx.src)}: ${min ? 'revele' : 'você pode revelar'} ${p.AnyNumber ? 'quantas cartas quiser' : max > 1 ? max + ' cartas' : 'uma carta'} da mão`, from: pool, min, max, card: ctx.src && ctx.src.id });
          ids = ((a && a.ids) || []).filter(id => pool.includes(id)).slice(0, max); if (ids.length < min) ids = ids.concat(pool.filter(id => !ids.includes(id)).slice(0, min - ids.length));
        }
        if (ids.length) show(pid, ids);
      }
    },
    *RevealHand(G, ctx, ab) { players(G, ctx, ab).forEach(pid => { MTG.know(G, pid, P(G, pid).hand); log(G, `${P(G, pid).name} revelou a mão: ${P(G, pid).hand.map(id => nm(card(G, id))).join(', ') || '(vazia)'}`); }); },
    *Attach(G, ctx, ab) { const t = cards(G, ctx, ab).find(id => card(G, id).zone === 'bf'); if (t && ctx.src.zone === 'bf') { ctx.src.att = t; log(G, `${nm(ctx.src)} foi anexado a ${nm(card(G, t))}`); G.ver++; } },
    *Shuffle(G, ctx, ab) { players(G, ctx, ab).forEach(pid => shuffle(G, P(G, pid).lib)); },
    *Fight(G, ctx, ab) {
      const ids = cards(G, ctx, ab); const a = ab.p.Defined ? cards(G, ctx, { p: { Defined: ab.p.Defined } })[0] : ctx.src.id; const b = tg(G, ctx, ab).filter(x => x.c).map(x => x.c).find(x => x !== a) || ids.find(x => x !== a);
      const A = card(G, a), B = card(G, b); if (!A || !B || A.zone !== 'bf' || B.zone !== 'bf') return;
      MTG.dealDamage(G, A, { c: B.id }, ch(G, A).p); MTG.dealDamage(G, B, { c: A.id }, ch(G, B).p);
    },
    *Animate(G, ctx, ab) {
      const p = ab.p; const ids = cards(G, ctx, ab);
      const e = { id: 'f' + (++G.nid), ids, until: p.Duration === 'Permanent' ? 'perm' : p.Duration === 'UntilUntaps' ? 'untap' : p.Duration === 'UntilHostLeavesPlay' ? 'leaves' : 'eot', src: ctx.src.id };
      if (e.until === 'untap') { e.host = ctx.src.id; const h = ctx.src; if (!(h.zone === 'bf' && h.tap)) { log(G, `${nm(h)} não está mais virado: o efeito não acontece`); return; } }   // "enquanto permanecer virado" (611.2b)
      const sv = ctx.src.def.SVar || {};
      if (p.Abilities) e.abs = p.Abilities.split(',').map(k => sv[k.trim()]).filter(Boolean).map(l => { const a = F.parseLine(l); a.svars = sv; return a; });
      if (p.Triggers) e.trs = p.Triggers.split(',').map(k => sv[k.trim()]).filter(Boolean).map(F.parseLine);
      if (p.Power != null) e.setP = amt(G, ctx, p.Power, 0); if (p.Toughness != null) e.setT = amt(G, ctx, p.Toughness, 0);
      if (p.Types) e.types = p.Types.split(','); if (p.Keywords) e.kw = p.Keywords.split(' & '); if (p.Colors) e.colors = p.Colors.split(',').map(w => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[w.toLowerCase()]).filter(Boolean);
      if (p.RemoveAllAbilities) e.loseAll = true;
      if (p.AddAllCreatureTypes) e.kw = [...(e.kw || []), 'Changeling'];
      G.fx.push(e); G.ver++;
      if (p.staticAbilities || p.Replacements) MTG.noteUnsupported(G, ctx.src, 'Animar com estáticas novas');
    },
    *ChooseType(G, ctx, ab) {
      if (/Basic Land/.test(ab.p.Type || '')) { const opts = [['Plains', 'Planície'], ['Island', 'Ilha'], ['Swamp', 'Pântano'], ['Mountain', 'Montanha'], ['Forest', 'Floresta']];
        const a = yield ask(ctx.you, { kind: 'modes', text: `${nm(ctx.src)}: escolha um tipo de terreno básico`, options: opts.map(([k, d]) => ({ k, d })), min: 1, max: 1, card: ctx.src.id });
        const v = ((a && a.v) || [])[0] || 'Plains'; ctx.src.chosen = { ...(ctx.src.chosen || {}), type: v }; log(G, `${nm(ctx.src)}: escolheu ${(opts.find(o => o[0] === v) || [v, v])[1]}`); G.ver++; return; }
      const a = yield ask(ctx.you, { kind: 'text', ctype: true, text: `${nm(ctx.src)}: escolha um tipo (${ab.p.Type || 'criatura'})`, card: ctx.src.id }); ctx.src.chosen = { ...(ctx.src.chosen || {}), type: (a && a.v) || '' }; },
    *NameCard(G, ctx, ab) { const a = yield ask(ctx.you, { kind: 'text', text: `${nm(ctx.src)}: diga o nome de uma carta`, card: ctx.src.id }); ctx.src.chosen = { ...(ctx.src.chosen || {}), name: (a && a.v) || '' }; log(G, `${P(G, ctx.you).name} nomeou "${(a && a.v) || ''}"`); },
    *GainControl(G, ctx, ab) {
      const p = ab.p; const to = p.NewController ? (players(G, ctx, ab, 'NewController')[0] || ctx.you) : ctx.you;
      const ids = (p.AllValid ? G.bf.filter(id => MTG.matchCard(G, card(G, id), p.AllValid, ctx)) : cards(G, ctx, ab)).filter(id => card(G, id).zone === 'bf');
      const kw = p.AddKWs ? p.AddKWs.split(' & ') : null;
      for (const id of ids) {
        const c = card(G, id); const from = c.ctl;
        if (from !== to) { c.ctl = to; c.sick = true; if (G.combat) { delete G.combat.att[c.id]; delete G.combat.blk[c.id]; } }
        if (p.Untap) c.tap = false; if (p.Tap) c.tap = true;
        const temp = /EOT|EndOfTurn/.test(p.LoseControl || '') || p.Duration === 'UntilEndOfTurn';
        if (temp || kw) G.fx.push({ id: 'f' + (++G.nid), ids: kw ? [c.id] : [], kw, until: 'eot', src: ctx.src.id, ctlBack: temp && from !== to ? { id: c.id, from, to } : null });
        log(G, `${P(G, to).name} ganhou o controle de ${nm(c)}${temp ? ' até o fim do turno' : ''}${p.Untap ? ', desvirou' : ''}${kw ? ' e deu ' + kw.join(', ') : ''}`);
        MTG.emit(G, { type: 'control', card: c.id, from, to });
      }
      G.ver++;
    },
    *Play(G, ctx, ab) {
      const p = ab.p;
      const ids = cards(G, ctx, ab).filter(id => { const c = card(G, id); return c && ['gy', 'exile', 'hand', 'lib'].includes(c.zone); });
      for (const id of ids) {
        const c = card(G, id);
        if (hasType(G, c, 'Land')) { if (!p.ValidSA) { yield* MTG.enterBFgen(G, c, { ctl: ctx.you }); log(G, `${nm(c)} entrou no campo de batalha`); } continue; }
        const who = p.Controller === 'RememberedOwner' || p.Controller === 'TargetedOwner' ? c.own : p.Controller ? (players(G, ctx, { p: { Defined: p.Controller } })[0] || ctx.you) : ctx.you;   // o dono conjura (Queller de Feitiços)
        if (who !== ctx.you) { if (p.Optional) { const a = yield ask(who, { kind: 'yesno', text: `${nm(ctx.src)}: conjurar ${nm(c)}${p.WithoutManaCost ? ' sem pagar o custo de mana' : ''}?`, card: c.id }); if (!a || !a.v) continue; }
          try { yield* MTG.castNow(G, who, c, { how: p.WithoutManaCost ? 'free' : 'mayplay' }); } catch (e) { if (e && e.cancel) log(G, `${nm(c)} não foi conjurada: ${e.msg || 'cancelado'}`, who); else throw e; }
          continue; }
        if (p.Optional) { const a = yield ask(ctx.you, { kind: 'yesno', text: `${nm(ctx.src)}: conjurar ${nm(c)}${p.WithoutManaCost ? ' sem pagar o custo de mana' : ''}?${p.ReplaceGraveyard === 'Exile' ? ' (depois ela vai para o exílio)' : ''}`, card: c.id }); if (!a || !a.v) continue; }
        try { yield* MTG.castNow(G, ctx.you, c, { how: p.WithoutManaCost ? 'free' : 'mayplay', exileAfter: p.ReplaceGraveyard === 'Exile' }); }
        catch (e) { if (e && e.cancel) { log(G, `${nm(c)} não foi conjurada: ${e.msg || 'cancelado'}`, ctx.you); if (c._realDef && c.zone !== 'stack') { c.def = c._realDef; c._realDef = null; } } else throw e; }
      }
    },
    /* Repetir X vezes (Tormento da Saraivada) */
    *Repeat(G, ctx, ab) {
      const sub = ab.p.RepeatSubAbility && MTG.linked(ab, ab.p.RepeatSubAbility); if (!sub) return;
      const n = Math.min(99, amt(G, ctx, ab.p.MaxRepeat || ab.p.RepeatCount, 1));
      for (let i = 0; i < n && !G.over; i++) { yield* MTG.runChain(G, ctx, sub); MTG.checkSBA && MTG.checkSBA(G); }
    },
    /* cada jogador escolhe uma das opções (pagar um custo ou sofrer o efeito) */
    *GenericChoice(G, ctx, ab) {
      const keys = String(ab.p.Choices || '').split(',').map(x => x.trim()).filter(Boolean);
      const fb = ab.p.FallbackAbility && MTG.linked(ab, ab.p.FallbackAbility);
      const ps = ab.p.Defined ? players(G, ctx, ab) : [ctx.you]; const prev = ctx.remP;
      for (const pid of ps) {
        if (ab.p.TempRemember === 'Chooser') ctx.remP = pid;
        const opts = [];
        keys.forEach(k => { const l = MTG.linked(ab, k); if (!l) return;
          if (l.p.UnlessCost) { if (canPayNow(G, pid, l.p.UnlessCost)) opts.push({ k, d: costDesc(l.p.UnlessCost), pay: l.p.UnlessCost }); }
          else opts.push({ k, d: MTG.abPt ? MTG.abPt(ctx.src, l) : (l.p.SpellDescription || k), l }); });
        const lose = keys.map(k => MTG.linked(ab, k)).find(l => l && l.p.UnlessCost);
        const fall = fb || (lose ? { ...lose, p: { ...lose.p, UnlessCost: null } } : null);
        if (fall) opts.push({ k: 'fallback', d: fall.api === 'LoseLife' ? `Perder ${amt(G, ctx, fall.p.LifeAmount, 1)} de vida` : (fall.p.SpellDescription || 'Não pagar'), l: fall });
        if (!opts.length) continue;
        let pick = opts[0];
        if (opts.length > 1) { const a = yield ask(pid, { kind: 'modes', text: `${nm(ctx.src)}: escolha uma opção`, options: opts.map(o => ({ k: o.k, d: o.d })), min: 1, max: 1, card: ctx.src.id, generic: opts.map(o => o.pay ? (/^Discard/.test(o.pay) ? 'discard' : /^Sac/.test(o.pay) ? 'sac' : 'pay') : o.k === 'fallback' ? 'fallback' : 'other') });
          pick = opts.find(o => a && a.v && a.v[0] === o.k) || opts[opts.length - 1]; }
        if (pick.pay) { const ok = yield* payCostNow(G, pid, pick.pay, ctx, ctx.src); if (ok) { log(G, `${P(G, pid).name} escolheu: ${pick.d}`); continue; } pick = opts.find(o => o.k === 'fallback') || pick; if (pick.pay) continue; }
        log(G, `${P(G, pid).name} escolheu: ${pick.d}`);
        yield* MTG.runChain(G, ctx, pick.l);
      }
      ctx.remP = prev;
    },
    /* escolher uma carta (Andarilho do Vazio Dauthi) */
    *ChooseCard(G, ctx, ab) {
      const zone = { Exile: 'ex', Graveyard: 'gy', Hand: 'hand', Battlefield: 'bf' }[ab.p.ChoiceZone || 'Battlefield'] || 'bf';
      const pool = zone === 'bf' ? G.bf.slice() : G.players.flatMap(p => p[zone]);
      const from = pool.filter(id => MTG.matchCard(G, card(G, id), ab.p.Choices || 'Card', ctx)); if (!from.length) { log(G, `${nm(ctx.src)}: nenhuma carta para escolher`); return; }
      const n = amt(G, ctx, ab.p.Amount, 1);
      const ids = yield* askCards(ctx.you, { text: `${nm(ctx.src)}: ${ab.p.ChoiceTitle && /void/i.test(ab.p.ChoiceTitle) ? 'escolha uma carta exilada de um oponente com marcador de vazio' : 'escolha ' + (MTG.vPt(ab.p.Choices) || 'uma carta')}`, from, min: ab.p.Mandatory ? Math.min(n, from.length) : 0, max: n, always: true });
      if (!ids.length) return;
      ctx.chosen = { ...(ctx.chosen || {}), card: ids[0] }; if (ctx.so) ctx.so.chosen = ctx.chosen; if (ctx.src) ctx.src.chosen = { ...(ctx.src.chosen || {}), card: ids[0] };
      log(G, `${P(G, ctx.you).name} escolheu ${nm(card(G, ids[0]))}`, ctx.you);
    },
    *RepeatEach(G, ctx, ab) {
      const sub = ab.p.RepeatSubAbility && MTG.linked(ab, ab.p.RepeatSubAbility); if (!sub) return;
      if (ab.p.RepeatPlayers) {
        const ps = players(G, ctx, ab, 'RepeatPlayers'); const prev = ctx.remP;
        for (const pid of ps) { ctx.remP = pid; yield* MTG.runChain(G, ctx, sub); }
        ctx.remP = prev; return;
      }
      const ids = ab.p.RepeatCards ? G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.RepeatCards, ctx)) : cards(G, ctx, ab, 'DefinedCards');
      for (const id of ids) { const r0 = ctx.rem; ctx.rem = [id]; yield* MTG.runChain(G, ctx, sub); ctx.rem = r0; }
    },
    *Poison(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.Num, 1); if (n <= 0) return;
      const ps = [...new Set(players(G, ctx, ab))];
      const teams = [...new Set(ps.map(pid => MTG.teamOf(G, pid)))];
      teams.forEach(t => { t.poison += Math.max(...t.players.filter(pid => ps.includes(pid)).map(pid => MTG.playerCounterRepl(G, pid, n, ctx.you)), n); });
      if (ps.length) log(G, `${ps.map(pid => P(G, pid).name).join(', ')} recebe(m) ${n} marcador(es) de veneno`);
      G.ver++;
    },
    // proliferar: escolhe sozinho o melhor para quem proliferou (veneno e -1/-1 dos oponentes, marcadores bons nos seus)
    *Proliferate(G, ctx, ab) {
      const you = ctx.you, myTeam = MTG.teamOf(G, you); const got = [];
      G.teams.forEach(t => { if (t !== myTeam && !t.lost && t.poison > 0) { t.poison += 1; got.push(`veneno de ${t.players.map(id => P(G, id).name).join('/')}`); } });
      const BAD = ['M1M1', 'STUN', 'SHIELD_OPP'];
      G.bf.map(id => card(G, id)).forEach(c => {
        const kinds = Object.keys(c.ctr || {}).filter(k => c.ctr[k] > 0); if (!kinds.length) return;
        const mine = MTG.teamOf(G, c.ctl) === myTeam; let did = false;
        kinds.forEach(k => { const bad = BAD.includes(k); if ((mine && !bad) || (!mine && bad)) { c.ctr[k]++; did = true; } });
        if (did) { got.push(nm(c)); MTG.emit(G, { type: 'counters', card: c.id, ctype: kinds[0] }); }
      });
      log(G, got.length ? `Proliferou: ${got.join(', ')}` : 'Proliferou (nada para aumentar)');
      G.ver++;
    },
    *TargetOnly() {},
    // Empoderar Jace N: põe N de lealdade numa ficha Jace sua; se não tiver, cria a ficha antes (Maquinações de Jace, Contraescultura, Santuário do Teórico)
    *Empower(G, ctx, ab) {
      const type = ab.p.Type || 'Jace', n = amt(G, ctx, ab.p.Num, 1);
      let tk = G.bf.map(id => card(G, id)).find(c => c.tok && c.ctl === ctx.you && hasType(G, c, 'Planeswalker') && hasType(G, c, type));
      if (!tk) { tk = MTG.mkToken(G, 'u_empower_' + type.toLowerCase(), ctx.you); if (!tk) { MTG.noteUnsupported(G, ctx.src, 'Ficha ' + type + ' desconhecida'); return; } yield* MTG.enterBFgen(G, tk, { ctl: ctx.you }); tk.ctr.LOYALTY = 0; log(G, `${P(G, ctx.you).name} cria uma ficha de planeswalker ${type}`); }
      tk.ctr.LOYALTY = (tk.ctr.LOYALTY || 0) + n; G.ver++;
      log(G, `Empoderar ${type} ${n}: ${nm(tk)} fica com ${tk.ctr.LOYALTY} de lealdade`);
    },
    // ficha que é cópia de uma permanente (Esfinge das Falsas Conclusões ao morrer, Explorador Mutável, Gêmeos Fendidos...)
    *CopyPermanent(G, ctx, ab) {
      const p = ab.p;
      if (Object.keys(p).some(k => !COPY_OK.has(k))) { yield* manualStep(G, ctx, ab); return; }
      let src;
      if (p.DefinedName) { const d = MTG.DEFS[p.DefinedName]; if (!d) { MTG.noteUnsupported(G, ctx.src, 'Cópia de carta não carregada: ' + p.DefinedName); return; } src = [{ def: d, n: d.name }]; }
      else src = cards(G, ctx, ab).map(id => card(G, id)).filter(Boolean);
      const pid = p.Controller === 'Targeted' ? ((ctx.targets || []).find(t => t.p) || {}).p || ctx.you : ctx.you;
      const made = [];
      for (const c of src) {
        let def = c.frontDef || c.def;
        if (p.NonLegendary || p.SetPower || p.SetToughness || p.AddKeywords || p.AddTypes) {
          def = Object.assign({}, def, { types: { sup: def.types.sup.filter(x => !(p.NonLegendary && x === 'Legendary')), types: def.types.types.slice(), sub: def.types.sub.slice() }, K: def.K.slice(), _cov: null });
          if (p.SetPower != null) def.P = num(G, p.SetPower, ctx); if (p.SetToughness != null) def.T = num(G, p.SetToughness, ctx);
          if (p.AddKeywords) def.K.push(...String(p.AddKeywords).split(' & '));
          if (p.AddTypes) String(p.AddTypes).split(' & ').forEach(x => { const arr = F.CTYPES.includes(x) ? def.types.types : def.types.sub; if (!arr.includes(x)) arr.push(x); });
        }
        const n = amt(G, ctx, p.NumCopies, 1);
        for (let i = 0; i < n; i++) {
          const tk = MTG.mkCard(G, def.name, pid, def); if (!tk) continue; tk.tok = true;
          if (p.AtEOT === 'Sacrifice') tk.sacEnd = true; else if (p.AtEOT === 'Exile') tk.exileEnd = true;
          const atk = p.TokenAttacking && G.combat ? (G.combat.att[ctx.src.id] || Object.values(G.combat.att)[0] || null) : null;
          yield* MTG.enterBFgen(G, tk, { ctl: pid, tapped: !!p.TokenTapped, attacking: atk }); made.push(tk.id);
        }
        log(G, `${P(G, pid).name} cria ${n > 1 ? n + ' fichas que são cópias' : 'uma ficha que é cópia'} de ${c.n || nm(c)}${p.TokenTapped ? ' (virada)' : ''}`);
      }
      if (p.RememberTokens) ctx.src.rem = [...(ctx.src.rem || []), ...made];
    },
    // olhar o topo do grimório de um jogador (Bijuteria de Mishra): só quem ativou vê
    *PeekAndReveal(G, ctx, ab) {
      const pids = (ctx.targets || []).filter(t => t.p).map(t => t.p); const list = pids.length ? pids : players(G, ctx, ab);
      for (const pid of list) {
        const n = amt(G, ctx, ab.p.PeekAmount, 1); const top = P(G, pid).lib.slice(0, n); if (!top.length) { log(G, `${P(G, pid).name} não tem cartas no grimório`); continue; }
        if (ab.p.NoReveal) { log(G, `${P(G, ctx.you).name} olhou a carta do topo do grimório de ${P(G, pid).name}`); yield ask(ctx.you, { kind: 'cards', text: `Topo do grimório de ${P(G, pid).name}: ${top.map(id => nm(card(G, id))).join(', ')}`, from: top.slice(), min: 0, max: 0, peek: true, hiddenFromOthers: true, card: ctx.src.id }); }
        else { log(G, `${P(G, ctx.you).name} revelou o topo do grimório de ${P(G, pid).name}: ${top.map(id => nm(card(G, id))).join(', ')}`); if (MTG.know) MTG.know(G, pid, top); }
      }
    },
    // fase de combate adicional depois desta (Medo de Ficar de Fora)
    *AddPhase(G, ctx, ab) {
      if (/Combat/.test(ab.p.ExtraPhase || '')) { G.extraCombat = (G.extraCombat || 0) + 1; log(G, 'Haverá uma fase de combate adicional depois desta'); return; }
      yield* manualStep(G, ctx, ab);
    },
    // turno extra depois de um turno controlado: já é feito pelo ControlPlayer
    *DelayedTrigger(G, ctx, ab) { const ex = ab.svars && ab.svars[ab.p.Execute]; if (/AddTurn/.test(ex || '') && ctx._ctlTurn) return;
      // "Upkeep->" = a próxima manutenção (o "->" do Forge); UpcomingTurn/NextTurn = só a partir do próximo turno
      const ph = { upkeep: 'upkeep', draw: 'draw', 'end of turn': 'end', main1: 'main1', main2: 'main2', begincombat: 'begincombat', endcombat: 'endcombat', cleanup: 'cleanup' }[String(ab.p.Phase || '').replace(/->$/, '').toLowerCase()];
      const remObj = ab.p.RememberObjects ? cards(G, ctx, { p: { Defined: ab.p.RememberObjects } }) : null;
      // "até uma criatura alvo" sem alvo escolhido: o efeito atrasado de quem controla a lembrada não tem a quem se aplicar
      if (ab.p.Mode === 'Phase' && ph && ex && /controlsCard\.IsTriggerRemembered/.test(ab.p.ValidPlayer || '') && !(remObj && remObj.length)) return;
      if (ab.p.Mode === 'Phase' && ph && ex && !(/->$/.test(ab.p.Phase || '') && ab.p.DelayedTriggerDefinedPlayer)) {   // (Gideon Jura: "durante o próximo turno do oponente alvo" ainda é manual)
        const ptD = String(MTG.ptOf(ctx.src.def, ab.p.SpellDescription || ab.p.StackDescription || '') || '').replace(/CARDNAME|NICKNAME/g, nm(ctx.src));
        (G.delayed = G.delayed || []).push({ step: ph, minTurn: (ab.p.NextTurn || ab.p.UpcomingTurn || /->$/.test(ab.p.Phase || '')) && !(ph === 'end' || ph === 'endcombat' || ph === 'cleanup') ? G.turn.n + 1 : G.turn.n, ctl: ctx.you, src: ctx.src.id, exec: ab.p.Execute, svars: ab.svars, rem: remObj || (ctx.rem || []).slice(), validPlayer: ab.p.ValidPlayer || null, text: ptD });
        log(G, `${nm(ctx.src)}: ${ptD || 'efeito atrasado registrado'}${remObj && remObj.length && /controlsCard\.IsTriggerRemembered/.test(ab.p.ValidPlayer || '') ? ' (' + remObj.map(id => nm(card(G, id))).join(', ') + ')' : ''}`); return; }
      if (ab.p.Mode === 'ChangesZone' && ex && remObj) {   // "quando aquela criatura morrer neste turno" (Sangue Escaldante)
        const Z = { Battlefield: 'bf', Graveyard: 'gy', Exile: 'exile', Hand: 'hand', Library: 'lib' };
        (G.delayedZone = G.delayedZone || []).push({ ctl: ctx.you, src: ctx.src.id, exec: ab.p.Execute, svars: ab.svars, turn: G.turn.n, thisTurn: !!ab.p.ThisTurn, rem: remObj.slice(), from: Z[ab.p.Origin] || null, to: Z[ab.p.Destination] || null, text: ab.p.SpellDescription || ab.p.StackDescription || '' });
        return; }
      if (ab.p.Mode === 'SpellCast' && ex) {   // "quando você conjurar a próxima mágica… neste turno" (Golpe Duplo)
        (G.delayedCast = G.delayedCast || []).push({ ctl: ctx.you, src: ctx.src.id, exec: ab.p.Execute, svars: ab.svars, turn: G.turn.n, thisTurn: !!ab.p.ThisTurn, valid: ab.p.ValidCard || null, validAct: ab.p.ValidActivatingPlayer || null, text: ab.p.SpellDescription || '' });
        log(G, `${nm(ctx.src)}: a próxima mágica válida deste turno será copiada`); return; }
      yield* manualStep(G, ctx, ab); },
    /* "mapa de dano": aqui cada parte já causa o dano na hora, então resolver o mapa não faz mais nada (Devastador da Derrubada) */
    *DamageResolve() {},
    /* turno extra depois deste (Navegador da Correnteza Temporal) */
    *AddTurn(G, ctx, ab) {
      const n = Math.max(1, amt(G, ctx, ab.p.NumTurns, 1)); const pid = players(G, ctx, { p: { Defined: ab.p.Defined || 'You' } })[0] || ctx.you;
      for (let i = 0; i < n; i++) (G.extraTurns = G.extraTurns || []).unshift(teamOf(G, pid).id);
      log(G, `${P(G, pid).name} vai jogar ${n > 1 ? n + ' turnos extras' : 'um turno extra'} depois deste`);
    },
    /* esquecer objetos lembrados (Queller de Feitiços: a carta exilada saiu do exílio) */
    *Bookkeeping(G, ctx, ab) {
      const p = ab.p; const pick = d => /^Valid /.test(d) ? G.bf.filter(id => MTG.matchCard(G, card(G, id), d.slice(6), ctx)) : cards(G, ctx, { p: { Defined: d } });
      if (p.ForgetObjects) { const ids = pick(p.ForgetObjects); ctx.rem = (ctx.rem || []).filter(id => !ids.includes(id)); if (ctx.src && ctx.src.rem) ctx.src.rem = ctx.src.rem.filter(id => !ids.includes(id)); }
      if (p.ForgetImprinted) { const ids = pick(p.ForgetImprinted); ctx.imp = (ctx.imp || []).filter(id => !ids.includes(id)); if (ctx.src && ctx.src.imp) ctx.src.imp = ctx.src.imp.filter(id => !ids.includes(id)); }
      if (p.RememberObjects) pick(p.RememberObjects).forEach(id => { if (!ctx.rem.includes(id)) ctx.rem.push(id); });
      if (p.ImprintCards) { ctx.imp = ctx.imp || []; pick(p.ImprintCards).forEach(id => { if (!ctx.imp.includes(id)) ctx.imp.push(id); }); }
      if (p.NoteCards || p.ClearNotedCardsFor || p.RememberAll || p.RememberZone) yield* manualStep(G, ctx, ab);
    },
    /* copiar mágica na pilha (Golpe Duplo, Duplicar) */
    *CopySpellAbility(G, ctx, ab) {
      const n = Math.max(1, amt(G, ctx, ab.p.Amount, 1));
      for (const so of stackTargets(G, ctx, ab)) {
        if (so.kind !== 'spell' && !ab.p.ValidTgts) continue;
        for (let i = 0; i < n; i++) yield* copySpellSo(G, so, ctx.you, !!(ab.p.MayChooseTarget || ab.p.MayChooseNewTargets), nm(ctx.src));
      }
      G.ver++;
    },
    *ControlPlayer(G, ctx, ab) {
      const ps = players(G, ctx, ab); if (!ps.length) return;
      ctx._ctlTurn = true;
      ps.forEach(pid => { (G.ctlNext = G.ctlNext || []).push({ p: pid, by: ctx.you }); log(G, `${P(G, ctx.you).name} vai controlar ${P(G, pid).name} no próximo turno dele (depois ele joga um turno extra)`); });
    },
    *Station(G, ctx, ab) {
      const c = ctx.src; const t = ctx.so && ctx.so.tapped && card(G, ctx.so.tapped[0]); if (!c || c.zone !== 'bf' || !t) return;
      const n = MTG.ch(G, t).p || 0; if (n > 0) c.ctr.CHARGE = (c.ctr.CHARGE || 0) + n;
      log(G, `${nm(c)}: estação com ${nm(t)} (+${n} carga, total ${c.ctr.CHARGE || 0})`); G.ver++;
    },
    *Cleanup(G, ctx, ab) { if (ab.p.ClearRemembered) ctx.rem = []; if (ab.p.ClearImprinted) ctx.imp = []; if (ab.p.ClearChosenCard) { if (ctx.src && ctx.src.chosen) ctx.src.chosen = { ...ctx.src.chosen, card: null }; } },
    /* escolha uma cor (Enfrentar os Elementos…) */
    *ChooseColor(G, ctx, ab) {
      const a = yield ask(ctx.you, { kind: 'color', text: `${nm(ctx.src)}: escolha uma cor`, options: ['W', 'U', 'B', 'R', 'G'], card: ctx.src.id, purpose: ab.p.AILogic || '' });
      const v = (a && ['W', 'U', 'B', 'R', 'G'].includes(a.v)) ? a.v : 'B'; ctx.chosenColor = v; if (ctx.src) ctx.src.chosen = { ...(ctx.src.chosen || {}), color: v };
      log(G, `${P(G, ctx.you).name} escolheu ${({ W: 'branco', U: 'azul', B: 'preto', R: 'vermelho', G: 'verde' })[v]}`, ctx.you);
    },
    /* proteção contra a cor escolhida para um grupo */
    *ProtectionAll(G, ctx, ab) {
      const col = ab.p.Gains === 'ChosenColor' ? (ctx.chosenColor || (ctx.src && ctx.src.chosen && ctx.src.chosen.color)) : null;
      const word = col ? ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[col] : String(ab.p.Gains || '').toLowerCase();
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Creature.YouCtrl', ctx)); if (!ids.length || !word) return;
      G.fx.push({ id: 'f' + (++G.nid), ids, kw: ['Protection from ' + word], until: 'eot', src: ctx.src.id }); G.ver++;
      log(G, `${ids.length} criatura(s) ganham proteção contra ${({ white: 'branco', blue: 'azul', black: 'preto', red: 'vermelho', green: 'verde' })[word] || word} até o fim do turno`);
    },
    *ChoosePlayer(G, ctx, ab) {
      const ps = MTG.alive(G).map(x => x.id).filter(x => MTG.matchPlayer(G, x, ab.p.Choices || 'Player', ctx)); let pick = ps[0];
      if (ps.length > 1) { const a = yield ask(ctx.you, { kind: 'targets', text: `${nm(ctx.src)}: escolha um jogador`, cands: ps.map(x => ({ p: x })), min: 1, max: 1, src: ctx.src.id }); const t = a && a.tg && a.tg[0]; if (t && ps.includes(t.p)) pick = t.p; }
      if (pick && ctx.src) ctx.src.chosen = { ...(ctx.src.chosen || {}), player: pick };
    },
    /* Classe: sobe de nível e ganha a habilidade do nível */
    *ClassLevel(G, ctx, ab) { const c = ctx.src; if (!c || c.zone !== 'bf') return; c.classLv = Math.max(c.classLv || 1, +ab.p.Level || 2); log(G, `${nm(c)} chegou ao nível ${c.classLv}`); G.ver++; },
    /* Liliana do Véu −6: separa as permanentes em duas pilhas; o jogador sacrifica a pilha que escolher */
    *TwoPiles(G, ctx, ab) {
      for (const pid of players(G, ctx, ab)) {
        const perms = G.bf.filter(id => card(G, id).ctl === pid && MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)); if (!perms.length) continue;
        const sep = ab.p.Separator === 'Targeted' ? pid : ctx.you;
        const pile1 = yield* askCards(sep, { text: `${nm(ctx.src)}: separe as permanentes de ${P(G, pid).name} em duas pilhas — escolha as da pilha 1 (as outras formam a pilha 2)`, from: perms, min: 0, max: perms.length, always: true });
        const pile2 = perms.filter(id => !pile1.includes(id));
        const names = l => l.map(id => nm(card(G, id))).join(', ') || 'nenhuma';
        const a = yield ask(pid, { kind: 'yesno', text: `${nm(ctx.src)}: qual pilha você sacrifica? Sim = pilha 1 (${names(pile1)}) · Não = pilha 2 (${names(pile2)})`, card: ctx.src.id, piles: [pile1, pile2] });
        const chosen = a && a.v ? pile1 : pile2; ctx.rem = chosen.slice();
        chosen.forEach(id => { const c = card(G, id); if (c && c.zone === 'bf') MTG.moveCard(G, c, 'gy', { cause: 'sac' }); });
        log(G, `${P(G, pid).name} sacrificou a pilha ${a && a.v ? 1 : 2}: ${names(chosen)}`);
      }
    },
    *AnimateAll(G, ctx, ab) {
      const p = ab.p; const tps = p.ValidTgts && /Player|Opponent/.test(p.ValidTgts) ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : null;
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), p.ValidCards || 'Permanent', ctx) && (!tps || tps.includes(card(G, id).ctl)));
      const e = { id: 'f' + (++G.nid), ids, until: p.Duration === 'Permanent' ? 'perm' : 'eot', src: ctx.src.id };
      if (p.RemoveKeywords) e.removeKw = p.RemoveKeywords.split(' & '); if (p.Keywords) e.kw = p.Keywords.split(' & ');
      if (p.Power != null) e.setP = amt(G, ctx, p.Power, 0); if (p.Toughness != null) e.setT = amt(G, ctx, p.Toughness, 0);
      if (p.Types) e.types = p.Types.split(',');
      if (p.RemoveAllAbilities) e.loseAll = true;
      G.fx.push(e); G.ver++; log(G, `${nm(ctx.src)}: ${p.SpellDescription || 'efeito em vários permanentes'}`);
    },
    *Effect(G, ctx, ab) {
      const p = ab.p, src = ctx.src, sv = (src && src.def.SVar) || {};
      const list = k => String(k || '').split(',').map(x => x.trim()).filter(Boolean).map(x => sv[x]).filter(Boolean).map(l => F.parseLine(l));
      const nameTxt = p.Name ? p.Name.replace(/^Emblem —/, 'Emblema —') : `Efeito de ${nm(src)}`;
      const def = { name: p.Name || ('Effect ' + src.n), pt: nameTxt, cost: { g: 0, x: 0, s: [] }, types: { sup: [], types: [], sub: [] }, P: null, T: null, loyalty: null, defense: null, K: [], A: [], Tr: list(p.Triggers), S: list(p.StaticAbilities), R: list(p.ReplacementEffects), SVar: sv, oracle: p.SpellDescription || '', colors: [], faces: [], effect: true };
      const owner = p.EffectOwner ? ((p.EffectOwner === 'Targeted' ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : players(G, ctx, { p: { Defined: p.EffectOwner } }))[0] || ctx.you) : ctx.you;   // emblema para o oponente (Ob Nixilis)
      const e = MTG.mkCard(G, def.name, owner, def); e.zone = 'cmd'; e.ctl = owner; P(G, owner).cmd.push(e.id);
      const refs = d => String(d || '').split(' & ').flatMap(t => cards(G, ctx, { p: { Defined: t } }));
      e.rem = p.RememberObjects ? refs(p.RememberObjects) : []; e.imp = p.ImprintCards ? refs(p.ImprintCards) : [];
      e.host = src.id; e.until = p.Duration === 'Permanent' ? 'perm' : p.Duration === 'UntilHostLeavesPlay' ? 'host' : p.Duration === 'UntilYourNextTurn' ? 'next:' + ctx.you : 'eot'; e.hostEnd = /^UntilHostLeavesPlayOr(EOT|EndOfCombat)$/.test(p.Duration || '');
      e.forget = p.ForgetOnMoved ? ZONE[p.ForgetOnMoved] : null; e.exileOn = p.ExileOnMoved ? ZONE[p.ExileOnMoved] : null;
      G.ver = (G.ver || 0) + 1;
      log(G, `${nameTxt}${p.SpellDescription ? ': ' + p.SpellDescription : ''}`);
    },
    *ImmediateTrigger(G, ctx, ab) {
      const ex = MTG.linked(ab, ab.p.Execute); if (!ex) return;
      const so = { id: 's' + (++G.nid), kind: 'trigger', src: ctx.src.id, ctl: ctx.you, ab: ex, trig: ctx.trig, targets: [], text: ab.p.SpellDescription || ab.p.TriggerDescription || '', rem: ctx.rem.slice() };
      const c2 = MTG.mkCtx(G, so);
      const ok = yield* MTG.chooseTargetsChain(G, c2, ex, so, true); if (!ok) { log(G, `${nm(ctx.src)}: gatilho reflexivo sem alvo válido`); return; }
      G.stack.push(so); log(G, `Gatilho: ${nm(ctx.src)} (${so.text})`, ctx.you);
      for (const t of so.targets) if (t.c) MTG.emit(G, { type: 'target', so, tgt: t });
    },
    *Clone(G, ctx, ab) {
      const t = (ab.p.ValidTgts ? tg(G, ctx, ab).filter(x => x.c).map(x => x.c) : cards(G, ctx, { p: { Defined: ab.p.Defined || 'Targeted' } }))[0];
      const target = t && card(G, t); const self = ctx.src; if (!target || !self) return;
      self._origDef = self._origDef || self.def; self.def = target.def; G.ver++;
      G.fx.push({ id: 'f' + (++G.nid), revert: self.id, ids: [], until: ab.p.Duration === 'Permanent' ? 'perm' : 'eot', src: self.id });
      log(G, `${nm(self)} vira uma cópia de ${nm(target)}${ab.p.Duration === 'Permanent' ? '' : ' até o fim do turno'}`);
    },
    *Ninjutsu(G, ctx) { const c = ctx.src; if (c.zone !== 'hand') return; yield* MTG.enterBFgen(G, c, { ctl: ctx.you, tapped: true, attacking: ctx.retTarget || (opps(G, ctx.you)[0] ? { p: opps(G, ctx.you)[0] } : null) }); log(G, `${nm(c)} entra atacando (ninjutsu)`); },
    *Unearth(G, ctx) { const c = ctx.src; if (c.zone !== 'gy') return; yield* MTG.enterBFgen(G, c, { ctl: ctx.you }); if (c.zone === 'bf') { c.unearthed = true; G.fx.push({ id: 'f' + (++G.nid), ids: [c.id], kw: ['Haste'], until: 'perm', src: c.id }); log(G, `${nm(c)} foi desenterrada`); } },
    *Regenerate(G, ctx, ab) { const ids = cards(G, ctx, ab).filter(id => card(G, id) && card(G, id).zone === 'bf'); ids.forEach(id => { const c = card(G, id); c.regen = (c.regen || 0) + 1; }); if (ids.length) log(G, `${ids.map(id => nm(card(G, id))).join(', ')}: escudo de regeneração até o fim do turno`); G.ver++; },
    *RegenerateAll(G, ctx, ab) { const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Creature', ctx)); ids.forEach(id => { const c = card(G, id); c.regen = (c.regen || 0) + 1; }); log(G, `${ids.length} criatura(s) com escudo de regeneração`); G.ver++; },
    *Charm(G, ctx, ab) { yield* manualStep(G, ctx, ab); },
    /* Manifestar: o card entra virado para baixo como criatura 2/2 (do topo do grimório, de cards definidos ou escolhidos da mão) */
    *Manifest(G, ctx, ab) {
      const n = Math.max(0, amt(G, ctx, ab.p.Amount, 1)); const got = [];
      const who = ab.p.ValidTgts ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : ab.p.DefinedPlayer ? players(G, ctx, ab, 'DefinedPlayer') : [ctx.you];
      if (ab.p.Defined) {
        let ids = cards(G, ctx, ab).filter(id => card(G, id) && card(G, id).zone !== 'bf');
        if (ab.p.Shuffle) { ids = ids.slice(); shuffle(G, ids); }
        if (ab.p.Amount) ids = ids.slice(0, n);
        const pid = who[0] || ctx.you;
        for (const id of ids) { const c = yield* MTG.manifest(G, card(G, id), pid); if (c) got.push(c.id); }
        if (got.length) log(G, `${P(G, pid).name} manifestou ${got.length} card(s)`);
      } else for (const pid of who) {
        const pl = P(G, pid); let ids = [];
        if (/Hand/.test(ab.p.ChoiceZone || '')) {
          const filt = String(ab.p.Choices || 'Card').replace(/\.TargetedPlayerOwn|\+TargetedPlayerOwn|\.YouOwn|\+YouOwn/g, '');
          const from = pl.hand.filter(id => MTG.matchCard(G, card(G, id), filt || 'Card', ctx));
          const k = Math.min(n, from.length);
          if (k) ids = yield* askCards(pid, { text: `${nm(ctx.src)}: manifeste ${k === 1 ? '1 card' : k + ' cards'} da sua mão`, hint: 'Entram virados para baixo como criaturas 2/2. Se for criatura, dá para desvirar depois pagando o custo de mana.', from, min: k, max: k, hiddenFromOthers: true, src: ctx.src && ctx.src.id, manifest: true });
        } else ids = pl.lib.slice(0, n);
        let k2 = 0; for (const id of ids) { const c = yield* MTG.manifest(G, card(G, id), pid); if (c) { got.push(c.id); k2++; } }
        if (k2) log(G, `${pl.name} manifestou ${k2 === 1 ? '1 card' : k2 + ' cards'}${/Hand/.test(ab.p.ChoiceZone || '') ? ' da mão' : ' do topo do grimório'}`);
      }
      if (ab.p.RememberManifested) ctx.rem.push(...got);
      G.ver++;
    },
    /* Manifestar o pavor: olha os 2 do topo, um entra virado para baixo e o outro vai para o cemitério */
    *ManifestDread(G, ctx, ab) {
      const pl = P(G, ctx.you); const top = pl.lib.slice(0, 2); if (!top.length) return;
      const pick = top.length > 1 ? yield* askCards(ctx.you, { text: `${nm(ctx.src)}: manifestar o pavor — escolha o card que entra virado para baixo como criatura 2/2 (o outro vai para o cemitério)`, from: top, min: 1, max: 1, hiddenFromOthers: true, src: ctx.src && ctx.src.id, manifest: true }) : top;
      const c = yield* MTG.manifest(G, card(G, pick[0]), ctx.you);
      top.filter(id => id !== pick[0]).forEach(id => MTG.moveCard(G, card(G, id), 'gy'));
      if (c && ab.p.RememberManifested) ctx.rem.push(c.id);
      log(G, `${pl.name} manifestou o pavor`); G.ver++;
    },
    /* transformar (Arcanjo Avacyn → Avacyn, a Purificadora): troca de face e dispara "quando transforma" */
    *SetState(G, ctx, ab) {
      const mode = ab.p.Mode || 'Transform';
      if (mode !== 'Transform') { yield* manualStep(G, ctx, ab); return; }
      let ids = cards(G, ctx, ab);
      if (ab.p.Choices) {   // "transforme qualquer número de Humanos Lobisomens que você controla" (Tovolar)
        const from = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.Choices, ctx));
        const max = Math.min(from.length, ab.p.Amount ? (num(G, ab.p.Amount, ctx) || 0) : 1);
        ids = from.length && max ? yield* askCards(ctx.you, { text: `${nm(ctx.src)}: escolha ${ab.p.MinAmount === '0' ? 'quantas quiser' : 'quais'} para transformar`, from, min: Math.min(+(ab.p.MinAmount || max), max), max, always: true }) : [];
      }
      for (const id of ids) {
        const c = card(G, id); if (!c || c.zone !== 'bf' || c.fd || MTG.isDaybound(c)) continue;   // diurno/noturno só transforma pelo dia e pela noite
        if (c.transformed && c.frontDef) { c.def = c.frontDef; c.frontDef = null; c.transformed = false; }
        else { const back = MTG.backDef(c); if (!back) continue; c.frontDef = c.def; c.def = back; c.transformed = true; }
        G.ver++; log(G, `${P(G, c.ctl).name}: ${c.n} transformou em ${nm(c)}`);
        emit(G, { type: 'transformed', card: c.id, ctl: c.ctl });
      }
    },
    /* "se ... então X, senão Y" (Mapa do Tesouro, Viagem Assombrada) */
    *Branch(G, ctx, ab) {
      const v = ab.p.BranchConditionSVar ? num(G, ab.p.BranchConditionSVar, ctx) : 0;
      const yes = MTG.cmp(v, ab.p.BranchConditionSVarCompare || 'GE1', G, ctx);
      const k = yes ? ab.p.TrueSubAbility : ab.p.FalseSubAbility; const sub = k ? MTG.linked(ab, k) : null;
      if (sub) { sub.svars = sub.svars || ab.svars; yield* MTG.runChain(G, ctx, sub); }
    },
    /* cada criatura causa dano igual ao próprio poder (Caçada ao Luar, e afins) */
    *EachDamage(G, ctx, ab) {
      const p = ab.p;
      const pick = s => /^Valid /.test(s) ? G.bf.filter(id => MTG.matchCard(G, card(G, id), s.slice(6), ctx)) : cards(G, ctx, { p: { Defined: s } });
      const dmg = (p.DefinedDamagers ? pick(p.DefinedDamagers) : p.ValidCards ? G.bf.filter(id => MTG.matchCard(G, card(G, id), p.ValidCards, ctx)) : []).filter(id => card(G, id) && card(G, id).zone === 'bf');
      let rec = [];
      if (p.Defined) { rec = players(G, ctx, { p: { Defined: p.Defined } }).map(x => ({ p: x })); if (/Self|Targeted|Remembered|ParentTarget|Enchanted|Equipped/.test(p.Defined)) cards(G, ctx, { p: { Defined: p.Defined } }).forEach(c => rec.push({ c })); }
      else if (p.ValidTgts) rec = tg(G, ctx, ab);
      if (p.ValidTgts && p.Defined) rec = rec.concat(tg(G, ctx, ab));
      rec = rec.filter((x, i, a) => a.findIndex(y => y.c === x.c && y.p === x.p) === i);
      let tot = 0;
      for (const id of dmg) {
        const d = card(G, id); const n = amt(G, { ...ctx, src: d }, p.NumDmg, 0); if (n <= 0) continue;
        const to = p.EachToItself ? [{ c: id }] : rec.filter(x => x.c !== id);
        to.forEach(x => { MTG.dealDamage(G, d, x, n, false); tot += n; });
      }
      if (tot) log(G, `${nm(ctx.src)}: ${dmg.length} criatura(s) causam dano igual ao poder`);
    },
    /* Eternizar / Embalsamar (Dragão Atemporal): ficha cópia da carta exilada — Zumbi preto 4/4 (eternizar) ou branco (embalsamar), sem custo de mana */
    *Eternalize(G, ctx, ab) {
      const c = ctx.src; if (!c) return; const base = c.frontDef || c.def; const et = ab.mode !== 'Embalm';
      const def = Object.assign({}, base, { types: { sup: base.types.sup.slice(), types: base.types.types.slice(), sub: base.types.sub.includes('Zombie') ? base.types.sub.slice() : [...base.types.sub, 'Zombie'] }, cost: { g: 0, x: 0, s: [] }, colors: [et ? 'B' : 'W'], _cov: null });
      if (et) { def.P = 4; def.T = 4; }
      const tk = MTG.mkCard(G, def.name, ctx.you, def); tk.tok = true; tk.etern = et ? 'eternalize' : 'embalm';
      yield* MTG.enterBFgen(G, tk, { ctl: ctx.you });
      log(G, `${P(G, ctx.you).name} ${et ? 'eternizou' : 'embalsamou'} ${nm(c)}: ficha Zumbi ${et ? 'preta 4/4' : 'branca'}`);
    },
    /* troca o total de vida com o poder/resistência desta criatura (Evra, Testemunha Serena) */
    *ExchangeLifeVariant(G, ctx, ab) {
      const c = ctx.src; if (!c || c.zone !== 'bf' || !MTG.isCreature(G, c)) return;
      const pid = (ab.p.ValidTgts ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : players(G, ctx, ab))[0] || ctx.you; const t = teamOf(G, pid);
      const tough = ab.p.Mode === 'Toughness'; const stat = tough ? (ch(G, c).t || 0) : (ch(G, c).p || 0); const life = t.life;
      if (stat > life && MTG.cantGain && MTG.cantGain(G, pid)) { log(G, `${P(G, pid).name} não pode ganhar vida: a troca não acontece`); return; }
      G.fx.push({ id: 'f' + (++G.nid), ids: [c.id], until: 'perm', src: c.id, ...(tough ? { setT: life } : { setP: life }) });
      t.life = stat; if (stat !== life) { if (stat < life) { (G.flags.lostLife || (G.flags.lostLife = {}))[pid] = true; } emit(G, { type: 'life', pid, amount: Math.abs(stat - life), gain: stat > life }); }
      G.ver++; log(G, `${P(G, pid).name} trocou o total de vida (${life}) com ${tough ? 'a resistência' : 'o poder'} de ${nm(c)} (${stat})`);
    },
    /* revela do topo até achar N cartas válidas (Nicol Bolas, Deus-Faraó) */
    *DigUntil(G, ctx, ab) {
      const p = ab.p; const pids = p.ValidTgts ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : players(G, ctx, { p: { Defined: p.Defined || 'You' } });
      const need = Math.max(0, amt(G, ctx, p.Amount, 1));
      for (const pid of pids) {
        const lib = P(G, pid).lib.slice(); const found = [], rev = []; let tot = 0;
        for (const id of lib) { if (found.length >= need) break; const c = card(G, id); if (!c) continue;
          let okc = MTG.matchCard(G, c, p.Valid || 'Card', ctx);
          if (okc && p.MinTotalCMC) { tot += F.manaValue(c.def.cost); okc = tot >= +p.MinTotalCMC; }
          (okc ? found : rev).push(id); }
        log(G, `${P(G, pid).name} revelou ${found.length + rev.length} carta(s) do topo${found.length ? ': achou ' + found.map(id => nm(card(G, id))).join(', ') : ' sem achar'}`);
        const fd = ZONE[p.FoundDestination || 'Hand'] || 'hand', rd = ZONE[p.RevealedDestination || 'Graveyard'] || 'gy';
        if (!p.NoMoveRevealed) { const order = p.RevealRandomOrder ? shuffle(G, rev.slice()) : rev;
          for (const id of order) { const c = card(G, id); if (!c || c.zone !== 'lib') continue;
            if (rd === 'lib') MTG.moveCard(G, c, 'lib', { pos: +(p.RevealedLibraryPosition || -1) === 0 ? 'top' : 'bottom' }); else yield* moveTo(G, c, rd, { by: ctx.src && ctx.src.id }); } }
        for (const id of found) { const c = card(G, id); if (!c || c.zone !== 'lib') continue;
          if (fd === 'bf') yield* moveTo(G, c, 'bf', { ctl: p.GainControl ? ctx.you : c.own, tapped: !!p.Tapped });
          else if (fd === 'lib') MTG.moveCard(G, c, 'lib', { pos: +(p.FoundLibraryPosition || 0) === -1 ? 'bottom' : 'top' });
          else yield* moveTo(G, c, fd, { by: ctx.src && ctx.src.id }); }
        if (p.RememberFound) found.forEach(id => ctx.rem.push(id)); if (p.RememberRevealed) rev.forEach(id => ctx.rem.push(id));
        if ((p.ImprintFound || p.ImprintRevealed) && ctx.src) { ctx.src.imp = ctx.src.imp || []; (p.ImprintFound ? found : rev).forEach(id => ctx.src.imp.push(id)); }
        if (p.Shuffle) shuffle(G, P(G, pid).lib);
      }
      G.ver++;
    },
    /* torna-se dia ou noite (Tovolar, Senhor Terrível) */
    *DayTime(G, ctx, ab) { MTG.setDayNight(G, /night/i.test(ab.p.Value || '') ? 'night' : 'day'); },
    /* perder o jogo (Anjo do Destino) */
    *LosesGame(G, ctx, ab) {
      if (ab.p.UnlessCost) {   // Pactos: "pague {3}{U}{U}; se não pagar, você perde o jogo"
        const payer = ab.p.UnlessPayer ? (players(G, ctx, { p: { Defined: ab.p.UnlessPayer } })[0] || ctx.you) : ctx.you;
        if (yield* payUnless(G, payer, ab.p.UnlessCost, ctx, ctx.src, 'para não perder o jogo')) { log(G, `${P(G, payer).name} pagou ${ab.p.UnlessCost} (${nm(ctx.src)})`); return; }
      }
      players(G, ctx, ab).forEach(pid => { if (!P(G, pid).lostGame) { P(G, pid).lostGame = true; log(G, `${P(G, pid).name} perde o jogo (${nm(ctx.src)})`); } });
      G.ver++;
    },
    /* olhar o topo e reordenar, podendo embaralhar (Ponder) */
    *RearrangeTopOfLibrary(G, ctx, ab) {
      for (const pid of players(G, ctx, ab)) {
        const lib = P(G, pid).lib; const n = Math.min(amt(G, ctx, ab.p.NumCards, 3), lib.length); if (!n) continue;
        const top = lib.slice(0, n); MTG.know(G, pid, top);
        const ord = n > 1 ? yield* MTG.askOrder(pid, top, `${nm(ctx.src)}: ordem das cartas no topo (a nº 1 é a próxima compra)`) : top;
        MTG.putOnTop(G, pid, ord);
        if (ab.p.MayShuffle) { const a = yield ask(pid, { kind: 'yesno', text: `${nm(ctx.src)}: embaralhar o grimório?`, card: ctx.src && ctx.src.id }); if (a && a.v) { shuffle(G, lib); log(G, `${P(G, pid).name} embaralhou o grimório`); } }
      }
      G.ver++;
    },
    /* ganha proteção da cor escolhida até o fim do turno (Abrigo de Sejiri) */
    *Protection(G, ctx, ab) {
      const ids = cards(G, ctx, ab).filter(id => card(G, id) && card(G, id).zone === 'bf'); if (!ids.length) return;
      let cols = String(ab.p.Gains || '').split(',').map(x => x.trim()).filter(Boolean);
      if (ab.p.Gains === 'Choice') { const opts = /AnyColor/.test(ab.p.Choices || 'AnyColor') ? ['white', 'blue', 'black', 'red', 'green'] : String(ab.p.Choices).split(',');
        const PT = { white: 'branco', blue: 'azul', black: 'preto', red: 'vermelho', green: 'verde', artifacts: 'artefatos' };
        const a = yield ask(ctx.you, { kind: 'modes', text: `${nm(ctx.src)}: proteção contra qual cor?`, options: opts.map(k => ({ k, d: PT[k] || k })), min: 1, max: 1, card: ctx.src && ctx.src.id });
        cols = (a && a.v && a.v.length ? a.v : [opts[0]]); }
      const kw = cols.map(c0 => `Protection from ${c0.toLowerCase()}`);
      G.fx.push({ id: 'f' + (++G.nid), ids, kw, until: ab.p.Duration === 'Permanent' ? 'perm' : 'eot', src: ctx.src.id }); G.ver++;
      log(G, `${ids.map(id => nm(card(G, id))).join(', ')} ganha proteção contra ${cols.join(', ')}`);
    },
    /* explorar: revela o topo; terreno vai para a mão, senão +1/+1 e pode mandar a carta para o cemitério */
    *Explore(G, ctx, ab) {
      const ids = ab.p.Defined ? cards(G, ctx, ab) : [ctx.src.id];
      for (const id of ids) { const c = card(G, id); const pl = P(G, ctx.you); if (!pl.lib.length) continue; const top = card(G, pl.lib[0]);
        log(G, `${nm(c)} explora: revelou ${nm(top)}`); MTG.know(G, ctx.you, [top.id]);
        if (hasType(G, top, 'Land')) { MTG.moveCard(G, top, 'hand'); }
        else { if (c && c.zone === 'bf') MTG.addCounters(G, c, 'P1P1', 1);
          const a = yield ask(ctx.you, { kind: 'yesno', text: `Explorar: colocar ${nm(top)} no cemitério? (Não = deixa no topo)`, card: top.id }); if (a && a.v) MTG.moveCard(G, top, 'gy'); }
        MTG.emit(G, { type: 'explored', card: id }); }
      G.ver++;
    },
    *PermanentCreature() {}
  };
  MTG.EFFECTS = EFFECTS;

  /* paga "a menos que" (Ward, Mana Leak, Reality Smasher) */
  const costDesc = str => { const c = F.parseCost(str); return [c.mana ? 'Pagar ' + F.manaText(c.mana) : '', ...c.parts.map(p => ({ PayLife: `Pagar ${p.n} de vida`, Discard: `Descartar ${+p.n > 1 ? p.n + ' cartas' : 'uma carta'}`, Sac: `Sacrificar ${MTG.vPt(String(p.v).split('/')[0]) || 'uma permanente'}` })[p.k] || p.k)].filter(Boolean).join(' + '); };
  function canPayNow(G, pid, str) {
    const c = F.parseCost(str);
    if (c.mana && !MTG.planPayment(G, pid, c.mana, {})) return false;
    for (const p of c.parts) { const n = +p.n || 1;
      if (p.k === 'Discard' && P(G, pid).hand.length < n) return false;
      if (p.k === 'Sac' && G.bf.filter(id => card(G, id).ctl === pid && MTG.matchCard(G, card(G, id), String(p.v).split('/')[0], { you: pid })).length < n) return false;
      if (p.k === 'PayLife' && MTG.teamOf(G, pid).life < n) return false; }
    return true;
  }
  function* payCostNow(G, payer, str, ctx, srcCard) {
    const cost = F.parseCost(str);
    try {
      if (cost.mana) { if (!(yield* MTG.payManaNow(G, payer, cost.mana, srcCard))) return false; }
      for (const part of cost.parts) { const n = +part.n || 1;
        if (part.k === 'PayLife') MTG.loseLife(G, payer, n);
        else if (part.k === 'Discard') { const hand = P(G, payer).hand; if (hand.length < n) return false; const ids = yield* askCards(payer, { text: `${nm(srcCard)}: descarte ${n > 1 ? n + ' cartas' : 'uma carta'}`, from: hand.slice(), min: n, max: n, hiddenFromOthers: true }); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'discard' })); ids.forEach(id => MTG.emit(G, { type: 'discard', card: id, pid: payer })); }
        else if (part.k === 'Sac') { const v = G.bf.filter(id => card(G, id).ctl === payer && MTG.matchCard(G, card(G, id), String(part.v).split('/')[0], { you: payer })); if (v.length < n) return false; const ids = yield* askCards(payer, { text: `${nm(srcCard)}: sacrifique ${MTG.vPt(String(part.v).split('/')[0]) || 'uma permanente'}`, from: v, min: n, max: n }); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); }
        else return false; }
    } catch (e) { if (e && e.cancel) return false; throw e; }
    return true;
  }
  function* payUnless(G, payer, costStr, ctx, srcCard, what) {
    const cost = F.parseCost(costStr);
    const desc = [cost.mana ? F.manaText(cost.mana) : '', ...cost.parts.map(p => ({ PayLife: `${p.n} de vida`, Discard: `descartar ${p.n} carta(s)`, Sac: `sacrificar ${p.n}` })[p.k] || p.k)].filter(Boolean).join(' + ');
    const canMana = !cost.mana || !!MTG.planPayment(G, payer, cost.mana, { card: srcCard, src: srcCard });
    const a = yield ask(payer, { kind: 'yesno', text: `Pagar ${desc} ${what || `para não ter ${nm(srcCard)} anulada`}?${canMana ? '' : ' (sem mana suficiente)'}`, card: srcCard && srcCard.id });
    if (!a || !a.v || !canMana) return false;
    try {
      if (cost.mana) { const plan = MTG.planPayment(G, payer, cost.mana, { card: srcCard, src: srcCard }); plan.costForRecheck = cost.mana; for (const s of plan.srcs) MTG.tapForMana(G, payer, s.id, s.i, s.color, true); const again = MTG.planPayment(G, payer, cost.mana, { card: srcCard, src: srcCard }); if (!again) return false; const idx = new Set(again.pool); G.pool[payer] = G.pool[payer].filter((m, i) => !idx.has(i)); }
      for (const part of cost.parts) {
        const n = +part.n || 1;
        if (part.k === 'PayLife') MTG.loseLife(G, payer, n);
        else if (part.k === 'Discard') { const hand = P(G, payer).hand; if (hand.length < n) return false; const ids = yield* askCards(payer, { text: `Descarte ${n}`, from: hand.slice(), min: n, max: n, hiddenFromOthers: true }); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'discard' })); }
        else if (part.k === 'Sac') { const v = G.bf.filter(id => card(G, id).ctl === payer && MTG.matchCard(G, card(G, id), part.v, { you: payer })); if (v.length < n) return false; const ids = yield* askCards(payer, { text: `Sacrifique ${n}`, from: v, min: n, max: n }); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); }
      }
    } catch (e) { return false; }
    return true;
  }

  /* gatilhos de palavra-chave */
  /* cópia de mágica na pilha (Golpe Duplo, Tempestade): mesmos alvos, ou novos se quem copia quiser */
  function* copySpellSo(G, so, who, mayNew, label) {
    const cp = { ...so, id: 's' + (++G.nid), copy: true, ctl: who, targets: (so.targets || []).map(t => ({ ...t })), tmap: Object.fromEntries(Object.entries(so.tmap || {}).map(([k, v]) => [k, (v || []).map(t => ({ ...t }))])), modes: so.modes ? so.modes.slice() : so.modes, play: null };
    if (cp.targets.length && mayNew) {
      const a = yield ask(who, { kind: 'yesno', text: `${label}: escolher novos alvos para a cópia de ${nm(card(G, so.card || so.src))}?`, card: so.card || so.src });
      if (a && a.v) { const keep = cp.targets, km = cp.tmap; cp.targets = []; cp.tmap = {}; const ok = yield* MTG.chooseTargetsChain(G, MTG.mkCtx(G, cp), cp.ab, cp, true); if (!ok || !cp.targets.length) { cp.targets = keep; cp.tmap = km; } }
    }
    G.stack.push(cp); log(G, `${P(G, who).name} copiou ${nm(card(G, so.card || so.src))}`);
    for (const t of cp.targets) if (t.c) MTG.emit(G, { type: 'target', so: cp, tgt: t });
    return cp;
  }
  MTG.copySpellSo = copySpellSo;
  MTG.resolveKeywordTrigger = function* (G, so, ctx) {
    const src = card(G, so.src);
    if (so.kw === 'BattleCry') { const ids = G.combat ? Object.keys(G.combat.att).filter(id => id !== src.id && card(G, id) && card(G, id).zone === 'bf') : []; if (ids.length) { G.fx.push({ id: 'f' + (++G.nid), ids, p: 1, t: 0, until: 'eot', src: src.id }); log(G, `Grito de guerra: ${ids.length} criatura(s) atacante(s) recebem +1/+0`); G.ver++; } return; }
    if (so.kw === 'Extort') {
      const mana = { g: 0, x: 0, s: ['W/B'] }; const can = !!MTG.planPayment(G, so.ctl, mana, {});
      if (!can) return;
      const a = yield ask(so.ctl, { kind: 'yesno', text: `Extorquir (${nm(src)}): pagar {W/B} para cada oponente perder 1 de vida e você ganhar o mesmo?`, card: src.id }); if (!a || !a.v) return;
      if (!(yield* MTG.payManaNow(G, so.ctl, mana, src))) return;
      let tot = 0; opps(G, so.ctl).forEach(pid => { const b = MTG.teamOf(G, pid).life; MTG.loseLife(G, pid, 1); tot += b - MTG.teamOf(G, pid).life; });
      if (tot) MTG.gainLife(G, so.ctl, tot); log(G, `Extorquir: oponentes perdem 1, ${P(G, so.ctl).name} ganha ${tot}`); return;
    }
    if (so.kw === 'Rebound') {
      if (!src || src.zone !== 'exile' || !src.rebound) return; src.rebound = null;
      const a = yield ask(so.ctl, { kind: 'yesno', text: `Ricochete: conjurar ${nm(src)} do exílio sem pagar o custo de mana?`, card: src.id });
      if (!a || !a.v) { log(G, `${nm(src)} fica no exílio (ricochete recusado)`); return; }
      try { yield* MTG.castNow(G, so.ctl, src, { how: 'free' }); }
      catch (e) { if (e && e.cancel) log(G, `${nm(src)} não foi conjurada: ${e.msg || 'cancelado'}`, so.ctl); else throw e; }
      return;
    }
    if (so.kw === 'Storm') {   // Tempestade: copia a mágica uma vez para cada mágica conjurada antes dela neste turno
      const orig = G.stack.find(x => x.kind === 'spell' && !x.copy && x.card === so.src); if (!orig) { log(G, `Tempestade: ${nm(src)} já não está na pilha`); return; }
      log(G, `Tempestade: ${so.n} cópia(s) de ${nm(src)}`);
      for (let i = 0; i < (so.n || 0); i++) yield* copySpellSo(G, orig, so.ctl, true, `Tempestade (${i + 1}/${so.n})`);
      G.ver++; return;
    }
    if (so.kw === 'Cascade') {   // exila do topo até achar uma não-terreno de valor menor; pode conjurar de graça; o resto vai para o fundo em ordem aleatória
      const mv = F.manaValue((src._realDef || src.def).cost); const pl = P(G, so.ctl); const ex = []; let hit = null;
      while (pl.lib.length) { const c = card(G, pl.lib[0]); MTG.moveCard(G, c, 'exile'); ex.push(c.id); if (!hasType(G, c, 'Land') && F.manaValue(c.def.cost) < mv) { hit = c; break; } }
      log(G, `Cascata (${nm(src)}): exilou ${ex.length} carta(s)${hit ? ` até ${nm(hit)}` : ''}`);
      if (hit) { const a = yield ask(so.ctl, { kind: 'yesno', text: `Cascata (${nm(src)}): conjurar ${nm(hit)} sem pagar o custo de mana?`, card: hit.id });
        if (a && a.v) { try { yield* MTG.castNow(G, so.ctl, hit, { how: 'free' }); } catch (e) { if (e && e.cancel) log(G, `${nm(hit)} não foi conjurada: ${e.msg || 'cancelado'}`, so.ctl); else throw e; } } }
      const rest = ex.filter(id => card(G, id).zone === 'exile'); shuffle(G, rest); rest.forEach(id => MTG.moveCard(G, card(G, id), 'lib', { pos: 'bottom' })); G.ver++; return;
    }
    if (so.kw === 'Renown') { if (!src || src.zone !== 'bf' || src.renowned) return; MTG.addCounters(G, src, 'P1P1', so.n || 1); src.renowned = true; log(G, `${nm(src)} ficou renomado`); MTG.emit(G, { type: 'renowned', card: src.id }); return; }
    if (so.kw === 'ForMirrodin') { const r = MTG.mkToken(G, 'r_2_2_rebel', so.ctl); if (!r) return; yield* MTG.enterBFgen(G, r, { ctl: so.ctl }); if (src.zone === 'bf' && r.zone === 'bf') { src.att = r.id; log(G, `Por Mirrodin!: ${nm(src)} equipa uma ficha Rebelde 2/2`); } G.ver++; return; }
    if (so.kw === 'Undying') {   // morreu sem marcador +1/+1: volta com um
      if (!src || src.zone !== 'gy') return;
      yield* MTG.enterBFgen(G, src, { ctl: src.own }); if (src.zone !== 'bf') return;
      MTG.addCounters(G, src, 'P1P1', 1); log(G, `${nm(src)} volta ao campo com marcador +1/+1 (morto-vivo)`); G.ver++; return;
    }
    if (so.kw === 'Evolve') {
      const e = card(G, so.ent || (so.trig && so.trig.ent)); if (!src || src.zone !== 'bf' || !e) return;
      const a = ch(G, e), b = ch(G, src); if (!(e.zone === 'bf' && ((a.p || 0) > (b.p || 0) || (a.t || 0) > (b.t || 0)))) return;
      MTG.addCounters(G, src, 'P1P1', 1); log(G, `${nm(src)} evoluiu`); G.ver++; return;
    }
    if (so.kw === 'Madness') {   // descartada com loucura: conjurar pelo custo de loucura ou vai para o cemitério
      if (!src || src.zone !== 'exile' || !src.madness) return; src.madness = false;
      const cost = so.cost || (so.trig && so.trig.cost);
      const can = !!MTG.planPayment(G, so.ctl, F.parseCost(cost).mana || { g: 0, x: 0, s: [] }, { card: src, src });
      const a = can ? yield ask(so.ctl, { kind: 'yesno', text: `Loucura: conjurar ${nm(src)} por ${F.manaText ? F.manaText(F.parseCost(cost).mana) : cost}?`, card: src.id }) : null;
      if (a && a.v) { try { yield* MTG.castNow(G, so.ctl, src, { how: 'madness', cost }); return; } catch (e) { if (!(e && e.cancel)) throw e; log(G, `${nm(src)} não foi conjurada: ${e.msg || 'cancelado'}`, so.ctl); } }
      if (src.zone === 'exile') { MTG.moveCard(G, src, 'gy'); log(G, `${nm(src)} vai para o cemitério (loucura não usada)`); } return;
    }
    if (so.kw === 'Prowess') { if (src.zone === 'bf') G.fx.push({ ids: [src.id], p: 1, t: 1, until: 'eot', src: src.id }); return; }
    if (so.kw === 'Annihilator') {
      const t = so.trig.target || (G.combat && G.combat.att[src.id]); let pid = t && (t.p || (t.c && card(G, t.c).ctl)); if (!pid) pid = opps(G, so.ctl)[0];
      const valid = G.bf.filter(id => card(G, id).ctl === pid); const k = Math.min(so.n, valid.length); if (!k) return;
      const ids = yield* askCards(pid, { text: `Aniquilador ${so.n}: sacrifique ${k} permanente(s)`, from: valid, min: k, max: k });
      ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); log(G, `${P(G, pid).name} sacrificou ${ids.map(id => nm(card(G, id))).join(', ')} (aniquilador)`); return;
    }
    if (so.kw === 'Ward') {
      const target = G.stack.find(s => s.id === (so.trig.so && so.trig.so.id)); if (!target) return;
      const tc = card(G, target.card || target.src);
      const costStr = /^\d+$/.test(so.cost) ? so.cost : so.cost.replace(/^PayLife<(\d+)>$/, 'PayLife<$1>');
      const paid = yield* payUnless(G, target.ctl, costStr, ctx, tc);
      if (!paid) { G.stack = G.stack.filter(s => s !== target); if (target.kind === 'spell' && tc) { tc.zone = 'stack'; MTG.moveCard(G, tc, 'gy'); } log(G, `Resguardo de ${nm(src)} anulou ${nm(tc)}`); }
      return;
    }
    if (so.kw === 'Ingest') { const pid = so.trig.target && so.trig.target.p; if (pid && P(G, pid).lib.length) { const c = card(G, P(G, pid).lib[0]); MTG.moveCard(G, c, 'exile'); log(G, `${P(G, pid).name} exilou ${nm(c)} (ingerir)`); } return; }
    if (so.kw === 'Echo') {   // eco: na sua manutenção depois de entrar, pague o custo de eco ou sacrifique
      if (!src || src.zone !== 'bf') return;
      const pc = F.parseCost(so.cost || ''); const mana = pc.mana || { g: 0, x: 0, s: [] };
      const can = MTG.planPayment(G, so.ctl, mana, { card: src, src });
      const txt = String(so.cost || '').trim().split(/\s+/).map(t => '{' + t + '}').join('');
      let pay = false;
      if (can) { const a = yield ask(so.ctl, { kind: 'yesno', text: `${nm(src)}: pagar o eco ${txt}? Se não pagar, ela é sacrificada.`, card: src.id }); pay = !!(a && a.v); }
      if (pay && (yield* MTG.payManaNow(G, so.ctl, mana, src))) { log(G, `${P(G, so.ctl).name} pagou o eco de ${nm(src)}`); return; }
      MTG.moveCard(G, src, 'gy', { cause: 'sac' }); log(G, `${nm(src)} foi sacrificada (eco não pago)`); return;
    }
    if (so.kw === 'Chapter' || so.kw === 'Delayed') { if (so.ab) yield* MTG.runChain(G, ctx, so.ab); return; }
    if (so.kw === 'Mobilize') {
      const tgt = (G.combat && G.combat.att[src.id]) || (G.combat && Object.values(G.combat.att)[0]) || null;
      for (let i = 0; i < so.n; i++) { const tk = MTG.mkToken(G, 'r_1_1_warrior', so.ctl); if (!tk) break; tk.sacEnd = true; yield* MTG.enterBFgen(G, tk, { ctl: so.ctl, tapped: true, attacking: tgt }); }
      log(G, `Mobilizar ${so.n}: ${P(G, so.ctl).name} cria ${so.n} Guerreiro(s) 1/1 vermelho(s) virado(s) e atacando`); G.ver++; return;
    }
    if (so.kw === 'LivingWeapon') { const g = MTG.mkToken(G, 'b_0_0_phyrexian_germ', so.ctl); if (!g) return; yield* MTG.enterBFgen(G, g, { ctl: so.ctl }); if (src.zone === 'bf' && g.zone === 'bf') { src.att = g.id; log(G, `${nm(src)} está equipada numa ficha Germe 0/0`); } G.ver++; return; }
    if (so.kw === 'Champion') {
      if (src.zone !== 'bf') return; const type = so.cost;
      const cands = G.bf.filter(id => id !== src.id && card(G, id).ctl === so.ctl && hasType(G, card(G, id), type));
      const ids = cands.length ? yield* askCards(so.ctl, { text: `Campeão: exile outro(a) ${type} seu, ou nada para sacrificar ${nm(src)}`, from: cands, min: 0, max: 1, always: true }) : [];
      if (!ids.length) { MTG.moveCard(G, src, 'gy', { cause: 'sac' }); log(G, `${nm(src)} foi sacrificada (campeão sem ${type})`); return; }
      MTG.moveCard(G, card(G, ids[0]), 'exile'); src.champ = ids[0]; log(G, `${nm(src)} exilou ${nm(card(G, ids[0]))} (campeão)`);
      MTG.emit(G, { type: 'championed', card: ids[0], src: src.id }); return;
    }
    if (so.kw === 'EvokeSac') { if (src.zone === 'bf') { MTG.moveCard(G, src, 'gy', { cause: 'sac' }); log(G, `${nm(src)} foi sacrificado (evocar)`); } return; }
  };

  /* ---------- controles manuais (qualquer momento) ---------- */
  MTG.manual = function (G, pid, a) {
    const c = a.id ? card(G, a.id) : null; const who = P(G, pid); if (!who) return;
    const say = t => MTG.log(G, `✋ ${who.name} ${t}`, pid);
    switch (a.op) {
      case 'move': {
        if (!c) return; const to = a.to; const from = c.zone;
        if (to === 'bf') { const g = MTG.enterBFgen(G, c, { ctl: a.ctl || (c.zone === 'bf' ? c.ctl : c.own) }); let r = g.next(); while (!r.done) r = g.next({ v: false }); }
        else if (to === 'top' || to === 'bottom') MTG.moveCard(G, c, 'lib', { pos: to === 'top' ? 0 : 'bottom' });
        else MTG.moveCard(G, c, to);
        say(`moveu ${from === 'hand' || from === 'lib' ? 'uma carta' : nm(c)} para ${({ bf: 'o campo', hand: 'a mão', gy: 'o cemitério', exile: 'o exílio', top: 'o topo do grimório', bottom: 'o fundo do grimório' })[to] || to}`);
        break;
      }
      case 'tap': if (c) { c.tap = !c.tap; say(`${c.tap ? 'virou' : 'desvirou'} ${nm(c)}`); } break;
      case 'ctr': if (c) { const t = a.k || 'P1P1'; c.ctr[t] = Math.max(0, (c.ctr[t] || 0) + (+a.n || 0)); say(`${+a.n > 0 ? 'pôs' : 'tirou'} marcador ${t} em ${nm(c)}`); } break;
      case 'pt': if (c) { G.fx.push({ ids: [c.id], p: +a.p || 0, t: +a.t || 0, until: 'eot', src: c.id }); say(`deu ${a.p}/${a.t} a ${nm(c)} até o fim do turno`); } break;
      case 'kw': if (c && a.kw) { G.fx.push({ ids: [c.id], kw: [a.kw], until: 'eot', src: c.id }); say(`deu ${a.kw} a ${nm(c)} até o fim do turno`); } break;
      case 'life': { const t = teamOf(G, a.pid || pid); t.life += +a.n || 0; say(`ajustou a vida de ${P(G, a.pid || pid).name} em ${a.n > 0 ? '+' : ''}${a.n}`); break; }
      case 'poison': { const t = teamOf(G, a.pid || pid); t.poison = Math.max(0, t.poison + (+a.n || 0)); say(`ajustou veneno em ${a.n}`); break; }
      case 'draw': { MTG.draw(G, pid, +a.n || 1); say(`comprou ${+a.n || 1} carta(s)`); break; }
      case 'mill': { const ids = who.lib.slice(0, +a.n || 1); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy')); say(`moeu ${ids.length}`); break; }
      case 'shuffle': shuffle(G, who.lib); say('embaralhou o grimório'); break;
      case 'token': {
        const cnt = Math.max(1, Math.min(20, +a.n || 1)); let tk = null;
        for (let q = 0; q < cnt; q++) {
          tk = a.key && MTG.TOKENS[a.key] ? MTG.mkToken(G, a.key, pid) : null;
          if (!tk) { const key = 'custom_' + (G.nid + 1); MTG.TOKENS[key] = { Name: a.name || 'Ficha', Types: 'Creature ' + (a.sub || 'Token'), PT: `${+a.p || 1}/${+a.t || 1}`, K: a.kw ? [a.kw] : [] }; tk = MTG.mkToken(G, key, pid); }
          const g = MTG.enterBFgen(G, tk, { ctl: pid }); let r = g.next(); while (!r.done) r = g.next({ v: false });
        }
        say(`criou ${cnt > 1 ? cnt + ' fichas' : 'a ficha'} ${nm(tk)}`); break;
      }
      case 'control': if (c && a.to) { c.ctl = a.to; c.sick = true; say(`passou ${nm(c)} para ${P(G, a.to).name}`); } break;
      case 'attach': if (c) { c.att = a.to || null; say(a.to ? `anexou ${nm(c)} a ${nm(card(G, a.to))}` : `soltou ${nm(c)}`); } break;
      case 'flip': if (c) { c.fd = !c.fd; say(`${c.fd ? 'virou para baixo' : 'desvirou a face de'} uma carta`); } break;
      case 'reveal': if (c) say(`revelou ${nm(c)}`); break;
      case 'dmg': if (c) { c.dmg = Math.max(0, c.dmg + (+a.n || 0)); say(`ajustou o dano em ${nm(c)}`); } break;
      case 'untapall': G.bf.forEach(id => { if (card(G, id).ctl === pid) card(G, id).tap = false; }); say('desvirou tudo'); break;
      case 'note': say(String(a.text || '').slice(0, 200)); break;
    }
    G.ver = (G.ver || 0) + 1;
  };

  /* ---------- cobertura: o que é automático em cada carta ---------- */
  const KW_OK = ['Surge', 'Overload', 'Spectacle', 'Echo', 'Storm', 'Eternalize', 'Embalm', 'Splice', 'Mutate', 'Ascend', 'CARDNAME can only attack alone', 'Daybound', 'Nightbound', 'Renown', 'For Mirrodin', 'Undying', 'Evolve', 'Cascade', 'Madness', 'Split second', 'A deck can have any number of cards named', 'Rebound', 'Foretell', 'Mobilize', 'Bestow', 'Landwalk', 'Warp', 'Improvise', 'Living Weapon', 'TypeCycling', 'Sunburst', 'Unearth', 'Champion', 'Ninjutsu', 'MayEffectFromOpeningHand', 'Chapter', 'HIDDEN', 'ETBReplacement', 'Flying', 'Reach', 'First Strike', 'Double Strike', 'Deathtouch', 'Lifelink', 'Trample', 'Vigilance', 'Haste', 'Defender', 'Menace', 'Indestructible', 'Hexproof', 'Shroud', 'Flash', 'Annihilator', 'Prowess', 'Ward', 'Protection', 'Devoid', 'Affinity', 'Flashback', 'Evoke', 'Kicker', 'Cycling', 'Equip', 'Entwine', 'Infect', 'Wither', 'Intimidate', 'Fear', 'Shadow', 'Unblockable', 'Ingest', 'etbCounter', 'Enchant', 'CARDNAME enters', 'This spell can\'t be countered', 'Changeling', 'Toxic', 'Blitz', 'Station', 'Escape', 'Companion', 'AlternateAdditionalCost', 'Aftermath', 'Level up', 'Battle cry', 'Retrace', 'Class', 'Escalate', 'Extort', 'Crew'];
  const COST_OK = ['PutCardToLibFromBattlefield', 'RemoveAnyCounter', 'Draw', 'Behold', 'CollectEvidence', 'PayLife', 'Sac', 'Discard', 'AddCounter', 'SubCounter', 'Exile', 'ExileFromGrave', 'ExileFromHand', 'tapXType', 'Return', 'Reveal'];
  const STATIC_OK = ['MustAttack', 'AssignNoCombatDamage', 'CantDraw', 'CantGainLife', 'CantPreventDamage', 'WitherDamage', 'CanAttackDefender', 'CantAttackUnless', 'CantBlockUnless', 'CastWithFlash', 'MinMaxBlocker', 'Continuous', 'ReduceCost', 'RaiseCost', 'CantBlockBy', 'CantAttack', 'CantBlock', 'CantBeCast', 'CantBeActivated', 'UntapOtherPlayer', 'SetCost', 'AlternativeCost', 'DisableTriggers'];
  const CONT_OK = new Set(['TopCardOfLibraryIs', 'GainsAbilitiesOf', 'GainsAbilitiesOfZones', 'AddTrigger', 'AddStaticAbility', 'SetMaxHandSize', 'AdjustLandPlays', 'RemoveKeyword', 'AddAllCreatureTypes', 'RemoveLandTypes', 'AddSVar', 'Mode', 'Affected', 'AffectedDefined', 'AddPower', 'AddToughness', 'AddKeyword', 'SetPower', 'SetToughness', 'CharacteristicDefining', 'Description', 'EffectZone', 'AffectedZone', 'Condition', 'Metalcraft', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'RemoveAllAbilities', 'AddType', 'Secondary', 'Threshold', 'RemoveType', 'RemoveCardTypes', 'MayPlay', 'MayPlayWithoutManaCost', 'AddAbility', 'MayLookAt', 'AffectedAmount', 'ValidSA', 'Static', 'MayPlayLimit', 'ValidAfterStack']);
  const COPY_OK = new Set(['Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'DefinedName', 'NumCopies', 'TokenTapped', 'TokenAttacking', 'NonLegendary', 'SetPower', 'SetToughness', 'AddKeywords', 'AddTypes', 'AtEOT', 'RememberTokens', 'Controller', 'SpellDescription', 'StackDescription', 'SubAbility', 'Cost', 'AILogic', 'SorcerySpeed', 'Planeswalker', 'ValidTgtsDesc', 'ConditionPresent', 'ConditionCompare', 'ConditionDefined', 'ConditionCheckSVar', 'ConditionSVarCompare']);
  const EFFECT_OK = new Set(['EffectOwner', 'ReplacementEffects', 'OneOff', 'StaticAbilities', 'Triggers', 'RememberObjects', 'ImprintCards', 'Duration', 'ForgetOnMoved', 'ExileOnMoved', 'Name', 'Image', 'AILogic', 'SpellDescription', 'StackDescription', 'SubAbility', 'Cost', 'Planeswalker', 'Ultimate', 'ValidTgts', 'TgtPrompt', 'ActivationZone', 'Stackable', 'ConditionDefined', 'ConditionPresent', 'ConditionCompare', 'IsCurse', 'TargetMin', 'TargetMax', 'AILogic2']);
  MTG.coverage = function (def0) {
    if (!def0) return { status: 'manual', missing: ['Carta desconhecida'] };
    if (def0._cov) return def0._cov;
    // as sub-habilidades do verso ficam nas SVars do verso: junta para a conferência seguir a cadeia inteira (Devastador da Derrubada)
    const def = def0.faces && def0.faces.length > 1 ? Object.assign(Object.create(Object.getPrototypeOf(def0)), def0, { SVar: Object.assign({}, ...def0.faces.slice(1).map(f => f.SVar || {}), def0.SVar) }) : def0;
    const missing = []; let parts = 0;
    const chain = (ab, label, seen = new Set()) => {
      let cur = ab; let guard = 0;
      while (cur && guard++ < 20) {
        parts++;
        if (cur.api && cur.api !== 'Charm' && (!EFFECTS[cur.api] || (cur.api === 'DelayedTrigger' && !/AddTurn/.test(def.SVar[cur.p.Execute] || '') && !(cur.p.Mode === 'SpellCast' && def.SVar[cur.p.Execute]) && !(cur.p.Mode === 'ChangesZone' && cur.p.RememberObjects && def.SVar[cur.p.Execute]) && !(cur.p.Mode === 'Phase' && (/^(Upkeep|Draw|End of Turn|Main1|Main2|BeginCombat|EndCombat|Cleanup)$/i.test(cur.p.Phase || '') || (cur.p.Phase === 'Upkeep->' && /controlsCard\.IsTriggerRemembered/.test(cur.p.ValidPlayer || ''))))))) missing.push(`${label}: efeito ${cur.api}`);
        if (cur.api === 'Charm') String(cur.p.Choices || '').split(',').forEach(k => { const l = def.SVar[k.trim()]; if (l && !seen.has(k)) { seen.add(k); chain(F.parseLine(l), label, seen); } });
        if (cur.api === 'Effect') {
          const bad = Object.keys(cur.p).filter(k => !EFFECT_OK.has(k)); if (bad.length) missing.push(`${label}: efeito especial (${bad.join(', ')})`);
          String(cur.p.StaticAbilities || '').split(',').filter(Boolean).forEach(k => { const l = def.SVar[k.trim()]; const st = l && F.parseLine(l); if (st && !STATIC_OK.includes(st.p.Mode)) missing.push(`${label}: estática ${st.p.Mode}`); });
          String(cur.p.Triggers || '').split(',').filter(Boolean).forEach(k => { const l = def.SVar[k.trim()]; const t = l && F.parseLine(l); if (t && !MTG.SUPPORTED_TRIG.includes(t.p.Mode)) missing.push(`${label}: gatilho ${t.p.Mode}`); else if (t && t.p.Execute && def.SVar[t.p.Execute]) chain(F.parseLine(def.SVar[t.p.Execute]), label, seen); });
        }
        if (cur.api === 'Bookkeeping' && (cur.p.NoteCards || cur.p.ClearNotedCardsFor || cur.p.RememberAll || cur.p.RememberZone || cur.p.UnlessCost)) missing.push(`${label}: anotar cartas (Bookkeeping)`);
        if (cur.api === 'Branch') ['TrueSubAbility', 'FalseSubAbility'].forEach(k => { const l = cur.p[k] && def.SVar[cur.p[k]]; if (l && !seen.has(cur.p[k])) { seen.add(cur.p[k]); chain(F.parseLine(l), label, seen); } });
        if (cur.api === 'RepeatEach' && cur.p.RepeatSubAbility && def.SVar[cur.p.RepeatSubAbility] && !seen.has(cur.p.RepeatSubAbility)) { seen.add(cur.p.RepeatSubAbility); chain(F.parseLine(def.SVar[cur.p.RepeatSubAbility]), label, seen); }
        if (cur.api === 'SetState' && (cur.p.Mode || 'Transform') !== 'Transform') missing.push(`${label}: virar/girar a carta (${cur.p.Mode})`);
        if (cur.api === 'DelayedTrigger' && cur.p.Execute && def.SVar[cur.p.Execute] && !/AddTurn/.test(def.SVar[cur.p.Execute]) && !seen.has(cur.p.Execute)) { seen.add(cur.p.Execute); chain(F.parseLine(def.SVar[cur.p.Execute]), label, seen); }
        if (cur.api === 'ImmediateTrigger' && cur.p.Execute && def.SVar[cur.p.Execute] && !seen.has(cur.p.Execute)) { seen.add(cur.p.Execute); chain(F.parseLine(def.SVar[cur.p.Execute]), label, seen); }
        if (cur.api === 'Animate' && (cur.p.staticAbilities || cur.p.Replacements)) missing.push(`${label}: animar com estáticas novas`);
        if (cur.api === 'CopyPermanent') { const bad = Object.keys(cur.p).filter(k => !COPY_OK.has(k) || k === 'DefinedName'); if (bad.length) missing.push(`${label}: cópia com ${bad.join(', ')}`); }
        if (cur.api === 'Animate' && cur.p.Abilities) String(cur.p.Abilities).split(',').forEach(k => { const l = def.SVar[k.trim()]; if (l && !seen.has(k)) { seen.add(k); chain(F.parseLine(l), label, seen); } });
        const c = cur.p.Cost ? F.parseCost(cur.p.Cost) : null; if (c) { c.parts.forEach(x => { if (!COST_OK.includes(x.k)) missing.push(`${label}: custo ${x.k}`); }); c.unknown.forEach(x => missing.push(`${label}: custo ${x}`)); }
        if (cur.p.UnlessCost && !(['Counter', 'LosesGame'].includes(cur.api) && /^\d*( ?[WUBRGC])*$/.test(String(cur.p.UnlessCost).trim())) && !/^(\d+|[WUBRGC ]+|PayLife<\d+>|Discard<\d+\/Card>|Sac<\d+\/[^>]+>|Behold<\d+\/\w+>)$/.test(cur.p.UnlessCost.trim())) missing.push(`${label}: custo "a menos que" ${cur.p.UnlessCost}`);
        // qualquer parâmetro que aponte para outra habilidade (Repeat, RollDice, Choose…): confere também
        for (const [k, v] of Object.entries(cur.p)) { if (k === 'SubAbility' || k === 'Execute' && cur.api !== 'Effect' || typeof v !== 'string') continue; for (const tok of v.split(/[,:\s]+/)) { const l = def.SVar[tok]; if (l && /^DB\$/.test(l.trim()) && !seen.has(tok)) { seen.add(tok); chain(F.parseLine(l), label, seen); } } }
        const sub = cur.p.SubAbility; cur = sub && def.SVar[sub] && !seen.has(sub) ? (seen.add(sub), F.parseLine(def.SVar[sub])) : null;
      }
    };
    def.A.forEach(a => chain(a, a.kind === 'SP' ? 'Mágica' : 'Habilidade'));
    def.Tr.forEach(t => { parts++; if (!MTG.SUPPORTED_TRIG.includes(t.p.Mode)) missing.push(`Gatilho ${t.p.Mode}: ${(t.p.TriggerDescription || '').slice(0, 80)}`); else if (t.p.Mode === 'TapsForMana' && /\$ (ManaReflected \| ColorOrType\$ Type \| ReflectProperty\$ Produced|Pump .*doesn't untap during your next untap step)/.test(def.SVar[t.p.Execute] || '')) { /* resolvido na hora de virar o terreno */ } else { const ex = def.SVar[t.p.Execute]; if (ex) chain(F.parseLine(ex), 'Gatilho'); else missing.push('Gatilho sem efeito'); } });
    def.S.forEach(s => { if (/^(CantAttackUnless|CantBlockUnless)$/.test(s.p.Mode) && !(/^\d+$/.test(String(s.p.Cost || '').trim()) || (def.SVar || {})[String(s.p.Cost || '').trim()])) missing.push(`Estática ${s.p.Mode} com custo especial: ${(s.p.Description || '').slice(0, 80)}`); });
    def.S.forEach(s => { parts++; if (!String(s.p.Mode).split(',').every(m => STATIC_OK.includes(m))) missing.push(`Estática ${s.p.Mode}: ${(s.p.Description || '').slice(0, 80)}`); else if (s.p.Mode === 'Continuous') { const bad = Object.keys(s.p).filter(k => !CONT_OK.has(k) && !(k === 'AddReplacementEffect' && String(s.p[k]).split(' & ').every(x => { const l = def.SVar[x.trim()]; const r = l && F.parseLine(l); const rw = r && def.SVar[r.p.ReplaceWith] && F.parseLine(def.SVar[r.p.ReplaceWith]); return r && r.p.Event === 'Moved' && /Card\.Self/.test(r.p.ValidCard || '') && rw && rw.api === 'ChangeZone'; }))); if (bad.length) missing.push(`Estática: ${bad.join(', ')} — ${(s.p.Description || '').slice(0, 60)}`); } });
    def.R.forEach(r => { parts++; const p = r.p; const rep = def.SVar[p.ReplaceWith] ? F.parseLine(def.SVar[p.ReplaceWith]) : null;
      const etb = p.Event === 'Moved' && /Battlefield/.test(p.Destination || '') && rep && ((rep.api === 'Tap' && rep.p.ETB) || (rep.api === 'PutCounter' && rep.p.ETB) || (rep.api === 'ChooseType' && rep.p.ETB && (!rep.p.SubAbility || /^DB\$ Tap .*ETB\$ True/.test(def.SVar[rep.p.SubAbility] || ''))));
      const redirect = p.Event === 'Moved' && (p.ActiveZones === 'Battlefield' || !p.ActiveZones) && ((rep && rep.api === 'ChangeZone') || p.Prevent);
      const drawRep = (p.Event === 'Draw' && rep) || (p.Event === 'GainLife' && rep && rep.api === 'LoseLife'); const lifeRep = p.Event === 'GainLife' && rep && rep.api === 'ReplaceEffect' && rep.p.VarName === 'LifeGained' && /ReplaceCount\$LifeGained\/(Plus\.\d+|Twice|Times\.\d+)$/.test(def.SVar[rep.p.VarValue] || ''); const noCounter = p.Event === 'Counter' && (/Self/.test(p.ValidCard || '') || (p.ValidSA && (!p.ActiveZones || p.ActiveZones === 'Battlefield')));
      const ctrRep = p.Event === 'AddCounter' && rep && rep.api === 'ReplaceCounter' && /ReplaceCount\$CounterNum\/(Plus\.\d+|Twice|HalfDown)$/.test(def.SVar[rep.p.Amount] || '') && (!p.ValidSource || /^(You|Opponent)$/.test(p.ValidSource));
      const dmgRep = p.Event === 'DamageDone' && rep && rep.api === 'ReplaceEffect' && rep.p.VarName === 'DamageAmount' && /ReplaceCount\$DamageAmount\/Twice$/.test(def.SVar[rep.p.VarValue] || '');
      const dampRep = p.Event === 'ProduceMana' && /^GE2$/.test(p.ManaAmount || '') && rep && rep.api === 'ReplaceMana';   // Esfera de Amortecimento
      if (lifeRep || ctrRep || dmgRep || dampRep) return;
      if (!(etb || redirect || drawRep || noCounter)) missing.push(`Substituição: ${(p.Description || p.Event || '').slice(0, 80)}`); else if (rep && !etb) chain(rep, 'Substituição'); });
    def.S.forEach(st => { if (st.p.AddAbility) String(st.p.AddAbility).split(' & ').forEach(k => { const l = def.SVar[k.trim()]; if (l) chain(F.parseLine(l), 'Habilidade concedida'); }); });
    def.K.forEach(k => { parts++; const m = k.match(/^ETBReplacement:(\w+):(\w+)/); if (m) { const l = def.SVar[m[2]]; if (!l || !['ChooseType', 'NameCard', 'ChooseCard', 'ChoosePlayer'].includes(F.parseLine(l).api)) missing.push(`Ao entrar: ${m[1]}`); return; }
      const ch = k.match(/^Chapter:\d+:(.+)$/); if (ch) { ch[1].split(',').forEach(x => { const l = def.SVar[x.trim()]; if (l) chain(F.parseLine(l), 'Capítulo'); }); return; }
      const me = k.match(/^MayEffectFromOpeningHand:(\w+)/); if (me && def.SVar[me[1]]) chain(F.parseLine(def.SVar[me[1]]), 'Mão inicial'); if (!KW_OK.some(x => k === x || k.startsWith(x + ':') || k.startsWith(x + ' ') || k.startsWith(x))) missing.push(`Palavra-chave: ${k}`); });
    if (def.faces && def.faces.length > 1 && def.mode === 'Adventure') { const f = def.faces[1]; (f.A || []).forEach(l => chain(F.parseLine(l), 'Aventura')); }
    else if (def.faces && def.faces.length > 1 && def.mode === 'Split') { def.faces.slice(1).forEach(f => { (f.A || []).forEach(l => chain(F.parseLine(l), 'Outra metade')); (f.K || []).forEach(k => { if (!KW_OK.some(x => k === x || k.startsWith(x))) missing.push(`Palavra-chave: ${k}`); }); }); }
    else if (def.faces && def.faces.length > 1 && (def.mode === 'DoubleFaced' || def.mode === 'Modal')) { const f = def.faces[1]; (f.A || []).forEach(l => chain(F.parseLine(l), 'Verso')); (f.T || []).forEach(l => { const t = F.parseLine(l); if (!MTG.SUPPORTED_TRIG.includes(t.p.Mode)) missing.push(`Verso: gatilho ${t.p.Mode}`); else if (f.SVar && f.SVar[t.p.Execute]) chain(F.parseLine(f.SVar[t.p.Execute]), 'Verso'); }); (f.K || []).forEach(k => { const ch2 = k.match(/^Chapter:\d+:(.+)$/); if (ch2) { ch2[1].split(',').forEach(x => { const l = f.SVar && f.SVar[x.trim()]; if (l) chain(F.parseLine(l), 'Verso'); }); return; } if (!KW_OK.some(x => k === x || k.startsWith(x))) missing.push(`Verso: palavra-chave ${k}`); }); (f.R || []).forEach(l => { const r = F.parseLine(l); const rp = f.SVar && f.SVar[r.p.ReplaceWith] ? F.parseLine(f.SVar[r.p.ReplaceWith]) : null; if (!(r.p.Event === 'Moved' && rp && rp.api === 'Tap')) missing.push('Verso: substituição'); }); }
    else if (def.faces && def.faces.length > 1) missing.push(`Carta de ${def.mode === 'DoubleFaced' || def.mode === 'Modal' ? 'duas faces' : def.mode === 'Split' ? 'mágica dividida' : def.mode === 'Adventure' ? 'aventura' : 'várias faces'}: só a primeira face é automática`);
    const status = !missing.length ? 'auto' : (missing.length < parts ? 'parcial' : 'manual');
    def0._cov = def._cov = { status, missing: [...new Set(missing)] };
    return def._cov;
  };
})(typeof window !== 'undefined' ? window : globalThis);
