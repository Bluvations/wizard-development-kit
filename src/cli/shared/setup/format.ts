import pc from 'picocolors';
import { SetupUi } from '../../../lib/setup-types';

/** Wrap text to a width (defaults to terminal width, fallback 100). */
export function wrapText(text: string, width?: number): string {
  const w = Math.max(20, width ?? process.stdout.columns ?? 100);
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      if (line.length + word.length + (line ? 1 : 0) > w) {
        out.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

export function printParagraphs(lines: string[] | undefined, dim = true): void {
  for (const p of lines ?? []) {
    console.log(dim ? pc.dim(wrapText(p)) : wrapText(p));
    console.log();
  }
}

/** Default console implementation of the ui surface handed to hooks. */
export function createSetupUi(): SetupUi {
  return {
    info: (msg) => console.log(`  ${msg}`),
    warn: (msg) => console.log(pc.yellow(`  ⚠️  ${msg}`)),
    success: (msg) => console.log(pc.green(`  ✅ ${msg}`)),
    note: (title, lines) => {
      console.log(pc.cyan(`  ${title}`));
      for (const l of lines) console.log(pc.dim(`    ${wrapText(l, (process.stdout.columns ?? 100) - 4)}`));
    },
    table: (rows) => {
      const w = Math.max(...rows.map(([k]) => k.length), 0);
      for (const [k, v] of rows) {
        console.log(`    ${pc.cyan(k.padEnd(w))}  ${v}`);
      }
    },
  };
}
