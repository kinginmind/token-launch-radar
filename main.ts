// Token Launch Radar — entrypoint.
//
// Reads a sealed DefiLlama snapshot, scores every pre-token protocol with the
// radar-2 model in lib/model.ts, and writes the ranked board, the dashboard's
// data, and the dossier the judge reads:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
//
// The grader mounts the sealed snapshot at /input/snapshot.json and runs this
// file with no network. Only the Node standard library is used.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const DOSSIER_MAX_BYTES = 1_572_864;

function die(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

/** The value of --name <value>, --name=<value>, or the fallback. */
function flag(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === `--${name}` && i + 1 < args.length) return args[i + 1]!;
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return fallback;
}

function main(): void {
  const inputArg = flag('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    die(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`);
  }
  let text: string;
  try {
    text = readFileSync(inputFile, 'utf8');
  } catch {
    die(`cannot read ${inputFile}`);
  }

  let snapshot;
  try {
    snapshot = parseSnapshot(text);
  } catch (err) {
    die(err instanceof Error ? err.message : String(err));
  }

  const build = buildRadar(snapshot);
  const issue = boardIssue(build.board, snapshot);
  if (issue !== null) die(`the model wrote a board the gate refuses: ${issue}`);

  const out = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: build.board })}\n`);
  writeFileSync(join(out, 'data.js'), dataScript(snapshot, build));

  copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
  const shots = copyTree(join(here, 'screenshots'), join(out, 'screenshots'));
  if (shots < 3) die(`screenshots/ holds ${shots} image${shots === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);

  let dossier: Uint8Array;
  try {
    dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS });
  } catch (err) {
    die(err instanceof Error ? err.message : String(err));
  }
  if (dossier.length > DOSSIER_MAX_BYTES) {
    die(`the dossier is ${dossier.length} bytes, over the 1.5 MiB the gate allows`);
  }
  writeFileSync(join(out, 'dossier.json'), Buffer.from(dossier));

  process.stdout.write(
    `token radar: ${build.protocol_count} protocols, ${build.watchlist_size} on the watchlist, ${build.board_size} rows scored (${build.early_size} early, ${build.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots} images) and ${join(out, 'dossier.json')}\n`,
  );
}

/**
 * Copy a directory's regular files into `to`, skipping names that start with
 * a dot, and return how many files were copied.
 */
function copyTree(from: string, to: string): number {
  if (!existsSync(from)) return 0;
  mkdirSync(to, { recursive: true });
  let copied = 0;
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      copied += copyTree(path, join(to, name));
    } else if (st.isFile()) {
      copyFileSync(path, join(to, name));
      copied += 1;
    }
  }
  return copied;
}

main();
