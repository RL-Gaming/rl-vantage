// A readable label from a ship or station macro name, without needing the game's files.
// "ship_tel_l_miner_solid_01_b_macro" → "Teladi L solid miner".

const RACES: Record<string, string> = {
  arg: 'Argon', tel: 'Teladi', par: 'Paranid', spl: 'Split', ter: 'Terran', atf: 'Terran',
  yak: 'Yaki', bor: 'Boron', pir: 'Pirate', xen: 'Xenon', kha: "Kha'ak", gen: '', sca: 'Scale Plate',
  bri: 'Riptide', ant: 'Antigone', hol: 'Holy Order', min: 'Ministry', ftr: 'Free Families'
};

const ROLES: Record<string, string> = {
  fighter: 'fighter', heavyfighter: 'heavy fighter', scout: 'scout', interceptor: 'interceptor',
  corvette: 'corvette', frigate: 'frigate', destroyer: 'destroyer', carrier: 'carrier',
  battleship: 'battleship', resupplier: 'auxiliary', builder: 'builder', bomber: 'bomber',
  trans: 'transport', miner: 'miner', gunboat: 'gunboat', lasertower: 'laser tower',
  miningdrone: 'mining drone', cargodrone: 'cargo drone', personalvehicle: 'personal vehicle'
};

const CARGO: Record<string, string> = {
  container: 'container', solid: 'solid', liquid: 'liquid', condensate: 'condensate'
};

export function shipLabel(macro: string): string {
  const parts = macro.toLowerCase().replace(/_macro$/, '').split('_');
  if (parts[0] !== 'ship') return macro;
  const race = RACES[parts[1]] ?? '';
  const size = (parts[2] ?? '').toUpperCase();
  const role = ROLES[parts[3]] ?? parts[3] ?? '';
  const cargo = CARGO[parts[4]] ?? '';
  // Miners read "solid miner"; transports read "container transport".
  const body = role === 'miner' && cargo ? `${cargo} miner` : role === 'transport' && cargo ? `${cargo} transport` : role;
  return [race, size, body].filter(Boolean).join(' ');
}

export function stationKind(macro: string): string {
  const m = macro.toLowerCase();
  if (m.includes('headquarters')) return 'Headquarters';
  if (m.includes('factory')) return 'Factory';
  if (m.includes('tradestation') || m.includes('trading')) return 'Trading station';
  if (m.includes('shipyard')) return 'Shipyard';
  if (m.includes('wharf')) return 'Wharf';
  if (m.includes('equipmentdock')) return 'Equipment dock';
  if (m.includes('defence') || m.includes('defense')) return 'Defence platform';
  return 'Station';
}

const ORDERS: Record<string, string> = {
  MiningRoutine: 'Mining', MiningPlayer: 'Mining', TradeRoutine: 'Trading', TradePerform: 'Trading',
  Middleman: 'Trading', SupplyFactory: 'Supplying', DepositInventory: 'Delivering', Wait: 'Waiting',
  WaitForSignal: 'Waiting', DockAndWait: 'Docked', DockAt: 'Docking', MoveWait: 'Flying', MoveGeneric: 'Flying',
  MoveToObject: 'Flying', Patrol: 'Patrolling', Police: 'Policing', Escort: 'Escorting', Protect: 'Protecting',
  ProtectPosition: 'Guarding', ProtectStation: 'Guarding', Lasertower: 'Guarding', Attack: 'Attacking',
  AttackInRange: 'Attacking', Flee: 'Fleeing', Explore: 'Exploring', ExploreUpdate: 'Exploring',
  Repair: 'Repairing', Recon: 'Scouting', CollectLockbox: 'Collecting', Salvage: 'Salvaging',
  DeployObjects: 'Deploying', Board: 'Boarding', AssignCommander: 'Assigned', Plunder: 'Raiding'
};

/** "MiningRoutine" → "Mining"; unknown orders are split into words: "FooBarBaz" → "Foo bar baz". */
export function orderLabel(order: string): string {
  if (!order) return '';
  if (ORDERS[order]) return ORDERS[order];
  const words = order.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Short ship size class from the component class: "ship_l" → "L". */
export function sizeClass(componentClass: string): string {
  return componentClass.replace(/^ship_/, '').toUpperCase();
}
