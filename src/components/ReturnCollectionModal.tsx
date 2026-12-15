import { getTodayIsoSp } from '../lib/brTime';
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  FileDown,
  Loader2,
  Plus,
  Search,
  Trash2,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AuthUser,
  CompanySettings,
  Equipment,
  ReturnCollectionDriverPreset,
  ReturnCollectionManifest,
} from '../types';
import { getEquipmentNfRetornoStage, isEligibleForNfRetorno } from '../lib/nfRetorno';
import { exportDriverSignatureManifestPdf } from '../lib/returnCollectionPdf';

interface DraftCollectionItem {
  equipment_rg: string;
  etiqueta: string;
  modelo: string;
  logomarca: string;
  cdd: string;
  nf_retorno_num: string;
  nf_retorno_access_key: string;
  item_notes: string;
}

interface ReturnCollectionModalProps {
  open: boolean;
  user: AuthUser;
  company: CompanySettings;
  allEquipments: Equipment[];
  recentDrivers: ReturnCollectionDriverPreset[];
  editingManifest: ReturnCollectionManifest | null;
  initialRgs?: string[];
  initialDate?: string;
  onClose: () => void;
  onSaved: (manifest: ReturnCollectionManifest) => void;
}

function maskCpfInput(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function maskPlateInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
  if (clean.length > 3 && /^[A-Z]{3}\d{4}$/.test(clean)) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  return clean;
}

