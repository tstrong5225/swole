// Converts docs/free-exercise-db.exercises.json -> public/seed/{exercises,equipment,muscles}.json
// Usage: node scripts/build-seed.mjs   (deterministic; output is committed)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = JSON.parse(readFileSync(join(root, "docs/free-exercise-db.exercises.json"), "utf8"));

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const titleCase = (s) =>
  s.replace(/[A-Za-z0-9]+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());

const EQUIPMENT_NAMES = {
  "body only": "Body Only",
  kettlebells: "Kettlebell",
  bands: "Bands",
  "e-z curl bar": "E-Z Curl Bar",
};
const equipmentName = (raw) => {
  const key = raw ?? "body only"; // null equipment -> body only
  return EQUIPMENT_NAMES[key] ?? titleCase(key);
};

function inferType(e) {
  if (/assisted/i.test(e.name)) return "assisted_bodyweight";
  if (e.category === "cardio" || e.category === "stretching") return "duration";
  if ((e.equipment ?? "body only") === "body only") return "bodyweight_reps";
  return "weight_reps";
}

const equipment = new Map();
const muscles = new Map();
const eqId = (raw) => {
  const name = equipmentName(raw);
  const id = `seed-eq:${slug(name)}`;
  equipment.set(id, name);
  return id;
};
const muId = (raw) => {
  const id = `seed-mu:${slug(raw)}`;
  muscles.set(id, titleCase(raw));
  return id;
};

const exercises = src.map((e) => {
  const primaryMuscleIds = [...new Set(e.primaryMuscles.map(muId))];
  // A muscle is either primary or secondary, never both.
  const secondaryMuscleIds = [...new Set(e.secondaryMuscles.map(muId))].filter((m) => !primaryMuscleIds.includes(m));
  return {
  id: `seed:${e.id}`,
  name: e.name.trim(),
  type: inferType(e),
  category: e.category,
  level: e.level ?? null,
  force: e.force ?? null,
  mechanic: e.mechanic ?? null,
  equipmentId: eqId(e.equipment),
  primaryMuscleIds,
  secondaryMuscleIds,
  instructions: e.instructions,
  };
});

const list = (m) =>
  [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

mkdirSync(join(root, "public/seed"), { recursive: true });
const out = (f, d) => writeFileSync(join(root, "public/seed", f), JSON.stringify(d) + "\n");
out("exercises.json", exercises);
out("equipment.json", list(equipment));
out("muscles.json", list(muscles));
console.log(`exercises ${exercises.length}, equipment ${equipment.size}, muscles ${muscles.size}`);
