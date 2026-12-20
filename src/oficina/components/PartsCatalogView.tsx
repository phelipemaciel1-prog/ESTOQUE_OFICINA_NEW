import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { exportAoaSheetsToXlsx } from '../../lib/excelSafe';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { apiFetch } from '../../lib/api';
import { getTodayIsoSp } from '../../lib/brTime';
import { AppConfig, PartReferenceType, PartStockInfo, ServiceOrder, getEffectiveFeatures } from '../types';
import { PartsEntryPanel } from './PartsEntryPanel';
import {
  Search,
  Sparkles,
  Plus,
  X,
  Tag,
  Check,
  Trash2,
  AlertCircle,
  PackageCheck,
  AlertTriangle,
  Download,
  Minus,
  QrCode,
  Camera,
  ArrowUpDown,
  ArrowDownCircle,
  ArrowUpCircle,
  History,
  Boxes,
  HelpCircle,
  ClipboardList,
  Edit3,
  Printer,
  MapPin,
  Package,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  FileCode2,
} from 'lucide-react';

export interface WorkshopPart {
  id: number;
  code: string;
  name: string;
  compatible_models: string;
  quantity: number;
  min_stock: number;
  shelf: string;
  rack_level: string;
  box: string;
  address_code: string;
  origin_type: 'NOVA' | 'RETIRADA' | string;
  origin_rg: string;
  reference_type?: PartReferenceType;
  invoice_number?: string;
  entry_date?: string;
  supplier?: string;
  unit?: string;
  to_identify: boolean;
  has_photo: boolean;
  photo_url: string;
  notes: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface WorkshopPartMovement {
  id: number;
  part_id: number;
  part_name?: string;
  part_code?: string;
  address_code?: string;
  movement_type: 'ENTRADA' | 'SAIDA' | 'AJUSTE' | string;
  qty_delta: number;
  qty_after: number;
  os_id: string;
  os_code: string;
  rg: string;
  invoice_number?: string;
  entry_date?: string;
  reference_type?: PartReferenceType;
  entry_id?: number | null;
  reason: string;
  actor_name: string;
  created_at: string;
}

export interface WorkshopPartRequest {
  id: number;
  part_id: number | null;
  part_name: string;
  quantity: number;
  os_id: string;
  os_code: string;
  rg: string;
  status: 'PENDENTE' | 'ATENDIDO' | 'CANCELADO' | string;
  notes: string;
  requested_by: string;
  requested_at: string;
  resolved_by: string;
  resolved_at: string;
}

interface PartsSummary {
  totalItems: number;
  totalUnits: number;
  lowStockCount: number;
  zeroStockCount: number;
  toIdentifyCount: number;
  pendingRequests: number;
  ambCount?: number;
  oambCount?: number;
}

interface PartsCatalogViewProps {
  parts: string[];
  config: AppConfig;
  orders?: ServiceOrder[];
  currentUserName?: string;
  canManageParts?: boolean;
  canCreateParts?: boolean;
  canEditParts?: boolean;
  canDeleteParts?: boolean;
  onAddPart: (partName: string) => void;
  onRemovePart: (partName: string) => void;
  onUpdatePartStock: (partName: string, stock: PartStockInfo) => void;
  onOrderReleased?: (order: ServiceOrder) => void;
}

type PartsSubTab = 'stock' | 'entries' | 'to_identify' | 'shelf_count' | 'requests' | 'history' | 'checklist';

const PAGE_SIZE = 24;

function formatAddrPreview(shelf: string, rack: string, box: string): string {
  const norm = (v: string, p: string) => {
    const clean = v.trim().toUpperCase();
    if (!clean) return '';
    return /^\d+$/.test(clean) ? `${p}${clean.padStart(2, '0')}` : clean;
  };
  return [norm(shelf, 'E'), norm(rack, 'P'), norm(box, 'C')].filter(Boolean).join('-');
}

export const PartsCatalogView: React.FC<PartsCatalogViewProps> = ({
  parts,
  config,
  orders = [],
  currentUserName = '',
  canManageParts = true,
  canCreateParts,
  canEditParts,
  canDeleteParts,
  onAddPart,
  onRemovePart,
  onUpdatePartStock,
  onOrderReleased,
}) => {
  const allowCreate = canCreateParts ?? canManageParts;
  const allowEdit = canEditParts ?? canManageParts;
  const allowDelete = canDeleteParts ?? canManageParts;

  const [activeSubTab, setActiveSubTab] = useState<PartsSubTab>('stock');
  const [workshopParts, setWorkshopParts] = useState<WorkshopPart[]>([]);
  const [shelves, setShelves] = useState<string[]>([]);
  const [summary, setSummary] = useState<PartsSummary>({
    totalItems: 0,
    totalUnits: 0,
    lowStockCount: 0,
    zeroStockCount: 0,
    toIdentifyCount: 0,
    pendingRequests: 0,
  });
  const [loadingParts, setLoadingParts] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Filters & pagination for warehouse stock
  const [searchTerm, setSearchTerm] = useState('');
  const [shelfFilter, setShelfFilter] = useState('TODAS');
  const [originFilter, setOriginFilter] = useState('TODAS');
  const [referenceFilter, setReferenceFilter] = useState<'TODAS' | 'AMB' | 'OAMB' | 'SEM_REF'>('TODAS');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [page, setPage] = useState(1);

  // Requests & movements
  const [partRequests, setPartRequests] = useState<WorkshopPartRequest[]>([]);
  const [recentMovements, setRecentMovements] = useState<WorkshopPartMovement[]>([]);

  // Shelf count
  const [countShelf, setCountShelf] = useState('TODAS');
  const [countedMap, setCountedMap] = useState<Record<number, number>>({});
  const [savingCount, setSavingCount] = useState(false);

  // Create / Edit Part Modal
  const [partModalOpen, setPartModalOpen] = useState(false);
  const [editingPart, setEditingPart] = useState<WorkshopPart | null>(null);
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formModels, setFormModels] = useState('');
  const [formQty, setFormQty] = useState(0);
  const [formMinStock, setFormMinStock] = useState(1);
  const [formShelf, setFormShelf] = useState('');
  const [formRack, setFormRack] = useState('');
  const [formBox, setFormBox] = useState('');
  const [formOriginType, setFormOriginType] = useState<'NOVA' | 'RETIRADA'>('NOVA');
  const [formOriginRg, setFormOriginRg] = useState('');
  const [formReferenceType, setFormReferenceType] = useState<PartReferenceType>('');
  const [formInvoiceNumber, setFormInvoiceNumber] = useState('');
  const [formEntryDate, setFormEntryDate] = useState('');
  const [formSupplier, setFormSupplier] = useState('');
  const [formToIdentify, setFormToIdentify] = useState(false);
  const [formNotes, setFormNotes] = useState('');
  const [formPhotoDataUrl, setFormPhotoDataUrl] = useState<string>('');
  const [savingPart, setSavingPart] = useState(false);
  const [confirmDeletePart, setConfirmDeletePart] = useState<WorkshopPart | null>(null);
  const [deletingPart, setDeletingPart] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Movement (Entrada / Saída) Modal
  const [movePart, setMovePart] = useState<WorkshopPart | null>(null);
  const [moveType, setMoveType] = useState<'ENTRADA' | 'SAIDA' | 'AJUSTE'>('SAIDA');
  const [moveQty, setMoveQty] = useState(1);
  const [moveOsId, setMoveOsId] = useState('');
  const [moveInvoiceNumber, setMoveInvoiceNumber] = useState('');
  const [moveEntryDate, setMoveEntryDate] = useState('');
  const [moveReferenceType, setMoveReferenceType] = useState<PartReferenceType>('');
  const [moveActor, setMoveActor] = useState(currentUserName);
  const [moveReason, setMoveReason] = useState('');
  const [savingMove, setSavingMove] = useState(false);

