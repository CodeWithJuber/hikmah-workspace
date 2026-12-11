/** Compile design/hikmah-theme.ts into app/styles/palette.generated.css.
 *
 * A wrapper rather than the CLI directly, for two reasons. `astryx theme build`
 * also writes `<name>.js`, `<name>.d.ts` and sometimes `<name>.variants.d.ts`
 * beside its output — the runtime module for apps that render Astryx
 * components, which this app does not. Building into a temporary directory and
 * copying only the stylesheet keeps those out of the repo, where they would
 * otherwise be unreachable files the toolchain has to be told to ignore.
 *
 * And `--check` gives CI a way to fail when the committed CSS no longer matches
 * its source, which is the failure mode of every committed generated file.
 *
 *   node scripts/build-design.mjs            write it
 *   node scripts/build-design.mjs --check    fail if it is stale
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'design/hikmah-theme.ts');
const target = join(root, 'app/styles/palette.generated.css');
const cli = join(root, 'node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs');

function compilePalette() {
  const directory = mkdtempSync(join(root, '.hikmah-design-'));
  try {
    const out = join(directory, 'palette.generated.css');
    execFileSync(process.execPath, [cli, 'theme', 'build', source, '-o', out], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const sheet = postcss.parse(readFileSync(out, 'utf8'));
    // The layout sets data-theme from the saved preference before first paint.
    // Keep Astryx's explicit mode rules and omit its OS-only fallback.
    sheet.walkAtRules('media', (rule) => {
      if (/^(?:not all and )?\(prefers-color-scheme:\s*(?:light|dark)\)$/.test(rule.params)) {
        rule.remove();
      }
    });
    sheet.walkAtRules('layer', (layer) => {
      if (layer.params === 'astryx-theme') layer.prepend('\n  :root { color-scheme: light dark; }');
    });
    return sheet.toString();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// The generator stamps the command it was run with, including the output path,
// which is a temp directory here and so differs on every run. Rewritten to the
// command a person would actually type: deterministic, and more use to whoever
// reads the header wondering how to regenerate it.
const built = compilePalette()
  .replace(/^ \* Command: .*$/m, ' * Command: npm run design:build')
  // Astryx names its colour tokens `--color-*`. So does Tailwind: `--color-*`
  // IS Tailwind's theme namespace, and app/globals.css's `@theme inline` block
  // declares `--color-accent: var(--accent)` to make `bg-accent` work. Both
  // land on :root, and `theme` sorts after `astryx-theme`, so Tailwind's
  // silently replaced the generated value — and then `--accent` reading
  // `--color-accent` closed a reference cycle, which CSS resolves by throwing
  // BOTH away. Every rule that named the brand green lost it: the mark went
  // black, and `border: 1px solid color-mix(…var(--primary)…)` took its whole
  // shorthand down with it, so the onboarding card lost its border and its
  // background as well as its colour.
  //
  // Renamed here rather than worked around at the point of use, because the
  // collision is the whole namespace and not one token: any future `@theme`
  // entry would hit it again, silently, and the symptom is a colour quietly
  // becoming the wrong one rather than an error anybody sees.
  .replace(/--color-/g, '--ax-');

if (process.argv.includes('--check')) {
  const committed = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (committed !== built) {
    console.error(
      'app/styles/palette.generated.css is stale.\n' +
        'It no longer matches design/hikmah-theme.ts — run `npm run design:build`.',
    );
    process.exit(1);
  }
  console.info('design: the committed palette matches its source');
} else {
  writeFileSync(target, built);
  console.info(`design: wrote app/styles/palette.generated.css (${built.length} bytes)`);
}
