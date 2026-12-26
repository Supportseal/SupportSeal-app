/**
 * Repository rules that used to live only as prose in AGENTS.md. Each test
 * names the rule it enforces; a failure message says how to fix it.
 */
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");

function walk(dir: string, keep: (file: string) => boolean, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", ".next", "generated", ".dev-data"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, keep, out);
    else if (keep(full)) out.push(full);
  }
  return out;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

describe("brand name comes from config (AGENTS.md: never hard-code it)", () => {
  // Identifiers that are part of a public contract, not the display name:
  // the widget's global JS API, the developer-context API, the loop-guard
  // mail header, and the GitHub repository slug.
  const ALLOWED = [/SupportSealWidget/g, /window\.SupportSeal\b/g, /X-SupportSeal/g, /Supportseal\/SupportSeal-app/g];
  const SOURCE = /\.(ts|tsx)$/;
  const isProductionSource = (file: string) =>
    SOURCE.test(file) && !/__tests__|\.test\.tsx?$/.test(file) && !file.endsWith(`${path.sep}lib${path.sep}brand.ts`);

  it("no user-facing string or JSX text contains the literal product name", () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(ROOT, "src"), isProductionSource)) {
      const text = fs.readFileSync(file, "utf8");
      if (!text.includes("SupportSeal")) continue;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node)) {
          const value = ALLOWED.reduce((acc, re) => acc.replace(re, ""), node.getText(source));
          if (value.includes("SupportSeal")) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            offenders.push(`${rel(file)}:${line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(offenders, "Render the name from siteConfig.name or brand.name (src/lib/brand.ts)").toEqual([]);
  });
});

describe("UI copy says what things do (no reassurance about what stays or is left alone)", () => {
  // AI-written UI is full of false contrasts: "Messages are untouched",
  // "Notifications stay off", "This won't affect your widget". Say what the
  // control does, or say nothing. Comments are not checked, only strings and
  // JSX text in production source.
  const PATTERNS = [
    /\bstays? (off|the same|unchanged|intact|as (it|they) (is|are)|current)\b/i,
    /\b(is|are|stays?|remains?|left) (untouched|unaffected)\b/i,
    /\b(won't|will not|doesn't|does not|don't|do not) (affect|touch)\b/i,
    /\bkeeps? (working|flowing)\b/i,
    /\bnothing (is|gets) (lost|broken|touched)\b/i,
    /\bonly affects\b/i,
    /\bsurprise bill\b/i,
  ];
  const SOURCE = /\.(ts|tsx)$/;
  const isProductionSource = (file: string) => SOURCE.test(file) && !/__tests__|\.test\.tsx?$/.test(file);

  it("no user-facing string or JSX text matches a negative-explanation phrase", () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(ROOT, "src"), isProductionSource)) {
      const text = fs.readFileSync(file, "utf8");
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node)) {
          // Template literals also hold the widget's inline script: skip its `// ` comments.
          const value = node
            .getText(source)
            .replace(/(^|\s)\/\/ .*$/gm, "")
            .replace(/&apos;|&#39;|\u2019/g, "'")
            .replace(/\s+/g, " ");
          const hit = PATTERNS.find((re) => re.test(value));
          if (hit) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            offenders.push(`${rel(file)}:${line + 1} ${hit}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(
      offenders,
      "Rewrite the copy to say plainly what the control or page does, or drop the sentence",
    ).toEqual([]);
  });
});

describe("design rules a check can see", () => {
  const isTsx = (file: string) => file.endsWith(".tsx") && !/__tests__|\.test\.tsx$/.test(file);

  const isIcon = (node: ts.Node) => ts.isIdentifier(node) && node.text.startsWith("Icon");

  /** Every string, JSX text and icon name in the file, comments excluded. */
  function literals(file: string): { value: string; line: number }[] {
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found: { value: string; line: number }[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node) || isIcon(node)) {
        found.push({
          value: node.getText(source),
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
  }

  const RULES: { rule: string; pattern: RegExp }[] = [
    { rule: "no all caps labels", pattern: /(^|[\s"'`:])uppercase(?=[\s"'`]|$)/ },
    { rule: "no words joined with a middle dot", pattern: /(^|\s)·(\s|$)|&middot;/ },
    { rule: "no colored left border as an accent", pattern: /\bborder-[sl]-(2|4|8|\[)/ },
    { rule: "no gradients", pattern: /\bbg-(linear|radial|gradient)-|\b(linear|radial)-gradient\(/ },
    { rule: "no sparkles icon", pattern: /IconSparkles/ },
  ];

  it.each(RULES)("$rule", ({ pattern }) => {
    const offenders = walk(path.join(ROOT, "src"), isTsx).flatMap((file) =>
      literals(file)
        .filter(({ value }) => pattern.test(value))
        .map(({ line }) => `${rel(file)}:${line}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every shared component is used", () => {
    // Mirrored on the marketing site, which has not dropped it yet.
    const ALLOWED = new Set(["src/components/ui/timeline.tsx"]);
    const sources = walk(path.join(ROOT, "src"), (f) => /\.tsx?$/.test(f) && !/__tests__|\.test\./.test(f));
    const imported = new Set(
      sources.flatMap((file) =>
        ts
          .preProcessFile(fs.readFileSync(file, "utf8"))
          .importedFiles.map(({ fileName }) =>
            fileName.startsWith("@/")
              ? path.join(ROOT, "src", fileName.slice(2))
              : path.resolve(path.dirname(file), fileName),
          ),
      ),
    );
    const unused = walk(path.join(ROOT, "src/components"), isTsx).filter(
      (component) => !imported.has(component.replace(/\.tsx$/, "")),
    );
    expect(unused.map(rel).filter((file) => !ALLOWED.has(file)), "Delete it, or use it").toEqual([]);
  });
});

describe("no marketing pages in the app (AGENTS.md: marketing lives in supportseal-marketing)", () => {
  const MARKETING_SEGMENTS = new Set([
    "pricing", "features", "open-source", "privacy", "terms", "legal", "blog",
    "about", "compare", "alternatives", "guides", "changelog",
  ]);

  it("no app route uses a marketing path segment", () => {
    const routes = walk(path.join(ROOT, "src/app"), (f) => /[/\\](page|route)\.tsx?$/.test(f));
    const offenders = routes.filter((file) =>
      rel(path.dirname(file)).split("/").some((segment) => MARKETING_SEGMENTS.has(segment)),
    );
    expect(offenders.map(rel), "Marketing pages belong in the supportseal-marketing repository").toEqual([]);
  });
});

describe("Node version agrees everywhere", () => {
  it(".nvmrc, package.json engines, CI and the Dockerfile name the same major", () => {
    const nvmrc = fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf8").trim();
    const major = Number(nvmrc.replace(/^v/, "").split(".")[0]);
    const engines: string = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).engines.node;
    const [, min, max] = engines.match(/>=\s*(\d+)[^<]*<\s*(\d+)/) ?? [];
    expect(major).toBeGreaterThanOrEqual(Number(min));
    expect(major).toBeLessThan(Number(max));
    const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
    for (const [, version] of ci.matchAll(/node-version:\s*["']?(\d+)/g)) expect(Number(version)).toBe(major);
    const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    expect(dockerfile).toMatch(new RegExp(`ARG NODE_VERSION=${major}\\b`));
  });
});

describe("docs links resolve", () => {
  it("every relative Markdown link points at a file that exists", () => {
    const docs = walk(ROOT, (f) => f.endsWith(".md") && !rel(f).startsWith("src/content/"));
    const broken: string[] = [];
    for (const file of docs) {
      const text = fs.readFileSync(file, "utf8");
      for (const [, target] of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        if (/^[a-z][a-z+.-]*:/i.test(target) || target.startsWith("/")) continue;
        if (!fs.existsSync(path.resolve(path.dirname(file), decodeURI(target)))) broken.push(`${rel(file)} -> ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("AGENTS.md stays true", () => {
  it("every repository path it names in backticks exists", () => {
    const text = fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
    const missing: string[] = [];
    for (const [, raw] of text.matchAll(/`((?:src|docs|scripts|prisma|tests|\.github)\/[^`\s*<>{}]+)`/g)) {
      const target = raw.replace(/[:#].*$/, "");
      if (target.startsWith("src/generated")) continue; // gitignored, created by prisma generate
      if (!fs.existsSync(path.join(ROOT, target))) missing.push(target);
    }
    expect(missing, "Update AGENTS.md when a file moves").toEqual([]);
  });
});
