import type { Equipment } from '../types.ts';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getNfRetornoStageLabel,
} from './nfRetorno.ts';

export type ReturnExcelExportMode = 'AUTO' | 'COMPLETE' | 'SEM_NF_ARMAZENAGEM';

export interface ReturnExportSheetData {
  resolvedMode: 'COMPLETE' | 'SEM_NF_ARMAZENAGEM';
  sheetName: string;
  headers: string[];
  rows: string[][];
  colWidths: number[];
  textColIndexes: number[];
}

export function resolveReturnExportMode(
  equipments: readonly Equipment[],
  mode: ReturnExcelExportMode = 'AUTO'
): 'COMPLETE' | 'SEM_NF_ARMAZENAGEM' {
  if (mode === 'SEM_NF_ARMAZENAGEM') return 'SEM_NF_ARMAZENAGEM';
  if (mode === 'COMPLETE') return 'COMPLETE';
  if (
    equipments.length > 0 &&
    equipments.every((eq) => getEquipmentNfRetornoStage(eq) === 'SEM_NF_ARMAZENAGEM')
  ) {
    return 'SEM_NF_ARMAZENAGEM';
  }
  return 'COMPLETE';
}

export function buildReturnExportSheetData(
  equipments: readonly Equipment[],
  mode: ReturnExcelExportMode = 'AUTO'
): ReturnExportSheetData {
  const resolvedMode = resolveReturnExportMode(equipments, mode);

  if (resolvedMode === 'SEM_NF_ARMAZENAGEM') {
    return {
      resolvedMode,
      sheetName: 'Sem NF de Armazenagem',
      headers: ['CDD', 'RG', 'Logo', 'Modelo'],
      rows: equipments.map((eq) => [
        String(eq.cdd || '').trim(),
        String(eq.rg || '').trim(),
        String(eq.logomarca || '').trim(),
        String(eq.modelo || '').trim(),
      ]),
      colWidths: [20, 18, 22, 28],
      textColIndexes: [1],
    };
  }

  return {
    resolvedMode,
    sheetName: 'Retornos NF',
    headers: [
      'CDD',
      'RG',
      'Logo',
      'Modelo',
      'Etiqueta',
      'Status Estoque',
      'Etapa NF Retorno',
      'Nº NF Retorno',
      'Data Envio MTF',
      'Data Recolhimento',
      'Motorista',
      'Placa',
      'Observações',
    ],
    rows: equipments.map((eq) => [
      String(eq.cdd || '').trim(),
      String(eq.rg || '').trim(),
      String(eq.logomarca || '').trim(),
      String(eq.modelo || '').trim(),
      String(eq.etiqueta || '').trim(),
      String(eq.status || '').trim(),
      getNfRetornoStageLabel(getEquipmentNfRetornoStage(eq)),
      String(eq.nf_retorno_num || '').trim(),
      formatIsoDateBr(eq.nf_retorno_date) || '',
      formatIsoDateBr(eq.nf_retorno_collected_date) || '',
      String(eq.nf_retorno_collected_by || '').trim(),
      String(eq.nf_retorno_truck_plate || '').trim(),
      String(eq.nf_retorno_collected_notes || eq.nf_retorno_notes || '').trim(),
    ]),
    colWidths: [18, 16, 18, 24, 15, 16, 24, 14, 15, 16, 24, 16, 34],
    textColIndexes: [1, 4, 7, 11],
  };
}
