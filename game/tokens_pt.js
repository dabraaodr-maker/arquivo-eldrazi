/* Fichas: nomes em português e quais fichas cada carta cria. */
(function (root) {
  const MTG = root.MTG || (root.MTG = {});
  // nomes completos (as fichas dos decks do site e as mais comuns)
  const FULL = {
    'Eldrazi Spawn': 'Prole Eldrazi', 'Eldrazi Scion': 'Rebento Eldrazi', 'Eldrazi': 'Eldrazi', 'Eldrazi Horror': 'Horror Eldrazi', 'Eldrazi Drone': 'Zangão Eldrazi',
    'Faerie Rogue': 'Fada Ladino', 'Powerstone': 'Pedra de Energia', 'Clue': 'Pista', 'Treasure': 'Tesouro', 'Blood': 'Sangue', 'Food': 'Comida', 'Map': 'Mapa', 'Gold': 'Ouro',
    'Shard': 'Fragmento', 'Incubator': 'Incubadora', 'Junk': 'Sucata', 'Lander': 'Módulo de Pouso', 'Mutagen': 'Mutagênico',
    'Insect': 'Inseto', 'Zombie': 'Zumbi', 'Construct': 'Constructo', 'Spirit': 'Espírito', 'Phyrexian Germ': 'Germe Phyrexiano', 'Germ': 'Germe',
    'Orc Army': 'Exército Orc', 'Zombie Army': 'Exército Zumbi', 'Phyrexian Wurm': 'Vorme Phyrexiano', 'Wurm': 'Vorme', 'Thopter': 'Tóptero', 'Servo': 'Servo',
    'Saproling': 'Saprolingue', 'Goblin': 'Goblin', 'Soldier': 'Soldado', 'Human Soldier': 'Soldado Humano', 'Kor Soldier': 'Soldado Kor', 'Elf Warrior': 'Guerreiro Elfo',
    'Elf Druid': 'Druida Elfo', 'Human': 'Humano', 'Knight': 'Cavaleiro', 'Angel': 'Anjo', 'Demon': 'Demônio', 'Dragon': 'Dragão', 'Vampire': 'Vampiro',
    'Wolf': 'Lobo', 'Bird': 'Ave', 'Cat': 'Gato', 'Beast': 'Fera', 'Elemental': 'Elemental', 'Golem': 'Golem', 'Myr': 'Myr', 'Illusion': 'Ilusão', 'Snake': 'Serpente',
    'Squirrel': 'Esquilo', 'Rat': 'Rato', 'Bat': 'Morcego', 'Plant': 'Planta', 'Ox': 'Boi', 'Drake': 'Draco', 'Giant': 'Gigante', 'Ooze': 'Limo', 'Horror': 'Horror',
    'Warrior': 'Guerreiro', 'Wizard': 'Mago', 'Cleric': 'Clérigo', 'Shapeshifter': 'Metamorfo', 'Devil': 'Diabrete', 'Pest': 'Peste', 'Fish': 'Peixe', 'Octopus': 'Polvo',
    'Phyrexian': 'Phyrexiano', 'Phyrexian Horror': 'Horror Phyrexiano', 'Phyrexian Golem': 'Golem Phyrexiano', 'Kobolds of Kher Keep': 'Kobolds de Kher Keep',
    'Spider': 'Aranha', 'Bear': 'Urso', 'Boar': 'Javali', 'Dinosaur': 'Dinossauro', 'Hippo': 'Hipopótamo', 'Elephant': 'Elefante', 'Treefolk': 'Árvore', 'Ape': 'Macaco',
    'Monkey': 'Macaco', 'Frog': 'Sapo', 'Rabbit': 'Coelho', 'Fox': 'Raposa', 'Dog': 'Cachorro', 'Horse': 'Cavalo', 'Goat': 'Cabra', 'Sheep': 'Ovelha', 'Crab': 'Caranguejo',
    'Shark': 'Tubarão', 'Whale': 'Baleia', 'Kraken': 'Kraken', 'Serpent': 'Serpente Marinha', 'Merfolk': 'Tritão', 'Sliver': 'Fractius', 'Mercenary': 'Mercenário',
    'Pirate': 'Pirata', 'Ninja': 'Ninja', 'Samurai': 'Samurai', 'Monk': 'Monge', 'Rogue': 'Ladino', 'Citizen': 'Cidadão', 'Scarecrow': 'Espantalho', 'Skeleton': 'Esqueleto',
    'Wall': 'Muralha', 'Hydra': 'Hidra', 'Sphinx': 'Esfinge', 'Griffin': 'Grifo', 'Pegasus': 'Pégaso', 'Unicorn': 'Unicórnio', 'Centaur': 'Centauro', 'Minotaur': 'Minotauro',
    'Satyr': 'Sátiro', 'Nymph': 'Ninfa', 'Dryad': 'Dríade', 'Troll': 'Troll', 'Ogre': 'Ogro', 'Gnome': 'Gnomo', 'Dwarf': 'Anão', 'Halfling': 'Halfling', 'Imp': 'Diabrete',
    'Gargoyle': 'Gárgula', 'Harpy': 'Harpia', 'Hellion': 'Hélion', 'Homunculus': 'Homúnculo', 'Kavu': 'Kavu', 'Lizard': 'Lagarto', 'Salamander': 'Salamandra', 'Scorpion': 'Escorpião',
    'Snail': 'Caracol', 'Slug': 'Lesma', 'Squid': 'Lula', 'Starfish': 'Estrela-do-mar', 'Turtle': 'Tartaruga', 'Wasp': 'Vespa', 'Hornet': 'Vespão', 'Worm': 'Verme', 'Mouse': 'Camundongo',
    'Raccoon': 'Guaxinim', 'Otter': 'Lontra', 'Badger': 'Texugo', 'Elk': 'Alce', 'Antelope': 'Antílope', 'Caribou': 'Caribu', 'Rhino': 'Rinoceronte', 'Tiger': 'Tigre', 'Gorilla': 'Gorila',
    'Robot': 'Robô', 'Vehicle': 'Veículo', 'Spacecraft': 'Nave', 'Tentacle': 'Tentáculo', 'Egg': 'Ovo', 'Fungus': 'Fungo', 'Mite': 'Ácaro', 'Inkling': 'Tintoso', 'Fractal': 'Fractal',
    'Avatar': 'Avatar', 'God': 'Deus', 'Reflection': 'Reflexo', 'Nightmare': 'Pesadelo', 'Wraith': 'Espectro', 'Assassin': 'Assassino', 'Berserker': 'Berserker', 'Druid': 'Druida',
    'Shaman': 'Xamã', 'Pilot': 'Piloto', 'Scout': 'Batedor', 'Survivor': 'Sobrevivente', 'Detective': 'Detetive', 'Noble': 'Nobre', 'Advisor': 'Conselheiro', 'Ally': 'Aliado',
    'Mutant': 'Mutante', 'Alien': 'Alienígena', 'Toy': 'Brinquedo', 'Sculpture': 'Escultura', 'Rock': 'Rocha', 'Boulder': 'Rochedo', 'Land': 'Terreno', 'Sword': 'Espada',
    'Hero': 'Herói', 'Villain': 'Vilão', 'Monster': 'Monstro', 'Minion': 'Lacaio', 'Thrull': 'Thrull', 'Kithkin': 'Kithkin', 'Kor': 'Kor', 'Orc': 'Orc', 'Elf': 'Elfo', 'Elves': 'Elfos'
  };
  // a palavra da frente que vira adjetivo depois do nome em português ("Eldrazi Spawn" → "Cria Eldrazi")
  const ADJ = { Eldrazi: 'Eldrazi', Phyrexian: 'Phyrexiano', Orc: 'Orc', Zombie: 'Zumbi', Elf: 'Elfo', Human: 'Humano', Goblin: 'Goblin', Kor: 'Kor', Kithkin: 'Kithkin', Merfolk: 'Tritão', Vampire: 'Vampiro', Dwarf: 'Anão', Giant: 'Gigante', Faerie: 'Fada', Angel: 'Anjo', Demon: 'Demônio', Dragon: 'Dragão', Spirit: 'Espírito', Elemental: 'Elemental', Cat: 'Gato', Bird: 'Ave' };
  function ptName(en) {
    const n = String(en || '').replace(/\s+Token$/, '').trim();
    if (FULL[n]) return FULL[n];
    const w = n.split(' ');
    if (w.length > 1 && ADJ[w[0]]) { const rest = w.slice(1).join(' '); const head = FULL[rest] || rest; return head + ' ' + ADJ[w[0]]; }
    if (w.length > 1 && w.every(x => FULL[x])) return w.map(x => FULL[x]).reverse().join(' ');
    return n;
  }
  MTG.tokenPtName = ptName;
  // quais fichas uma carta cria (para mostrar as fotos e a lista de "Criar ficha")
  MTG.tokensOf = function (def) {
    if (!def) return [];
    const keys = new Set();
    const txt = JSON.stringify([def.A, def.Tr, def.S, def.R, def.SVar, def.K, (def.faces || []).map(f => [f.A, f.T, f.S, f.R, f.SVar, f.K])]);
    let m; const re = /TokenScript(?:\$\s*|"\s*:\s*")([^|"\\]+)/g;
    while ((m = re.exec(txt))) m[1].split(',').map(s => s.trim()).filter(Boolean).forEach(k => keys.add(k));
    if (/Investigate/.test(txt)) keys.add('c_a_clue_draw');
    if (/Living Weapon/i.test(txt)) keys.add('b_0_0_phyrexian_germ');
    if (/For Mirrodin/i.test(txt)) keys.add('r_2_2_rebel');
    const am = txt.match(/DB\$ Amass[^"]*?Type\$ (\w+)/) || (/Amass/.test(txt) && [0, 'Orc']); if (am) keys.add('b_0_0_' + am[1].toLowerCase() + '_army');
    if (/Incubate/.test(txt)) keys.add('c_a_incubator');
    return [...keys].filter(k => MTG.TOKENS && MTG.TOKENS[k]);
  };
})(typeof window !== 'undefined' ? window : globalThis);
