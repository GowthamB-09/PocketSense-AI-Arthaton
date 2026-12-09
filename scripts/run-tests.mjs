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

// Execute the TypeScript test file with Node's built-in node:test runner
const testFile = path.join(projectRoot, "tests", "payGuardAgent.test.ts");
require(testFile);