export const ReturnCollectionModal: React.FC<ReturnCollectionModalProps> = ({
  open,
  user,
  company,
  allEquipments,
  recentDrivers,
  editingManifest,
  initialRgs,
  initialDate,
  onClose,
  onSaved,
}) => {
  const todayIso = getTodayIsoSp();
  const nowTime = new Date().toTimeString().slice(0, 5);

  const [collectionDate, setCollectionDate] = useState(todayIso);
  const [departureTime, setDepartureTime] = useState(nowTime);
  const [driverName, setDriverName] = useState('');
  const [driverCpf, setDriverCpf] = useState('');
  const [driverRgDoc, setDriverRgDoc] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [truckPlate, setTruckPlate] = useState('');
  const [trailerPlate, setTrailerPlate] = useState('');
  const [carrierName, setCarrierName] = useState('Metalfrio');
  const [checkerName, setCheckerName] = useState(user.full_name || '');
  const [notes, setNotes] = useState('');
  const [markCollected, setMarkCollected] = useState(true);

  const [items, setItems] = useState<DraftCollectionItem[]>([]);
  const [searchText, setSearchText] = useState('');
  const [bulkRgText, setBulkRgText] = useState('');
  const [showBulkBox, setShowBulkBox] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const eqByRg = useMemo(() => {
    const map = new Map<string, Equipment>();
    for (const eq of allEquipments) {
      map.set(eq.rg.toUpperCase(), eq);
    }
    return map;
  }, [allEquipments]);

  const toDraftItem = (rgRaw: string): DraftCollectionItem => {
    const clean = rgRaw.trim().toUpperCase();
    const eq = eqByRg.get(clean);
    return {
      equipment_rg: eq?.rg || clean,
      etiqueta: eq?.etiqueta || '',
      modelo: eq?.modelo || '',
      logomarca: eq?.logomarca || '',
      cdd: eq?.cdd || '',
      nf_retorno_num: eq?.nf_retorno_num || '',
      nf_retorno_access_key: eq?.nf_retorno_access_key || '',
      item_notes: '',
    };
  };

  useEffect(() => {
    if (!open) return;
    setError('');
    setSearchText('');
    setBulkRgText('');
    setShowBulkBox(false);

    if (editingManifest) {
      setCollectionDate(editingManifest.collection_date || todayIso);
      setDepartureTime(editingManifest.departure_time || '');
      setDriverName(editingManifest.driver_name || '');
      setDriverCpf(editingManifest.driver_cpf || '');
      setDriverRgDoc(editingManifest.driver_rg_doc || '');
      setDriverPhone(editingManifest.driver_phone || '');
      setTruckPlate(editingManifest.truck_plate || '');
      setTrailerPlate(editingManifest.trailer_plate || '');
      setCarrierName(editingManifest.carrier_name || 'Metalfrio');
      setCheckerName(editingManifest.checker_name || user.full_name || '');
      setNotes(editingManifest.notes || '');
      setMarkCollected(true);
      setItems(
        editingManifest.items.map((it) => ({
          equipment_rg: it.equipment_rg,
          etiqueta: it.etiqueta || '',
          modelo: it.modelo || '',
          logomarca: it.logomarca || '',
          cdd: it.cdd || '',
          nf_retorno_num: it.nf_retorno_num || '',
          nf_retorno_access_key: it.nf_retorno_access_key || '',
          item_notes: it.item_notes || '',
        }))
      );
    } else {
      setCollectionDate(initialDate || todayIso);
      setDepartureTime(nowTime);
      setDriverName('');
      setDriverCpf('');
      setDriverRgDoc('');
      setDriverPhone('');
      setTruckPlate('');
      setTrailerPlate('');
      setCarrierName('Metalfrio');
      setCheckerName(user.full_name || '');
      setNotes('');
      setMarkCollected(true);
      if (initialRgs && initialRgs.length > 0) {
        const seen = new Set<string>();
        const draft: DraftCollectionItem[] = [];
        for (const rg of initialRgs) {
          const u = rg.trim().toUpperCase();
          if (!u || seen.has(u)) continue;
          seen.add(u);
          draft.push(toDraftItem(u));
        }
        setItems(draft);
      } else {
        setItems([]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingManifest]);

  const selectedRgSet = useMemo(
    () => new Set(items.map((i) => i.equipment_rg.toUpperCase())),
    [items]
  );

  // Ready for pickup (NF Enviada, not yet collected)
  const readyForPickup = useMemo(() => {
    return allEquipments.filter((eq) => {
      if (!isEligibleForNfRetorno(eq) && !eq.nf_retorno_num) return false;
      return getEquipmentNfRetornoStage(eq) === 'ENVIADA_MTF';
    });
  }, [allEquipments]);

  // Suggestions prioritized: NF Enviada -> Aguardando NF -> Others
  const searchCandidates = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const pool = allEquipments.filter((eq) => !selectedRgSet.has(eq.rg.toUpperCase()));
    const filtered = q
      ? pool.filter((eq) =>
          [eq.rg, eq.etiqueta, eq.modelo, eq.logomarca, eq.cdd, eq.nf_retorno_num]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : pool.filter((eq) => getEquipmentNfRetornoStage(eq) === 'ENVIADA_MTF' || isEligibleForNfRetorno(eq));

    return filtered
      .sort((a, b) => {
        const score = (e: Equipment) => {
          const st = getEquipmentNfRetornoStage(e);
          if (st === 'ENVIADA_MTF') return 3;
          if (isEligibleForNfRetorno(e) && st === 'PENDENTE') return 2;
          return 1;
        };
        return score(b) - score(a);
      })
      .slice(0, 12);
  }, [allEquipments, searchText, selectedRgSet]);

  if (!open) return null;

  const applyDriverPreset = (preset: ReturnCollectionDriverPreset) => {
    setDriverName(preset.driver_name || '');
    setDriverCpf(preset.driver_cpf || '');
    setDriverRgDoc(preset.driver_rg_doc || '');
    setDriverPhone(preset.driver_phone || '');
    setTruckPlate(preset.truck_plate || '');
    setTrailerPlate(preset.trailer_plate || '');
    if (preset.carrier_name) setCarrierName(preset.carrier_name);
  };

  const addEquipment = (eq: Equipment) => {
    if (selectedRgSet.has(eq.rg.toUpperCase())) return;
    setItems((prev) => [...prev, toDraftItem(eq.rg)]);
    setSearchText('');
  };

  const addAllReadyForPickup = () => {
    const existing = new Set(selectedRgSet);
    const additions: DraftCollectionItem[] = [];
    for (const eq of readyForPickup) {
      const u = eq.rg.toUpperCase();
      if (existing.has(u)) continue;
      existing.add(u);
      additions.push(toDraftItem(eq.rg));
    }
    if (additions.length > 0) {
      setItems((prev) => [...prev, ...additions]);
    }
  };

  const addBulkRgs = () => {
    const tokens = bulkRgText
      .split(/[\s,;|\n\r]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const existing = new Set(selectedRgSet);
    const additions: DraftCollectionItem[] = [];
    for (const rg of tokens) {
      if (existing.has(rg)) continue;
      existing.add(rg);
      additions.push(toDraftItem(rg));
    }
    if (additions.length > 0) {
      setItems((prev) => [...prev, ...additions]);
    }
    setBulkRgText('');
    setShowBulkBox(false);
  };

  const updateItemField = (rg: string, field: keyof DraftCollectionItem, value: string) => {
    setItems((prev) =>
      prev.map((it) => (it.equipment_rg === rg ? { ...it, [field]: value } : it))
    );
  };

  const removeItem = (rg: string) => {
    setItems((prev) => prev.filter((it) => it.equipment_rg !== rg));
  };

  const handleSave = async (downloadPdfAfter: boolean) => {
    setError('');
    if (!collectionDate) {
      setError('Informe a data do recolhimento.');
      return;
    }
    if (!driverName.trim()) {
      setError('Informe o nome do motorista.');
      return;
    }
    if (items.length === 0) {
      setError('Adicione ao menos 1 equipamento ao romaneio.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        collection_date: collectionDate,
        departure_time: departureTime.trim(),
        driver_name: driverName.trim(),
        driver_cpf: driverCpf.trim(),
        driver_rg_doc: driverRgDoc.trim(),
        driver_phone: driverPhone.trim(),
        truck_plate: truckPlate.trim(),
        trailer_plate: trailerPlate.trim(),
        carrier_name: carrierName.trim(),
        checker_name: checkerName.trim(),
        notes: notes.trim(),
        mark_equipments_collected: markCollected,
        items,
      };

      const saved = editingManifest
        ? await apiFetch<ReturnCollectionManifest>(
            `/api/fiscal/return-collections/${editingManifest.id}`,
            { method: 'PUT', body: JSON.stringify(payload) }
          )
        : await apiFetch<ReturnCollectionManifest>('/api/fiscal/return-collections', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      if (downloadPdfAfter) {
        exportDriverSignatureManifestPdf(saved, company);
      }
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar romaneio de coleta.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100 truncate">
              {editingManifest
                ? `Editar Romaneio ${editingManifest.manifest_code}`
                : 'Novo Romaneio de Coleta · NF de Retorno'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Informe os dados do motorista, CPF, placa(s) do caminhão e selecione os equipamentos para gerar o PDF de assinatura.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 font-medium">
              {error}
            </div>
          )}

          {/* Quick recent drivers */}
          {recentDrivers.length > 0 && !editingManifest && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Preenchimento rápido · Motoristas recentes
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentDrivers.slice(0, 8).map((d) => (
                  <button
                    key={`${d.driver_name}-${d.truck_plate}`}
                    type="button"
                    onClick={() => applyDriverPreset(d)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:border-blue-400 dark:hover:border-blue-500 text-xs text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="font-medium">{d.driver_name}</span>
                    {d.truck_plate && (
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        · {d.truck_plate}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Section 1: Driver & Vehicle */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Truck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Dados da Coleta, Motorista e Caminhão</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Data do Recolhimento *
                </label>
                <input
                  type="date"
                  value={collectionDate}
                  onChange={(e) => setCollectionDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Horário da Coleta
                </label>
                <input
                  type="time"
                  value={departureTime}
                  onChange={(e) => setDepartureTime(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Nome Completo do Motorista *
                </label>
                <input
                  type="text"
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="Ex.: Carlos Eduardo Silva"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  CPF do Motorista
                </label>
                <input
                  type="text"
                  value={driverCpf}
                  onChange={(e) => setDriverCpf(maskCpfInput(e.target.value))}
                  placeholder="000.000.000-00"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  RG ou CNH (opcional)
                </label>
                <input
                  type="text"
                  value={driverRgDoc}
                  onChange={(e) => setDriverRgDoc(e.target.value)}
                  placeholder="Documento"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Placa do Caminhão (Cavalo)
                </label>
                <input
                  type="text"
                  value={truckPlate}
                  onChange={(e) => setTruckPlate(maskPlateInput(e.target.value))}
                  placeholder="ABC1D23 ou ABC-1234"
                  className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Placa da Carreta (opcional)
                </label>
                <input
                  type="text"
                  value={trailerPlate}
                  onChange={(e) => setTrailerPlate(maskPlateInput(e.target.value))}
                  placeholder="DEF2G45"
                  className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Transportadora / Destino
                </label>
                <input
                  type="text"
                  value={carrierName}
                  onChange={(e) => setCarrierName(e.target.value)}
                  placeholder="Metalfrio / Transportadora"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Telefone Motorista
                </label>
                <input
                  type="text"
                  value={driverPhone}
                  onChange={(e) => setDriverPhone(e.target.value)}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Conferente (Expedição)
                </label>
                <input
                  type="text"
                  value={checkerName}
                  onChange={(e) => setCheckerName(e.target.value)}
                  placeholder="Quem liberou a carga"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Observações da Coleta
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Doca, lacre, observações..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={markCollected}
                onChange={(e) => setMarkCollected(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Atualizar automaticamente a ficha fiscal de cada RG para <strong>Recolhido</strong> com esta data, motorista, CPF e placa(s)
              </span>
            </label>
          </div>

          {/* Hairline divider */}
          <div className="border-t border-slate-200 dark:border-slate-800" />

          {/* Section 2: Equipment Picker */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Equipamentos na Carga{' '}
                <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                  ({items.length})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {readyForPickup.length > 0 && (
                  <button
                    type="button"
                    onClick={addAllReadyForPickup}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>Carregar prontos p/ coleta ({readyForPickup.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowBulkBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Colar vários RGs</span>
                </button>
              </div>
            </div>

            {showBulkBox && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2">
                <textarea
                  rows={3}
                  value={bulkRgText}
                  onChange={(e) => setBulkRgText(e.target.value)}
                  placeholder="Cole uma lista de RGs separados por linha, vírgula ou espaço..."
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkBox(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={addBulkRgs}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500"
                  >
                    Adicionar RGs
                  </button>
                </div>
              </div>
            )}

            {/* Live autocomplete search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchText.trim()) {
                    e.preventDefault();
                    if (searchCandidates.length > 0) {
                      addEquipment(searchCandidates[0]);
                    } else {
                      const raw = searchText.trim().toUpperCase();
                      if (!selectedRgSet.has(raw)) {
                        setItems((prev) => [...prev, toDraftItem(raw)]);
                      }
                      setSearchText('');
                    }
                  }
                }}
                placeholder="Buscar por RG, NF de retorno, modelo, logomarca ou CDD (pressione Enter para adicionar)..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            {searchText.trim().length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800/80 max-h-48 overflow-y-auto">
                {searchCandidates.length > 0 ? (
                  searchCandidates.map((eq) => {
                    const st = getEquipmentNfRetornoStage(eq);
                    return (
                      <button
                        key={eq.rg}
                        type="button"
                        onClick={() => addEquipment(eq)}
                        className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-blue-50/70 dark:hover:bg-blue-950/30 transition-colors"
                      >
                        <div className="min-w-0 flex items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100 shrink-0">
                            {eq.rg}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-700 dark:text-slate-300 truncate">
                            {eq.modelo || 'Sem modelo'}
                          </span>
                          {eq.logomarca && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {eq.logomarca}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] shrink-0">
                          {eq.nf_retorno_num && (
                            <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                              NF #{eq.nf_retorno_num}
                            </span>
                          )}
                          <span className="text-slate-500 dark:text-slate-400">
                            {st === 'ENVIADA_MTF' ? 'Pronto p/ coleta' : st === 'RECOLHIDO' ? 'Já recolhido' : 'Sem NF'}
                          </span>
                          <Plus className="w-3.5 h-3.5 text-blue-600" />
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const raw = searchText.trim().toUpperCase();
                      if (raw && !selectedRgSet.has(raw)) {
                        setItems((prev) => [...prev, toDraftItem(raw)]);
                      }
                      setSearchText('');
                    }}
                    className="w-full px-3 py-2.5 text-left text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 font-medium"
                  >
                    + Adicionar RG manual "{searchText.trim().toUpperCase()}" ao romaneio
                  </button>
                )}
              </div>
            )}

            {/* Selected Items Table */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                    <tr className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <th className="px-2.5 py-2 w-9 text-center">#</th>
                      <th className="px-2.5 py-2">RG</th>
                      <th className="px-2.5 py-2">Modelo</th>
                      <th className="px-2.5 py-2">Logomarca</th>
                      <th className="px-2.5 py-2">CDD</th>
                      <th className="px-2.5 py-2 w-32">NF Retorno</th>
                      <th className="px-2.5 py-2 w-10 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {items.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                        >
                          Nenhum equipamento adicionado. Busque por RG acima, clique em "Carregar prontos p/ coleta" ou cole vários RGs.
                        </td>
                      </tr>
                    ) : (
                      items.map((it, idx) => (
                        <tr
                          key={it.equipment_rg}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="px-2.5 py-1.5 text-center font-mono tabular-nums text-[11px] text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {it.equipment_rg}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="text"
                              value={it.modelo}
                              onChange={(e) => updateItemField(it.equipment_rg, 'modelo', e.target.value)}
                              placeholder="Modelo"
                              className="w-full min-w-[120px] px-2 py-1 text-xs rounded border border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-blue-500 bg-transparent focus:bg-white dark:focus:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none"
                            />
                          </td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="text"
                              value={it.logomarca}
                              onChange={(e) => updateItemField(it.equipment_rg, 'logomarca', e.target.value)}
                              placeholder="Logomarca"
                              className="w-full min-w-[100px] px-2 py-1 text-xs rounded border border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-blue-500 bg-transparent focus:bg-white dark:focus:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none"
                            />
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {it.cdd || '—'}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="text"
                              value={it.nf_retorno_num}
                              onChange={(e) => updateItemField(it.equipment_rg, 'nf_retorno_num', e.target.value)}
                              placeholder="Nº NF"
                              className="w-full px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => removeItem(it.equipment_rg)}
                              className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                              title="Remover do romaneio"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {items.length} equipamento(s) selecionado(s)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Salvar Romaneio</span>
            </button>
            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>Salvar e Gerar PDF p/ Assinar</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
