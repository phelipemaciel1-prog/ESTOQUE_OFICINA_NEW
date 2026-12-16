import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export type CalloutTone = 'info' | 'tip' | 'warning' | 'rule';

export type ContentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'subhead'; text: string }
  | { type: 'bullets'; items: Array<string | { lead: string; text: string }> }
  | { type: 'steps'; title?: string; items: Array<{ title: string; detail: string }> }
  | { type: 'callout'; tone: CalloutTone; title: string; text: string }
  | {
      type: 'workflow';
      title?: string;
      steps: Array<{ step: string; label: string; owner?: string }>;
    }
  | {
      type: 'table';
      title?: string;
      headers: string[];
      rows: string[][];
      colWidths?: number[];
    }
  | { type: 'checklist'; title?: string; items: string[] }
  | {
      type: 'faq';
      items: Array<{ problem: string; cause: string; solution: string }>;
    };

export interface ManualSection {
  title: string;
  subtitle?: string;
  blocks: ContentBlock[];
}

export interface ModuleManualSpec {
  code: string; // e.g. "01"
  fileName: string; // e.g. "01_Manual_Visao_Geral_Inicio_e_Perfis.pdf"
  shortName: string; // e.g. "Visão Geral, Início e Perfis"
  title: string;
  subtitle: string;
  category: string;
  audience: string;
  prerequisites: string;
  accentRgb: [number, number, number];
  overviewBullets: string[];
  sections: ManualSection[];
}

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_L = 16;
const MARGIN_R = 16;
const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R;
const TOP_Y = 23;
const BOTTOM_Y = 278;

const NAVY: [number, number, number] = [15, 39, 68];
const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_700: [number, number, number] = [51, 65, 85];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_100: [number, number, number] = [241, 245, 249];

/**
 * Keeps text 100% WinAnsiEncoding-safe for standard jsPDF Helvetica fonts
 * so Portuguese accents stay sharp while avoiding unsupported Unicode symbols.
 */
export function sanitizePdfText(raw: string): string {
  return String(raw || '')
    .replace(/\u2192/g, '->')
    .replace(/\u2194/g, '<->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2713|\u2714|\u2705/g, '[OK]')
    .replace(/\u2717|\u2718|\u274C/g, '[X]')
    .replace(/\u26A0\uFE0F?/g, '[!]')
    .replace(/\u2026/g, '...')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, '');
}

let cachedLogoDataUrl: string | null | undefined;

function getLogoDataUrl(): string | null {
  if (cachedLogoDataUrl !== undefined) return cachedLogoDataUrl;
  try {
    const logoPath = path.resolve(process.cwd(), 'public/assets/refrimaxx-logo.png');
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      cachedLogoDataUrl = `data:image/png;base64,${buf.toString('base64')}`;
      return cachedLogoDataUrl;
    }
  } catch {
    // ignore
  }
  cachedLogoDataUrl = null;
  return null;
}

interface TocEntry {
  level: 0 | 1;
  label: string;
  page: number;
}

class EnterprisePdfWriter {
  public doc: jsPDF;
  public y: number = TOP_Y;
  public toc: TocEntry[] = [];
  private headerTitle: string;
  private pageHeaders = new Map<number, string>();
  private accent: [number, number, number];
  private skipHeaderFooterPages = new Set<number>();

  constructor(headerTitle: string, accent: [number, number, number]) {
    this.doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    this.headerTitle = sanitizePdfText(headerTitle);
    this.accent = accent;
  }

  public setHeaderContext(title: string, accent: [number, number, number]) {
    this.headerTitle = sanitizePdfText(title);
    this.accent = accent;
    this.pageHeaders.set(this.currentPage(), this.headerTitle);
  }

  public currentPage(): number {
    return this.doc.getNumberOfPages();
  }

  public markCoverPage(pageNo: number) {
    this.skipHeaderFooterPages.add(pageNo);
  }

  public addPage(): void {
    this.doc.addPage();
    this.y = TOP_Y;
    this.pageHeaders.set(this.currentPage(), this.headerTitle);
  }

  public ensureSpace(neededMm: number): void {
    if (this.y + neededMm > BOTTOM_Y) {
      this.addPage();
    }
  }

