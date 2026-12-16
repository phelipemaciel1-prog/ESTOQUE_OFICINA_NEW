import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { buildMasterCompletePdf, buildSingleModulePdf } from './pdfBuilder.ts';
import { MODULES_PART_1 } from './contentPart1.ts';
import { MODULES_PART_2 } from './contentPart2.ts';
import { MODULES_PART_3 } from './contentPart3.ts';

const OUT_DIR = path.resolve(process.cwd(), 'public/manuais');
const MASTER_FILE = '00_Manual_Completo_Sistema_Refrimaxx.pdf';
const ZIP_FILE = 'Manuais_Completos_Refrimaxx.zip';

function formatKb(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function main() {
  const allModules = [...MODULES_PART_1, ...MODULES_PART_2, ...MODULES_PART_3];
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const generatedFiles: Array<{ fileName: string; pages: number; bytes: number }> = [];

  // 1. Build each of the 10 individual module PDFs
  for (const mod of allModules) {
    const outPath = path.join(OUT_DIR, mod.fileName);
    const result = buildSingleModulePdf(mod, outPath);
    generatedFiles.push({ fileName: mod.fileName, ...result });
  }

  // 2. Build the unified Master Complete PDF containing all 10 modules
  const masterPath = path.join(OUT_DIR, MASTER_FILE);
  const masterResult = buildMasterCompletePdf(allModules, masterPath);
  generatedFiles.unshift({ fileName: MASTER_FILE, ...masterResult });

  // 3. Bundle all 11 PDFs into one convenient ZIP archive
  const zip = new AdmZip();
  for (const entry of generatedFiles) {
    zip.addLocalFile(path.join(OUT_DIR, entry.fileName));
  }
  const zipPath = path.join(OUT_DIR, ZIP_FILE);
  zip.writeZip(zipPath);
  const zipStat = fs.statSync(zipPath);

  console.log('\n=== MANUAIS REFRIMAXX GERADOS COM SUCESSO ===');
  console.log(`Diretório: ${OUT_DIR}\n`);
  for (const f of generatedFiles) {
    console.log(
      `- ${f.fileName.padEnd(62)} | ${String(f.pages).padStart(2)} págs | ${formatKb(f.bytes).padStart(9)}`
    );
  }
  console.log(
    `\n+ ${ZIP_FILE.padEnd(62)} | 11 PDFs | ${formatKb(zipStat.size).padStart(9)}`
  );
  console.log('');
}

main();
