// Regenerate the desk's three seed items and thirty open lanes.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COURSE_IDS = ['switchyard', 'viaduct', 'terminus'];
const COURSE_NAMES = ['Switchyard', 'Rain Viaduct', 'Last Terminus'];
// Bronze adds twelve ticks to the conservative drive. Silver is the
// midpoint to gold, rounded down. These are fixed published targets.
const TIERS = [
  { label: 'Bronze', points: 10, allocation: [4, 3, 3], targets: [264, 276, 298], advice: 'A warm-up. Sprint across gaps and let go of jump before yellow beams.' },
  { label: 'Silver', points: 20, allocation: [3, 4, 3], targets: [216, 240, 269], advice: 'Carry sprint through most of the route. Shorten your airtime by releasing jump.' },
  { label: 'Gold', points: 30, allocation: [3, 3, 4], targets: [180, 216, 252], advice: 'Match the fastest pace found by the route search. Plan each jump and landing.' },
];

export function makeItems() {
  const items = [];
  function add(courseIndex, tier, lane, seed = false) {
    const item_id = `g${String(items.length + 1).padStart(3, '0')}`;
    const course = COURSE_IDS[courseIndex];
    const target_ticks = tier.targets[courseIndex];
    const max_input_ticks = target_ticks + 24;
    const slot_path = `runs/${item_id}.json`;
    const title = seed ? `${COURSE_NAMES[courseIndex]} opening run` : `${COURSE_NAMES[courseIndex]} ${tier.label} lane ${lane}`;
    items.push({
      item_id,
      title,
      brief: `${tier.advice}\n\nRecord your own input tape for ${COURSE_NAMES[courseIndex]} and finish in ${target_ticks} ticks or fewer. Use docs/FORMAT.md to write one file at ${slot_path}. Check it with node tools/desk-check/local.mjs ${slot_path}, then open a pull request titled ${item_id}.`,
      acceptance: `One valid ${slot_path} for ${course} with decoded inputs distinct from every merged run, first finish at or before tick ${target_ticks}, and within ${max_input_ticks} input ticks, 360 tape pairs and 4096 bytes. The local check must print ACCEPTED.`,
      points: tier.points,
      slot_path,
      check_kind: 'auto',
      depends_on: [],
      spec: { course, target_ticks, max_input_ticks },
    });
  }
  for (let i = 0; i < COURSE_IDS.length; i++) add(i, TIERS[1], 0, true);
  for (const tier of TIERS) {
    for (let i = 0; i < COURSE_IDS.length; i++) {
      for (let lane = 1; lane <= tier.allocation[i]; lane++) add(i, tier, lane);
    }
  }
  return items;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const item of makeItems()) {
    writeFileSync(new URL(`../../desk/items/${item.item_id}.json`, import.meta.url), `${JSON.stringify(item, null, 2)}\n`);
  }
}