  public drawCoverPage(opts: {
    badge: string;
    title: string;
    subtitle: string;
    category: string;
    audience: string;
    prerequisites: string;
    overviewBullets: string[];
    accent: [number, number, number];
    versionLabel?: string;
  }): void {
    const { doc } = this;
    const accent = opts.accent;
    this.markCoverPage(this.currentPage());

    // Top geometric navy band
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, PAGE_W, 88, 'F');

    // Accent strip along bottom of header band
    doc.setFillColor(...accent);
    doc.rect(0, 88, PAGE_W, 4, 'F');

    // Subtle geometric motif on top-right
    doc.setFillColor(24, 56, 94);
    doc.circle(192, 18, 36, 'F');
    doc.setFillColor(30, 68, 112);
    doc.circle(204, 58, 22, 'F');

    // Official Logo inside clean white rounded pill
    const logo = getLogoDataUrl();
    if (logo) {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(MARGIN_L, 14, 56, 21, 3, 3, 'F');
      doc.addImage(logo, 'PNG', MARGIN_L + 3.5, 16.5, 49, 16.6);
    } else {
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text('REFRIMAXX GERENCIADOR', MARGIN_L, 26);
    }

    // Module badge
    doc.setFillColor(...accent);
    const badgeText = sanitizePdfText(opts.badge.toUpperCase());
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    const badgeW = Math.max(38, doc.getTextWidth(badgeText) + 10);
    doc.roundedRect(MARGIN_L, 43, badgeW, 7.5, 1.8, 1.8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(badgeText, MARGIN_L + 5, 48.2);

    // Main title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(255, 255, 255);
    const titleLines = doc.splitTextToSize(sanitizePdfText(opts.title), CONTENT_W - 8);
    doc.text(titleLines, MARGIN_L, 60);

    // Category label in top right
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(203, 213, 225);
    doc.text(sanitizePdfText(opts.category), PAGE_W - MARGIN_R, 20, { align: 'right' });
    doc.text(sanitizePdfText(opts.versionLabel || 'Versão 3.1 · Manual Oficial'), PAGE_W - MARGIN_R, 25.5, {
      align: 'right',
    });

    // Subtitle below band
    let cy = 104;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11.5);
    doc.setTextColor(...SLATE_700);
    const subLines = doc.splitTextToSize(sanitizePdfText(opts.subtitle), CONTENT_W);
    doc.text(subLines, MARGIN_L, cy);
    cy += subLines.length * 6 + 8;

