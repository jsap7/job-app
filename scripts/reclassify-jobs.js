import { Database } from "bun:sqlite";
import { join } from "path";

const DB_PATH = join(import.meta.dir, "..", "data", "meerko.db");
const db = new Database(DB_PATH);

// ── keyword lists ─────────────────────────────────────────────────────────────
// TECH_INCLUDE is checked FIRST — any match here wins and bypasses exclusions.
// This protects "technical program manager" from "program manager" in exclusions.

const TECH_INCLUDE = [
  // core software engineering
  'software engineer', 'software developer', 'software development',
  'frontend', 'front-end', 'back-end', 'backend',
  'fullstack', 'full stack', 'full-stack',
  'devops', 'dev ops', 'site reliability', 'sre',
  'platform engineer', 'infrastructure engineer',
  'data engineer', 'ml engineer', 'ai engineer',
  'machine learning', 'deep learning',
  'data scientist', 'research scientist',
  'research engineer', 'applied scientist',
  'ios engineer', 'android engineer', 'mobile engineer',
  'cloud engineer', 'security engineer', 'security researcher',
  'solutions engineer', 'solutions architect',
  'staff engineer', 'principal engineer', 'engineering manager',
  'vp of engineering', 'cto', 'head of engineering', 'director of engineering',
  // product / design
  'product manager', 'product designer', 'ux designer', 'ui designer', 'ux researcher',
  // data / analytics
  'data analyst', 'business intelligence', 'analytics engineer',
  'quantitative analyst', 'quant researcher', 'quant developer',
  // program / project management (technical)
  'technical program manager', 'technical project manager', 'tpm',
  // writing / devrel
  'technical writer', 'developer relations', 'developer advocate', 'devrel',
  // web / qa
  'web developer', 'web engineer',
  'qa engineer', 'quality engineer', 'test engineer',
  // firmware / hardware-adjacent software
  'firmware engineer', 'embedded engineer', 'robotics engineer',
  'computer vision', 'nlp engineer', 'reinforcement learning',
  // networking / databases
  'network engineer', 'network architect',
  'database engineer', 'database administrator', 'dba', 'data architect',
  // specialized
  'cryptographer', 'blockchain', 'smart contract',
  'rust developer', 'go developer', 'python developer', 'python engineer',
  'systems engineer', 'systems programmer',
  'compiler engineer', 'kernel engineer', 'graphics engineer', 'game engineer',
  'simulation engineer', 'distributed systems', 'staff scientist',
  // forward-deployed / growth engineering (Palantir, etc.)
  'forward deployed',
  // mlops / dataops
  'mlops', 'ml ops', 'dataops', 'data ops',
];

// NON_TECH_EXCLUDE is only checked when TECH_INCLUDE did NOT match.
const NON_TECH_EXCLUDE = [
  // office / admin
  'executive assistant', 'administrative assistant', 'office manager', 'office coordinator',
  // affairs / comms / PR
  'government affairs', 'public affairs', 'regulatory affairs', 'corporate affairs',
  'state affairs', 'legislative affairs', 'government relations', 'public relations',
  'corporate communications', 'communications manager', 'communications director',
  // finance & accounting
  'accounting', 'accountant', 'controller', 'treasurer', 'treasury', 'fixed asset',
  'accounts payable', 'accounts receivable', 'payroll', 'bookkeeper',
  'financial analyst', 'finance analyst',
  // clinical / medical / pharma (non-engineering)
  'clinical', 'hematology', 'oncology', 'pharmacist', 'pharmacy tech',
  'clinical trial', 'clinical research', 'medical writer', 'regulatory submission',
  'nurse', 'nursing', 'physician', 'doctor', 'surgeon', 'therapist',
  'social worker', 'case manager', 'patient', 'healthcare coordinator',
  // marketing / advertising
  'creative advertising', 'media buyer', 'media planner', 'ad operations',
  // HR / recruiting
  'talent acquisition', 'recruiter', 'recruiting coordinator', 'hr business partner',
  'human resources', 'hr generalist', 'benefits administrator', 'compensation analyst',
  // legal / compliance
  'legal counsel', 'attorney', 'paralegal', 'compliance officer', 'general counsel',
  // supply chain / logistics
  'supply chain analyst', 'supply chain manager', 'procurement', 'purchasing',
  'logistics coordinator', 'warehouse', 'forklift', 'inventory control',
  // retail / food service
  'cashier', 'store associate', 'retail associate', 'sales associate', 'crew member',
  'barista', 'server', 'cook', 'chef', 'food service', 'line cook',
  // transportation
  'delivery driver', 'truck driver', 'dispatcher', 'fleet',
  // facilities
  'facilities', 'custodian', 'janitor', 'maintenance technician',
  // insurance / wealth
  'insurance agent', 'underwriter', 'claims adjuster', 'actuary',
  'financial advisor', 'financial planner', 'wealth management', 'investment advisor',
  // real estate
  'real estate', 'property manager', 'leasing agent',
  // customer support / sales
  'customer service representative', 'call center', 'support specialist',
  'sales representative', 'account executive', 'sales manager', 'sales engineer',
  'field service technician', 'field technician', 'service technician',
  // physical engineering disciplines (not software)
  'mechanical engineer', 'mechanical design',
  'electrical engineer',
  'manufacturing engineer', 'manufacturing manager',
  'structural engineer', 'civil engineer', 'chemical engineer',
  'materials engineer', 'process engineer',
  'pcb design', 'pcb engineer',
  'field engineer',
  // non-technical program/project managers
  'program manager', 'project manager',
  // non-tech analysts
  'business analyst', 'operations analyst',
];

