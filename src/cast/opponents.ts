// Only for displays that already name the opponent. Portrait keys in the
// campaign can be shared by unrelated roles, and the duel only supplies a name.
interface OpponentArt {
  guardian?: string;
  portrait: string | number; // Standalone image or an existing shared face slot.
}

export const namedOpponents: ReadonlyMap<string, OpponentArt> = new Map<string, OpponentArt>([
  ['Orcish Cannoneer', { guardian: 'guard-gunner', portrait: 'face-gunner' }],
  ['Crag Titan', { guardian: 'guard-titan', portrait: 'face-titan' }],
  ['Clockwork Automaton', { guardian: 'guard-sentinel', portrait: 'face-sentinel' }],
  ['Merfolk Raider', { guardian: 'guard-raider', portrait: 'face-raider' }],
  ['Goblin Raider', { portrait: 'face-goblin' }],
  ['Sedge Beast', { portrait: 'face-beast' }],
  ['Vampire Lord', { portrait: 'face-vampire' }],
  ['Plague Keeper', { portrait: 'face-plague' }],
  ['Dragon Whelp', { guardian: 'guard-whelp', portrait: 4 }],
  ['Flame Shaman', { guardian: 'guard-shaman', portrait: 0 }],
  ['Witch', { guardian: 'guard-witch', portrait: 2 }],
  ['Lich Acolyte', { guardian: 'guard-lich', portrait: 12 }],
  ['Necromancer', { guardian: 'guard-lich', portrait: 12 }],
  ['Samite Healer', { guardian: 'guard-healer', portrait: 5 }],
  ['Druid', { guardian: 'guard-druid', portrait: 10 }],
  ['Force of Nature Shaman', { guardian: 'guard-druid', portrait: 10 }],
  ['Undead Knight', { portrait: 1 }],
  ['Elvish Archers', { portrait: 13 }],
  ['Serra Paladin', { portrait: 6 }],
  ['Crusader', { portrait: 6 }],
  ['Conjurer', { portrait: 7 }],
]);