    // Metadata Card (Audience + Prerequisites + Classification)
    const metaRows = [
      { label: 'Público-Alvo', value: opts.audience },
      { label: 'Pré-requisitos / Permissões', value: opts.prerequisites },
      { label: 'Base do Sistema', value: 'Refrimaxx Gerenciador (Estoque, Oficina, Rotas, Fiscal, Auditoria e Gestão)' },
    ];
    const cardPadding = 5;
    let cardContentH = cardPadding * 2;
    const preparedMeta = metaRows.map((m) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      const valLines = doc.splitTextToSize(sanitizePdfText(m.value), CONTENT_W - 52);
      const h = Math.max(6.5, valLines.length * 4.8 + 2);
      cardContentH += h;
      return { ...m, valLines, h };
    });

    doc.setFillColor(...SLATE_100);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.35);
    doc.roundedRect(MARGIN_L, cy, CONTENT_W, cardContentH + 2, 2.5, 2.5, 'FD');

    let my = cy + cardPadding + 4;
    for (const item of preparedMeta) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...NAVY);
      doc.text(sanitizePdfText(`${item.label}:`), MARGIN_L + 5, my);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(...SLATE_700);
      doc.text(item.valLines, MARGIN_L + 49, my);
      my += item.h;
    }

    cy += cardContentH + 12;

    // "O que você vai dominar neste manual" section
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...NAVY);
    doc.text('O QUE ESTE MANUAL COBRE EM DETALHES', MARGIN_L, cy);
    doc.setDrawColor(...accent);
    doc.setLineWidth(0.8);
    doc.line(MARGIN_L, cy + 2.2, MARGIN_L + 46, cy + 2.2);
    cy += 9;

    const compactCover = opts.overviewBullets.length > 7;
    const bulletFontSize = compactCover ? 8.3 : 9.6;
    const bulletLineH = compactCover ? 4.1 : 5.1;
    const bulletGap = compactCover ? 1.5 : 2.5;
    cy -= compactCover ? 2 : 0;

    for (const bullet of opts.overviewBullets) {
      if (cy > 266) break;
      doc.setFillColor(...accent);
      doc.circle(MARGIN_L + 2.2, cy - 1.2, compactCover ? 1.0 : 1.3, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(bulletFontSize);
      doc.setTextColor(...SLATE_900);
      const lines = doc.splitTextToSize(sanitizePdfText(bullet), CONTENT_W - 9);
      doc.text(lines, MARGIN_L + 7, cy);
      cy += lines.length * bulletLineH + bulletGap;
    }

    // Bottom cover footer bar
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.3);
    doc.line(MARGIN_L, 272, PAGE_W - MARGIN_R, 272);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...SLATE_500);
    doc.text(
      'Documentação Operacional Interna · Uso Exclusivo da Equipe Refrimaxx',
      MARGIN_L,
      278
    );
    doc.text('Formato A4 · Pronto para Impressão e Consulta Digital', PAGE_W - MARGIN_R, 278, {
      align: 'right',
    });
  }

  public reserveTocPages(count: number): number {
    this.addPage();
    const startPage = this.currentPage();
    for (let i = 1; i < count; i++) {
      this.addPage();
    }
    return startPage;
  }

  public drawModuleDividerBanner(mod: ModuleManualSpec): void {
    this.addPage();
    const { doc } = this;
    const accent = mod.accentRgb;
    this.setHeaderContext(`Módulo ${mod.code} · ${mod.shortName}`, accent);

    // Record top-level TOC entry
    this.toc.push({
      level: 0,
      label: `MÓDULO ${mod.code} — ${mod.shortName}`,
      page: this.currentPage(),
    });

    // Full-width colored chapter header box
    doc.setFillColor(...NAVY);
    doc.roundedRect(MARGIN_L, this.y, CONTENT_W, 30, 3, 3, 'F');
    doc.setFillColor(...accent);
    doc.rect(MARGIN_L, this.y, 4, 30, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(191, 219, 254);
    doc.text(sanitizePdfText(`MÓDULO ${mod.code} · ${mod.category.toUpperCase()}`), MARGIN_L + 9, this.y + 8.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(255, 255, 255);
    const titleLines = doc.splitTextToSize(sanitizePdfText(mod.title), CONTENT_W - 14);
    doc.text(titleLines, MARGIN_L + 9, this.y + 16.5);

    this.y += 35;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_700);
    const subLines = doc.splitTextToSize(sanitizePdfText(mod.subtitle), CONTENT_W);
    doc.text(subLines, MARGIN_L, this.y);
    this.y += subLines.length * 4.8 + 3;

    // Compact metadata bar
    doc.setFillColor(...SLATE_100);
    doc.roundedRect(MARGIN_L, this.y, CONTENT_W, 12, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...NAVY);
    doc.text('Público:', MARGIN_L + 4, this.y + 5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...SLATE_700);
    doc.text(sanitizePdfText(mod.audience), MARGIN_L + 19, this.y + 5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...NAVY);
    doc.text('Permissões:', MARGIN_L + 4, this.y + 9.8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...SLATE_700);
    const permText = doc.splitTextToSize(sanitizePdfText(mod.prerequisites), CONTENT_W - 28)[0] || '';
    doc.text(permText, MARGIN_L + 24, this.y + 9.8);

    this.y += 18;
  }

  public renderSection(section: ManualSection, sectionPrefix?: string): void {
    const { doc } = this;
    const fullTitle = sanitizePdfText(sectionPrefix ? `${sectionPrefix} ${section.title}` : section.title);

    // Ensure enough room for heading + first block start
    this.ensureSpace(26);

    // Record TOC entry
    this.toc.push({
      level: 1,
      label: fullTitle,
      page: this.currentPage(),
    });

    // Section heading with accent bar
    doc.setFillColor(...this.accent);
    doc.rect(MARGIN_L, this.y - 4.2, 2.5, 6.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...NAVY);
    const hLines = doc.splitTextToSize(fullTitle, CONTENT_W - 6);
    doc.text(hLines, MARGIN_L + 5.5, this.y);
    this.y += hLines.length * 5.8 + 1;

    if (section.subtitle) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9.2);
      doc.setTextColor(...SLATE_500);
      const sLines = doc.splitTextToSize(sanitizePdfText(section.subtitle), CONTENT_W - 5);
      doc.text(sLines, MARGIN_L + 5.5, this.y);
      this.y += sLines.length * 4.5 + 2;
    }

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_L, this.y, PAGE_W - MARGIN_R, this.y);
    this.y += 5;

    for (const block of section.blocks) {
      this.renderBlock(block);
    }

    this.y += 4;
  }

  private renderBlock(block: ContentBlock): void {
    const { doc } = this;

    switch (block.type) {
      case 'paragraph': {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.6);
        doc.setTextColor(...SLATE_900);
        const lines = doc.splitTextToSize(sanitizePdfText(block.text), CONTENT_W);
        const h = lines.length * 4.9 + 3;
        this.ensureSpace(Math.min(h, 24));
        for (const line of lines) {
          this.ensureSpace(5.5);
          doc.text(line, MARGIN_L, this.y);
          this.y += 4.9;
        }
        this.y += 2.5;
        break;
      }

      case 'subhead': {
        this.ensureSpace(14);
        this.y += 1.5;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(...this.accent);
        const lines = doc.splitTextToSize(sanitizePdfText(block.text), CONTENT_W);
        doc.text(lines, MARGIN_L, this.y);
        this.y += lines.length * 5 + 2;
        break;
      }

      case 'bullets': {
        for (const item of block.items) {
          const isObj = typeof item !== 'string';
          const lead = isObj ? sanitizePdfText(item.lead) : '';
          const text = sanitizePdfText(isObj ? item.text : item);
          const full = isObj ? `${lead}: ${text}` : text;
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9.4);
          const lines = doc.splitTextToSize(full, CONTENT_W - 7);
          this.ensureSpace(lines.length * 4.7 + 2);

          // Bullet dot
          doc.setFillColor(...this.accent);
          doc.circle(MARGIN_L + 2, this.y - 1.2, 1.0, 'F');

          if (isObj) {
            // Render bold lead on first line if it fits cleanly, else full wrapped paragraph
            const leadPart = `${lead}: `;
            doc.setFont('helvetica', 'bold');
            const leadW = doc.getTextWidth(leadPart);
            if (leadW < CONTENT_W - 28) {
              doc.setTextColor(...SLATE_900);
              doc.text(leadPart, MARGIN_L + 6, this.y);
              doc.setFont('helvetica', 'normal');
              doc.setTextColor(...SLATE_700);
              const firstLineAvail = CONTENT_W - 7 - leadW;
              const words = text.split(' ');
              let firstLine = '';
              let idx = 0;
              while (idx < words.length) {
                const candidate = firstLine ? `${firstLine} ${words[idx]}` : words[idx];
                if (doc.getTextWidth(candidate) <= firstLineAvail) {
                  firstLine = candidate;
                  idx++;
                } else {
                  break;
                }
              }
              doc.text(firstLine, MARGIN_L + 6 + leadW, this.y);
              this.y += 4.7;
              const remaining = words.slice(idx).join(' ');
              if (remaining) {
                const remLines = doc.splitTextToSize(remaining, CONTENT_W - 7);
                for (const rl of remLines) {
                  this.ensureSpace(5);
                  doc.text(rl, MARGIN_L + 6, this.y);
                  this.y += 4.7;
                }
              }
            } else {
              doc.setTextColor(...SLATE_900);
              const leadLines = doc.splitTextToSize(leadPart, CONTENT_W - 7);
              doc.text(leadLines, MARGIN_L + 6, this.y);
              this.y += leadLines.length * 4.7;
              doc.setFont('helvetica', 'normal');
              doc.setTextColor(...SLATE_700);
              const bodyLines = doc.splitTextToSize(text, CONTENT_W - 7);
              for (const bl of bodyLines) {
                this.ensureSpace(5);
                doc.text(bl, MARGIN_L + 6, this.y);
                this.y += 4.7;
              }
            }
          } else {
            doc.setTextColor(...SLATE_700);
            for (const l of lines) {
              this.ensureSpace(5);
              doc.text(l, MARGIN_L + 6, this.y);
              this.y += 4.7;
            }
          }
          this.y += 1.4;
        }
        this.y += 2;
        break;
      }

      case 'steps': {
        if (block.title) {
          this.ensureSpace(16);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.8);
          doc.setTextColor(...NAVY);
          doc.text(sanitizePdfText(block.title), MARGIN_L, this.y);
          this.y += 5.5;
        }
        block.items.forEach((step, idx) => {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9.2);
          const detailLines = doc.splitTextToSize(sanitizePdfText(step.detail), CONTENT_W - 12);
          const blockH = 5 + detailLines.length * 4.6 + 3;
          this.ensureSpace(blockH);

          // Step circle badge
          doc.setFillColor(...this.accent);
          doc.circle(MARGIN_L + 3.4, this.y - 0.8, 3.1, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.2);
          doc.setTextColor(255, 255, 255);
          doc.text(String(idx + 1), MARGIN_L + 3.4, this.y + 0.3, { align: 'center' });

          // Step title
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.6);
          doc.setTextColor(...SLATE_900);
          doc.text(sanitizePdfText(step.title), MARGIN_L + 9.5, this.y);
          this.y += 4.8;

          // Step detail
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9.2);
          doc.setTextColor(...SLATE_700);
          for (const dl of detailLines) {
            this.ensureSpace(5);
            doc.text(dl, MARGIN_L + 9.5, this.y);
            this.y += 4.6;
          }
          this.y += 2.2;
        });
        this.y += 1.5;
        break;
      }

      case 'callout': {
        const palette: Record<
          CalloutTone,
          { bg: [number, number, number]; border: [number, number, number]; title: [number, number, number]; tag: string }
        > = {
          info: { bg: [239, 246, 255], border: [37, 99, 235], title: [30, 64, 175], tag: 'NOTA' },
          tip: { bg: [236, 253, 245], border: [5, 150, 105], title: [6, 95, 70], tag: 'BOA PRÁTICA' },
          warning: { bg: [255, 251, 235], border: [217, 119, 6], title: [146, 64, 14], tag: 'ATENÇÃO' },
          rule: { bg: [255, 241, 242], border: [225, 29, 72], title: [159, 18, 57], tag: 'REGRA DE OURO' },
        };
        const style = palette[block.tone];
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.1);
        const textLines = doc.splitTextToSize(sanitizePdfText(block.text), CONTENT_W - 11);
        const boxH = 9.5 + textLines.length * 4.6 + 3.5;
        this.ensureSpace(boxH + 2);

        doc.setFillColor(...style.bg);
        doc.setDrawColor(...style.border);
        doc.setLineWidth(0.25);
        doc.roundedRect(MARGIN_L, this.y, CONTENT_W, boxH, 2, 2, 'FD');
        doc.setFillColor(...style.border);
        doc.rect(MARGIN_L, this.y, 2.8, boxH, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(...style.title);
        doc.text(sanitizePdfText(`${style.tag} · ${block.title}`), MARGIN_L + 6, this.y + 5.8);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.1);
        doc.setTextColor(...SLATE_900);
        doc.text(textLines, MARGIN_L + 6, this.y + 10.8);

        this.y += boxH + 4;
        break;
      }

      case 'workflow': {
        const count = block.steps.length;
        const boxH = 22;
        const totalNeeded = (block.title ? 7 : 0) + boxH + 6;
        this.ensureSpace(totalNeeded);

        if (block.title) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.3);
          doc.setTextColor(...NAVY);
          doc.text(sanitizePdfText(block.title), MARGIN_L, this.y);
          this.y += 5;
        }

        const gap = 4.5;
        const boxW = (CONTENT_W - gap * (count - 1)) / count;
        block.steps.forEach((st, i) => {
          const bx = MARGIN_L + i * (boxW + gap);
          doc.setFillColor(...SLATE_100);
          doc.setDrawColor(...this.accent);
          doc.setLineWidth(0.35);
          doc.roundedRect(bx, this.y, boxW, boxH, 2, 2, 'FD');

          // Top step pill
          doc.setFillColor(...this.accent);
          doc.roundedRect(bx + 2, this.y + 2, boxW - 4, 4.8, 1, 1, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.2);
          doc.setTextColor(255, 255, 255);
          doc.text(sanitizePdfText(st.step), bx + boxW / 2, this.y + 5.3, { align: 'center' });

          // Main label
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.8);
          doc.setTextColor(...SLATE_900);
          const lblLines = doc.splitTextToSize(sanitizePdfText(st.label), boxW - 3.5).slice(0, 2);
          doc.text(lblLines, bx + boxW / 2, this.y + 11.2, { align: 'center' });

          // Owner sub-tag
          if (st.owner) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.8);
            doc.setTextColor(...SLATE_500);
            doc.text(sanitizePdfText(st.owner), bx + boxW / 2, this.y + 19.6, { align: 'center' });
          }

          // Connecting arrow
          if (i < count - 1) {
            const ax1 = bx + boxW + 0.6;
            const ax2 = bx + boxW + gap - 0.8;
            const ay = this.y + boxH / 2;
            doc.setDrawColor(...this.accent);
            doc.setLineWidth(0.5);
            doc.line(ax1, ay, ax2, ay);
            doc.setFillColor(...this.accent);
            doc.triangle(ax2, ay, ax2 - 1.5, ay - 1.2, ax2 - 1.5, ay + 1.2, 'F');
          }
        });

        this.y += boxH + 5;
        break;
      }

      case 'table': {
        if (block.title) {
          this.ensureSpace(22);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(...NAVY);
          doc.text(sanitizePdfText(block.title), MARGIN_L, this.y);
          this.y += 4;
        } else {
          this.ensureSpace(18);
        }

        const columnStyles: Record<number, { cellWidth: number }> = {};
        if (block.colWidths) {
          block.colWidths.forEach((w, idx) => {
            columnStyles[idx] = { cellWidth: w };
          });
        }

        autoTable(doc, {
          startY: this.y,
          margin: { left: MARGIN_L, right: MARGIN_R, top: TOP_Y, bottom: 20 },
          head: [block.headers.map((h) => sanitizePdfText(h))],
          body: block.rows.map((r) => r.map((c) => sanitizePdfText(c))),
          theme: 'grid',
          headStyles: {
            fillColor: NAVY,
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            fontSize: 8.4,
            cellPadding: 2.6,
          },
          bodyStyles: {
            fontSize: 8.3,
            textColor: SLATE_900,
            cellPadding: 2.5,
            lineColor: SLATE_200,
            lineWidth: 0.2,
          },
          alternateRowStyles: {
            fillColor: [248, 250, 252],
          },
          columnStyles,
        });

        const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
        this.y = (finalY ? finalY : this.y + 15) + 5;
        break;
      }

      case 'checklist': {
        if (block.title) {
          this.ensureSpace(16);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.6);
          doc.setTextColor(...NAVY);
          doc.text(sanitizePdfText(block.title), MARGIN_L, this.y);
          this.y += 5.2;
        }
        for (const item of block.items) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9.2);
          const lines = doc.splitTextToSize(sanitizePdfText(item), CONTENT_W - 8);
          this.ensureSpace(lines.length * 4.7 + 2);
          doc.setDrawColor(...this.accent);
          doc.setLineWidth(0.35);
          doc.rect(MARGIN_L + 0.5, this.y - 3.1, 3.4, 3.4, 'S');
          doc.setTextColor(...SLATE_900);
          doc.text(lines, MARGIN_L + 6.2, this.y);
          this.y += lines.length * 4.7 + 1.8;
        }
        this.y += 2;
        break;
      }

      case 'faq': {
        for (const item of block.items) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9);
          const causeLines = doc.splitTextToSize(`Causa provável: ${sanitizePdfText(item.cause)}`, CONTENT_W - 8);
          const solLines = doc.splitTextToSize(`Solução: ${sanitizePdfText(item.solution)}`, CONTENT_W - 8);
          const boxH = 8 + (causeLines.length + solLines.length) * 4.5 + 4;
          this.ensureSpace(boxH + 2);

          doc.setFillColor(248, 250, 252);
          doc.setDrawColor(...SLATE_200);
          doc.setLineWidth(0.3);
          doc.roundedRect(MARGIN_L, this.y, CONTENT_W, boxH, 2, 2, 'FD');

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.3);
          doc.setTextColor(...NAVY);
          doc.text(sanitizePdfText(`Problema: ${item.problem}`), MARGIN_L + 4, this.y + 5.5);

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.9);
          doc.setTextColor(...SLATE_700);
          doc.text(causeLines, MARGIN_L + 4, this.y + 10.5);
          doc.setTextColor(6, 95, 70);
          doc.text(solLines, MARGIN_L + 4, this.y + 10.5 + causeLines.length * 4.5 + 1);

          this.y += boxH + 3.5;
        }
        break;
      }
    }
  }

  public fillTocPages(startPage: number, reservedPages: number, tocHeading: string): void {
    const { doc } = this;
    let pageIdx = 0;
    doc.setPage(startPage);
    let ty = TOP_Y + 2;

    const drawTocHeader = (isCont: boolean) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(...NAVY);
      doc.text(sanitizePdfText(isCont ? `${tocHeading} (continuação)` : tocHeading), MARGIN_L, ty);
      doc.setDrawColor(...this.accent);
      doc.setLineWidth(0.9);
      doc.line(MARGIN_L, ty + 2.5, MARGIN_L + 38, ty + 2.5);
      ty += 11;
    };

    drawTocHeader(false);

    for (const entry of this.toc) {
      const rowH = entry.level === 0 ? 7.2 : 5.6;
      if (ty + rowH > BOTTOM_Y - 2) {
        pageIdx += 1;
        if (pageIdx < reservedPages) {
          doc.setPage(startPage + pageIdx);
          ty = TOP_Y + 2;
          drawTocHeader(true);
        } else {
          break;
        }
      }

      if (entry.level === 0) {
        ty += 1.5;
        doc.setFillColor(...SLATE_100);
        doc.roundedRect(MARGIN_L, ty - 4.5, CONTENT_W, 6.2, 1.2, 1.2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.2);
        doc.setTextColor(...NAVY);
        doc.text(sanitizePdfText(entry.label), MARGIN_L + 2.5, ty - 0.3);
        doc.text(String(entry.page), PAGE_W - MARGIN_R - 2.5, ty - 0.3, { align: 'right' });
        ty += 6.2;
      } else {
        const indent = this.toc.some((e) => e.level === 0) ? 5 : 0;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.1);
        doc.setTextColor(...SLATE_700);
        const maxLabelW = CONTENT_W - indent - 18;
        let lbl = sanitizePdfText(entry.label);
        while (doc.getTextWidth(lbl) > maxLabelW && lbl.length > 10) {
          lbl = `${lbl.slice(0, -4)}...`;
        }
        doc.text(lbl, MARGIN_L + indent, ty);

        // Subtle dotted leader
        const textEnd = MARGIN_L + indent + doc.getTextWidth(lbl) + 2;
        const pageStr = String(entry.page);
        const pageStart = PAGE_W - MARGIN_R - doc.getTextWidth(pageStr) - 3;
        if (pageStart > textEnd + 4) {
          doc.setDrawColor(...SLATE_200);
          doc.setLineWidth(0.2);
          for (let dx = textEnd; dx < pageStart; dx += 2.2) {
            doc.line(dx, ty - 0.6, dx + 0.6, ty - 0.6);
          }
        }

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...NAVY);
        doc.text(pageStr, PAGE_W - MARGIN_R, ty, { align: 'right' });
        ty += rowH;
      }
    }
  }

  public applyHeadersAndFooters(footerBrand = 'Refrimaxx Gerenciador · Manual Oficial do Usuário · v3.1'): void {
    const { doc } = this;
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      if (this.skipHeaderFooterPages.has(p)) continue;
      doc.setPage(p);

      // Running Header
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(...SLATE_500);
      const pageHeader = this.pageHeaders.get(p) || this.headerTitle;
      doc.text(pageHeader, MARGIN_L, 12);
      doc.setFont('helvetica', 'normal');
      doc.text('REFRIMAXX GERENCIADOR', PAGE_W - MARGIN_R, 12, { align: 'right' });
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.25);
      doc.line(MARGIN_L, 14.5, PAGE_W - MARGIN_R, 14.5);

      // Running Footer
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.25);
      doc.line(MARGIN_L, 285, PAGE_W - MARGIN_R, 285);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...SLATE_500);
      doc.text(sanitizePdfText(footerBrand), MARGIN_L, 290);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...NAVY);
      doc.text(`Página ${p} de ${total}`, PAGE_W - MARGIN_R, 290, { align: 'right' });
    }
  }

  public saveToFile(targetPath: string): { pages: number; bytes: number } {
    const arrBuf = this.doc.output('arraybuffer');
    const buf = Buffer.from(arrBuf);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, buf);
    return { pages: this.doc.getNumberOfPages(), bytes: buf.length };
  }
}