// ── classifier ────────────────────────────────────────────────────────────────
// TECH_INCLUDE wins over exclusions (protects "technical program manager", etc.)

function classify(title) {
  const t = title.toLowerCase();
  if (TECH_INCLUDE.some((kw) => t.includes(kw))) return 1;
  if (NON_TECH_EXCLUDE.some((kw) => t.includes(kw))) return 0;
  return null;
}

// ── main ──────────────────────────────────────────────────────────────────────

const BATCH = 5000;

const counts = {
  nullTo1:   0,  // newly discovered relevant
  nullTo0:   0,  // newly discovered irrelevant
  oneTo0:    0,  // old false positive removed
  zeroTo1:   0,  // old false negative recovered
  oneToNull: 0,  // old broad-match cleared (no longer confidently relevant)
  unchanged: 0,
};

const totalRows = db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n;
console.log(`Processing ${totalRows.toLocaleString()} jobs in batches of ${BATCH}…\n`);

const update = db.prepare("UPDATE jobs SET relevant = ? WHERE id = ?");

let offset = 0;
while (offset < totalRows) {
  const rows = db
    .prepare("SELECT id, title, relevant FROM jobs LIMIT ? OFFSET ?")
    .all(BATCH, offset);

  db.transaction(() => {
    for (const row of rows) {
      const next = classify(row.title ?? "");
      const prev = row.relevant; // 1, 0, or null

      if (next === null) {
        if (prev === 1) {
          // Old broad-classifier false positive — clear it to null
          update.run(null, row.id);
          counts.oneToNull++;
        }
        // prev 0 or null: leave unchanged
        continue;
      }

      if (next === prev) {
        counts.unchanged++;
        continue;
      }

      if (prev === null && next === 1) counts.nullTo1++;
      else if (prev === null && next === 0) counts.nullTo0++;
      else if (prev === 1  && next === 0) counts.oneTo0++;
      else if (prev === 0  && next === 1) counts.zeroTo1++;

      update.run(next, row.id);
    }
  })();

  offset += rows.length;
  process.stdout.write(
    `\r  ${Math.min(offset, totalRows).toLocaleString()} / ${totalRows.toLocaleString()} ` +
    `(${Math.round((Math.min(offset, totalRows) / totalRows) * 100)}%)`
  );
}

console.log("\n");

// ── update company job_count ──────────────────────────────────────────────────

console.log("Updating company job_count…");
db.prepare(`
  UPDATE companies
  SET job_count = (
    SELECT COUNT(*) FROM jobs
    WHERE jobs.company_id = companies.id
      AND jobs.relevant = 1
  )
`).run();

// ── final summary ─────────────────────────────────────────────────────────────

const final = db.prepare(`
  SELECT
    SUM(CASE WHEN relevant = 1    THEN 1 ELSE 0 END) AS r1,
    SUM(CASE WHEN relevant = 0    THEN 1 ELSE 0 END) AS r0,
    SUM(CASE WHEN relevant IS NULL THEN 1 ELSE 0 END) AS rNull
  FROM jobs
`).get();

console.log("── Changes ──────────────────────────────────────────────────────");
console.log(`  null → 1  (newly relevant):               ${counts.nullTo1.toLocaleString()}`);
console.log(`  null → 0  (newly irrelevant):              ${counts.nullTo0.toLocaleString()}`);
console.log(`  1    → 0  (false positives removed):       ${counts.oneTo0.toLocaleString()}`);
console.log(`  0    → 1  (false negatives recovered):     ${counts.zeroTo1.toLocaleString()}`);
console.log(`  1    → null (old broad-match cleared):     ${counts.oneToNull.toLocaleString()}`);
console.log("");
console.log("── Final state ──────────────────────────────────────────────────");
console.log(`  relevant = 1:    ${final.r1.toLocaleString()}`);
console.log(`  relevant = 0:    ${final.r0.toLocaleString()}`);
console.log(`  relevant = null: ${final.rNull.toLocaleString()}`);
console.log("");
