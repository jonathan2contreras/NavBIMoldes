import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, CalendarRange, Eye, EyeOff, Hand, ListOrdered, MousePointerClick, Search, Tag, X } from "lucide-react";

import { api, VIEWER_URL } from "../lib/api";
import { TagSheet } from "../components/TagSheet";
import { BulkTagModal } from "../components/BulkTagModal";
import { PhaseAssignModal } from "../components/phases/PhaseAssignModal";
import { PhaseListPanel } from "../components/phases/PhaseListPanel";
import { groupPhases, phaseLabelGroups, phaseLayerMap, weekColor, weekShort } from "../lib/phases";
import { ViewerLoading } from "../components/ViewerLoading";
import { useRole } from "../context/RoleContext";
import { PROJECT_PANELS_CHANGED } from "../context/ProjectPanelsContext";
import { NO_MOLDE_COLOR, displayName } from "../lib/theme";

export default function ViewerPage({ installationSelection, installationPlan, compact = false }) {
  const { isAdmin } = useRole();
  const iframeRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [hintVisible, setHintVisible] = useState(true);
  const [viewerKey, setViewerKey] = useState(0);
  const [isoFilter, setIsoFilter] = useState("all");
  const [focusedName, setFocusedName] = useState(null);
  const [sheetObj, setSheetObj] = useState(null);
  const [molds, setMolds] = useState([]);
  const [report, setReport] = useState(null);
  const countsRequestId = useRef(0);
  const [multiMode, setMultiMode] = useState(false);
  const [multiNames, setMultiNames] = useState([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [plan, setPlan] = useState({ fronts: [], items: [] });
  const [phaseVisible, setPhaseVisible] = useState(!!compact);
  const [selectedPhase, setSelectedPhase] = useState(null);
  const [highlightStatus, setHighlightStatus] = useState(null);
  const [typeCode, setTypeCode] = useState("");
  const [typeHit, setTypeHit] = useState(null);
  const highlightedPhase = installationSelection === undefined ? selectedPhase : installationSelection;
  const [tagsVisible, setTagsVisible] = useState(!compact);
  const [phaseOpen, setPhaseOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const loadedRef = useRef(false);
  const pendingFocusRef = useRef(null);
  const [searchParams] = useSearchParams();
  const focus = searchParams.get("focus");
  const t = searchParams.get("t");

  const counts = {};
  (report?.resumen || []).forEach((r) => (counts[r.molde] = r.count));

  const ISO_FILTERS = [
    { key: "all", label: `Modelo${report ? ` (${report.model_total})` : ""}` },
    ...molds.map((m) => ({
      key: m.name,
      label: `${m.name}${report ? ` (${counts[m.name] || 0})` : ""}`,
      color: m.color,
      accent: m.color,
      textOn: "#FFFFFF",
    })),
    {
      key: "none",
      label: `Sin molde${report ? ` (${report.model_unassigned})` : ""}`,
      color: NO_MOLDE_COLOR,
      accent: NO_MOLDE_COLOR,
      textOn: "#FFFFFF",
    },
  ];

  const refreshCounts = useCallback(() => {
    const id = ++countsRequestId.current;
    api
      .getMoldsReport("all")
      .then((result) => { if (id === countsRequestId.current) setReport(result); })
      .catch(() => {});
  }, []);
  const discardPendingCounts = useCallback(() => { ++countsRequestId.current; }, []);

  useEffect(() => {
    api
      .getMolds()
      .then((r) => setMolds(r.items || []))
      .catch(() => {});
    refreshCounts();
    const visibleRefresh = () => { if (document.visibilityState === "visible") refreshCounts(); };
    const timer = window.setInterval(visibleRefresh, 30000);
    window.addEventListener(PROJECT_PANELS_CHANGED, refreshCounts);
    window.addEventListener("focus", visibleRefresh);
    document.addEventListener("visibilitychange", visibleRefresh);
    return () => {
      discardPendingCounts();
      window.clearInterval(timer);
      window.removeEventListener(PROJECT_PANELS_CHANGED, refreshCounts);
      window.removeEventListener("focus", visibleRefresh);
      document.removeEventListener("visibilitychange", visibleRefresh);
    };
  }, [refreshCounts, discardPendingCounts]);

  const sendCmd = useCallback((cmd, args = []) => {
    const payload = JSON.stringify({ __viewerCmd: true, cmd, args });
    iframeRef.current?.contentWindow?.postMessage(payload, "*");
  }, []);

  useEffect(() => {
    if (installationPlan) setPlan(installationPlan);
    else api.getPhases().then(setPlan).catch(() => {});
  }, [installationPlan]);

  useEffect(() => {
    if (loading) return;
    const names = highlightedPhase ? plan.items.filter((i) => i.front_id === highlightedPhase.front_id && i.week === highlightedPhase.week).map((i) => i.object_name) : [];
    if (highlightedPhase) setIsoFilter("all");
    sendCmd("highlightWeek", [names]);
  }, [highlightedPhase, plan, loading, sendCmd]);

  // The phase layer is resent whenever the list changes or the model finishes loading.
  useEffect(() => {
    if (!loading) sendCmd("applyPhases", [phaseLayerMap(plan)]);
    if (!loading) sendCmd("setFrontLabels", [phaseLabelGroups(plan)]);
  }, [plan, loading, sendCmd]);

  const togglePhaseLayer = () => {
    setPhaseVisible((v) => {
      sendCmd("setPhaseVisible", [!v]);
      return !v;
    });
  };

  const toggleTagsLayer = () => {
    setTagsVisible((v) => {
      sendCmd("setTagsVisible", [!v]);
      return !v;
    });
  };

  useEffect(() => {
    if (!focus) return;
    setHintVisible(false);
    setFocusedName(focus);
    if (loadedRef.current) sendCmd("focusObject", [focus]);
    else pendingFocusRef.current = focus;
  }, [focus, t, sendCmd]);

  const loadTags = useCallback(async () => {
    try {
      const tags = await api.getTags();
      const map = {};
      for (const [name, tg] of Object.entries(tags)) {
        if (tg.molde) map[name] = { molde: tg.molde, color: tg.color_molde };
      }
      sendCmd("applyTags", [map]);
    } catch {}
  }, [sendCmd]);

  const openObject = useCallback((name) => {
    api
      .getObject(name)
      .then(setSheetObj)
      .catch(() => setSheetObj({ name, mark: name.split(" ")[0], status: null, observation: "" }));
  }, []);

  useEffect(() => {
    const handler = (e) => {
      if (typeof e.data !== "string") return;
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!msg || !msg.type) return;
      if (msg.type === "progress") setProgress(msg.pct);
      else if (msg.type === "loaded") {
        setLoading(false);
        loadedRef.current = true;
        sendCmd("setPhaseVisible", [!!compact]);
        // The installation menu (compact) shows only the installation layer, not the mold colors.
        sendCmd("setTagsVisible", [!compact]);
        loadTags();
        if (pendingFocusRef.current) {
          const f = pendingFocusRef.current;
          pendingFocusRef.current = null;
          sendCmd("focusObject", [f]);
        }
      } else if (msg.type === "error") {
        setLoading(false);
        setError(msg.message || "Error al cargar el modelo");
      } else if (msg.type === "select") {
        setHintVisible(false);
        openObject(msg.name);
      } else if (msg.type === "weekHighlight" && e.source === iframeRef.current?.contentWindow) {
        setHighlightStatus({ count: msg.count, visible: msg.visible, total: msg.total });
      } else if (msg.type === "typeHighlight") {
        setTypeHit(msg.code ? { code: msg.code, names: msg.names || [], codes: msg.codes || [] } : null);
      } else if (msg.type === "multiselect") {
        setMultiNames(msg.names || []);
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [loadTags, sendCmd, openObject, compact]);

  const highlightType = (event) => {
    event.preventDefault();
    const code = typeCode.trim().toUpperCase();
    if (!code) return;
    sendCmd("highlightType", [code]);
  };

  const clearTypeHighlight = () => {
    setTypeCode("");
    setTypeHit(null);
    sendCmd("highlightType", [""]);
  };

  const handleIsolate = (key) => {
    setIsoFilter((prev) => {
      const next = prev === key ? "all" : key;
      sendCmd("isolate", [next]);
      return next;
    });
  };

  const handleSaved = useCallback(
    (obj) => {
      sendCmd("setTag", [obj.name, obj.molde ? { molde: obj.molde, color: obj.color_molde } : null]);
      refreshCounts();
    },
    [sendCmd, refreshCounts]
  );

  const closeSheet = useCallback(() => {
    setSheetObj(null);
    if (!focusedName) sendCmd("clearSelection");
  }, [sendCmd, focusedName]);

  const closeFocused = () => {
    setFocusedName(null);
    sendCmd("clearSelection");
  };

  const toggleMultiMode = () => {
    const next = !multiMode;
    setMultiMode(next);
    setMultiNames([]);
    setSheetObj(null);
    setFocusedName(null);
    setHintVisible(false);
    sendCmd("setMultiMode", [next]);
  };

  const clearMultiSelection = () => {
    setMultiNames([]);
    sendCmd("clearMultiSelection");
  };

  const handleBulkApplied = useCallback(() => {    loadTags();
    refreshCounts();
    setMultiNames([]);
    sendCmd("clearMultiSelection");
  }, [loadTags, refreshCounts, sendCmd]);

  const retry = () => {
    setError("");
    setLoading(true);
    setProgress(0);
    loadedRef.current = false;
    setViewerKey((k) => k + 1);
  };

  return (
    <div className="relative h-full w-full bg-[#EDEEF2]" data-testid="viewer-screen">
      <iframe
        key={viewerKey}
        ref={iframeRef}
        src={VIEWER_URL}
        title="Visor 3D"
        className="block h-full w-full border-0"
        data-testid="model-viewer-iframe"
      />

      {compact && <div className="pointer-events-none absolute left-4 top-3 rounded-xl bg-white/90 px-4 py-2 text-sm font-semibold">Modelo 3D · Plan de instalación</div>}
      {!compact && <div className="pointer-events-none absolute left-4 right-4 top-3">
        <div className="pointer-events-auto rounded-2xl bg-white/55 px-4 py-3 backdrop-blur-xl">
          {!!report && (
            <div className="mb-2.5 flex flex-wrap items-center gap-3" data-testid="tagged-total-panel">
              <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#636366]">Paneles etiquetados</span>
                <span className="text-sm font-extrabold text-[#111111]" data-testid="tagged-total-count">
                  {report.con_molde} / {report.total}
                </span>
                <span className="text-[11px] font-bold text-[#34C759]" data-testid="tagged-total-pct">
                  {report.total ? Math.round((report.con_molde / report.total) * 100) : 0}%
                </span>
              </div>
              <div className="h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-black/10">
                <div
                  className="h-full rounded-full bg-[#34C759] transition-[width] duration-300"
                  data-testid="tagged-total-progress"
                  style={{ width: `${report.total ? (report.con_molde / report.total) * 100 : 0}%` }}
                />
              </div>
            </div>
          )}
          <div className="flex gap-2 overflow-x-auto pb-0.5" data-testid="mold-legend">
            {ISO_FILTERS.map((f) => {
              const selected = isoFilter === f.key;
              return (
                <button
                  key={f.key}
                  data-testid={`legend-${f.key}`}
                  onClick={() => handleIsolate(f.key)}
                  className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors"
                  style={
                    selected
                      ? {
                          backgroundColor: f.color || "#1C1C1E",
                          borderColor: f.color || "#1C1C1E",
                          color: f.textOn || "#FFFFFF",
                        }
                      : { backgroundColor: "rgba(255,255,255,0.7)", borderColor: "#C7C7CC", color: "#3A3A3C" }
                  }
                >
                  {!!f.color && !selected && (
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: f.accent || f.color }} />
                  )}
                  {f.label}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-2 overflow-x-auto border-t border-white/60 pt-2" data-testid="phase-layer-bar">
            <button
              data-testid="phase-layer-toggle"
              onClick={togglePhaseLayer}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors"
              style={phaseVisible ? { backgroundColor: "#1C1C1E", borderColor: "#1C1C1E", color: "#FFFFFF" } : { backgroundColor: "rgba(255,255,255,0.7)", borderColor: "#C7C7CC", color: "#3A3A3C" }}
            >
              {phaseVisible ? <Eye size={14} /> : <EyeOff size={14} />}
              Plan de instalación
            </button>
            <button
              data-testid="tags-layer-toggle"
              onClick={toggleTagsLayer}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors"
              style={tagsVisible ? { backgroundColor: "#1C1C1E", borderColor: "#1C1C1E", color: "#FFFFFF" } : { backgroundColor: "rgba(255,255,255,0.7)", borderColor: "#C7C7CC", color: "#3A3A3C" }}
            >
              {tagsVisible ? <Eye size={14} /> : <EyeOff size={14} />}
              Moldes
            </button>
            <button
              data-testid="phase-list-toggle"
              onClick={() => setListOpen((o) => !o)}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#C7C7CC] bg-white/70 px-3 text-xs font-semibold text-[#3A3A3C] hover:bg-white"
            >
              <ListOrdered size={14} /> Lista de instalación ({plan.items.length})
            </button>
            {phaseVisible && groupPhases(plan).map((f) => (
              <span key={f.id} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#C7C7CC] bg-white/70 pl-2.5 pr-1 text-xs font-semibold text-[#3A3A3C]" data-testid={`phase-legend-${f.id}`}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: f.color }} />
                {f.name} ({f.weeks.reduce((n, w) => n + w.items.length, 0)})
                {f.weeks.map((w) => (
                  <button key={w.week} type="button"
                    aria-pressed={selectedPhase?.front_id === f.id && selectedPhase?.week === w.week}
                    onClick={() => setSelectedPhase((previous) => previous?.front_id === f.id && previous?.week === w.week ? null : { front_id: f.id, week: w.week })}
                    className="flex h-6 items-center gap-1 rounded-full bg-[#F2F2F7] px-2 text-[11px] aria-pressed:bg-[#007AFF] aria-pressed:text-white" title={`Resaltar semana del ${weekShort(w.week)} · ${w.items.length} paneles`} data-testid={`phase-legend-week-${f.id}-${w.week}`}>
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: weekColor(f, w.index) }} />
                    Sem. {weekShort(w.week)} ({w.items.length})
                  </button>
                ))}
              </span>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-2 border-t border-white/60 pt-2" data-testid="type-highlight-bar">
            <form onSubmit={highlightType} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#C7C7CC] bg-white/70 pl-2.5 pr-1">
              <Search size={14} className="text-[#3A3A3C]" />
              <input
                value={typeCode}
                onChange={(e) => setTypeCode(e.target.value)}
                placeholder="Tipo de panel (ej. C17)"
                className="h-7 w-36 bg-transparent text-xs font-semibold text-[#1C1C1E] outline-none placeholder:font-normal placeholder:text-[#8E8E93]"
                data-testid="type-highlight-input"
              />
              <button type="submit" className="flex h-6 items-center rounded-full bg-[#1C1C1E] px-2.5 text-[11px] font-bold text-white" data-testid="type-highlight-button">
                Resaltar
              </button>
            </form>
            {!!typeHit && (
              <span className="text-[11px] font-semibold text-[#3A3A3C]" data-testid="type-highlight-status">
                {typeHit.names.length} {typeHit.names.length === 1 ? "panel" : "paneles"} · {(typeHit.codes && typeHit.codes.length ? typeHit.codes : [typeHit.code]).join(", ")}
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="mt-2 flex items-center gap-2 border-t border-white/60 pt-2">
              <button
                data-testid="multi-select-toggle"
                onClick={toggleMultiMode}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors"
                style={
                  multiMode
                    ? { backgroundColor: "#1C1C1E", borderColor: "#1C1C1E", color: "#FFFFFF" }
                    : { backgroundColor: "rgba(255,255,255,0.7)", borderColor: "#C7C7CC", color: "#3A3A3C" }
                }
              >
                <MousePointerClick size={14} />
                {multiMode ? "Selección múltiple activa" : "Selección múltiple"}
              </button>
              {multiMode && (
                <span className="text-[11px] font-semibold text-[#3A3A3C]" data-testid="multi-select-hint">
                  Toca varios paneles para seleccionarlos
                </span>
              )}
            </div>
          )}
        </div>
      </div>}

      {!loading && !error && highlightedPhase && <div className="absolute bottom-16 left-4 right-4 flex justify-center">
        <div role="status" data-testid="week-highlight-status" data-count={highlightStatus?.count ?? 0} data-visible={highlightStatus?.visible ?? 0} data-total={highlightStatus?.total ?? 0} className="flex items-center gap-3 rounded-xl bg-white/95 px-4 py-3 text-sm shadow">
          <span><strong className="text-[#007AFF]">{highlightStatus?.count ?? 0} paneles resaltados</strong> · Sem. {weekShort(highlightedPhase.week)} · Sin ocultar el modelo</span>
          {!compact && <button className="rounded-lg border px-2 py-1" onClick={() => setSelectedPhase(null)}>Quitar resaltado</button>}
        </div>
      </div>}

      {!loading && !error && multiMode && multiNames.length > 0 && (
        <div className="absolute bottom-6 left-4 right-4 flex justify-center">
          <div className="flex w-full max-w-xl items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-lg" data-testid="multi-select-bar">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold tracking-wide text-[#8E8E93]">SELECCIÓN MÚLTIPLE</p>
              <p className="truncate text-[13px] font-bold text-[#111111]" data-testid="multi-select-count">
                {multiNames.length} {multiNames.length === 1 ? "pieza seleccionada" : "piezas seleccionadas"}
              </p>
            </div>
            <button
              data-testid="multi-select-tag-button"
              onClick={() => setBulkOpen(true)}
              className="flex h-[34px] items-center gap-1.5 rounded-full bg-[#1C1C1E] px-3 text-xs font-bold text-white"
            >
              <Tag size={14} /> Etiquetar
            </button>
            <button
              data-testid="multi-select-phase-button"
              onClick={() => setPhaseOpen(true)}
              className="flex h-[34px] items-center gap-1.5 rounded-full border border-[#1C1C1E] px-3 text-xs font-bold text-[#1C1C1E]"
            >
              <CalendarRange size={14} /> Asignar fase
            </button>
            <button onClick={clearMultiSelection} data-testid="multi-select-clear-button">
              <X size={20} className="text-[#8E8E93]" />
            </button>
          </div>
        </div>
      )}

      {!loading && !error && focusedName && (
        <div className="absolute bottom-6 left-4 right-4 flex justify-center">
          <div className="flex w-full max-w-xl items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-lg" data-testid="focused-piece-banner">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold tracking-wide text-[#8E8E93]">PIEZA ENFOCADA</p>
              <p className="truncate text-[13px] font-bold text-[#111111]">{displayName(focusedName)}</p>
            </div>
            <button
              data-testid="focused-tag-button"
              onClick={() => openObject(focusedName)}
              className="flex h-[34px] items-center gap-1.5 rounded-full bg-[#1C1C1E] px-3 text-xs font-bold text-white"
            >
              <Tag size={14} /> Etiquetar
            </button>
            <button onClick={closeFocused} data-testid="focused-close-button">
              <X size={20} className="text-[#8E8E93]" />
            </button>
          </div>
        </div>
      )}

      {!loading && !error && hintVisible && !focusedName && !multiMode && (
        <div className="pointer-events-none absolute bottom-6 left-0 right-0 flex justify-center">
          <div className="flex items-center gap-1.5 rounded-full bg-[#1C1C1E]/85 px-4 py-2.5" data-testid="tap-hint">
            <Hand size={14} className="text-white" />
            <span className="text-[13px] font-medium text-white">Toca una pieza para etiquetarla</span>
          </div>
        </div>
      )}

      {loading && <ViewerLoading progress={progress} />}

      {!!error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white px-8" data-testid="viewer-error">
          <AlertCircle size={40} className="text-[#FF3B30]" />
          <p className="mt-4 text-base font-bold text-[#111111]">Error al cargar el modelo</p>
          <button
            data-testid="viewer-retry-button"
            onClick={retry}
            className="mt-4 h-11 rounded-xl bg-[#1C1C1E] px-6 text-sm font-bold text-white"
          >
            Reintentar
          </button>
        </div>
      )}

      {!compact && !!typeHit && typeHit.names.length > 0 && (
        <div className="absolute right-4 top-1/2 z-10 flex max-h-[55%] w-60 -translate-y-1/2 flex-col overflow-hidden rounded-2xl bg-white/95 shadow-lg backdrop-blur" data-testid="type-highlight-list">
          <div className="flex items-center justify-between gap-2 border-b border-[#E5E5EA] px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold tracking-wide text-[#8E8E93]">PANELES RESALTADOS</p>
              <p className="truncate text-[13px] font-extrabold text-[#111111]">
                {typeHit.names.length} paneles · {(typeHit.codes && typeHit.codes.length ? typeHit.codes : [typeHit.code]).join(", ")}
              </p>
            </div>
            <button onClick={clearTypeHighlight} aria-label="Quitar resaltado" data-testid="type-highlight-clear">
              <X size={18} className="text-[#8E8E93]" />
            </button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
            {typeHit.names.map((name) => (
              <li key={name}>
                <button
                  onClick={() => sendCmd("focusObject", [name])}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-[#1C1C1E] hover:bg-[#F2F2F7]"
                  data-testid="type-highlight-item"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#22D3EE]" />
                  <span className="truncate">{displayName(name)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sheetObj && <TagSheet obj={sheetObj} onClose={closeSheet} onSaved={handleSaved} />}
      {listOpen && (
        <PhaseListPanel plan={plan} admin={isAdmin} onClose={() => setListOpen(false)} onChanged={setPlan} onFocus={(name) => sendCmd("focusObject", [name])} />
      )}
      {phaseOpen && (
        <PhaseAssignModal
          objectNames={multiNames}
          plan={plan}
          onClose={() => setPhaseOpen(false)}
          onChanged={setPlan}
          onAssigned={clearMultiSelection}
        />
      )}
      {bulkOpen && (
        <BulkTagModal objectNames={multiNames} onClose={() => setBulkOpen(false)} onApplied={handleBulkApplied} />
      )}
    </div>
  );
}