export function buildSingleModulePdf(mod: ModuleManualSpec, outPath: string): { pages: number; bytes: number } {
  const writer = new EnterprisePdfWriter(`Módulo ${mod.code} · ${mod.shortName}`, mod.accentRgb);
  writer.drawCoverPage({
    badge: `Módulo ${mod.code}`,
    title: mod.title,
    subtitle: mod.subtitle,
    category: mod.category,
    audience: mod.audience,
    prerequisites: mod.prerequisites,
    overviewBullets: mod.overviewBullets,
    accent: mod.accentRgb,
  });

  const tocStart = writer.reserveTocPages(1);
  writer.addPage();

  mod.sections.forEach((sec, idx) => {
    writer.renderSection(sec, `${idx + 1}.`);
  });

  writer.fillTocPages(tocStart, 1, 'Sumário do Módulo');
  writer.applyHeadersAndFooters(`Refrimaxx Gerenciador · Módulo ${mod.code}: ${mod.shortName} · v3.1`);
  return writer.saveToFile(outPath);
}

export function buildMasterCompletePdf(
  modules: ModuleManualSpec[],
  outPath: string
): { pages: number; bytes: number } {
  const writer = new EnterprisePdfWriter('Manual Completo do Sistema · Refrimaxx Gerenciador', [37, 99, 235]);
  writer.drawCoverPage({
    badge: 'Manual Completo · 10 Módulos',
    title: 'Manual Oficial do Sistema Refrimaxx Gerenciador',
    subtitle:
      'Guia operacional, técnico e administrativo completo cobrindo todos os módulos da plataforma: Estoque, Oficina (Escritório e Celular do Técnico), Almoxarifado de Peças, Rotas & Logística, Importação Log Smart, Inventário, NF Retorno / Metalfrio, Auditoria de Campo, Diárias, Relatórios, Backup e Segurança.',
    category: 'Documentação Mestre · Edição Integrada',
    audience: 'Administradores, Supervisores, Operadores, Técnicos de Oficina, Auditores e Consulta',
    prerequisites: 'Acesso ao Refrimaxx Gerenciador via Navegador (PC/Celular) ou Aplicativo Instalado',
    overviewBullets: modules.map((m) => `Módulo ${m.code} — ${m.title}`),
    accent: [37, 99, 235],
    versionLabel: 'Versão 3.1 · Edição Completa',
  });

  // Reserve 2 pages for the Master TOC across all 10 modules + subsections
  const tocStart = writer.reserveTocPages(2);

  for (const mod of modules) {
    writer.drawModuleDividerBanner(mod);
    mod.sections.forEach((sec, idx) => {
      writer.renderSection(sec, `${mod.code}.${idx + 1}`);
    });
  }

  for (let p = tocStart; p < tocStart + 2; p++) {
    writer.doc.setPage(p);
    writer.setHeaderContext('Manual Completo do Sistema · Sumário Geral', [37, 99, 235]);
  }
  writer.fillTocPages(tocStart, 2, 'Sumário Geral do Sistema');
  writer.applyHeadersAndFooters('Refrimaxx Gerenciador · Manual Oficial Completo do Sistema · v3.1');
  return writer.saveToFile(outPath);
}
