import React, { useState, useEffect, useRef } from 'react';
import {
  AppConfig,
  CustomOficinaTab,
  CustomOficinaTabColor,
  CUSTOM_OFICINA_TAB_COLORS,
  OperationalStage,
  OPERATIONAL_STAGES,
  OrderPauseReason,
  ORDER_PAUSE_REASONS,
  DEFAULT_CONFIG,
  DEFAULT_THEME_COLORS,
  DEFAULT_SITUATION_COLORS,
  DEFAULT_FEATURE_TOGGLES,
  DEFAULT_TECHNICIANS,
  DEFAULT_REFRIGERATION_CHECKLIST,
  DEFAULT_QR_LABEL_TYPES,
  DEFAULT_OFICINA_COLUMNS,
  DEFAULT_CHECKLIST_PDF_CONFIG,
  DEFAULT_TECHNICIAN_PERMISSIONS,
  FeatureTogglesConfig,
  SituationColorsConfig,
  TechnicianPermissionsConfig,
} from '../types';
import { mergeOficinaColumns } from '../utils/storageMigration';
import {
  X,
  Settings,
  Plus,
  Trash2,
  Check,
  RotateCcw,
  AlertCircle,
  Edit2,
  Sliders,
  Palette,
  ImagePlus,
  ToggleRight,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  UserCheck,
  Database,
  Download,
  Layers,
} from 'lucide-react';
import { apiFetch, buildAuthenticatedFileUrl } from '../../lib/api';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: AppConfig;
  focusSection?: 'custom_tabs' | null;
  onSaveConfig: (
    newConfig: AppConfig,
    renames?: { field: ListCategoryKey; from: string; to: string }[]
  ) => void;
}

export type ListCategoryKey =
  | 'pareceres'
  | 'statusList'
  | 'situacoes'
  | 'statusChecklistList'
  | 'cdds'
  | 'marcas'
  | 'modelos'
  | 'technicians'
  | 'refrigerationChecklistItems'
  | 'qrLabelTypes';

const CATEGORY_LABELS: { key: ListCategoryKey; title: string; preserveCase?: boolean }[] = [
  { key: 'pareceres', title: 'Pareceres Técnicos' },
  { key: 'situacoes', title: 'Situação / Status (Principal)' },
  { key: 'statusChecklistList', title: 'Checklist' },
  { key: 'statusList', title: 'Status OS (Opcional / Legado)' },
  { key: 'cdds', title: 'CDDs Disponíveis' },
  { key: 'marcas', title: 'Logo' },
  { key: 'modelos', title: 'Modelos Padrão' },
  { key: 'technicians', title: 'Técnicos Responsáveis' },
  { key: 'refrigerationChecklistItems', title: 'Itens Checklist Refrigeração', preserveCase: true },
  { key: 'qrLabelTypes', title: 'Tipos p/ Etiqueta QR' },
];

const SITUATION_COLOR_LABELS: { key: keyof SituationColorsConfig; label: string }[] = [
  { key: 'aberto', label: 'Pendente / Em Aberto' },
  { key: 'analise', label: 'Abrir OS Orçamento / Análise' },
  { key: 'retorno', label: 'Ag. Retorno MTF / Aprovação' },
  { key: 'pecas', label: 'Aguardando Peças' },
  { key: 'naoIntegrou', label: 'Não Integrou' },
  { key: 'andamento', label: 'Em Andamento / Execução' },
  { key: 'reprocesso', label: 'Abrir OS Reprocesso / Reprocesso' },
  { key: 'teste', label: 'Em Testes Finais' },
  { key: 'conferencia', label: 'Aguardando Conferência (Técnico)' },
  { key: 'conferenciaEscritorio', label: 'Conferência (Escritório / PC)' },
  { key: 'conferido', label: 'Conferido (Aguardando Concluir)' },
  { key: 'concluido', label: 'Encerrado / Concluído' },
  { key: 'sucata', label: 'Cancelado / Sucata' },
];

