// Every number that shapes how the game feels. Change these to rebalance.
export const RULES = {
  maxPlayers: 4,
  maxHealth: 100,
  bodyDamage: 10,
  headDamage: 20,
  startAmmo: 15,
  maxAmmo: 30,
  crateAmmo: 10,
  fireCooldownMs: 400,

  countdownMs: 10_000, // time to scatter
  practiceCountdownMs: 3_000,

  // Ammo crates are private to each player and float around them.
  maxCrates: 2,
  crateEveryMs: [7_000, 11_000],
  crateEveryMsWhenEmpty: 2_500,
  crateLifeMs: 25_000,

  // A phone that drops off the network has this long to come back.
  reconnectGraceMs: 20_000,

  // Clothing match, 0-1.
  minMatch: 0.25, // below this the person is treated as a bystander
  alikeMatch: 0.82, // above this two players are flagged as dressed alike
};
