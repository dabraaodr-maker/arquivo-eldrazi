/* Efeitos (ApiType do Forge), gatilhos de palavra-chave, controles manuais e cobertura de automação. */
(function (root) {
  const MTG = root.MTG; const F = MTG.forge;
  const { P, teamOf, opps, card, log, num, ch, hasType, hasKw, isCreature, shuffle, askCards, ask, emit, cancel, protectedFrom, sameT } = MTG;
  const nm = MTG.nm;
  const ZONE = { Battlefield: 'bf', Graveyard: 'gy', Hand: 'hand', Exile: 'exile', Library: 'lib', Stack: 'stack', Command: 'cmd' };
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
      else if (term === 'Player.Other') out.push(...MTG.alive(G).map(p => p.id).filter(x => x !== ctx.you));
      else if (term === 'Targeted' || term === 'TargetedPlayer' || term === 'ParentTarget') { const t = (ctx.targets || []).filter(x => x.p).map(x => x.p); out.push(...t); if (!t.length) out.push(...(ctx.targets || []).filter(x => x.c).map(x => card(G, x.c).ctl)); }
      else if (term === 'TargetedController' || term === 'TargetedOwner') out.push(...(ctx.targets || []).filter(x => x.c).map(x => term === 'TargetedOwner' ? card(G, x.c).own : card(G, x.c).ctl));
      else if (term === 'TriggeredPlayer' || term === 'TriggeredTarget') { if (ctx.trig && ctx.trig.player) out.push(ctx.trig.player); }
      else if (term === 'TriggeredCardController' || term === 'TriggeredCardOwner') { const c = ctx.trig && card(G, ctx.trig.card); if (c) out.push(ctx.trig.lki ? (ctx.trig.ev.ctl || c.own) : c.ctl); }
      else if (term === 'TriggeredSourceSAController') { if (ctx.trig && ctx.trig.so) out.push(ctx.trig.so.ctl); }
      else if (term === 'DefendingPlayer') { const att = G.combat && G.combat.att[ctx.src.id]; if (att && att.p) out.push(att.p); else out.push(...opps(G, ctx.you).slice(0, 1)); }
      else if (term === 'RememberedController') out.push(...(ctx.rem || []).map(id => card(G, id).ctl));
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
      else if (term === 'Remembered' || term === 'RememberedLKI' || term === 'DirectRemembered') out.push(...(ctx.rem || []));
      else if (term === 'Imprinted') out.push(...(ctx.imp || []));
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
    if (ab.p.Defined === 'TriggeredSourceSA' && ctx.trig && ctx.trig.so) { const s = G.stack.find(s => s.id === ctx.trig.so.id); return s ? [s] : []; }
    if (ab.p.Defined === 'Parent' || ab.p.Defined === 'ParentTarget') return (ctx.targets || []).filter(x => x.s).map(x => G.stack.find(s => s.id === x.s)).filter(Boolean);
    return [];
  };
  const amt = (G, ctx, v, d) => { if (v == null) return d == null ? 1 : d; const r = num(G, String(v).replace(/^\+/, ''), ctx); return r; };

  /* ---------- condições ---------- */
  function conditionOk(G, ctx, ab) {
    const p = ab.p;
    if (p.ConditionPresent) {
      let n;
      if (p.ConditionDefined) { const ids = p.ConditionDefined === 'Targeted' ? (ctx.targets || []).filter(x => x.c).map(x => x.c) : cards(G, ctx, { p: { Defined: p.ConditionDefined } }); n = ids.filter(id => MTG.matchCard(G, card(G, id), p.ConditionPresent, ctx)).length; }
      else n = MTG.countValid(G, p.ConditionPresent, ctx, p.ConditionZone);
      if (!MTG.cmp(n, p.ConditionCompare || 'GE1', G, ctx)) return false;
    }
    if (p.ConditionCheckSVar) { const v = num(G, p.ConditionCheckSVar, ctx); if (!MTG.cmp(v, p.ConditionSVarCompare || 'GE1', G, ctx)) return false; }
    if (p.Condition === 'Kicked' && !ctx.kicked) return false;
    if (p.Condition === 'Metalcraft' && MTG.countValid(G, 'Artifact.YouCtrl', ctx) < 3) return false;
    if (p.Condition === 'Threshold' && P(G, ctx.you).gy.length < 7) return false;
    if (p.ConditionTargetValidTargeting) return true;
    return true;
  }

  /* ---------- corrente de efeitos ---------- */
  MTG.runChain = function* (G, ctx, ab) {
    let cur = ab; let guard = 0;
    while (cur && guard++ < 30) {
      cur.svars = cur.svars || ab.svars;
      if (conditionOk(G, ctx, cur)) {
        const fx = EFFECTS[cur.api];
        if (fx) yield* fx(G, ctx, cur);
        else yield* manualStep(G, ctx, cur);
        if (cur.p.RememberObjects === 'Targeted') ctx.rem.push(...(ctx.targets || []).filter(x => x.c).map(x => x.c));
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
    if (dest === 'bf') return yield* MTG.enterBFgen(G, c, { ctl: opt.ctl || c.own, tapped: opt.tapped });
    MTG.moveCard(G, c, dest, opt);
  }
  const EFFECTS = {
    *DealDamage(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.NumDmg, 0);
      const src = ab.p.DamageSource ? card(G, cards(G, ctx, { p: { Defined: ab.p.DamageSource } })[0]) || ctx.src : ctx.src;
      const t = ab.p.ValidTgts ? tg(G, ctx, ab) : [...players(G, ctx, { p: { Defined: ab.p.Defined } }).map(p => ({ p })), ...(ab.p.DefinedCards ? cards(G, ctx, { p: { Defined: ab.p.DefinedCards } }).map(c => ({ c })) : [])];
      if (!ab.p.ValidTgts && /Self|Targeted|Remembered|Equipped|Enchanted|TriggeredCard/.test(ab.p.Defined || '') ) cards(G, ctx, ab).forEach(c => t.push({ c }));
      t.forEach(x => MTG.dealDamage(G, src, x, n, false));
      if (t.length) log(G, `${nm(src)} causa ${n} de dano`);
    },
    *DamageAll(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.NumDmg, 0);
      const cs = ab.p.ValidCards ? G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards, ctx)) : [];
      const ps = ab.p.ValidPlayers ? MTG.alive(G).map(p => p.id).filter(id => MTG.matchPlayer(G, id, ab.p.ValidPlayers, ctx)) : [];
      cs.forEach(id => MTG.dealDamage(G, ctx.src, { c: id }, n)); ps.forEach(id => MTG.dealDamage(G, ctx.src, { p: id }, n));
      log(G, `${nm(ctx.src)} causa ${n} de dano a vários`);
    },
    *Draw(G, ctx, ab) { const n = amt(G, ctx, ab.p.NumCards, 1); players(G, ctx, ab).forEach(pid => { MTG.draw(G, pid, n); log(G, `${P(G, pid).name} comprou ${n}`); }); },
    *Discard(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.NumCards, 1); const mode = ab.p.Mode || 'TgtChoose';
      for (const pid of players(G, ctx, ab)) {
        const hand = P(G, pid).hand.slice(); if (!hand.length) continue;
        const valid = hand.filter(id => !ab.p.DiscardValid || MTG.matchCard(G, card(G, id), ab.p.DiscardValid, ctx));
        let ids = [];
        if (mode === 'Hand') ids = hand;
        else if (mode === 'Random') { const pool = valid.slice(); while (ids.length < n && pool.length) ids.push(pool.splice(Math.floor(MTG.rnd(G) * pool.length), 1)[0]); }
        else if (mode === 'RevealYouChoose' || mode === 'RevealTgtChoose' || mode === 'LookYouChoose') {
          G.revealed[pid] = hand.slice();
          log(G, `${P(G, pid).name} revelou a mão: ${hand.map(id => nm(card(G, id))).join(', ')}`);
          const chooser = mode === 'RevealTgtChoose' ? pid : ctx.you;
          ids = valid.length ? yield* askCards(chooser, { text: `Escolha ${Math.min(n, valid.length)} carta(s) para ${P(G, pid).name} descartar`, from: valid, min: Math.min(n, valid.length), max: Math.min(n, valid.length), show: hand }) : [];
          delete G.revealed[pid];
        } else { const k = Math.min(n, valid.length); ids = k ? yield* askCards(pid, { text: `Descarte ${k} carta(s)`, from: valid, min: k, max: k, hiddenFromOthers: true }) : []; }
        ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'discard' })); ctx.disc = ids;
        if (ids.length) log(G, `${P(G, pid).name} descartou ${ids.map(id => nm(card(G, id))).join(', ')}`);
      }
    },
    *Destroy(G, ctx, ab) {
      for (const id of cards(G, ctx, ab)) { const c = card(G, id); if (!c || c.zone !== 'bf') continue; if (hasKw(G, c, 'Indestructible')) { log(G, `${nm(c)} é indestrutível`); continue; } MTG.moveCard(G, c, 'gy', { cause: 'destroy' }); log(G, `${nm(c)} foi destruído`); }
    },
    *DestroyAll(G, ctx, ab) {
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx));
      ids.forEach(id => { const c = card(G, id); if (!hasKw(G, c, 'Indestructible')) MTG.moveCard(G, c, 'gy', { cause: 'destroy' }); });
      log(G, `${nm(ctx.src)} destruiu ${ids.length} permanente(s)`);
    },
    *ChangeZone(G, ctx, ab) {
      const p = ab.p; const dest = ZONE[p.Destination] || 'gy';
      const origin = String(p.Origin || '').split(',').map(o => ZONE[o.trim()]).filter(Boolean);
      const hidden = p.Hidden || p.ChangeType || (origin.includes('lib') && !p.ValidTgts && !p.Defined);
      const opt = { pos: p.LibraryPosition === '-1' ? 'bottom' : p.LibraryPosition != null ? +p.LibraryPosition : undefined, tapped: !!p.Tapped, ctl: p.GainControl ? ctx.you : undefined };
      if (hidden && !p.ValidTgts && (!p.Defined || p.DefinedPlayer)) {
        const who = p.DefinedPlayer ? players(G, ctx, { p: { Defined: p.DefinedPlayer } }) : [ctx.you];
        for (const pid of who) {
          const zones = origin.length ? origin : ['lib'];
          const pool = zones.flatMap(z => P(G, pid)[pzone[z]].slice());
          const valid = pool.filter(id => MTG.matchCard(G, card(G, id), p.ChangeType || 'Card', { ...ctx, you: pid === ctx.you ? ctx.you : ctx.you }));
          const nmax = p.ChangeNum === 'All' ? valid.length : amt(G, ctx, p.ChangeNum, 1);
          const chooser = p.Chooser === 'Targeted' ? pid : (p.Chooser === 'You' || !p.Chooser ? ctx.you : pid);
          if (zones.includes('hand') && pid !== chooser) { G.revealed[pid] = P(G, pid).hand.slice(); }
          const k = Math.min(nmax, valid.length);
          const ids = k ? yield* askCards(chooser, { text: `${nm(ctx.src)}: escolha até ${k} — ${p.ChangeType || 'carta'}${dest === 'bf' ? ' (vai para o campo)' : dest === 'hand' ? ' (vai para a mão)' : ''}`, from: valid, min: (p.Mandatory || (zones.includes('hand') && !p.Optional && pid !== chooser)) ? k : 0, max: k, show: pool, always: true, hiddenFromOthers: zones.includes('lib') }) : [];
          delete G.revealed[pid];
          for (const id of ids) { yield* moveTo(G, card(G, id), dest, { ...opt, ctl: opt.ctl || (dest === 'bf' ? (p.GainControl ? ctx.you : chooser === ctx.you && pid === ctx.you ? ctx.you : card(G, id).own) : undefined) }); }
          if (ids.length) log(G, `${P(G, chooser).name} pegou ${ids.map(id => nm(card(G, id))).join(', ')} → ${({ bf: 'campo', hand: 'mão', gy: 'cemitério', exile: 'exílio', lib: 'grimório' })[dest]}`);
          if (zones.includes('lib') && p.Shuffle !== 'False') shuffle(G, P(G, pid).lib);
        }
        return;
      }
      const ids = cards(G, ctx, ab);
      for (const id of ids) {
        const c = card(G, id); if (!c) continue;
        if (origin.length && !origin.includes(c.zone)) continue;
        if (c.zone === 'stack') { G.stack = G.stack.filter(s => s.card !== c.id); c.zone = 'stack'; }
        yield* moveTo(G, c, dest, opt);
        log(G, `${nm(c)} → ${({ bf: 'campo de batalha', hand: 'mão do dono', gy: 'cemitério', exile: 'exílio', lib: 'grimório' })[dest]}`);
        if (p.RememberChanged) ctx.rem.push(id);
      }
    },
    *ChangeZoneAll(G, ctx, ab) {
      const p = ab.p; const dest = ZONE[p.Destination] || 'gy';
      const origin = String(p.Origin || 'Battlefield').split(',').map(o => ZONE[o.trim()]);
      let who = MTG.alive(G).map(x => x.id);
      if (p.ValidTgts || p.Defined) { const ps = players(G, ctx, ab); if (ps.length) who = ps; }
      const ids = [];
      origin.forEach(z => { if (z === 'bf') ids.push(...G.bf.filter(id => who.includes(card(G, id).ctl))); else who.forEach(pid => ids.push(...P(G, pid)[pzone[z]])); });
      const sel = ids.filter(id => MTG.matchCard(G, card(G, id), p.ChangeType || 'Card', ctx));
      for (const id of sel) yield* moveTo(G, card(G, id), dest, {});
      if (origin.includes('lib') && p.Shuffle !== 'False') who.forEach(pid => shuffle(G, P(G, pid).lib));
      log(G, `${nm(ctx.src)}: ${sel.length} carta(s) → ${({ bf: 'campo', hand: 'mão', gy: 'cemitério', exile: 'exílio', lib: 'grimório' })[dest]}`);
    },
    *Counter(G, ctx, ab) {
      for (const so of stackTargets(G, ctx, ab)) {
        const c = card(G, so.card || so.src);
        if (so.kind === 'spell' && c && (c.def.K.some(k => /can't be countered/i.test(k)) || so.uncounterable)) { log(G, `${nm(c)} não pode ser anulada`); continue; }
        if (ab.p.UnlessCost) {
          const payer = ab.p.UnlessPayer ? (players(G, { ...ctx, targets: [{ c: so.card || so.src }] }, { p: { Defined: ab.p.UnlessPayer.replace('TriggeredSourceSAController', 'TargetedController') } })[0] || so.ctl) : so.ctl;
          const paid = yield* payUnless(G, payer, ab.p.UnlessCost, ctx, c);
          if (paid) { log(G, `${P(G, payer).name} pagou e evitou a anulação`); continue; }
        }
        G.stack = G.stack.filter(s => s !== so);
        if (so.kind === 'spell' && c) { c.zone = 'stack'; MTG.moveCard(G, c, ZONE[ab.p.Destination] || (so.how === 'flashback' ? 'exile' : 'gy')); }
        log(G, `${nm(c)} foi anulada`);
      }
    },
    *GainLife(G, ctx, ab) { const n = amt(G, ctx, ab.p.LifeAmount, 1); players(G, ctx, ab).forEach(pid => { MTG.gainLife(G, pid, n); log(G, `${P(G, pid).name} ganhou ${n} de vida`); }); },
    *LoseLife(G, ctx, ab) { const n = amt(G, ctx, ab.p.LifeAmount, 1); players(G, ctx, ab).forEach(pid => { MTG.loseLife(G, pid, n); log(G, `${P(G, pid).name} perdeu ${n} de vida`); }); },
    *SetLife(G, ctx, ab) { const n = amt(G, ctx, ab.p.LifeAmount, 0); players(G, ctx, ab).forEach(pid => { teamOf(G, pid).life = n; }); },
    *Pump(G, ctx, ab) {
      const p = amt(G, ctx, ab.p.NumAtt, 0), t = amt(G, ctx, ab.p.NumDef, 0); const kw = ab.p.KW ? ab.p.KW.split(' & ') : null;
      const ids = cards(G, ctx, ab).filter(id => card(G, id).zone === 'bf');
      if (ids.length) G.fx.push({ ids, p, t, kw, until: ab.p.Duration === 'Permanent' ? 'perm' : 'eot', src: ctx.src.id });
      if (ids.length) log(G, `${ids.map(id => nm(card(G, id))).join(', ')} ganha ${p >= 0 ? '+' : ''}${p}/${t >= 0 ? '+' : ''}${t}${kw ? ' e ' + kw.join(', ') : ''}`);
      G.ver++;
    },
    *PumpAll(G, ctx, ab) {
      const p = amt(G, ctx, ab.p.NumAtt, 0), t = amt(G, ctx, ab.p.NumDef, 0); const kw = ab.p.KW ? ab.p.KW.split(' & ') : null;
      const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Creature', ctx));
      G.fx.push({ ids, p, t, kw, until: 'eot', src: ctx.src.id }); G.ver++;
    },
    *PutCounter(G, ctx, ab) {
      const t = ab.p.CounterType || 'P1P1'; const n = amt(G, ctx, ab.p.CounterNum, 1);
      cards(G, ctx, ab).forEach(id => { const c = card(G, id); if (c.zone !== 'bf') return; c.ctr[t] = (c.ctr[t] || 0) + n; log(G, `${nm(c)} recebe ${n} marcador(es) ${t === 'P1P1' ? '+1/+1' : t === 'M1M1' ? '-1/-1' : t}`); });
      G.ver++;
    },
    *RemoveCounter(G, ctx, ab) { const t = ab.p.CounterType || 'P1P1'; const n = amt(G, ctx, ab.p.CounterNum, 1); cards(G, ctx, ab).forEach(id => { const c = card(G, id); c.ctr[t] = Math.max(0, (c.ctr[t] || 0) - n); }); G.ver++; },
    *Token(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.TokenAmount, 1);
      const owners = ab.p.TokenOwner ? players(G, ctx, { p: { Defined: ab.p.TokenOwner.replace('TargetedPlayer', 'Targeted') }, raw: ab.raw }) : [ctx.you];
      const owner2 = ab.p.ValidTgts && /Player/.test(ab.p.ValidTgts) && ab.p.TokenOwner ? tg(G, ctx, ab).filter(x => x.p).map(x => x.p) : owners;
      const scripts = String(ab.p.TokenScript || '').split(',').map(s => s.trim()).filter(Boolean);
      if (!scripts.length) { yield* manualStep(G, ctx, ab); return; }
      for (const pid of (owner2.length ? owner2 : owners)) for (let i = 0; i < n; i++) for (const sc of scripts) {
        const tk = MTG.mkToken(G, sc, pid); if (!tk) { MTG.noteUnsupported(G, ctx.src, 'Ficha desconhecida: ' + sc); continue; }
        yield* MTG.enterBFgen(G, tk, { ctl: pid, tapped: !!ab.p.TokenTapped, attacking: ab.p.TokenAttacking && G.combat ? (Object.values(G.combat.att)[0] || null) : null });
        if (ab.p.RememberTokens) ctx.rem.push(tk.id);
      }
      log(G, `${P(G, owners[0]).name} cria ${n * scripts.length} ficha(s) ${scripts.map(s => (MTG.tokenDef(s) || { name: s }).name).join(', ')}`);
    },
    *Investigate(G, ctx, ab) { const n = amt(G, ctx, ab.p.Num, 1); for (let i = 0; i < n; i++) { const tk = MTG.mkToken(G, 'c_a_clue_draw', ctx.you); if (tk) yield* MTG.enterBFgen(G, tk, { ctl: ctx.you }); } log(G, `${P(G, ctx.you).name} investigou`); },
    *Amass(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.Num, 1); let army = G.bf.map(id => card(G, id)).find(c => c.ctl === ctx.you && hasType(G, c, 'Army'));
      if (!army) { army = MTG.mkToken(G, 'b_0_0_' + String(ab.p.Type || 'orc').toLowerCase() + '_army', ctx.you) || MTG.mkToken(G, 'b_0_0_zombie_army', ctx.you); if (army) yield* MTG.enterBFgen(G, army, { ctl: ctx.you }); }
      if (army) army.ctr.P1P1 = (army.ctr.P1P1 || 0) + n;
    },
    *Mana(G, ctx, ab) {
      const pr = String(ab.p.Produced || 'C'); const n = amt(G, ctx, ab.p.Amount, 1);
      let col = pr.split(' ')[0]; if (/Combo|Any/.test(pr)) { const a = yield ask(ctx.you, { kind: 'color', text: 'Escolha a cor da mana', options: /Any/.test(pr) ? ['W', 'U', 'B', 'R', 'G'] : pr.replace('Combo ', '').split(' ') }); col = (a && a.v) || 'C'; }
      for (let i = 0; i < n; i++) G.pool[ctx.you].push({ c: col, r: ab.p.RestrictValid || null, src: ctx.src.id });
    },
    *Scry(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.ScryNum, 1);
      for (const pid of players(G, ctx, ab)) {
        const top = P(G, pid).lib.slice(0, n); if (!top.length) continue;
        const bottom = yield* askCards(pid, { text: `Vidência ${n}: escolha as que vão para o FUNDO (as outras ficam no topo)`, from: top, min: 0, max: top.length, always: true, hiddenFromOthers: true });
        bottom.forEach(id => MTG.moveCard(G, card(G, id), 'lib', { pos: 'bottom' }));
        log(G, `${P(G, pid).name} fez vidência ${n} (${bottom.length} para o fundo)`);
      }
    },
    *Surveil(G, ctx, ab) {
      const n = amt(G, ctx, ab.p.Amount || ab.p.SurveilNum, 1);
      for (const pid of players(G, ctx, ab)) {
        const top = P(G, pid).lib.slice(0, n); if (!top.length) continue;
        const gy = yield* askCards(pid, { text: `Vigiar ${n}: escolha as que vão para o CEMITÉRIO`, from: top, min: 0, max: top.length, always: true, hiddenFromOthers: true });
        gy.forEach(id => MTG.moveCard(G, card(G, id), 'gy'));
        log(G, `${P(G, pid).name} vigiou ${n} (${gy.length} para o cemitério)`);
      }
    },
    *Mill(G, ctx, ab) { const n = amt(G, ctx, ab.p.NumCards, 1); players(G, ctx, ab).forEach(pid => { const ids = P(G, pid).lib.slice(0, n); ids.forEach(id => MTG.moveCard(G, card(G, id), ab.p.Destination === 'Exile' ? 'exile' : 'gy')); log(G, `${P(G, pid).name} moeu ${ids.length}`); }); },
    *Dig(G, ctx, ab) {
      const p = ab.p; const n = amt(G, ctx, p.DigNum, 1);
      for (const pid of players(G, ctx, ab)) {
        const top = P(G, pid).lib.slice(0, n); if (!top.length) continue;
        const valid = top.filter(id => !p.ChangeValid || MTG.matchCard(G, card(G, id), p.ChangeValid, ctx));
        const cnum = p.ChangeNum === 'All' ? valid.length : p.ChangeNum === 'Any' || p.AnyNumber ? valid.length : amt(G, ctx, p.ChangeNum, 1);
        const k = Math.min(cnum, valid.length);
        const optional = p.Optional || p.AnyNumber || p.ChangeNum === 'Any';
        if (p.Reveal) log(G, `${P(G, pid).name} revelou ${top.map(id => nm(card(G, id))).join(', ')}`);
        const ids = k ? yield* askCards(ctx.you, { text: `${nm(ctx.src)}: escolha ${optional ? 'até ' : ''}${k} das ${top.length} cartas do topo${p.ChangeValid ? ' (' + p.ChangeValid + ')' : ''}`, from: valid, min: optional ? 0 : k, max: k, show: top, always: true, hiddenFromOthers: !p.Reveal }) : [];
        const d1 = ZONE[p.DestinationZone || 'Hand'], d2 = ZONE[p.DestinationZone2 || 'Library'];
        for (const id of ids) yield* moveTo(G, card(G, id), d1, { tapped: !!p.Tapped, ctl: ctx.you, pos: p.LibraryPosition === '-1' ? 'bottom' : undefined });
        const rest = top.filter(id => !ids.includes(id));
        for (const id of rest) yield* moveTo(G, card(G, id), d2, { pos: p.LibraryPosition2 === '0' ? 0 : 'bottom' });
        if (p.RememberChanged) ctx.rem.push(...ids);
      }
    },
    *Sacrifice(G, ctx, ab) {
      const p = ab.p;
      if (!p.SacValid && (p.Defined === 'Self' || !p.Defined)) { const c = ctx.src; if (c && c.zone === 'bf') { MTG.moveCard(G, c, 'gy', { cause: 'sac' }); log(G, `${nm(c)} foi sacrificado`); } return; }
      const n = amt(G, ctx, p.Amount, 1);
      for (const pid of players(G, ctx, ab)) {
        const valid = G.bf.filter(id => card(G, id).ctl === pid && MTG.matchCard(G, card(G, id), p.SacValid || 'Permanent', { ...ctx, you: pid }));
        const k = Math.min(n, valid.length); if (!k) continue;
        const ids = yield* askCards(pid, { text: `${P(G, pid).name}: sacrifique ${k} — ${p.SacMessage || p.SacValid || 'permanente'}`, from: valid, min: k, max: k });
        ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); ctx.sac = ids;
        log(G, `${P(G, pid).name} sacrificou ${ids.map(id => nm(card(G, id))).join(', ')}`);
      }
    },
    *SacrificeAll(G, ctx, ab) { const ids = G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)); ids.forEach(id => MTG.moveCard(G, card(G, id), 'gy', { cause: 'sac' })); },
    *Tap(G, ctx, ab) { cards(G, ctx, ab).forEach(id => { card(G, id).tap = true; }); G.ver++; },
    *Untap(G, ctx, ab) { cards(G, ctx, ab).forEach(id => { card(G, id).tap = false; }); G.ver++; },
    *TapAll(G, ctx, ab) { G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)).forEach(id => { card(G, id).tap = true; }); G.ver++; },
    *UntapAll(G, ctx, ab) { G.bf.filter(id => MTG.matchCard(G, card(G, id), ab.p.ValidCards || 'Permanent', ctx)).forEach(id => { card(G, id).tap = false; }); G.ver++; },
    *RevealHand(G, ctx, ab) { players(G, ctx, ab).forEach(pid => { G.revealed[pid] = P(G, pid).hand.slice(); log(G, `${P(G, pid).name} revelou a mão: ${P(G, pid).hand.map(id => nm(card(G, id))).join(', ') || '(vazia)'}`); }); },
    *Attach(G, ctx, ab) { const t = cards(G, ctx, ab).find(id => card(G, id).zone === 'bf'); if (t && ctx.src.zone === 'bf') { ctx.src.att = t; log(G, `${nm(ctx.src)} foi anexado a ${nm(card(G, t))}`); G.ver++; } },
    *Shuffle(G, ctx, ab) { players(G, ctx, ab).forEach(pid => shuffle(G, P(G, pid).lib)); },
    *Fight(G, ctx, ab) {
      const ids = cards(G, ctx, ab); const a = ab.p.Defined ? cards(G, ctx, { p: { Defined: ab.p.Defined } })[0] : ctx.src.id; const b = tg(G, ctx, ab).filter(x => x.c).map(x => x.c).find(x => x !== a) || ids.find(x => x !== a);
      const A = card(G, a), B = card(G, b); if (!A || !B || A.zone !== 'bf' || B.zone !== 'bf') return;
      MTG.dealDamage(G, A, { c: B.id }, ch(G, A).p); MTG.dealDamage(G, B, { c: A.id }, ch(G, B).p);
    },
    *Animate(G, ctx, ab) {
      const p = ab.p; const ids = cards(G, ctx, ab);
      const e = { ids, until: p.Duration === 'Permanent' ? 'perm' : 'eot', src: ctx.src.id };
      if (p.Power != null) e.setP = amt(G, ctx, p.Power, 0); if (p.Toughness != null) e.setT = amt(G, ctx, p.Toughness, 0);
      if (p.Types) e.types = p.Types.split(','); if (p.Keywords) e.kw = p.Keywords.split(' & '); if (p.Colors) e.colors = p.Colors.split(',').map(w => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[w.toLowerCase()]).filter(Boolean);
      if (p.RemoveAllAbilities) e.loseAll = true;
      G.fx.push(e); G.ver++;
      if (p.Abilities || p.Triggers || p.staticAbilities) MTG.noteUnsupported(G, ctx.src, 'Animar com habilidades novas');
    },
    *ChooseType(G, ctx, ab) { const a = yield ask(ctx.you, { kind: 'text', text: `${nm(ctx.src)}: escolha um tipo (${ab.p.Type || 'criatura'})`, card: ctx.src.id }); ctx.src.chosen = { ...(ctx.src.chosen || {}), type: (a && a.v) || '' }; },
    *NameCard(G, ctx, ab) { const a = yield ask(ctx.you, { kind: 'text', text: `${nm(ctx.src)}: diga o nome de uma carta`, card: ctx.src.id }); ctx.src.chosen = { ...(ctx.src.chosen || {}), name: (a && a.v) || '' }; log(G, `${P(G, ctx.you).name} nomeou "${(a && a.v) || ''}"`); },
    *Cleanup() {},
    *Regenerate(G, ctx, ab) { MTG.noteUnsupported(G, ctx.src, 'Regenerar'); },
    *Charm(G, ctx, ab) { yield* manualStep(G, ctx, ab); },
    *PermanentCreature() {}
  };
  MTG.EFFECTS = EFFECTS;

  /* paga "a menos que" (Ward, Mana Leak, Reality Smasher) */
  function* payUnless(G, payer, costStr, ctx, srcCard) {
    const cost = F.parseCost(costStr);
    const desc = [cost.mana ? F.manaText(cost.mana) : '', ...cost.parts.map(p => ({ PayLife: `${p.n} de vida`, Discard: `descartar ${p.n} carta(s)`, Sac: `sacrificar ${p.n}` })[p.k] || p.k)].filter(Boolean).join(' + ');
    const canMana = !cost.mana || !!MTG.planPayment(G, payer, cost.mana, { card: srcCard, src: srcCard });
    const a = yield ask(payer, { kind: 'yesno', text: `Pagar ${desc} para não ter ${nm(srcCard)} anulada?${canMana ? '' : ' (sem mana suficiente)'}`, card: srcCard && srcCard.id });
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
  MTG.resolveKeywordTrigger = function* (G, so, ctx) {
    const src = card(G, so.src);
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
        let tk = a.key ? MTG.mkToken(G, a.key, pid) : null;
        if (!tk) { const key = 'custom_' + (G.nid + 1); MTG.TOKENS[key] = { Name: a.name || 'Ficha', Types: 'Creature ' + (a.sub || 'Token'), PT: `${+a.p || 1}/${+a.t || 1}`, K: a.kw ? [a.kw] : [] }; tk = MTG.mkToken(G, key, pid); }
        const g = MTG.enterBFgen(G, tk, { ctl: pid }); let r = g.next(); while (!r.done) r = g.next({ v: false });
        say(`criou a ficha ${nm(tk)}`); break;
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
  const KW_OK = ['Flying', 'Reach', 'First Strike', 'Double Strike', 'Deathtouch', 'Lifelink', 'Trample', 'Vigilance', 'Haste', 'Defender', 'Menace', 'Indestructible', 'Hexproof', 'Shroud', 'Flash', 'Annihilator', 'Prowess', 'Ward', 'Protection', 'Devoid', 'Affinity', 'Flashback', 'Evoke', 'Kicker', 'Cycling', 'Equip', 'Entwine', 'Infect', 'Wither', 'Intimidate', 'Fear', 'Shadow', 'Unblockable', 'Ingest', 'etbCounter', 'Enchant', 'CARDNAME enters', 'This spell can\'t be countered', 'Changeling'];
  const COST_OK = ['PayLife', 'Sac', 'Discard', 'AddCounter', 'SubCounter', 'Exile', 'ExileFromGrave', 'tapXType', 'Return', 'Reveal'];
  const STATIC_OK = ['Continuous', 'ReduceCost', 'RaiseCost', 'CantBlockBy', 'CantAttack', 'CantBlock'];
  const CONT_OK = new Set(['Mode', 'Affected', 'AffectedDefined', 'AddPower', 'AddToughness', 'AddKeyword', 'SetPower', 'SetToughness', 'CharacteristicDefining', 'Description', 'EffectZone', 'AffectedZone', 'Condition', 'Metalcraft', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'RemoveAllAbilities', 'AddType', 'Secondary', 'Threshold']);
  MTG.coverage = function (def) {
    if (!def) return { status: 'manual', missing: ['Carta desconhecida'] };
    if (def._cov) return def._cov;
    const missing = []; let parts = 0;
    const chain = (ab, label, seen = new Set()) => {
      let cur = ab; let guard = 0;
      while (cur && guard++ < 20) {
        parts++;
        if (cur.api && !EFFECTS[cur.api] && cur.api !== 'Charm') missing.push(`${label}: efeito ${cur.api}`);
        if (cur.api === 'Charm') String(cur.p.Choices || '').split(',').forEach(k => { const l = def.SVar[k.trim()]; if (l && !seen.has(k)) { seen.add(k); chain(F.parseLine(l), label, seen); } });
        if (cur.api === 'Effect' || cur.api === 'Animate' && (cur.p.Abilities || cur.p.Triggers)) missing.push(`${label}: efeito especial`);
        const c = cur.p.Cost ? F.parseCost(cur.p.Cost) : null; if (c) { c.parts.forEach(x => { if (!COST_OK.includes(x.k)) missing.push(`${label}: custo ${x.k}`); }); c.unknown.forEach(x => missing.push(`${label}: custo ${x}`)); }
        if (cur.p.UnlessCost && !/^(\d+|[WUBRGC ]+|PayLife<\d+>|Discard<\d+\/Card>)$/.test(cur.p.UnlessCost.trim())) missing.push(`${label}: custo "a menos que" ${cur.p.UnlessCost}`);
        const sub = cur.p.SubAbility; cur = sub && def.SVar[sub] && !seen.has(sub) ? (seen.add(sub), F.parseLine(def.SVar[sub])) : null;
      }
    };
    def.A.forEach(a => chain(a, a.kind === 'SP' ? 'Mágica' : 'Habilidade'));
    def.Tr.forEach(t => { parts++; if (!MTG.SUPPORTED_TRIG.includes(t.p.Mode)) missing.push(`Gatilho ${t.p.Mode}: ${(t.p.TriggerDescription || '').slice(0, 80)}`); else { const ex = def.SVar[t.p.Execute]; if (ex) chain(F.parseLine(ex), 'Gatilho'); else missing.push('Gatilho sem efeito'); } });
    def.S.forEach(s => { parts++; if (!STATIC_OK.includes(s.p.Mode)) missing.push(`Estática ${s.p.Mode}: ${(s.p.Description || '').slice(0, 80)}`); else if (s.p.Mode === 'Continuous') { const bad = Object.keys(s.p).filter(k => !CONT_OK.has(k)); if (bad.length) missing.push(`Estática: ${bad.join(', ')} — ${(s.p.Description || '').slice(0, 60)}`); } });
    def.R.forEach(r => { parts++; const rep = def.SVar[r.p.ReplaceWith] ? F.parseLine(def.SVar[r.p.ReplaceWith]) : null; if (!(r.p.Event === 'Moved' && /Battlefield/.test(r.p.Destination || '') && rep && ((rep.api === 'Tap' && rep.p.ETB) || (rep.api === 'PutCounter' && rep.p.ETB)))) missing.push(`Substituição: ${(r.p.Description || r.p.Event || '').slice(0, 80)}`); });
    def.K.forEach(k => { parts++; const m = k.match(/^ETBReplacement:(\w+):(\w+)/); if (m) { const l = def.SVar[m[2]]; if (!l || F.parseLine(l).api !== 'ChooseType') missing.push(`Ao entrar: ${m[1]}`); return; } if (!KW_OK.some(x => k === x || k.startsWith(x + ':') || k.startsWith(x + ' ') || k.startsWith(x))) missing.push(`Palavra-chave: ${k}`); });
    if (def.faces && def.faces.length > 1) missing.push(`Carta de ${def.mode === 'DoubleFaced' || def.mode === 'Modal' ? 'duas faces' : def.mode === 'Split' ? 'mágica dividida' : def.mode === 'Adventure' ? 'aventura' : 'várias faces'}: só a primeira face é automática`);
    const status = !missing.length ? 'auto' : (missing.length < parts ? 'parcial' : 'manual');
    def._cov = { status, missing: [...new Set(missing)] };
    return def._cov;
  };
})(typeof window !== 'undefined' ? window : globalThis);