const THEME_PRESETS = [
  { name: 'Padrão (Azul & Âmbar)', headerBg: '#1e3a5f', accentColor: '#f59e0b', pageBg: '#f1f5f9' },
  { name: 'Grafite & Esmeralda', headerBg: '#1e293b', accentColor: '#10b981', pageBg: '#f8fafc' },
  { name: 'Azul Corporativo', headerBg: '#0f2942', accentColor: '#0284c7', pageBg: '#f0f9ff' },
  { name: 'Industrial Escuro', headerBg: '#18181b', accentColor: '#ea580c', pageBg: '#f4f4f5' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  focusSection = null,
  onSaveConfig,
}) => {
  const [localConfig, setLocalConfig] = useState<AppConfig>(config);
  const customTabsSectionRef = useRef<HTMLDivElement | null>(null);
  const customTabLabelInputRef = useRef<HTMLInputElement | null>(null);
  const [editingCustomTabId, setEditingCustomTabId] = useState<string | null>(null);
  const [tabDraftLabel, setTabDraftLabel] = useState('');
  const [tabDraftColor, setTabDraftColor] = useState<CustomOficinaTabColor>('blue');
  const [tabDraftSituacao, setTabDraftSituacao] = useState('');
  const [tabDraftCustomSituacao, setTabDraftCustomSituacao] = useState('');
  const [tabDraftEtapa, setTabDraftEtapa] = useState<OperationalStage | ''>('');
  const [tabDraftMotivoParada, setTabDraftMotivoParada] = useState<OrderPauseReason | ''>('');
  const [newItem, setNewItem] = useState<{ type: ListCategoryKey; value: string }>({
    type: 'pareceres',
    value: '',
  });
  const [editingItem, setEditingItem] = useState<{
    key: ListCategoryKey;
    index: number;
    value: string;
    original: string;
  } | null>(null);
  const [propagateRename, setPropagateRename] = useState(true);
  const [pendingRenames, setPendingRenames] = useState<
    { field: ListCategoryKey; from: string; to: string }[]
  >([]);
  const [feedback, setFeedback] = useState<string>('');
  const [unifiedBackupBusy, setUnifiedBackupBusy] = useState(false);
  const [unifiedBackupStatus, setUnifiedBackupStatus] = useState<{
    ok: boolean;
    message: string;
    filename?: string;
  } | null>(null);

  const resetCustomTabDraft = () => {
    setEditingCustomTabId(null);
    setTabDraftLabel('');
    setTabDraftColor('blue');
    setTabDraftSituacao('');
    setTabDraftCustomSituacao('');
    setTabDraftEtapa('');
    setTabDraftMotivoParada('');
  };

  useEffect(() => {
    if (isOpen) {
      setLocalConfig({
        ...DEFAULT_CONFIG,
        ...config,
        cdds: [...(config.cdds || DEFAULT_CONFIG.cdds)],
        pareceres: [...(config.pareceres || DEFAULT_CONFIG.pareceres)],
        statusList: [...(config.statusList || DEFAULT_CONFIG.statusList)],
        statusChecklistList: [...(config.statusChecklistList || DEFAULT_CONFIG.statusChecklistList)],
        situacoes: [...(config.situacoes || DEFAULT_CONFIG.situacoes)],
        marcas: [...(config.marcas || DEFAULT_CONFIG.marcas)],
        modelos: [...(config.modelos || DEFAULT_CONFIG.modelos)],
        technicians: [...(config.technicians || DEFAULT_TECHNICIANS)],
        refrigerationChecklistItems: [
          ...(config.refrigerationChecklistItems || DEFAULT_REFRIGERATION_CHECKLIST),
        ],
        qrLabelTypes: [...(config.qrLabelTypes || DEFAULT_QR_LABEL_TYPES)],
        bloquearOsDuplicada: config.bloquearOsDuplicada ?? true,
        itensPorPaginaPadrao: config.itensPorPaginaPadrao || 15,
        tituloSistema: config.tituloSistema || DEFAULT_CONFIG.tituloSistema,
        subtituloSistema: config.subtituloSistema || DEFAULT_CONFIG.subtituloSistema,
        customLogo: config.customLogo || '',
        themeColors: {
          ...DEFAULT_THEME_COLORS,
          ...(config.themeColors || {}),
        },
        situationColors: {
          ...DEFAULT_SITUATION_COLORS,
          ...(config.situationColors || {}),
        },
        features: {
          ...DEFAULT_FEATURE_TOGGLES,
          ...(config.features || {}),
        },
        slaWarningDays: config.slaWarningDays ?? 5,
        slaCriticalDays: config.slaCriticalDays ?? 10,
        warrantyAlertDays: config.warrantyAlertDays ?? 90,
        backupReminderDays: config.backupReminderDays ?? 7,
        autoDeductPartsStock: config.autoDeductPartsStock ?? true,
        whatsappIncludeExtraDetails: config.whatsappIncludeExtraDetails ?? false,
        partsStock: config.partsStock || {},
        lastManualBackupAt: config.lastManualBackupAt || '',
        tableZoom: config.tableZoom ?? 100,
        technicianFilterMode: config.technicianFilterMode === 'SELECIONADOS' ? 'SELECIONADOS' : 'TODOS',
        technicianVisibleRgs: Array.isArray(config.technicianVisibleRgs) ? [...config.technicianVisibleRgs] : [],
        technicianPermissions: {
          ...DEFAULT_TECHNICIAN_PERMISSIONS,
          ...(config.technicianPermissions || {}),
        },
        oficinaColumns: mergeOficinaColumns(config.oficinaColumns),
        checklistPdfConfig: {
          ...DEFAULT_CHECKLIST_PDF_CONFIG,
          ...(config.checklistPdfConfig || {}),
        },
        customOficinaTabs: Array.isArray(config.customOficinaTabs)
          ? config.customOficinaTabs.map((t) => ({ ...t }))
          : [],
      });
      setFeedback('');
      setEditingItem(null);
      setPendingRenames([]);
      setNewItem(prev => ({ ...prev, value: '' }));
      resetCustomTabDraft();

      if (focusSection === 'custom_tabs') {
        window.setTimeout(() => {
          customTabsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          customTabLabelInputRef.current?.focus();
        }, 80);
      }
    }
  }, [isOpen, config, focusSection]);

  if (!isOpen) return null;

  const customTabsList: CustomOficinaTab[] = Array.isArray(localConfig.customOficinaTabs)
    ? localConfig.customOficinaTabs
    : [];

  const handleSaveCustomTab = () => {
    const cleanLabel = tabDraftLabel.trim();
    if (!cleanLabel) {
      setFeedback('Informe o nome da aba personalizada antes de salvar.');
      return;
    }
    const resolvedSituacao =
      tabDraftSituacao === '__CUSTOM__'
        ? tabDraftCustomSituacao.trim().toUpperCase()
        : tabDraftSituacao.trim();

    const nextTab: CustomOficinaTab = {
      id: editingCustomTabId || `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: cleanLabel,
      color: tabDraftColor,
      linkedSituacao: resolvedSituacao,
      linkedEtapa: tabDraftEtapa,
      linkedMotivoParada: tabDraftMotivoParada,
    };

    setLocalConfig((prev) => {
      const prevTabs = Array.isArray(prev.customOficinaTabs) ? prev.customOficinaTabs : [];
      const updatedTabs = editingCustomTabId
        ? prevTabs.map((t) => (t.id === editingCustomTabId ? nextTab : t))
        : [...prevTabs, nextTab];

      // Se o usuário digitou uma Situação nova, garante que ela exista na lista de Situações da OS
      let nextSituacoes = prev.situacoes || [];
      let nextStatusList = prev.statusList || [];
      if (resolvedSituacao) {
        const existsSit = nextSituacoes.some(
          (s) => s.trim().toUpperCase() === resolvedSituacao.toUpperCase()
        );
        if (!existsSit) {
          nextSituacoes = [...nextSituacoes, resolvedSituacao];
        }
        const existsSt = nextStatusList.some(
          (s) => s.trim().toUpperCase() === resolvedSituacao.toUpperCase()
        );
        if (!existsSt) {
          nextStatusList = [...nextStatusList, resolvedSituacao];
        }
      }

      return {
        ...prev,
        customOficinaTabs: updatedTabs,
        situacoes: nextSituacoes,
        statusList: nextStatusList,
      };
    });

    setFeedback(
      editingCustomTabId
        ? `Aba "${cleanLabel}" atualizada. Clique em "Salvar Configurações" abaixo para aplicar.`
        : `Aba "${cleanLabel}" criada! Clique em "Salvar Configurações" abaixo para ela aparecer no painel.`
    );
    resetCustomTabDraft();
  };

  const handleEditCustomTab = (tab: CustomOficinaTab) => {
    setEditingCustomTabId(tab.id);
    setTabDraftLabel(tab.label);
    setTabDraftColor(tab.color || 'blue');
    const sit = (tab.linkedSituacao || '').trim();
    const sitInList = (localConfig.situacoes || []).some(
      (s) => s.trim().toUpperCase() === sit.toUpperCase()
    );
    if (!sit) {
      setTabDraftSituacao('');
      setTabDraftCustomSituacao('');
    } else if (sitInList) {
      setTabDraftSituacao(sit);
      setTabDraftCustomSituacao('');
    } else {
      setTabDraftSituacao('__CUSTOM__');
      setTabDraftCustomSituacao(sit);
    }
    setTabDraftEtapa(tab.linkedEtapa || '');
    setTabDraftMotivoParada(tab.linkedMotivoParada || '');
    customTabLabelInputRef.current?.focus();
  };

  const handleDeleteCustomTab = (tabId: string) => {
    setLocalConfig((prev) => ({
      ...prev,
      customOficinaTabs: (prev.customOficinaTabs || []).filter((t) => t.id !== tabId),
    }));
    if (editingCustomTabId === tabId) {
      resetCustomTabDraft();
    }
    setFeedback('Aba removida. As OS que estavam nela voltam automaticamente para a fila padrão ao salvar.');
  };

  const handleMoveCustomTabOrder = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= customTabsList.length) return;
    const next = [...customTabsList];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setLocalConfig((prev) => ({ ...prev, customOficinaTabs: next }));
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = ev => {
      const dataUrl = String(ev.target?.result || '');
      if (!dataUrl) return;

      // Resize raster images cleanly to keep localStorage lightweight
      if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
        const img = new Image();
        img.onload = () => {
          const maxDim = 220;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            setLocalConfig(prev => ({
              ...prev,
              customLogo: canvas.toDataURL('image/png'),
            }));
          } else {
            setLocalConfig(prev => ({ ...prev, customLogo: dataUrl }));
          }
        };
        img.src = dataUrl;
      } else {
        setLocalConfig(prev => ({ ...prev, customLogo: dataUrl }));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const getListByKey = (key: ListCategoryKey): string[] => {
    return (localConfig[key] as string[] | undefined) || [];
  };

  const handleAdd = () => {
    const raw = newItem.value.trim();
    if (!raw) {
      setFeedback('Digite um nome antes de adicionar.');
      return;
    }
    const targetKey = newItem.type;
    const catMeta = CATEGORY_LABELS.find(c => c.key === targetKey);
    const val = catMeta?.preserveCase ? raw : raw.toUpperCase();
    const currentList = getListByKey(targetKey);
    if (currentList.some(item => item.toUpperCase() === val.toUpperCase())) {
      setFeedback(`"${val}" já existe nesta lista.`);
      return;
    }
    setLocalConfig({
      ...localConfig,
      [targetKey]: [...currentList, val],
    });
    setNewItem({ ...newItem, value: '' });
    setFeedback('');
  };

  const handleRemove = (type: ListCategoryKey, itemToRemove: string) => {
    const currentList = getListByKey(type);
    setLocalConfig({
      ...localConfig,
      [type]: currentList.filter(item => item !== itemToRemove),
    });
  };

  const startEdit = (key: ListCategoryKey, index: number, value: string) => {
    setEditingItem({ key, index, value, original: value });
    setFeedback('');
  };

  const confirmEdit = () => {
    if (!editingItem) return;
    const catMeta = CATEGORY_LABELS.find(c => c.key === editingItem.key);
    const raw = editingItem.value.trim();
    const trimmed = catMeta?.preserveCase ? raw : raw.toUpperCase();
    if (!trimmed) {
      setFeedback('O nome do item não pode ficar vazio.');
      return;
    }
    const list = getListByKey(editingItem.key);
    const existsOther = list.some(
      (item, idx) => idx !== editingItem.index && item.toUpperCase() === trimmed.toUpperCase()
    );
    if (existsOther) {
      setFeedback(`"${trimmed}" já existe nesta lista.`);
      return;
    }

    const updatedList = list.map((item, idx) => (idx === editingItem.index ? trimmed : item));
    setLocalConfig({ ...localConfig, [editingItem.key]: updatedList });

    if (propagateRename && editingItem.original !== trimmed) {
      setPendingRenames(prev => [
        ...prev,
        { field: editingItem.key, from: editingItem.original, to: trimmed },
      ]);
    }
    setEditingItem(null);
    setFeedback('');
  };

  const handleRestoreDefaults = () => {
    setLocalConfig({
      ...DEFAULT_CONFIG,
      cdds: [...DEFAULT_CONFIG.cdds],
      pareceres: [...DEFAULT_CONFIG.pareceres],
      statusList: [...DEFAULT_CONFIG.statusList],
      statusChecklistList: [...DEFAULT_CONFIG.statusChecklistList],
      situacoes: [...DEFAULT_CONFIG.situacoes],
      marcas: [...DEFAULT_CONFIG.marcas],
      modelos: [...DEFAULT_CONFIG.modelos],
      technicians: [...DEFAULT_TECHNICIANS],
      refrigerationChecklistItems: [...DEFAULT_REFRIGERATION_CHECKLIST],
      qrLabelTypes: [...DEFAULT_QR_LABEL_TYPES],
      customLogo: '',
      themeColors: { ...DEFAULT_THEME_COLORS },
      situationColors: { ...DEFAULT_SITUATION_COLORS },
      features: { ...DEFAULT_FEATURE_TOGGLES },
      partsStock: localConfig.partsStock || {},
      lastManualBackupAt: localConfig.lastManualBackupAt || '',
      technicianFilterMode: 'TODOS',
      technicianVisibleRgs: [],
      checklistPdfConfig: { ...DEFAULT_CHECKLIST_PDF_CONFIG },
    });
    setPendingRenames([]);
    setFeedback('Opções, cores, módulos e logo padrão restaurados. Clique em "Salvar Configurações" para confirmar.');
  };

  const handleRestoreColorsOnly = () => {
    setLocalConfig(prev => ({
      ...prev,
      themeColors: { ...DEFAULT_THEME_COLORS },
      situationColors: { ...DEFAULT_SITUATION_COLORS },
    }));
    setFeedback('Cores padrão restauradas.');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig(localConfig, pendingRenames);
    onClose();
  };

  const theme = localConfig.themeColors || DEFAULT_THEME_COLORS;
  const sitColors = localConfig.situationColors || DEFAULT_SITUATION_COLORS;
  const features: FeatureTogglesConfig = {
    ...DEFAULT_FEATURE_TOGGLES,
    ...(localConfig.features || {}),
  };

  const toggleFeature = (key: keyof FeatureTogglesConfig) => {
    setLocalConfig(prev => ({
      ...prev,
      features: {
        ...DEFAULT_FEATURE_TOGGLES,
        ...(prev.features || {}),
        [key]: !features[key],
      },
    }));
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800">
        {/* Header */}
        <div
          style={{ backgroundColor: theme.headerBg }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between"
        >
          <div className="flex items-center space-x-3">
            <div
              style={{ backgroundColor: theme.accentColor }}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-white shadow shrink-0"
            >
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold">Configurações Avançadas do Sistema</h3>
              <p className="text-xs text-amber-200">
                Logo, Cores Padrão, Edição de Opções e Preferências Gerais
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSave} className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1 text-slate-700 dark:text-slate-200">
          {/* Logo & General Preferences */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Logo Card */}
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <ImagePlus className="w-4 h-4 text-amber-600" />
                <span>Logo Personalizada (Opcional)</span>
              </div>

              <div className="flex items-center space-x-3">
                <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                  {localConfig.customLogo ? (
                    <img
                      src={localConfig.customLogo}
                      alt="Logo"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <span className="text-[11px] font-bold text-slate-400 text-center px-1">
                      Sem Logo
                    </span>
                  )}
                </div>

                <div className="flex-1 space-y-2">
                  <label
                    style={{ backgroundColor: 'var(--tec-primary)' }}
                    className="inline-flex items-center space-x-1.5 px-3 py-2 hover:opacity-90 text-white rounded-xl text-xs font-bold cursor-pointer transition"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-amber-400" />
                    <span>{localConfig.customLogo ? 'Trocar Logo' : 'Adicionar Logo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                  </label>
                  {localConfig.customLogo && (
                    <button
                      type="button"
                      onClick={() => setLocalConfig({ ...localConfig, customLogo: '' })}
                      className="block text-xs font-bold text-rose-600 hover:text-rose-800 dark:text-rose-400"
                    >
                      Remover Logo
                    </button>
                  )}
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Aparece no cabeçalho e na impressão de relatórios.
                  </p>
                </div>
              </div>
            </div>

            {/* General Preferences */}
            <div className="lg:col-span-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <Sliders className="w-4 h-4 text-amber-600" />
                <span>Preferências Gerais &amp; Cabeçalho</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Título do Programa
                  </label>
                  <input
                    type="text"
                    value={localConfig.tituloSistema}
                    onChange={e => setLocalConfig({ ...localConfig, tituloSistema: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Subtítulo do Cabeçalho
                  </label>
                  <input
                    type="text"
                    value={localConfig.subtituloSistema}
                    onChange={e => setLocalConfig({ ...localConfig, subtituloSistema: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Linhas por Página Padrão
                  </label>
                  <select
                    value={localConfig.itensPorPaginaPadrao}
                    onChange={e =>
                      setLocalConfig({ ...localConfig, itensPorPaginaPadrao: Number(e.target.value) })
                    }
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value={15}>15 itens por página</option>
                    <option value={50}>50 itens por página</option>
                    <option value={100}>100 itens por página</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end space-y-2 pb-1">
                  <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={localConfig.bloquearOsDuplicada}
                      onChange={e =>
                        setLocalConfig({ ...localConfig, bloquearOsDuplicada: e.target.checked })
                      }
                      className="accent-amber-500 w-4 h-4"
                    />
                    <span>Bloquear OS duplicada</span>
                  </label>
                  <label className="flex items-center space-x-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={propagateRename}
                      onChange={e => setPropagateRename(e.target.checked)}
                      className="accent-indigo-600 w-4 h-4"
                    />
                    <span>Ao editar item, atualizar OS existentes</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Abas Personalizadas da Oficina */}
          <div
            ref={customTabsSectionRef}
            className={`bg-slate-50 dark:bg-slate-800/60 border rounded-2xl p-4 space-y-3.5 transition ${
              focusSection === 'custom_tabs'
                ? 'border-blue-500 ring-2 ring-blue-500/20'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Abas Personalizadas da Oficina (Criar / Vincular Status)</span>
              </div>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Ao mover ou arrastar uma OS para a aba, a OS atualiza automaticamente o status vinculado
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Nome da Aba *
                  </label>
                  <input
                    ref={customTabLabelInputRef}
                    type="text"
                    value={tabDraftLabel}
                    onChange={(e) => setTabDraftLabel(e.target.value)}
                    placeholder="Ex: Pintura Externa, Ag. Retorno..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Situação / Status Vinculada na OS
                  </label>
                  <select
                    value={tabDraftSituacao}
                    onChange={(e) => setTabDraftSituacao(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Apenas agrupar na aba (sem forçar status)</option>
                    {(localConfig.situacoes || []).map((sit) => (
                      <option key={sit} value={sit}>
                        {sit}
                      </option>
                    ))}
                    <option value="__CUSTOM__">+ Digitar nova Situação / Status...</option>
                  </select>
                  {tabDraftSituacao === '__CUSTOM__' && (
                    <input
                      type="text"
                      value={tabDraftCustomSituacao}
                      onChange={(e) => setTabDraftCustomSituacao(e.target.value)}
                      placeholder="Ex: EM PINTURA EXTERNA"
                      className="mt-1.5 w-full px-2.5 py-1.5 rounded-lg border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-900 text-xs font-bold uppercase text-slate-800 dark:text-slate-100 focus:outline-none"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Etapa Operacional (Opcional)
                  </label>
                  <select
                    value={tabDraftEtapa}
                    onChange={(e) => setTabDraftEtapa(e.target.value as OperationalStage | '')}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Manter etapa atual</option>
                    {OPERATIONAL_STAGES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Motivo de Parada (Opcional)
                  </label>
                  <select
                    value={tabDraftMotivoParada}
                    onChange={(e) => setTabDraftMotivoParada(e.target.value as OrderPauseReason | '')}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Sem parada</option>
                    {ORDER_PAUSE_REASONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mr-1">
                    Cor:
                  </span>
                  {CUSTOM_OFICINA_TAB_COLORS.map((c) => {
                    const selected = tabDraftColor === c.value;
                    return (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setTabDraftColor(c.value)}
                        title={c.label}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                          selected
                            ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white ring-1 ring-slate-900/20'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className={`w-2.5 h-2.5 rounded-full ${c.dotClass}`} />
                        <span>{c.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  {editingCustomTabId && (
                    <button
                      type="button"
                      onClick={resetCustomTabDraft}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Cancelar Edição
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveCustomTab}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition"
                  >
                    {editingCustomTabId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{editingCustomTabId ? 'Atualizar Aba' : 'Criar Aba'}</span>
                  </button>
                </div>
              </div>
            </div>

            {customTabsList.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 px-1">
                Nenhuma aba personalizada criada ainda. As abas padrão da Oficina (Estoque Manut., Não Avaliados, Ag. OS Reprocesso, Ag. Peça, Conferir, Conferidos, Finalizados e Segregados) já ficam ativas automaticamente.
              </p>
            ) : (
              <div className="space-y-1.5">
                {customTabsList.map((tab, idx) => {
                  const colorMeta =
                    CUSTOM_OFICINA_TAB_COLORS.find((c) => c.value === tab.color) ||
                    CUSTOM_OFICINA_TAB_COLORS[0];
                  const stageLabel = tab.linkedEtapa
                    ? OPERATIONAL_STAGES.find((s) => s.value === tab.linkedEtapa)?.label || tab.linkedEtapa
                    : '';
                  const pauseLabel = tab.linkedMotivoParada
                    ? ORDER_PAUSE_REASONS.find((r) => r.value === tab.linkedMotivoParada)?.label || tab.linkedMotivoParada
                    : '';
                  return (
                    <div
                      key={tab.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${colorMeta.dotClass}`} />
                        <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          {tab.label}
                        </span>
                        {tab.linkedSituacao && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            Status: {tab.linkedSituacao}
                          </span>
                        )}
                        {stageLabel && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                            Etapa: {stageLabel}
                          </span>
                        )}
                        {pauseLabel && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            Parada: {pauseLabel}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveCustomTabOrder(idx, -1)}
                          title="Mover para esquerda"
                          className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === customTabsList.length - 1}
                          onClick={() => handleMoveCustomTabOrder(idx, 1)}
                          title="Mover para direita"
                          className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditCustomTab(tab)}
                          title="Editar aba"
                          className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCustomTab(tab.id)}
                          title="Excluir aba (as OS voltam para a fila padrão)"
                          className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Colors Customization */}
          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <Palette className="w-4 h-4 text-amber-600" />
                <span>Cores Padrão do Sistema &amp; Situações</span>
              </div>
              <button
                type="button"
                onClick={handleRestoreColorsOnly}
                className="text-xs font-bold text-slate-600 dark:text-slate-200 hover:text-slate-900 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-lg"
              >
                Restaurar Cores Padrão
              </button>
            </div>

            {/* Theme Presets & Pickers */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-3">
                <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                  Cores do Tema Principal
                </span>
                <div className="flex flex-wrap gap-2">
                  {THEME_PRESETS.map(p => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: {
                            headerBg: p.headerBg,
                            accentColor: p.accentColor,
                            pageBg: p.pageBg,
                          },
                        }))
                      }
                      className="inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-400 text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800"
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: p.headerBg }}
                      />
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: p.accentColor }}
                      />
                      <span>{p.name}</span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                    <span>Cabeçalho</span>
                    <input
                      type="color"
                      value={theme.headerBg}
                      onChange={e =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: { ...theme, headerBg: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 cursor-pointer"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                    <span>Destaque / Botões</span>
                    <input
                      type="color"
                      value={theme.accentColor}
                      onChange={e =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: { ...theme, accentColor: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 cursor-pointer"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                    <span>Fundo da Tela</span>
                    <input
                      type="color"
                      value={theme.pageBg}
                      onChange={e =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: { ...theme, pageBg: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              {/* Situation Row Colors */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                <span className="block text-[11px] font-bold text-slate-500 uppercase">
                  Cores das Linhas por Situação (Fundo / Borda / Texto)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                  {SITUATION_COLOR_LABELS.map(({ key, label }) => {
                    const pair = sitColors[key] || DEFAULT_SITUATION_COLORS[key] || DEFAULT_SITUATION_COLORS.aberto;
                    return (
                      <div
                        key={key}
                        style={{
                          backgroundColor: pair.bg,
                          borderLeft: `4px solid ${pair.border}`,
                        }}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200"
                      >
                        <span
                          style={{ color: pair.text }}
                          className="text-[11px] font-bold truncate"
                        >
                          {label}
                        </span>
                        <div className="flex items-center space-x-1 shrink-0">
                          <input
                            type="color"
                            title="Cor de fundo da linha"
                            value={pair.bg}
                            onChange={e =>
                              setLocalConfig(prev => ({
                                ...prev,
                                situationColors: {
                                  ...sitColors,
                                  [key]: { ...pair, bg: e.target.value },
                                },
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                          />
                          <input
                            type="color"
                            title="Cor da borda lateral"
                            value={pair.border}
                            onChange={e =>
                              setLocalConfig(prev => ({
                                ...prev,
                                situationColors: {
                                  ...sitColors,
                                  [key]: { ...pair, border: e.target.value },
                                },
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                          />
                          <input
                            type="color"
                            title="Cor do texto da etiqueta"
                            value={pair.text}
                            onChange={e =>
                              setLocalConfig(prev => ({
                                ...prev,
                                situationColors: {
                                  ...sitColors,
                                  [key]: { ...pair, text: e.target.value },
                                },
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Toggleable & Editable Modules Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-slate-800 font-bold text-xs uppercase">
                <ToggleRight className="w-4 h-4 text-amber-600" />
                <span>Módulos &amp; Recursos do Sistema (Ativar / Desativar / Editar)</span>
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                Desative o que não usar ou ajuste os prazos e regras abaixo
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {/* 1. Prontuário RG */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.rgHistory ? 'border-indigo-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>1. Prontuário por RG &amp; Garantia</span>
                  <input
                    type="checkbox"
                    checked={features.rgHistory}
                    onChange={() => toggleFeature('rgHistory')}
                    className="accent-indigo-600 w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>Alerta de reincidência até (dias):</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    disabled={!features.rgHistory}
                    value={localConfig.warrantyAlertDays ?? 90}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        warrantyAlertDays: Math.max(1, Number(e.target.value) || 90),
                      })
                    }
                    className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* 2. SLA */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.slaTracking ? 'border-amber-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>2. SLA / Dias em Aberto</span>
                  <input
                    type="checkbox"
                    checked={features.slaTracking}
                    onChange={() => toggleFeature('slaTracking')}
                    className="accent-amber-600 w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>Amarelo (dias):</span>
                  <input
                    type="number"
                    min={1}
                    disabled={!features.slaTracking}
                    value={localConfig.slaWarningDays ?? 5}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        slaWarningDays: Math.max(1, Number(e.target.value) || 5),
                      })
                    }
                    className="w-14 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                  <span>Vermelho:</span>
                  <input
                    type="number"
                    min={1}
                    disabled={!features.slaTracking}
                    value={localConfig.slaCriticalDays ?? 10}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        slaCriticalDays: Math.max(1, Number(e.target.value) || 10),
                      })
                    }
                    className="w-14 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* 3. Técnico & Timeline */}
              <div className={`p-3 rounded-xl border bg-white space-y-1.5 ${features.technicianAndTimeline ? 'border-indigo-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>3. Técnico &amp; Linha do Tempo</span>
                  <input
                    type="checkbox"
                    checked={features.technicianAndTimeline}
                    onChange={() => toggleFeature('technicianAndTimeline')}
                    className="accent-indigo-600 w-4 h-4"
                  />
                </label>
                <p className="text-[11px] text-slate-500">
                  Coluna de Técnico Responsável + histórico automático. Edite os técnicos na lista abaixo.
                </p>
              </div>

              {/* 4. Estoque de Peças */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.partsInventory ? 'border-emerald-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>4. Estoque no Catálogo de Peças</span>
                  <input
                    type="checkbox"
                    checked={features.partsInventory}
                    onChange={() => toggleFeature('partsInventory')}
                    className="accent-emerald-600 w-4 h-4"
                  />
                </label>
                <label className="flex items-center space-x-2 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!features.partsInventory}
                    checked={localConfig.autoDeductPartsStock ?? true}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        autoDeductPartsStock: e.target.checked,
                      })
                    }
                    className="accent-emerald-600 w-3.5 h-3.5"
                  />
                  <span>Dar baixa automática ao adicionar peça na OS</span>
                </label>
              </div>

              {/* 5. Checklist Refrigeração & QR */}
              <div className={`p-3 rounded-xl border bg-white space-y-1.5 ${features.refrigerationChecklistAndQr ? 'border-sky-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>5. Checklist Refrigeração &amp; QR Code</span>
                  <input
                    type="checkbox"
                    checked={features.refrigerationChecklistAndQr}
                    onChange={() => toggleFeature('refrigerationChecklistAndQr')}
                    className="accent-sky-600 w-4 h-4"
                  />
                </label>
                <p className="text-[11px] text-slate-500">
                  Checklist técnico, temperatura final e etiqueta QR. Edite os itens na lista abaixo.
                </p>
              </div>

              {/* 6. Lembrete de Backup */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.backupReminder ? 'border-amber-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>6. Lembrete de Backup (.json)</span>
                  <input
                    type="checkbox"
                    checked={features.backupReminder}
                    onChange={() => toggleFeature('backupReminder')}
                    className="accent-amber-600 w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>Avisar após (dias sem baixar):</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    disabled={!features.backupReminder}
                    value={localConfig.backupReminderDays ?? 7}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        backupReminderDays: Math.max(1, Number(e.target.value) || 7),
                      })
                    }
                    className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* 8. Filtro de RGs para o Perfil Técnico */}
              <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 space-y-2 md:col-span-2 lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      8. Filtro de RGs Visíveis para o Perfil Técnico
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Escolha se o usuário Técnico vê todos os equipamentos em manutenção ou apenas uma lista específica de RGs.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setLocalConfig((prev) => ({ ...prev, technicianFilterMode: 'TODOS' }))
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        (localConfig.technicianFilterMode || 'TODOS') === 'TODOS'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Mostrar Todos
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLocalConfig((prev) => ({ ...prev, technicianFilterMode: 'SELECIONADOS' }))
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        localConfig.technicianFilterMode === 'SELECIONADOS'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Somente RGs Filtrados ({(localConfig.technicianVisibleRgs || []).length})
                    </button>
                  </div>
                </div>
                {localConfig.technicianFilterMode === 'SELECIONADOS' && (
                  <div className="space-y-1.5 pt-1">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Lista de RGs liberados para o Técnico (separe por vírgula, espaço ou quebra de linha):
                    </label>
                    <textarea
                      rows={3}
                      value={(localConfig.technicianVisibleRgs || []).join(', ')}
                      onChange={(e) => {
                        const tokens = e.target.value
                          .split(/[\s,;]+/)
                          .map((t) => t.trim().toUpperCase())
                          .filter(Boolean);
                        setLocalConfig((prev) => ({
                          ...prev,
                          technicianVisibleRgs: Array.from(new Set(tokens)),
                        }));
                      }}
                      placeholder="Ex: 123456, 789012, RG-9988"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                  </div>
                )}
              </div>

              {/* Permissões Detalhadas do Técnico */}
              <div className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 space-y-2.5 md:col-span-2 lg:col-span-3">
                <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-indigo-600" />
                  <span>Permissões Detalhadas do Técnico (O que o técnico pode ou não fazer)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                  {[
                    { key: 'canCreateOs', label: 'Criar nova OS' },
                    { key: 'canEditOs', label: 'Editar dados da OS' },
                    { key: 'canChangeStatus', label: 'Alterar status' },
                    { key: 'canSelectParts', label: 'Marcar peças / oficina' },
                    { key: 'canUploadPhotos', label: 'Enviar fotos' },
                    { key: 'canDeletePhotos', label: 'Apagar fotos' },
                    { key: 'canCloseOs', label: 'Encerrar / Concluir OS' },
                  ].map((perm) => {
                    const currentPerms = localConfig.technicianPermissions || DEFAULT_TECHNICIAN_PERMISSIONS;
                    const checked = Boolean((currentPerms as any)[perm.key]);
                    return (
                      <label key={perm.key} className="flex items-center space-x-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const val = e.target.checked;
                            setLocalConfig((prev) => ({
                              ...prev,
                              technicianPermissions: {
                                ...(prev.technicianPermissions || DEFAULT_TECHNICIAN_PERMISSIONS),
                                [perm.key]: val,
                              },
                            }));
                          }}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                        />
                        <span className="font-medium text-slate-700 dark:text-slate-200">{perm.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Backup Único Completo & Atualizador (.exe) */}
              <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2 md:col-span-2 lg:col-span-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                    <Database className="w-4 h-4 text-emerald-600" />
                    <span>Backup Único Completo (.zip) &amp; Atualizador (.exe)</span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={unifiedBackupBusy}
                      onClick={async () => {
                        setUnifiedBackupBusy(true);
                        setUnifiedBackupStatus(null);
                        try {
                          const res = await apiFetch<{ filename: string }>('/api/backups/create', {
                            method: 'POST',
                            body: JSON.stringify({ notes: 'Backup unificado gerado pelas Configurações da Oficina' }),
                          });
                          setUnifiedBackupStatus({
                            ok: true,
                            message: `Backup único completo criado: ${res.filename}`,
                            filename: res.filename,
                          });
                        } catch (err) {
                          setUnifiedBackupStatus({
                            ok: false,
                            message: err instanceof Error ? err.message : 'Falha ao gerar backup único.',
                          });
                        } finally {
                          setUnifiedBackupBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs shadow"
                    >
                      {unifiedBackupBusy ? 'Gerando Backup...' : 'Gerar Backup Único Completo (.zip)'}
                    </button>
                    {unifiedBackupStatus?.ok && unifiedBackupStatus.filename && (
                      <a
                        href={buildAuthenticatedFileUrl(
                          `/api/backups/${encodeURIComponent(unifiedBackupStatus.filename)}/download`
                        )}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-600 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 font-bold text-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar .zip
                      </a>
                    )}
                  </div>
                </div>
                {unifiedBackupStatus && (
                  <p
                    className={`text-[11px] font-semibold ${
                      unifiedBackupStatus.ok
                        ? 'text-emerald-800 dark:text-emerald-200'
                        : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {unifiedBackupStatus.message}
                  </p>
                )}
                <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
                  O backup único reúne Estoque, Oficina + Fotos, Rotas &amp; Logística, Mural e Auditoria de Campo em um só pacote <code>.zip</code>. Para atualizar o programa no Windows, basta executar o instalador <code>.exe</code> mais recente — a pasta <code className="bg-emerald-100 dark:bg-emerald-900 px-1 py-0.5 rounded font-mono">C:\TEC_Dados</code> permanece 100% intacta. Para gerenciar restaurações e a pasta de fotos da Oficina, use <strong>Configurações &amp; Backup</strong>.
                </p>
              </div>

              {/* 9. Nomes, Ordem e Visibilidade das Colunas da Oficina */}
              <div className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 space-y-2.5 md:col-span-2 lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      9. Nomes, Ordem e Visibilidade das Colunas da Oficina
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Renomeie qualquer coluna, oculte/exiba campos e ajuste a posição de cada coluna nas tabelas da Oficina e planilhas exportadas.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setLocalConfig((prev) => ({
                        ...prev,
                        oficinaColumns: DEFAULT_OFICINA_COLUMNS.map((c) => ({ ...c })),
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restaurar Colunas Padrão
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-64 overflow-y-auto pr-1">
                  {(localConfig.oficinaColumns || DEFAULT_OFICINA_COLUMNS).map((col, idx, arr) => (
                    <div
                      key={col.key}
                      className="flex items-center gap-1.5 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...arr];
                          next[idx] = { ...col, visible: !col.visible };
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                        title={col.visible ? 'Coluna visível' : 'Coluna oculta'}
                      >
                        {col.visible ? (
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      <input
                        type="text"
                        value={col.label}
                        onChange={(e) => {
                          const next = [...arr];
                          next[idx] = { ...col, label: e.target.value };
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="flex-1 min-w-0 px-2 py-1 text-xs font-semibold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                        title={`Chave: ${col.key}`}
                      />
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => {
                          if (idx === 0) return;
                          const next = [...arr];
                          const [moved] = next.splice(idx, 1);
                          next.splice(idx - 1, 0, moved);
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 shrink-0"
                        title="Mover para antes"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === arr.length - 1}
                        onClick={() => {
                          if (idx === arr.length - 1) return;
                          const next = [...arr];
                          const [moved] = next.splice(idx, 1);
                          next.splice(idx + 1, 0, moved);
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 shrink-0"
                        title="Mover para depois"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 10. Checklist Ambev CO (PDF) - Textos Padrão & Regras */}
              <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 space-y-3 md:col-span-2 lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      10. Checklist Ambev CO (PDF Automático) — Textos Padrão &amp; Empresa
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Configure a empresa padrão (REFRIMAXX), textos de cabeçalho/rodapé e se os totais e pontuações do PDF devem ficar em branco por padrão.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setLocalConfig((prev) => ({
                        ...prev,
                        checklistPdfConfig: { ...DEFAULT_CHECKLIST_PDF_CONFIG },
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restaurar PDF Padrão
                  </button>
                </div>

                {(() => {
                  const pdfCfg = {
                    ...DEFAULT_CHECKLIST_PDF_CONFIG,
                    ...(localConfig.checklistPdfConfig || {}),
                  };
                  const updatePdfCfg = (patch: Partial<typeof DEFAULT_CHECKLIST_PDF_CONFIG>) =>
                    setLocalConfig((prev) => ({
                      ...prev,
                      checklistPdfConfig: {
                        ...DEFAULT_CHECKLIST_PDF_CONFIG,
                        ...(prev.checklistPdfConfig || {}),
                        ...patch,
                      },
                    }));
                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Unidade Responsável (PDF)
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.unidadeResponsavel}
                            onChange={(e) => updatePdfCfg({ unidadeResponsavel: e.target.value })}
                            placeholder="REFRIMAXX"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            STA / Oficina Padrão
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.staOficinaDefault}
                            onChange={(e) => updatePdfCfg({ staOficinaDefault: e.target.value })}
                            placeholder="REFRIMAXX"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Fabricante Padrão (DF)
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.fabricanteDefault}
                            onChange={(e) => updatePdfCfg({ fabricanteDefault: e.target.value })}
                            placeholder="Ex: IMBERA / METFRIO"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Tipo de Porta Padrão (DF)
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.tipoPortaDefault}
                            onChange={(e) => updatePdfCfg({ tipoPortaDefault: e.target.value })}
                            placeholder="Ex: VIDRO / CEGA"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Técnico Avaliador Padrão
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.tecnicoAvaliadorDefault}
                            onChange={(e) => updatePdfCfg({ tecnicoAvaliadorDefault: e.target.value })}
                            placeholder="Nome padrão no rodapé"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Porta ou Carenagem (Padrão)
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.portaOuCarenagemPadrao}
                            onChange={(e) => updatePdfCfg({ portaOuCarenagemPadrao: e.target.value })}
                            placeholder="Ex: OK / Em branco"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Mão de Obra (Padrão)
                          </label>
                          <input
                            type="text"
                            value={pdfCfg.maoDeObraPadrao}
                            onChange={(e) => updatePdfCfg({ maoDeObraPadrao: e.target.value })}
                            placeholder="Ex: Valor ou em branco"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                          />
                        </div>
                        <div className="flex items-end">
                          <label className="flex items-center gap-2 p-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 cursor-pointer text-[11px] font-semibold text-emerald-900 dark:text-emerald-200 w-full">
                            <input
                              type="checkbox"
                              checked={pdfCfg.deixarTotaisEmBrancoPadrao}
                              onChange={(e) =>
                                updatePdfCfg({ deixarTotaisEmBrancoPadrao: e.target.checked })
                              }
                              className="accent-emerald-600 w-4 h-4 shrink-0"
                            />
                            <span>Deixar somas e totais (TT/Pts) em branco por padrão</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Add Item Bar */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              <select
                value={newItem.type}
                onChange={e => {
                  setNewItem({ ...newItem, type: e.target.value as ListCategoryKey });
                  setFeedback('');
                }}
                className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-amber-500"
              >
                {[...CATEGORY_LABELS]
                  .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }))
                  .map(cat => (
                    <option key={cat.key} value={cat.key}>
                      {cat.title}
                    </option>
                  ))}
              </select>

              <input
                type="text"
                placeholder="Digite o novo item para adicionar..."
                value={newItem.value}
                onChange={e => {
                  setNewItem({ ...newItem, value: e.target.value });
                  if (feedback) setFeedback('');
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAdd();
                  }
                }}
                className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:border-amber-500"
              />

              <button
                type="button"
                onClick={handleAdd}
                style={{ backgroundColor: theme.accentColor }}
                className="text-white px-4 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center space-x-1.5 shadow transition shrink-0 hover:opacity-90"
              >
                <Plus className="w-4 h-4" />
                <span>Adicionar</span>
              </button>
            </div>

            {feedback && (
              <div className="flex items-center space-x-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>{feedback}</span>
              </div>
            )}
          </div>

          {/* Config Lists */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {CATEGORY_LABELS.map(({ key, title }) => {
              const itemsList = getListByKey(key);
              return (
              <div key={key} className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm flex flex-col">
                <div className="flex items-center justify-between mb-2.5">
                  <h4 className="text-xs font-bold text-slate-600 uppercase">{title}</h4>
                  <span className="text-[11px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">
                    {itemsList.length}
                  </span>
                </div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                  {itemsList.map((item, idx) => {
                    const isEditingThis =
                      editingItem && editingItem.key === key && editingItem.index === idx;

                    return (
                      <div
                        key={`${key}-${idx}`}
                        className="flex items-center justify-between bg-slate-50 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-800 gap-1.5"
                      >
                        {isEditingThis ? (
                          <div className="flex items-center gap-1 flex-1 min-w-0">
                            <input
                              type="text"
                              autoFocus
                              value={editingItem.value}
                              onChange={e =>
                                setEditingItem({ ...editingItem, value: e.target.value })
                              }
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  confirmEdit();
                                } else if (e.key === 'Escape') {
                                  setEditingItem(null);
                                }
                              }}
                              className="flex-1 min-w-0 bg-white border border-amber-400 rounded px-2 py-0.5 text-xs font-bold text-slate-900 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={confirmEdit}
                              className="p-1 bg-emerald-600 text-white rounded hover:bg-emerald-700 shrink-0"
                              title="Confirmar edição"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingItem(null)}
                              className="p-1 bg-slate-200 text-slate-700 rounded hover:bg-slate-300 shrink-0"
                              title="Cancelar"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="truncate flex-1" title={item}>
                              {item}
                            </span>
                            <div className="flex items-center space-x-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEdit(key, idx, item)}
                                className="text-slate-400 hover:text-amber-600 transition p-0.5"
                                title="Editar item"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemove(key, item)}
                                className="text-slate-400 hover:text-rose-600 transition p-0.5"
                                title="Remover item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })}
          </div>

          {/* Footer Save */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={handleRestoreDefaults}
              className="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition flex items-center justify-center space-x-1.5"
            >
              <RotateCcw className="w-4 h-4 text-slate-500" />
              <span>Restaurar Tudo Padrão</span>
            </button>

            <div className="flex items-center justify-end space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                style={{ backgroundColor: theme.accentColor }}
                className="px-6 py-2.5 text-white rounded-xl text-sm font-bold shadow-md transition transform active:scale-95 flex items-center space-x-1.5 hover:opacity-90"
              >
                <Check className="w-4 h-4" />
                <span>Salvar Configurações</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