  // Per-part movement history modal
  const [historyPart, setHistoryPart] = useState<WorkshopPart | null>(null);
  const [partMovements, setPartMovements] = useState<WorkshopPartMovement[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // QR Label Modal (Per Part OR Per Box)
  const [qrModal, setQrModal] = useState<{
    mode: 'part' | 'box';
    title: string;
    subtitle: string;
    addressCode: string;
    payload: string;
    extraLines: string[];
    qrDataUrl: string;
  } | null>(null);

  // New Part Request Modal
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [reqPartId, setReqPartId] = useState<string>('');
  const [reqPartName, setReqPartName] = useState('');
  const [reqQty, setReqQty] = useState(1);
  const [reqOsId, setReqOsId] = useState('');
  const [reqNotes, setReqNotes] = useState('');
  const [savingReq, setSavingReq] = useState(false);

  // Photo lightbox
  const [lightboxUrl, setLightboxUrl] = useState<string>('');

  // Legacy Checklist catalog modal state
  const [isChecklistModalOpen, setIsChecklistModalOpen] = useState(false);
  const [newChecklistPartName, setNewChecklistPartName] = useState('');
  const [checklistErrorMsg, setChecklistErrorMsg] = useState('');
  const [checklistSearch, setChecklistSearch] = useState('');

  const features = useMemo(() => getEffectiveFeatures(config), [config]);
  const partsStock = useMemo(() => config.partsStock || {}, [config.partsStock]);

  const showNotice = useCallback((type: 'ok' | 'err', msg: string) => {
    setFeedback({ type, msg });
    window.setTimeout(() => {
      setFeedback((cur) => (cur?.msg === msg ? null : cur));
    }, 4500);
  }, []);

  const loadWorkshopParts = useCallback(async () => {
    setLoadingParts(true);
    try {
      const res = await apiFetch<{
        parts: WorkshopPart[];
        shelves: string[];
        summary: PartsSummary;
      }>('/api/oficina/parts');
      setWorkshopParts(res.parts || []);
      setShelves(res.shelves || []);
      if (res.summary) setSummary(res.summary);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao carregar peças.');
    } finally {
      setLoadingParts(false);
    }
  }, [showNotice]);

  const loadRequests = useCallback(async () => {
    try {
      const res = await apiFetch<{ requests: WorkshopPartRequest[] }>('/api/oficina/parts/requests');
      setPartRequests(res.requests || []);
    } catch {
      // ignore
    }
  }, []);

  const loadRecentMovements = useCallback(async () => {
    try {
      const res = await apiFetch<{ movements: WorkshopPartMovement[] }>('/api/oficina/parts/movements/recent?limit=100');
      setRecentMovements(res.movements || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadWorkshopParts();
  }, [loadWorkshopParts]);

  useEffect(() => {
    if (activeSubTab === 'requests') void loadRequests();
    if (activeSubTab === 'history') void loadRecentMovements();
  }, [activeSubTab, loadRequests, loadRecentMovements]);

  const openOrders = useMemo(() => {
    return orders.filter((o) => !o.concluidoManual).slice(0, 200);
  }, [orders]);

  // Filtered warehouse parts
  const filteredWarehouseParts = useMemo(() => {
    const q = searchTerm
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return workshopParts.filter((p) => {
      if (activeSubTab === 'to_identify') {
        if (!p.to_identify) return false;
      } else if (activeSubTab === 'stock') {
        if (p.to_identify) return false;
      }
      if (shelfFilter !== 'TODAS' && p.shelf.toUpperCase() !== shelfFilter.toUpperCase()) return false;
      if (originFilter !== 'TODAS' && p.origin_type.toUpperCase() !== originFilter.toUpperCase()) return false;
      const partRef = (p.reference_type || '').trim().toUpperCase();
      if (referenceFilter === 'AMB' && !(partRef.startsWith('AMB') && !partRef.startsWith('OAMB'))) return false;
      if (referenceFilter === 'OAMB' && !partRef.startsWith('OAMB')) return false;
      if (referenceFilter === 'SEM_REF' && partRef !== '') return false;
      if (onlyLowStock && !p.to_identify && p.quantity > p.min_stock) return false;
      if (!q) return true;
      const haystack = `${p.name} ${p.code} ${p.compatible_models} ${p.origin_rg} ${p.address_code} ${p.invoice_number || ''} ${p.supplier || ''} ${p.reference_type || ''} ${p.notes}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return haystack.includes(q);
    });
  }, [workshopParts, activeSubTab, shelfFilter, originFilter, referenceFilter, onlyLowStock, searchTerm]);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, shelfFilter, originFilter, referenceFilter, onlyLowStock, activeSubTab]);

  const totalPages = Math.max(1, Math.ceil(filteredWarehouseParts.length / PAGE_SIZE));
  const pagedParts = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredWarehouseParts.slice(start, start + PAGE_SIZE);
  }, [filteredWarehouseParts, page]);

  // Parts grouped for shelf count
  const shelfCountList = useMemo(() => {
    return workshopParts.filter((p) => {
      if (countShelf === 'TODAS') return true;
      return (p.shelf || 'SEM ESTANTE').toUpperCase() === countShelf.toUpperCase();
    });
  }, [workshopParts, countShelf]);

  useEffect(() => {
    if (activeSubTab !== 'shelf_count') return;
    const nextMap: Record<number, number> = {};
    for (const p of shelfCountList) {
      nextMap[p.id] = p.quantity;
    }
    setCountedMap(nextMap);
  }, [activeSubTab, countShelf, shelfCountList]);

  const openCreateModal = (asToIdentify = false) => {
    setEditingPart(null);
    setFormName('');
    setFormCode('');
    setFormModels('');
    setFormQty(asToIdentify ? 1 : 0);
    setFormMinStock(1);
    setFormShelf('');
    setFormRack('');
    setFormBox('');
    setFormOriginType('NOVA');
    setFormOriginRg('');
    setFormReferenceType('');
    setFormInvoiceNumber('');
    setFormEntryDate(getTodayIsoSp());
    setFormSupplier('');
    setFormToIdentify(asToIdentify);
    setFormNotes('');
    setFormPhotoDataUrl('');
    setPartModalOpen(true);
  };

  const openEditModal = (p: WorkshopPart, forceIdentifyNow = false) => {
    setEditingPart(p);
    setFormName(p.name === 'PEÇA A IDENTIFICAR' && forceIdentifyNow ? '' : p.name);
    setFormCode(p.code);
    setFormModels(p.compatible_models);
    setFormQty(p.quantity);
    setFormMinStock(p.min_stock);
    setFormShelf(p.shelf);
    setFormRack(p.rack_level);
    setFormBox(p.box);
    setFormOriginType(p.origin_type === 'RETIRADA' ? 'RETIRADA' : 'NOVA');
    setFormOriginRg(p.origin_rg);
    setFormReferenceType((p.reference_type || '').trim().toUpperCase());
    setFormInvoiceNumber(p.invoice_number || '');
    setFormEntryDate(p.entry_date || '');
    setFormSupplier(p.supplier || '');
    setFormToIdentify(forceIdentifyNow ? false : p.to_identify);
    setFormNotes(p.notes);
    setFormPhotoDataUrl('');
    setPartModalOpen(true);
  };

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFormPhotoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSavePart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formToIdentify && !formName.trim()) {
      showNotice('err', 'Informe o nome da peça.');
      return;
    }
    if (formQty < 0) {
      showNotice('err', 'A quantidade não pode ser negativa.');
      return;
    }
    setSavingPart(true);
    try {
      const payload = {
        name: formName.trim() || (formToIdentify ? 'PEÇA A IDENTIFICAR' : ''),
        code: formCode.trim().toUpperCase(),
        compatible_models: formModels.trim(),
        quantity: Math.max(0, Math.floor(Number(formQty) || 0)),
        min_stock: Math.max(0, Math.floor(Number(formMinStock) || 0)),
        shelf: formShelf.trim(),
        rack_level: formRack.trim(),
        box: formBox.trim(),
        origin_type: formOriginType,
        origin_rg: formOriginType === 'RETIRADA' ? formOriginRg.trim().toUpperCase() : '',
        reference_type: formReferenceType,
        invoice_number: formInvoiceNumber.trim(),
        entry_date: formEntryDate.trim(),
        supplier: formSupplier.trim(),
        to_identify: formToIdentify,
        notes: formNotes.trim(),
      };
      let savedPart: WorkshopPart;
      if (editingPart) {
        const res = await apiFetch<{ part: WorkshopPart }>(`/api/oficina/parts/${editingPart.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        savedPart = res.part;
      } else {
        const res = await apiFetch<{ part: WorkshopPart }>('/api/oficina/parts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedPart = res.part;
      }
      if (formPhotoDataUrl && savedPart?.id) {
        await apiFetch(`/api/oficina/parts/${savedPart.id}/photo`, {
          method: 'POST',
          body: JSON.stringify({ dataUrl: formPhotoDataUrl }),
        });
      }
      if (!savedPart?.to_identify && savedPart?.name?.trim()) {
        onAddPart(savedPart.name.trim());
      }
      setPartModalOpen(false);
      showNotice('ok', editingPart ? 'Peça atualizada com sucesso.' : 'Peça cadastrada com sucesso.');
      await loadWorkshopParts();
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao salvar peça.');
    } finally {
      setSavingPart(false);
    }
  };

  const handleDeletePart = (p: WorkshopPart) => {
    if (!allowDelete) return;
    setConfirmDeletePart(p);
  };

  const executeDeletePart = async () => {
    if (!allowDelete || !confirmDeletePart) return;
    setDeletingPart(true);
    try {
      await apiFetch(`/api/oficina/parts/${confirmDeletePart.id}`, { method: 'DELETE' });
      setConfirmDeletePart(null);
      showNotice('ok', 'Peça removida.');
      await loadWorkshopParts();
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao remover peça.');
    } finally {
      setDeletingPart(false);
    }
  };

  const openMoveModal = (p: WorkshopPart, defaultType: 'ENTRADA' | 'SAIDA' = 'SAIDA') => {
    setMovePart(p);
    setMoveType(defaultType);
    setMoveQty(1);
    setMoveOsId('');
    setMoveInvoiceNumber(defaultType === 'ENTRADA' ? p.invoice_number || '' : '');
    setMoveEntryDate(getTodayIsoSp());
    setMoveReferenceType((p.reference_type || '').trim().toUpperCase());
    setMoveActor(currentUserName);
    setMoveReason('');
  };

  const handleSaveMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movePart) return;
    if (moveType === 'SAIDA' && moveQty > movePart.quantity) {
      showNotice('err', `Estoque não pode ficar negativo (saldo atual: ${movePart.quantity}).`);
      return;
    }
    setSavingMove(true);
    try {
      const selectedOrder = openOrders.find((o) => o.id === moveOsId);
      await apiFetch(`/api/oficina/parts/${movePart.id}/move`, {
        method: 'POST',
        body: JSON.stringify({
          movement_type: moveType,
          quantity: Math.max(0, Math.floor(Number(moveQty) || 0)),
          os_id: selectedOrder?.id || '',
          os_code: selectedOrder?.osOrcamento || selectedOrder?.osReprocesso || '',
          rg: selectedOrder?.rg || '',
          invoice_number: moveType === 'ENTRADA' ? moveInvoiceNumber.trim() : '',
          entry_date: moveType === 'ENTRADA' ? moveEntryDate.trim() : '',
          reference_type: moveReferenceType,
          actor_name: moveActor.trim() || currentUserName,
          reason: moveReason.trim(),
        }),
      });
      setMovePart(null);
      showNotice('ok', `${moveType === 'ENTRADA' ? 'Entrada' : moveType === 'SAIDA' ? 'Saída' : 'Ajuste'} registrada com sucesso.`);
      await loadWorkshopParts();
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro na movimentação.');
    } finally {
      setSavingMove(false);
    }
  };

  const openPartHistory = async (p: WorkshopPart) => {
    setHistoryPart(p);
    setLoadingHistory(true);
    try {
      const res = await apiFetch<{ movements: WorkshopPartMovement[] }>(`/api/oficina/parts/${p.id}/movements`);
      setPartMovements(res.movements || []);
    } catch {
      setPartMovements([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const openPartQrLabel = async (p: WorkshopPart) => {
    const payload = JSON.stringify({
      tipo: 'PECA',
      id: p.id,
      codigo: p.code || `P-${p.id}`,
      nome: p.name,
      endereco: p.address_code || 'SEM-ENDERECO',
    });
    const qrDataUrl = await QRCode.toDataURL(payload, { width: 220, margin: 1 });
    const lines = [
      p.code ? `Código: ${p.code}` : `ID: #${p.id}`,
      p.compatible_models ? `Modelos: ${p.compatible_models}` : '',
      p.origin_type === 'RETIRADA'
        ? `Origem: Retirada${p.origin_rg ? ` · RG ${p.origin_rg}` : ''}`
        : 'Origem: Peça Nova',
    ].filter(Boolean);
    setQrModal({
      mode: 'part',
      title: p.name,
      subtitle: 'ETIQUETA DE PEÇA · OFICINA REFRIMAXX',
      addressCode: p.address_code || 'SEM ENDEREÇO',
      payload,
      extraLines: lines,
      qrDataUrl,
    });
  };

  const openBoxQrLabel = async (addressCode: string) => {
    const cleanAddr = addressCode.trim().toUpperCase();
    const partsInBox = workshopParts.filter((p) => p.address_code.toUpperCase() === cleanAddr);
    const payload = JSON.stringify({
      tipo: 'CAIXA',
      endereco: cleanAddr,
      itens: partsInBox.map((x) => x.code || x.name).slice(0, 10),
    });
    const qrDataUrl = await QRCode.toDataURL(payload, { width: 220, margin: 1 });
    setQrModal({
      mode: 'box',
      title: `CAIXA ${cleanAddr}`,
      subtitle: `ETIQUETA DE CAIXA · ${partsInBox.length} ITEM(NS)`,
      addressCode: cleanAddr,
      payload,
      extraLines: partsInBox.slice(0, 6).map((x) => `• ${x.name}${x.code ? ` (${x.code})` : ''} — Qtd: ${x.quantity}`),
      qrDataUrl,
    });
  };

  const handleDownloadQrPdf = () => {
    if (!qrModal) return;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [100, 60] });
    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.5);
    doc.rect(2, 2, 96, 56);
    doc.addImage(qrModal.qrDataUrl, 'PNG', 5, 9, 32, 32);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(qrModal.subtitle.slice(0, 44), 40, 8);
    doc.setFontSize(11);
    const titleLines = doc.splitTextToSize(qrModal.title.toUpperCase(), 55).slice(0, 2);
    doc.text(titleLines, 40, 14);
    doc.setFillColor(15, 23, 42);
    doc.rect(40, 24, 54, 9, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(11);
    doc.text(qrModal.addressCode, 67, 30, { align: 'center' });
    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    let y = 38;
    for (const line of qrModal.extraLines.slice(0, 4)) {
      doc.text(line.slice(0, 48), 40, y);
      y += 4.2;
    }
    doc.setFontSize(6.5);
    doc.text(`Gerado em ${getTodayIsoSp()} · RefrimaXX 3.0`, 5, 54);
    const safeName = qrModal.addressCode.replace(/[^A-Z0-9_-]/g, '_');
    doc.save(`Etiqueta_QR_${qrModal.mode === 'box' ? 'Caixa' : 'Peca'}_${safeName}.pdf`);
  };

  const handleSaveShelfCount = async () => {
    if (!allowEdit || shelfCountList.length === 0) return;
    setSavingCount(true);
    try {
      const items = shelfCountList.map((p) => ({
        part_id: p.id,
        counted_qty: Math.max(0, Math.floor(Number(countedMap[p.id] ?? p.quantity) || 0)),
      }));
      const res = await apiFetch<{ checked: number; adjusted: number }>('/api/oficina/parts/shelf-count', {
        method: 'POST',
        body: JSON.stringify({ shelf: countShelf, items }),
      });
      showNotice('ok', `Contagem salva: ${res.checked} peça(s) conferida(s), ${res.adjusted} ajustada(s).`);
      await loadWorkshopParts();
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao salvar contagem.');
    } finally {
      setSavingCount(false);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenPart = workshopParts.find((p) => String(p.id) === reqPartId);
    const finalName = chosenPart?.name || reqPartName.trim();
    if (!finalName) {
      showNotice('err', 'Selecione ou digite o nome da peça.');
      return;
    }
    setSavingReq(true);
    try {
      const selectedOrder = openOrders.find((o) => o.id === reqOsId);
      await apiFetch('/api/oficina/parts/requests', {
        method: 'POST',
        body: JSON.stringify({
          part_id: chosenPart?.id || null,
          part_name: finalName,
          quantity: Math.max(1, Math.floor(Number(reqQty) || 1)),
          os_id: selectedOrder?.id || '',
          os_code: selectedOrder?.osOrcamento || selectedOrder?.osReprocesso || '',
          rg: selectedOrder?.rg || '',
          notes: reqNotes.trim(),
        }),
      });
      setReqModalOpen(false);
      setReqPartId('');
      setReqPartName('');
      setReqQty(1);
      setReqOsId('');
      setReqNotes('');
      showNotice('ok', 'Pedido de peça enviado.');
      await Promise.all([loadRequests(), loadWorkshopParts()]);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao criar pedido.');
    } finally {
      setSavingReq(false);
    }
  };

  const handleResolveRequest = async (req: WorkshopPartRequest, status: 'ATENDIDO' | 'CANCELADO', deductStock: boolean) => {
    try {
      const res = await apiFetch<{ ok?: boolean; releasedOrder?: ServiceOrder | null }>(
        `/api/oficina/parts/requests/${req.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ status, deduct_stock: deductStock }),
        }
      );
      if (status === 'ATENDIDO' && res?.releasedOrder) {
        onOrderReleased?.(res.releasedOrder);
        showNotice(
          'ok',
          `Pedido atendido e OS RG ${res.releasedOrder.rg || req.rg} destravada automaticamente para o técnico!`
        );
      } else {
        showNotice('ok', status === 'ATENDIDO' ? 'Pedido marcado como atendido.' : 'Pedido cancelado.');
      }
      await Promise.all([loadRequests(), loadWorkshopParts()]);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao atualizar pedido.');
    }
  };

  const handleExportWarehouseExcel = () => {
    const list = onlyLowStock
      ? workshopParts.filter((p) => !p.to_identify && p.quantity <= p.min_stock)
      : workshopParts;
    const rows = [
      ['Código', 'Nome da Peça', 'Ref. AMB/OAMB', 'Nº Nota', 'Data Entrada', 'Fornecedor', 'Modelos Compatíveis', 'Endereço', 'Estante', 'Prateleira', 'Caixa', 'Origem', 'RG Origem', 'Quantidade', 'Mínimo', 'Situação', 'Observações'],
      ...list.map((p) => [
        p.code,
        p.name,
        p.reference_type || '',
        p.invoice_number || '',
        p.entry_date || '',
        p.supplier || '',
        p.compatible_models,
        p.address_code,
        p.shelf,
        p.rack_level,
        p.box,
        p.origin_type === 'RETIRADA' ? 'Retirada' : 'Nova',
        p.origin_rg,
        p.quantity,
        p.min_stock,
        p.to_identify ? 'A Identificar' : p.quantity <= 0 ? 'Zerado' : p.quantity <= p.min_stock ? 'Estoque Baixo' : 'OK',
        p.notes,
      ]),
    ];
    void exportAoaSheetsToXlsx(
      [{ name: 'Estoque Peças', rows }],
      `estoque_pecas_oficina_${getTodayIsoSp()}.xlsx`
    );
  };

  // Legacy checklist catalog helpers
  const getStockForPart = (partName: string): PartStockInfo => {
    return partsStock[partName] || { quantity: 0, minStock: 0 };
  };

  const filteredChecklistParts = useMemo(() => {
    const q = checklistSearch.trim().toLowerCase();
    return parts.filter((p) => !q || p.toLowerCase().includes(q));
  }, [parts, checklistSearch]);

  const handleCreateChecklistPart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChecklistPartName.trim()) {
      setChecklistErrorMsg('Informe o nome da peça.');
      return;
    }
    const formatted = newChecklistPartName.trim().toUpperCase();
    if (parts.some((p) => p.toUpperCase() === formatted)) {
      setChecklistErrorMsg('Esta peça já está cadastrada no catálogo!');
      return;
    }
    onAddPart(formatted);
    setNewChecklistPartName('');
    setChecklistErrorMsg('');
    setIsChecklistModalOpen(false);
  };

  const addrPreview = formatAddrPreview(formShelf, formRack, formBox);

  return (
    <div className="space-y-4">
      {/* Feedback banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="p-1 rounded hover:bg-black/5">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header + Summary KPIs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center space-x-2 text-blue-700 dark:text-blue-400 font-semibold text-xs mb-1">
              <Boxes className="w-4 h-4" />
              <span>Almoxarifado de Peças da Oficina · Endereçamento E01-P02-C03</span>
            </div>
            <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
              Peças da Oficina
            </h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">
              Controle de peças novas e retiradas de equipamentos, endereço físico, QR por peça/caixa, entradas, saídas por OS e contagem por estante.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportWarehouseExcel}
              className="border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-2 rounded-lg font-semibold text-xs flex items-center gap-1.5"
            >
              <Download className="w-4 h-4 text-emerald-600" />
              <span>Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={() => setReqModalOpen(true)}
              className="border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-amber-900 dark:text-amber-200 px-3 py-2 rounded-lg font-semibold text-xs flex items-center gap-1.5"
            >
              <ClipboardList className="w-4 h-4" />
              <span>Pedir Peça</span>
            </button>
            {allowCreate && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('entries')}
                  className="border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-950/50 text-blue-800 dark:text-blue-200 px-3 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5"
                >
                  <FileCode2 className="w-4 h-4" />
                  <span>Importar XML / Entrada</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateModal(activeSubTab === 'to_identify')}
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  className="text-white px-3.5 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow-sm hover:opacity-95"
                >
                  <Plus className="w-4 h-4" />
                  <span>{activeSubTab === 'to_identify' ? 'Registrar a Identificar' : 'Nova Peça'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Itens / Unidades</div>
            <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {summary.totalItems}{' '}
              <span className="text-xs font-semibold text-slate-500">({summary.totalUnits} un.)</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('stock');
              setOnlyLowStock((v) => !v);
            }}
            className={`p-3 rounded-xl border text-left transition ${
              summary.lowStockCount > 0
                ? 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40'
            }`}
          >
            <div className="text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Estoque Baixo</span>
            </div>
            <div className="text-lg font-extrabold text-rose-700 dark:text-rose-300 tabular-nums mt-0.5">
              {summary.lowStockCount}
              {summary.zeroStockCount > 0 && (
                <span className="text-xs font-semibold ml-1">({summary.zeroStockCount} zerado)</span>
              )}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('to_identify')}
            className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20 text-left hover:border-amber-400 transition"
          >
            <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1">
              <HelpCircle className="w-3.5 h-3.5" />
              <span>A Identificar</span>
            </div>
            <div className="text-lg font-extrabold text-amber-800 dark:text-amber-300 tabular-nums mt-0.5">
              {summary.toIdentifyCount}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('requests')}
            className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/60 dark:bg-indigo-950/20 text-left hover:border-indigo-400 transition"
          >
            <div className="text-xs font-semibold text-indigo-800 dark:text-indigo-300 flex items-center gap-1">
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Pedidos Pendentes</span>
            </div>
            <div className="text-lg font-extrabold text-indigo-800 dark:text-indigo-300 tabular-nums mt-0.5">
              {summary.pendingRequests}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('shelf_count')}
            className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-left hover:border-blue-400 transition col-span-2 sm:col-span-1"
          >
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-blue-600" />
              <span>Estantes Ativas</span>
            </div>
            <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {shelves.length}
            </div>
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
          {[
            { id: 'stock' as const, label: 'Estoque de Peças', icon: Package },
            { id: 'entries' as const, label: 'Entradas (XML / Manual)', icon: FileCode2 },
            { id: 'to_identify' as const, label: `A Identificar (${summary.toIdentifyCount})`, icon: HelpCircle },
            { id: 'shelf_count' as const, label: 'Contagem por Estante', icon: ArrowUpDown },
            { id: 'requests' as const, label: `Pedidos (${summary.pendingRequests})`, icon: ClipboardList },
            { id: 'history' as const, label: 'Histórico', icon: History },
            { id: 'checklist' as const, label: `Checklist Ambev (${parts.length})`, icon: Sparkles },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB: ENTRADAS POR XML / MANUAL */}
      {activeSubTab === 'entries' && (
        <PartsEntryPanel
          workshopParts={workshopParts}
          allowCreate={allowCreate}
          onEntrySaved={async (summaryMsg, names) => {
            for (const nm of names) {
              if (nm.trim()) onAddPart(nm.trim());
            }
            showNotice('ok', summaryMsg);
            await Promise.all([loadWorkshopParts(), loadRecentMovements()]);
          }}
        />
      )}

      {/* TAB 1 & 2: ESTOQUE DE PEÇAS + A IDENTIFICAR */}
      {(activeSubTab === 'stock' || activeSubTab === 'to_identify') && (
        <div className="space-y-4">
          {/* Search & Filters */}
          <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex items-center flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3" />
              <input
                type="text"
                placeholder="Buscar por nome, código, nº nota, fornecedor, AMB/OAMB, RG ou endereço..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-14 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 text-xs font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 rounded bg-slate-100 dark:bg-slate-700 dark:text-slate-200"
                >
                  Limpar
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={referenceFilter}
                onChange={(e) => setReferenceFilter(e.target.value as 'TODAS' | 'AMB' | 'OAMB' | 'SEM_REF')}
                className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="TODAS">Ref: AMB + OAMB</option>
                <option value="AMB">Somente AMB ({summary.ambCount ?? 0})</option>
                <option value="OAMB">Somente OAMB ({summary.oambCount ?? 0})</option>
                <option value="SEM_REF">Sem referência</option>
              </select>

              <select
                value={shelfFilter}
                onChange={(e) => setShelfFilter(e.target.value)}
                className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="TODAS">Todas estantes</option>
                {[...shelves]
                  .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }))
                  .map((s) => (
                    <option key={s} value={s}>
                      Estante {s}
                    </option>
                  ))}
              </select>

              <select
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value)}
                className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="TODAS">Todas origens</option>
                <option value="NOVA">Peça Nova</option>
                <option value="RETIRADA">Retirada de Equip.</option>
              </select>

              {activeSubTab === 'stock' && (
                <button
                  type="button"
                  onClick={() => setOnlyLowStock((v) => !v)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold border flex items-center gap-1.5 transition ${
                    onlyLowStock
                      ? 'bg-rose-600 text-white border-rose-700'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Só Estoque Baixo</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void loadWorkshopParts()}
                className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                title="Atualizar lista"
              >
                <RefreshCw className={`w-4 h-4 ${loadingParts ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {activeSubTab === 'to_identify' && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>
                <strong>Lista "A Identificar":</strong> tire foto da peça desconhecida, informe o endereço (Estante-Prateleira-Caixa) e identifique depois sem perder a localização.
              </span>
              {allowCreate && (
                <button
                  type="button"
                  onClick={() => openCreateModal(true)}
                  className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" />
                  <span>Adicionar Peça a Identificar</span>
                </button>
              )}
            </div>
          )}

          {/* Parts Grid */}
          {pagedParts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <Package className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                {activeSubTab === 'to_identify'
                  ? 'Nenhuma peça pendente de identificação.'
                  : 'Nenhuma peça encontrada com os filtros atuais.'}
              </div>
              {allowCreate && (
                <button
                  type="button"
                  onClick={() => openCreateModal(activeSubTab === 'to_identify')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                >
                  <Plus className="w-4 h-4" />
                  <span>{activeSubTab === 'to_identify' ? 'Registrar Peça a Identificar' : 'Cadastrar Primeira Peça'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {pagedParts.map((p) => {
                const isZero = !p.to_identify && p.quantity <= 0;
                const isLow = !p.to_identify && p.quantity <= p.min_stock;
                return (
                  <div
                    key={p.id}
                    className={`bg-white dark:bg-slate-900 rounded-xl border p-4 flex flex-col justify-between gap-3 transition ${
                      p.to_identify
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50/20'
                        : isZero
                        ? 'border-rose-300 dark:border-rose-800 bg-rose-50/20'
                        : isLow
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-blue-400'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Photo */}
                      <button
                        type="button"
                        onClick={() => {
                          if (p.photo_url) setLightboxUrl(p.photo_url);
                          else if (allowEdit) openEditModal(p);
                        }}
                        className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center text-slate-400 hover:opacity-90"
                        title={p.photo_url ? 'Ver foto ampliada' : 'Adicionar foto'}
                      >
                        {p.photo_url ? (
                          <img src={p.photo_url} alt={p.name} className="w-full h-full object-cover" />
                        ) : (
                          <Camera className="w-6 h-6" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 break-words leading-snug">
                            {p.name}
                          </h4>
                          {p.code && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-xs font-bold shrink-0">
                              {p.code}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 font-mono font-bold">
                            <MapPin className="w-3 h-3" />
                            {p.address_code || 'Sem endereço'}
                          </span>
                          {p.reference_type && (
                            <span
                              className={`px-2 py-0.5 rounded font-mono font-bold ${
                                p.reference_type.toUpperCase().startsWith('OAMB')
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
                                  : p.reference_type.toUpperCase().startsWith('AMB')
                                  ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {p.reference_type}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              p.origin_type === 'RETIRADA'
                                ? 'bg-purple-100 dark:bg-purple-950/50 text-purple-800 dark:text-purple-200'
                                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                            }`}
                          >
                            {p.origin_type === 'RETIRADA'
                              ? `Retirada${p.origin_rg ? ` · RG ${p.origin_rg}` : ''}`
                              : 'Nova'}
                          </span>
                        </div>

                        {(p.invoice_number || p.entry_date || p.supplier) && (
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                            {[
                              p.invoice_number ? `NF ${p.invoice_number}` : '',
                              p.entry_date
                                ? /^\d{4}-\d{2}-\d{2}$/.test(p.entry_date.slice(0, 10))
                                  ? p.entry_date.slice(0, 10).split('-').reverse().join('/')
                                  : p.entry_date
                                : '',
                              p.supplier || '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}

                        {p.compatible_models && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            <strong>Modelos:</strong> {p.compatible_models}
                          </p>
                        )}
                        {p.notes && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                            {p.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Quantity + Status Row */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-bold text-slate-600 dark:text-slate-300">
                          Qtd:{' '}
                          <span className="text-base font-extrabold text-slate-900 dark:text-white tabular-nums">
                            {p.quantity}
                          </span>
                        </span>
                        <span className="text-slate-400">|</span>
                        <span className="text-slate-500 dark:text-slate-400 font-semibold">
                          Mín: {p.min_stock}
                        </span>
                      </div>

                      {p.to_identify ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 text-xs font-bold">
                          A Identificar
                        </span>
                      ) : isZero ? (
                        <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 text-xs font-bold">
                          Zerado
                        </span>
                      ) : isLow ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 text-xs font-bold">
                          Estoque Baixo
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1">
                          <PackageCheck className="w-3.5 h-3.5" />
                          OK
                        </span>
                      )}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {p.to_identify && allowEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(p, true)}
                          className="flex-1 px-2.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center justify-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Identificar Agora</span>
                        </button>
                      )}
                      {!p.to_identify && allowEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openMoveModal(p, 'ENTRADA')}
                            className="px-2.5 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 font-bold text-xs flex items-center gap-1"
                          >
                            <ArrowDownCircle className="w-3.5 h-3.5" />
                            <span>Entrada</span>
                          </button>
                          <button
                            type="button"
                            disabled={p.quantity <= 0}
                            onClick={() => openMoveModal(p, 'SAIDA')}
                            className="px-2.5 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 text-blue-800 dark:text-blue-200 font-bold text-xs flex items-center gap-1 disabled:opacity-40"
                          >
                            <ArrowUpCircle className="w-3.5 h-3.5" />
                            <span>Saída OS</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void openPartQrLabel(p)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1"
                        title="Etiqueta QR desta peça"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>QR Peça</span>
                      </button>
                      {p.address_code && (
                        <button
                          type="button"
                          onClick={() => void openBoxQrLabel(p.address_code)}
                          className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1"
                          title={`Etiqueta QR da caixa ${p.address_code}`}
                        >
                          <Boxes className="w-3.5 h-3.5" />
                          <span>QR Caixa</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void openPartHistory(p)}
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                        title="Histórico de movimentações"
                      >
                        <History className="w-3.5 h-3.5" />
                      </button>
                      {allowEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                          title="Editar peça"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {allowDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeletePart(p)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-600"
                          title="Excluir peça"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-semibold">
                Página {page} de {totalPages} · {filteredWarehouseParts.length} peça(s)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold disabled:opacity-40 flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold disabled:opacity-40 flex items-center gap-1"
                >
                  Próxima
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CONTAGEM POR ESTANTE */}
      {activeSubTab === 'shelf_count' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Contagem Física por Estante
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Selecione uma estante, confira a quantidade real de cada caixa e salve. Diferenças geram ajuste automático no histórico (nunca negativo).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={countShelf}
                onChange={(e) => setCountShelf(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
              >
                <option value="TODAS">Todas as Estantes</option>
                {[...shelves]
                  .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }))
                  .map((s) => (
                    <option key={s} value={s}>
                      Estante {s}
                    </option>
                  ))}
              </select>
              {allowEdit && (
                <button
                  type="button"
                  disabled={savingCount || shelfCountList.length === 0}
                  onClick={() => void handleSaveShelfCount()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingCount ? 'Salvando...' : 'Salvar Contagem'}</span>
                </button>
              )}
            </div>
          </div>

          {shelfCountList.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Nenhuma peça cadastrada nesta estante.
            </div>
          ) : (
            <div className="space-y-2">
              {shelfCountList.map((p) => {
                const counted = countedMap[p.id] ?? p.quantity;
                const diff = counted - p.quantity;
                return (
                  <div
                    key={p.id}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      diff !== 0
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 font-mono text-xs font-bold">
                          {p.address_code || 'Sem endereço'}
                        </span>
                        <span className="text-sm font-bold text-slate-900 dark:text-white">{p.name}</span>
                        {p.code && <span className="text-xs font-mono text-slate-500">({p.code})</span>}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Sistema: <strong>{p.quantity} un.</strong> · Mínimo: {p.min_stock}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Contado:</span>
                      <button
                        type="button"
                        disabled={!allowEdit || counted <= 0}
                        onClick={() => setCountedMap((m) => ({ ...m, [p.id]: Math.max(0, counted - 1) }))}
                        className="w-9 h-9 rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center disabled:opacity-40"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        disabled={!allowEdit}
                        value={counted}
                        onChange={(e) =>
                          setCountedMap((m) => ({
                            ...m,
                            [p.id]: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-16 text-center py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-extrabold text-sm"
                      />
                      <button
                        type="button"
                        disabled={!allowEdit}
                        onClick={() => setCountedMap((m) => ({ ...m, [p.id]: counted + 1 }))}
                        className="w-9 h-9 rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center disabled:opacity-40"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                      {diff !== 0 && (
                        <span
                          className={`px-2 py-1 rounded text-xs font-extrabold ${
                            diff > 0
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                          }`}
                        >
                          {diff > 0 ? `+${diff}` : diff}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PEDIDOS DE PEÇAS */}
      {activeSubTab === 'requests' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Pedidos de Peças dos Técnicos
            </h3>
            <button
              type="button"
              onClick={() => setReqModalOpen(true)}
              className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Novo Pedido</span>
            </button>
          </div>
          {partRequests.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Nenhum pedido de peça registrado.
            </div>
          ) : (
            <div className="space-y-2.5">
              {partRequests.map((r) => (
                <div
                  key={r.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-bold ${
                          r.status === 'PENDENTE'
                            ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                            : r.status === 'ATENDIDO'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {r.status}
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {r.quantity}x {r.part_name}
                      </span>
                      {r.os_code && (
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 font-mono font-bold">
                          OS {r.os_code}
                        </span>
                      )}
                      {r.rg && <span className="font-mono text-slate-500">RG {r.rg}</span>}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Pedido por <strong>{r.requested_by}</strong> em {r.requested_at}
                      {r.notes ? ` · ${r.notes}` : ''}
                    </div>
                    {r.resolved_by && (
                      <div className="text-slate-400">
                        Resolvido por {r.resolved_by} em {r.resolved_at}
                      </div>
                    )}
                  </div>
                  {r.status === 'PENDENTE' && allowEdit && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {r.part_id && (
                        <button
                          type="button"
                          onClick={() => void handleResolveRequest(r, 'ATENDIDO', true)}
                          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
                        >
                          Atender + Baixar Estoque
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleResolveRequest(r, 'ATENDIDO', false)}
                        className="px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 font-bold text-xs hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                      >
                        Marcar Atendido
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveRequest(r, 'CANCELADO', false)}
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-100"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: HISTÓRICO DE MOVIMENTAÇÕES */}
      {activeSubTab === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Histórico de Entradas, Saídas e Ajustes
            </h3>
            <button
              type="button"
              onClick={() => void loadRecentMovements()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar
            </button>
          </div>
          {recentMovements.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Nenhuma movimentação registrada ainda.
            </div>
          ) : (
            <div className="space-y-2">
              {recentMovements.map((m) => (
                <div
                  key={m.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-extrabold ${
                          m.movement_type === 'ENTRADA'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                            : m.movement_type === 'SAIDA'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                        }`}
                      >
                        {m.movement_type} ({m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta})
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white text-sm">
                        {m.part_name || `Peça #${m.part_id}`}
                      </span>
                      {m.address_code && (
                        <span className="font-mono text-blue-700 dark:text-blue-300">{m.address_code}</span>
                      )}
                      {m.reference_type && (
                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                          {m.reference_type}
                        </span>
                      )}
                      {m.invoice_number && (
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          NF {m.invoice_number}
                        </span>
                      )}
                      {m.os_code && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 font-mono font-bold">
                          OS {m.os_code}
                        </span>
                      )}
                      {m.rg && <span className="font-mono text-slate-500">RG {m.rg}</span>}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Quem pegou/registrou: <strong>{m.actor_name}</strong> · Saldo após: <strong>{m.qty_after}</strong>
                      {m.entry_date ? ` · Data: ${m.entry_date}` : ''}
                      {m.reason ? ` · ${m.reason}` : ''}
                    </div>
                  </div>
                  <div className="text-slate-400 font-mono shrink-0">{m.created_at}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: CATÁLOGO CHECKLIST AMBEV (Preservado integralmente) */}
      {activeSubTab === 'checklist' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex items-center flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3" />
              <input
                type="text"
                placeholder="Buscar componente na lista oficial do Checklist Ambev..."
                value={checklistSearch}
                onChange={(e) => setChecklistSearch(e.target.value)}
                className="w-full pl-9 pr-14 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              />
            </div>
            {canManageParts && (
              <button
                type="button"
                onClick={() => {
                  setChecklistErrorMsg('');
                  setIsChecklistModalOpen(true);
                }}
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
                className="text-white px-3.5 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Novo Item Checklist</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredChecklistParts.map((part, idx) => {
              const stock = getStockForPart(part);
              return (
                <div
                  key={`${part}-${idx}`}
                  className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="w-8 h-8 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 rounded-lg flex items-center justify-center font-bold text-xs shrink-0">
                        #{idx + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100 uppercase break-words">
                          {part}
                        </h4>
                        <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1">
                          <Tag className="w-3 h-3" />
                          <span>Item do Checklist</span>
                        </p>
                      </div>
                    </div>
                    {canManageParts && (
                      <button
                        type="button"
                        onClick={() => onRemovePart(part)}
                        className="p-1.5 text-slate-300 hover:text-rose-600 rounded-lg"
                        title="Remover da lista"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  {features.partsInventory && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-500">Qtd:</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!canManageParts}
                          value={stock.quantity}
                          onChange={(e) =>
                            onUpdatePartStock(part, {
                              ...stock,
                              quantity: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-14 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded py-1 font-bold"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-500">Mín:</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!canManageParts}
                          value={stock.minStock}
                          onChange={(e) =>
                            onUpdatePartStock(part, {
                              ...stock,
                              minStock: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-14 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded py-1 font-bold"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODAL: CADASTRAR / EDITAR PEÇA */}
      {partModalOpen && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold">
                  {editingPart ? 'Editar Peça da Oficina' : formToIdentify ? 'Registrar Peça a Identificar' : 'Cadastrar Nova Peça'}
                </h3>
                <p className="text-xs text-amber-200">
                  Endereço padrão: Estante-Prateleira-Caixa (ex: E01-P02-C03)
                </p>
              </div>
              <button type="button" onClick={() => setPartModalOpen(false)} className="p-1.5 rounded-lg hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePart} className="p-5 space-y-4 overflow-y-auto text-xs">
              {/* Photo + A identificar */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-20 h-20 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                    {formPhotoDataUrl || editingPart?.photo_url ? (
                      <img
                        src={formPhotoDataUrl || editingPart?.photo_url}
                        alt="Foto da peça"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Camera className="w-7 h-7 text-slate-400" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handlePhotoFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 font-bold text-xs flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4 text-blue-600" />
                      <span>Tirar / Escolher Foto</span>
                    </button>
                    <label className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={formToIdentify}
                        onChange={(e) => setFormToIdentify(e.target.checked)}
                        className="w-4 h-4 accent-amber-600"
                      />
                      <span>Colocar na lista "A Identificar"</span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold uppercase text-slate-500 mb-1">
                    Nome da Peça {!formToIdentify && '*'}
                  </label>
                  <input
                    type="text"
                    required={!formToIdentify}
                    placeholder={formToIdentify ? 'Opcional (será salvo como Peça a Identificar)' : 'Ex: Controlador Full Gauge / Gaxeta VN50'}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Código</label>
                  <input
                    type="text"
                    placeholder="Ex: CTRL-01"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">
                  Modelos Compatíveis
                </label>
                <input
                  type="text"
                  placeholder="Ex: VN50, VB40, VRS16, VISA COOLER..."
                  value={formModels}
                  onChange={(e) => setFormModels(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>

              {/* Address Estante-Prateleira-Caixa */}
              <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold uppercase text-blue-900 dark:text-blue-200">
                    Endereço Físico (Estante-Prateleira-Caixa)
                  </span>
                  <span className="px-2.5 py-0.5 rounded bg-slate-900 text-white font-mono text-xs font-bold">
                    {addrPreview || 'E01-P02-C03'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Estante</label>
                    <input
                      type="text"
                      placeholder="1 ou E01"
                      value={formShelf}
                      onChange={(e) => setFormShelf(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Prateleira</label>
                    <input
                      type="text"
                      placeholder="2 ou P02"
                      value={formRack}
                      onChange={(e) => setFormRack(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Caixa</label>
                    <input
                      type="text"
                      placeholder="3 ou C03"
                      value={formBox}
                      onChange={(e) => setFormBox(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono uppercase"
                    />
                  </div>
                </div>
              </div>

              {/* Quantity, Min Stock, Origin */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Quantidade</label>
                  <input
                    type="number"
                    min={0}
                    value={formQty}
                    onChange={(e) => setFormQty(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Estoque Mínimo</label>
                  <input
                    type="number"
                    min={0}
                    value={formMinStock}
                    onChange={(e) => setFormMinStock(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-bold uppercase text-slate-500 mb-1">Origem da Peça</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFormOriginType('NOVA')}
                      className={`py-2.5 rounded-lg font-bold border text-xs ${
                        formOriginType === 'NOVA'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Peça Nova
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormOriginType('RETIRADA')}
                      className={`py-2.5 rounded-lg font-bold border text-xs ${
                        formOriginType === 'RETIRADA'
                          ? 'bg-purple-600 text-white border-purple-600'
                          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Retirada Equip.
                    </button>
                  </div>
                </div>
              </div>

              {formOriginType === 'RETIRADA' && (
                <div>
                  <label className="block font-bold uppercase text-purple-700 dark:text-purple-300 mb-1">
                    RG do Equipamento de Origem
                  </label>
                  <input
                    type="text"
                    placeholder="Informe o RG da máquina de onde a peça foi retirada"
                    value={formOriginRg}
                    onChange={(e) => setFormOriginRg(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-purple-300 dark:border-purple-700 bg-white dark:bg-slate-800 text-sm font-mono uppercase"
                  />
                </div>
              )}

              {/* Referência AMB / OAMB + Nota Fiscal + Data + Fornecedor */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Ref. AMB / OAMB</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      placeholder="Ex: AMB12345"
                      value={formReferenceType}
                      onChange={(e) => setFormReferenceType(e.target.value.toUpperCase().slice(0, 60))}
                      className="flex-1 min-w-0 px-2.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold uppercase"
                    />
                    {(['AMB', 'OAMB'] as const).map((prefix) => (
                      <button
                        key={prefix}
                        type="button"
                        onClick={() => {
                          const cur = (formReferenceType || '').trim().toUpperCase();
                          const rest = cur.startsWith('OAMB') ? cur.slice(4) : cur.startsWith('AMB') ? cur.slice(3) : cur;
                          setFormReferenceType(`${prefix}${rest}`.slice(0, 60));
                        }}
                        className="px-1.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
                      >
                        {prefix}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Nº da Nota</label>
                  <input
                    type="text"
                    placeholder="Ex: 14582"
                    value={formInvoiceNumber}
                    onChange={(e) => setFormInvoiceNumber(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Data Entrada</label>
                  <input
                    type="date"
                    value={formEntryDate}
                    onChange={(e) => setFormEntryDate(e.target.value)}
                    className="w-full px-2.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Fornecedor</label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={formSupplier}
                    onChange={(e) => setFormSupplier(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">Observações</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Detalhes técnicos, voltagem, condição..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPartModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPart}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingPart ? 'Salvando...' : 'Salvar Peça'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ENTRADA / SAÍDA DE PEÇA (LIGADA À OS) */}
      {movePart && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-50 flex items-center justify-center p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="px-5 py-4 text-white flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-base font-bold truncate">Movimentar Estoque</h3>
                <p className="text-xs text-amber-200 truncate">
                  {movePart.name} · Saldo atual: {movePart.quantity} un.
                </p>
              </div>
              <button type="button" onClick={() => setMovePart(null)} className="p-1.5 rounded-lg hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveMove} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2">
                {(['ENTRADA', 'SAIDA', 'AJUSTE'] as const).map((mt) => (
                  <button
                    key={mt}
                    type="button"
                    onClick={() => setMoveType(mt)}
                    className={`py-2.5 rounded-lg font-bold border ${
                      moveType === mt
                        ? mt === 'ENTRADA'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : mt === 'SAIDA'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-amber-600 text-white border-amber-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {mt === 'ENTRADA' ? '+ Entrada' : mt === 'SAIDA' ? '- Saída' : 'Ajuste'}
                  </button>
                ))}
              </div>

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">
                  {moveType === 'AJUSTE' ? 'Novo Saldo Final' : 'Quantidade'}
                </label>
                <input
                  type="number"
                  min={moveType === 'AJUSTE' ? 0 : 1}
                  max={moveType === 'SAIDA' ? movePart.quantity : undefined}
                  value={moveQty}
                  onChange={(e) => setMoveQty(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-base font-extrabold"
                />
                {moveType === 'SAIDA' && (
                  <p className="text-slate-500 mt-1">
                    Saldo após saída: <strong>{Math.max(0, movePart.quantity - moveQty)} un.</strong> (nunca fica negativo)
                  </p>
                )}
              </div>

              {moveType === 'ENTRADA' && (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-bold uppercase text-slate-500 mb-1">Nº da Nota</label>
                    <input
                      type="text"
                      placeholder="Ex: 14582"
                      value={moveInvoiceNumber}
                      onChange={(e) => setMoveInvoiceNumber(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold uppercase text-slate-500 mb-1">Data</label>
                    <input
                      type="date"
                      value={moveEntryDate}
                      onChange={(e) => setMoveEntryDate(e.target.value)}
                      className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold uppercase text-slate-500 mb-1">Ref. AMB/OAMB</label>
                    <input
                      type="text"
                      placeholder="Ex: AMB12345"
                      value={moveReferenceType}
                      onChange={(e) => setMoveReferenceType(e.target.value.toUpperCase().slice(0, 60))}
                      className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold uppercase"
                    />
                  </div>
                </div>
              )}

              {moveType === 'SAIDA' && (
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">
                    Vincular à OS (Opcional)
                  </label>
                  <select
                    value={moveOsId}
                    onChange={(e) => setMoveOsId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                  >
                    <option value="">Sem vínculo de OS</option>
                    {[...openOrders]
                      .sort((a, b) =>
                        (a.osOrcamento || a.osReprocesso || a.rg || '').localeCompare(
                          b.osOrcamento || b.osReprocesso || b.rg || '',
                          'pt-BR',
                          { numeric: true, sensitivity: 'base' }
                        )
                      )
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          OS {o.osOrcamento || o.osReprocesso || 'S/N'} · RG {o.rg || '-'} · {o.modelo || o.marca || ''}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">
                  Quem pegou / responsável
                </label>
                <input
                  type="text"
                  value={moveActor}
                  onChange={(e) => setMoveActor(e.target.value)}
                  placeholder="Nome do técnico ou responsável"
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">Motivo / Observação</label>
                <input
                  type="text"
                  value={moveReason}
                  onChange={(e) => setMoveReason(e.target.value)}
                  placeholder="Ex: Troca na bancada, reposição de compra..."
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setMovePart(null)}
                  className="px-4 py-2.5 rounded-xl font-bold text-slate-600 dark:text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingMove}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  {savingMove ? 'Registrando...' : 'Confirmar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: HISTÓRICO INDIVIDUAL DA PEÇA */}
      {historyPart && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-50 flex items-center justify-center p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="px-5 py-3.5 text-white flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">Histórico: {historyPart.name}</h3>
                <p className="text-xs text-amber-200">
                  {historyPart.address_code || 'Sem endereço'} · Saldo atual: {historyPart.quantity} un.
                </p>
              </div>
              <button type="button" onClick={() => setHistoryPart(null)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2 text-xs">
              {loadingHistory ? (
                <div className="py-8 text-center text-slate-500">Carregando histórico...</div>
              ) : partMovements.length === 0 ? (
                <div className="py-8 text-center text-slate-500">Nenhuma movimentação registrada para esta peça.</div>
              ) : (
                partMovements.map((m) => (
                  <div key={m.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-extrabold ${
                          m.movement_type === 'ENTRADA'
                            ? 'bg-emerald-100 text-emerald-800'
                            : m.movement_type === 'SAIDA'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {m.movement_type} ({m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}) → Saldo {m.qty_after}
                      </span>
                      <span className="font-mono text-slate-400">{m.created_at}</span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Por <strong>{m.actor_name}</strong>
                      {m.reference_type ? ` · ${m.reference_type}` : ''}
                      {m.invoice_number ? ` · NF ${m.invoice_number}` : ''}
                      {m.os_code ? ` · OS ${m.os_code}` : ''}
                      {m.rg ? ` · RG ${m.rg}` : ''}
                      {m.reason ? ` · ${m.reason}` : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ETIQUETA QR (PEÇA OU CAIXA) */}
      {qrModal && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-50 flex items-center justify-center p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="px-5 py-3.5 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <QrCode className="w-4 h-4 text-amber-300" />
                <span>{qrModal.mode === 'box' ? 'Etiqueta QR da Caixa' : 'Etiqueta QR da Peça'}</span>
              </h3>
              <button type="button" onClick={() => setQrModal(null)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="border-2 border-slate-900 rounded-xl p-4 bg-white text-slate-900 flex items-center gap-4">
                <img src={qrModal.qrDataUrl} alt="QR Code" className="w-28 h-28 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {qrModal.subtitle}
                  </div>
                  <div className="text-sm font-extrabold leading-tight break-words">
                    {qrModal.title}
                  </div>
                  <div className="inline-block px-2.5 py-1 rounded bg-slate-900 text-white font-mono text-sm font-extrabold">
                    {qrModal.addressCode}
                  </div>
                  <div className="space-y-0.5 text-[11px] text-slate-700">
                    {qrModal.extraLines.map((l, i) => (
                      <div key={i} className="truncate">
                        {l}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQrModal(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={handleDownloadQrPdf}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>Baixar Etiqueta PDF (100x60mm)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NOVO PEDIDO DE PEÇA */}
      {reqModalOpen && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-50 flex items-center justify-center p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="px-5 py-3.5 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Pedir Peça</h3>
              <button type="button" onClick={() => setReqModalOpen(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateRequest} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">Peça do Estoque</label>
                <select
                  value={reqPartId}
                  onChange={(e) => setReqPartId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                >
                  <option value="">Outra peça (digitar abaixo)</option>
                  {[...workshopParts]
                    .filter((p) => !p.to_identify)
                    .sort((a, b) =>
                      (a.name || '').localeCompare(b.name || '', 'pt-BR', { numeric: true, sensitivity: 'base' })
                    )
                    .map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name} ({p.address_code || 'S/E'}) — Saldo: {p.quantity}
                      </option>
                    ))}
                </select>
              </div>
              {!reqPartId && (
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Nome da Peça *</label>
                  <input
                    type="text"
                    required
                    value={reqPartName}
                    onChange={(e) => setReqPartName(e.target.value)}
                    placeholder="Ex: Compressor 1/3 220V"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Quantidade</label>
                  <input
                    type="number"
                    min={1}
                    value={reqQty}
                    onChange={(e) => setReqQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">OS (Opcional)</label>
                  <select
                    value={reqOsId}
                    onChange={(e) => setReqOsId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    <option value="">Sem OS</option>
                    {[...openOrders]
                      .sort((a, b) =>
                        (a.osOrcamento || a.osReprocesso || a.rg || '').localeCompare(
                          b.osOrcamento || b.osReprocesso || b.rg || '',
                          'pt-BR',
                          { numeric: true, sensitivity: 'base' }
                        )
                      )
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          OS {o.osOrcamento || o.osReprocesso || 'S/N'} · RG {o.rg || '-'}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">Observação</label>
                <input
                  type="text"
                  value={reqNotes}
                  onChange={(e) => setReqNotes(e.target.value)}
                  placeholder="Urgência, detalhe do modelo..."
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button type="button" onClick={() => setReqModalOpen(false)} className="px-4 py-2 font-bold text-slate-600">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingReq}
                  className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-50"
                >
                  {savingReq ? 'Enviando...' : 'Enviar Pedido'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: FOTO AMPLIADA */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl('')}
          className="fixed inset-0 bg-slate-950/85 z-[80] flex items-center justify-center p-4"
        >
          <img
            src={lightboxUrl}
            alt="Foto da peça"
            className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl border border-white/20"
          />
        </div>
      )}

      {/* MODAL LEGADO: NOVO ITEM CHECKLIST AMBEV */}
      {isChecklistModalOpen && canManageParts && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="text-white px-6 py-4 flex items-center justify-between">
              <h3 className="text-base font-bold">Novo Item no Checklist</h3>
              <button type="button" onClick={() => setIsChecklistModalOpen(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateChecklistPart} className="p-5 space-y-4">
              {checklistErrorMsg && (
                <div className="flex items-center gap-2 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{checklistErrorMsg}</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Nome do Componente</label>
                <input
                  type="text"
                  required
                  value={newChecklistPartName}
                  onChange={(e) => setNewChecklistPartName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setIsChecklistModalOpen(false)} className="px-4 py-2 text-xs font-bold">
                  Cancelar
                </button>
                <button type="submit" className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold">
                  Salvar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDeletePart && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-rose-600 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-base font-bold">Confirmar exclusão de peça</h3>
              </div>
              <button
                type="button"
                disabled={deletingPart}
                onClick={() => setConfirmDeletePart(null)}
                className="p-1 rounded hover:bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-700 dark:text-slate-200">
                Remover a peça{' '}
                <strong className="font-bold text-slate-900 dark:text-white">
                  &ldquo;{confirmDeletePart.name}&rdquo;
                </strong>{' '}
                do estoque da Oficina? Esta ação não pode ser desfeita.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deletingPart}
                  onClick={() => setConfirmDeletePart(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deletingPart}
                  onClick={() => void executeDeletePart()}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold"
                >
                  {deletingPart ? 'Removendo...' : 'Sim, remover peça'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
