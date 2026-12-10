import fs from "node:fs";
import path from "node:path";
import Module, { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const projectRoot = process.cwd();
const originalResolveFilename = Module._resolveFilename;

// Resolve "@/*" path aliases to "./src/*" and transpile TypeScript modules on the fly
Module._resolveFilename = function (request, parent, isMain, options) {
  let mappedRequest = request;
  if (request.startsWith("@/")) {
    mappedRequest = path.join(projectRoot, "src", request.slice(2));
  }
  const candidates = [
    mappedRequest,
    `${mappedRequest}.ts`,
    `${mappedRequest}.tsx`,
    path.join(mappedRequest, "index.ts"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return originalResolveFilename.call(this, mappedRequest, parent, isMain, options);
};

require.extensions[".ts"] = function (module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
  });
  return module._compile(outputText, filename);
};

const { PAY_GUARD_EVAL_CASES } = require(path.join(projectRoot, "evals", "payGuardEval.ts"));
const { classifyIntent } = require(path.join(
  projectRoot,
  "src",
  "lib",
  "ai",
  "classifyIntent.ts"
));
const { runOfflinePayGuardAgent } = require(path.join(
  projectRoot,
  "src",
  "lib",
  "ai",
  "payGuardTools.ts"
));

function formatSwapPart(swapCost, savings) {
  if (swapCost === null || swapCost === undefined) return "swap=none";
  return `swap=₹${swapCost.toLocaleString("en-IN")} (save ₹${(savings ?? 0).toLocaleString("en-IN")})`;
}

console.log("\n================================================================================");
console.log(`PocketSense Pay Guard Eval Runner (${PAY_GUARD_EVAL_CASES.length} Questions • Sample Data Grounded)`);
console.log("================================================================================\n");

let passed = 0;
let failed = 0;

for (const item of PAY_GUARD_EVAL_CASES) {
  const classified = classifyIntent(item.question);
  const actual = runOfflinePayGuardAgent(item.question);
  const actualTools = actual.toolCalls.map((t) => t.toolName);
  const actualAlt = actual.purchaseCheck?.recommendedIndianAlternative ?? null;
  const actualSwapCost = actualAlt ? actualAlt.estimatedCost : null;
  const actualSavings = actualAlt ? actualAlt.potentialSavings : null;

  const failures = [];

  if (actual.intent !== item.expectedIntent) {
    failures.push(`intent mismatch (expected "${item.expectedIntent}", got "${actual.intent}")`);
  }
  if (item.expectedCategory && classified.category !== item.expectedCategory) {
    failures.push(`category mismatch (expected "${item.expectedCategory}", got "${classified.category}")`);
  }
  if (item.expectedCounterparty && classified.counterparty !== item.expectedCounterparty) {
    failures.push(
      `counterparty mismatch (expected "${item.expectedCounterparty}", got "${classified.counterparty}")`
    );
  }
  if (actual.extractedPrice !== item.expectedPrice) {
    failures.push(`price mismatch (expected ${item.expectedPrice}, got ${actual.extractedPrice})`);
  }
  if (actual.verdict !== item.expectedVerdict) {
    failures.push(`verdict mismatch (expected "${item.expectedVerdict}", got "${actual.verdict}")`);
  }
  if (actual.skipSwapFlow !== item.expectedSkipSwapFlow) {
    failures.push(
      `skipSwapFlow mismatch (expected ${item.expectedSkipSwapFlow}, got ${actual.skipSwapFlow})`
    );
  }
  for (const reqTool of item.requiredTools) {
    if (!actualTools.includes(reqTool)) {
      failures.push(`missing required tool "${reqTool}" (called: [${actualTools.join(", ")}])`);
    }
  }
  if (actualSwapCost !== item.expectedSwapCost) {
    failures.push(`swapCost mismatch (expected ${item.expectedSwapCost}, got ${actualSwapCost})`);
  }
  if (actualSavings !== item.expectedSavings) {
    failures.push(`savings mismatch (expected ${item.expectedSavings}, got ${actualSavings})`);
  }
  if (actualSwapCost !== null && actualSwapCost >= item.expectedPrice) {
    failures.push(`guardrail violated: swapCost (${actualSwapCost}) >= price (${item.expectedPrice})`);
  }
  for (const num of item.expectedKeyNumbers) {
    if (!actual.verification.toolGroundedNumbers.includes(num)) {
      failures.push(`expected data number ${num} missing from tool outputs`);
    }
  }
  for (const pattern of item.expectedTextPatterns) {
    if (!pattern.test(actual.reply)) {
      failures.push(`reply missing expected pattern ${pattern}`);
    }
  }
  if (!actual.verification.isVerified) {
    failures.push(
      `number verification failed: ${actual.verification.mismatches.map((m) => m.rawText).join(", ")}`
    );
  }

  const isPass = failures.length === 0;
  if (isPass) passed += 1;
  else failed += 1;

  const firstReplyLine = (actual.reply.split("\n")[0] || "").replace(/\*\*/g, "").trim();
  const actualSummary = `intent=${actual.intent} | price=₹${actual.extractedPrice.toLocaleString(
    "en-IN"
  )} | verdict=${actual.verdict} | ${formatSwapPart(
    actualSwapCost,
    actualSavings
  )} | tools=[${actualTools.join(", ")}] | verified=${actual.verification.isVerified} (${
    actual.verification.checkedCount
  }) | "${firstReplyLine}"`;

  const expectedSummary = `intent=${item.expectedIntent} | price=₹${item.expectedPrice.toLocaleString(
    "en-IN"
  )} | verdict=${item.expectedVerdict} | ${formatSwapPart(
    item.expectedSwapCost,
    item.expectedSavings
  )} | ${item.expectedAnswer}`;

  console.log(`[${String(item.id).padStart(2, "0")}/${PAY_GUARD_EVAL_CASES.length}] ${isPass ? "PASS" : "FAIL"} — (${item.group})`);
  console.log(`  Question: "${item.question}"`);
  console.log(`  Expected: ${expectedSummary}`);
  console.log(`  Actual:   ${actualSummary}`);
  if (!isPass) {
    console.log(`  Reasons:  ${failures.join("; ")}`);
  }
  console.log("");
}

console.log("================================================================================");
console.log(
  `Eval Summary: ${passed}/${PAY_GUARD_EVAL_CASES.length} PASSED, ${failed} FAILED (${Math.round(
    (passed / PAY_GUARD_EVAL_CASES.length) * 100
  )}%)`
);
console.log("================================================================================\n");

if (failed > 0) {
  process.exit(1);
}
