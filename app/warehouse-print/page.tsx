"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  orderBy,
  query,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/components/ToastProvider";
import { formatDateDDMMYYYY, getTodayDateISO } from "@/lib/dateUtils";
import CustomDatePicker from "@/components/CustomDatePicker";
import ConfirmationModal from "@/components/ConfirmationModal";
import {
  Printer,
  Plus,
  Trash2,
  RotateCcw,
  Save,
  Loader2,
  Search,
  X,
  Eraser,
  Calendar,
  LayoutGrid,
  Table2,
  CheckCircle2,
  Boxes,
  Download,
} from "lucide-react";

export interface WarehouseLabelCard {
  id: string;
  title: string;
  subtitle: string;
  dateReceived: string;
  processingDate: string;
  expiryDate: string;
  supplierBatch: string;
}

const DEFAULT_SUBTITLE = "RAW MATERIAL / WAREHOUSE STOCK RECORD";

const DEFAULT_WAREHOUSE_ITEM_NAMES: string[] = [
  "Gram Flour",
  "Sugar",
  "Maida",
  "Peanuts",
  "Oil",
  "Puthalu Flour",
  "Puthalu",
  "Moon Biscuits",
  "Small Biscuits",
  "Dal",
  "Black Dal",
  "Aatukulu",
  "Corn Flakes",
  "Corn Flour",
  "Rice Flour",
  "Dates",
  "Alachi (Cardamom)",
  "Salt",
  "Mirchi Powder",
  "Jeera",
  "Jeera (Cumin Seeds)",
  "Spicy Vamu (Ajwain)",
  "W240 Cashew",
  "Cashews",
  "Almonds",
];

function createDefaultCards(): WarehouseLabelCard[] {
  return DEFAULT_WAREHOUSE_ITEM_NAMES.map((name, idx) => ({
    id: `wh_lbl_${idx + 1}`,
    title: name,
    subtitle: DEFAULT_SUBTITLE,
    dateReceived: "",
    processingDate: "",
    expiryDate: "",
    supplierBatch: "",
  }));
}

const CARDS_PER_A4_SHEET = 25; // 5 columns x 5 rows

export default function WarehousePrintPage() {
  const { showToast } = useToast();

  const [cards, setCards] = useState<WarehouseLabelCard[]>(() => createDefaultCards());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [viewMode, setViewMode] = useState<"sheet" | "table">("sheet");
  const [bulkDateInput, setBulkDateInput] = useState<string>(getTodayDateISO());

  // Add New Card state
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [newCardTitle, setNewCardTitle] = useState<string>("");
  const [newCardSubtitle, setNewCardSubtitle] = useState<string>(DEFAULT_SUBTITLE);

  // Confirm Reset Modal
  const [isResetModalOpen, setIsResetModalOpen] = useState<boolean>(false);
  const [isImportingStock, setIsImportingStock] = useState<boolean>(false);

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardsRef = useRef<WarehouseLabelCard[]>(cards);
  cardsRef.current = cards;

  // Load saved cards from Firestore
  useEffect(() => {
    const loadSaved = async () => {
      setIsLoading(true);
      try {
        const snap = await getDoc(doc(db, "warehouse_print_configs", "default_sheet"));
        if (snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data?.cards) && data.cards.length > 0) {
            setCards(
              data.cards.map((c: any, idx: number) => ({
                id: String(c.id || `wh_lbl_${idx + 1}`),
                title: String(c.title || ""),
                subtitle: String(c.subtitle || DEFAULT_SUBTITLE),
                dateReceived: String(c.dateReceived || ""),
                processingDate: String(c.processingDate || ""),
                expiryDate: String(c.expiryDate || ""),
                supplierBatch: String(c.supplierBatch || ""),
              }))
            );
          }
        }
      } catch (err) {
        console.warn("Failed loading saved warehouse print cards:", err);
      } finally {
        setIsLoading(false);
      }
    };
    loadSaved();
  }, []);

  const persistCards = useCallback(
    async (cardsToSave: WarehouseLabelCard[], silent = false) => {
      setIsSaving(true);
      try {
        await setDoc(
          doc(db, "warehouse_print_configs", "default_sheet"),
          {
            cards: cardsToSave,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        setIsDirty(false);
        if (!silent) {
          showToast("Warehouse print sheet saved!", "success");
        }
      } catch (err: any) {
        console.error("Failed saving warehouse print sheet:", err);
        if (!silent) {
          showToast("Failed to save: " + (err?.message || "Unknown error"), "error");
        }
      } finally {
        setIsSaving(false);
      }
    },
    [showToast]
  );

  // Debounced auto-save whenever cards change after initial load
  const scheduleAutoSave = useCallback(
    (nextCards: WarehouseLabelCard[]) => {
      setIsDirty(true);
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = setTimeout(() => {
        persistCards(nextCards, true);
      }, 900);
    },
    [persistCards]
  );

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  const handleUpdateCardField = (
    id: string,
    field: keyof WarehouseLabelCard,
    value: string
  ) => {
    setCards((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, [field]: value } : c));
      scheduleAutoSave(next);
      return next;
    });
  };

  const handleAddCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCardTitle.trim()) {
      showToast("Please enter an item title.", "error");
      return;
    }
    const newCard: WarehouseLabelCard = {
      id: `wh_lbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: newCardTitle.trim(),
      subtitle: newCardSubtitle.trim() || DEFAULT_SUBTITLE,
      dateReceived: "",
      processingDate: "",
      expiryDate: "",
      supplierBatch: "",
    };
    setCards((prev) => {
      const next = [...prev, newCard];
      scheduleAutoSave(next);
      return next;
    });
    setNewCardTitle("");
    setNewCardSubtitle(DEFAULT_SUBTITLE);
    setIsAddModalOpen(false);
    showToast(`Added "${newCard.title}" card!`, "success");
  };

  const handleRemoveCard = (id: string) => {
    setCards((prev) => {
      const next = prev.filter((c) => c.id !== id);
      scheduleAutoSave(next);
      return next;
    });
  };

  const handleClearAllValues = () => {
    setCards((prev) => {
      const next = prev.map((c) => ({
        ...c,
        dateReceived: "",
        processingDate: "",
        expiryDate: "",
        supplierBatch: "",
      }));
      scheduleAutoSave(next);
      return next;
    });
    showToast("Cleared all input values for blank handwriting print.", "info");
  };

  const handleFillReceivedDateForAll = () => {
    const formatted = formatDateDDMMYYYY(bulkDateInput || getTodayDateISO());
    setCards((prev) => {
      const next = prev.map((c) => ({
        ...c,
        dateReceived: formatted,
      }));
      scheduleAutoSave(next);
      return next;
    });
    showToast(`Filled Date Received (${formatted}) across all ${cards.length} cards.`, "success");
  };

  const handleResetDefaults = () => {
    const defaults = createDefaultCards();
    setCards(defaults);
    setIsResetModalOpen(false);
    persistCards(defaults, false);
  };

  const handleLoadMissingFromManufacturing = async () => {
    setIsImportingStock(true);
    try {
      const snap = await getDocs(query(collection(db, "manufacturing_items"), orderBy("name", "asc")));
      const existingNames = new Set(cards.map((c) => c.title.trim().toLowerCase()));
      const additions: WarehouseLabelCard[] = [];

      snap.docs.forEach((d) => {
        const name = String(d.data()?.name || "").trim();
        if (name && !existingNames.has(name.toLowerCase())) {
          existingNames.add(name.toLowerCase());
          additions.push({
            id: `wh_mfg_${d.id}`,
            title: name,
            subtitle: DEFAULT_SUBTITLE,
            dateReceived: "",
            processingDate: "",
            expiryDate: "",
            supplierBatch: "",
          });
        }
      });

      if (additions.length === 0) {
        showToast("All manufacturing stock items are already in the list.", "info");
      } else {
        setCards((prev) => {
          const next = [...prev, ...additions];
          scheduleAutoSave(next);
          return next;
        });
        showToast(`Imported ${additions.length} additional raw material cards.`, "success");
      }
    } catch (err: any) {
      showToast("Failed loading stock items: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsImportingStock(false);
    }
  };

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.supplierBatch.toLowerCase().includes(q) ||
        c.dateReceived.toLowerCase().includes(q)
    );
  }, [cards, searchQuery]);

  // Paginate filtered cards (or all cards on print) into A4 landscape pages of 25 cards each (5 x 5)
  const a4Pages = useMemo(() => {
    const source = filteredCards;
    if (source.length === 0) return [];
    const pages: WarehouseLabelCard[][] = [];
    for (let i = 0; i < source.length; i += CARDS_PER_A4_SHEET) {
      pages.push(source.slice(i, i + CARDS_PER_A4_SHEET));
    }
    return pages;
  }, [filteredCards]);

  const handlePrintA4 = async () => {
    if (isDirty) {
      await persistCards(cardsRef.current, true);
    }
    setTimeout(() => {
      window.print();
    }, 60);
  };

  return (
    <div className="p-4 md:p-6 w-full space-y-4">
      {/* Scoped A4 Landscape Print Styles (5 x 5 cards per page matching attached image) */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              @page {
                size: A4 landscape;
                margin: 0 !important;
              }
              html, body {
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              body:has(#warehouse-print-sheets) aside,
              body:has(#warehouse-print-sheets) header,
              body:has(#warehouse-print-sheets) nav,
              body:has(#warehouse-print-sheets) .no-print {
                display: none !important;
              }
              body:has(#warehouse-print-sheets) main {
                overflow: visible !important;
                min-height: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
              }
              #warehouse-print-sheets {
                display: block !important;
                position: static !important;
                width: 297mm !important;
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
              }
              .warehouse-a4-sheet {
                width: 297mm !important;
                height: 209mm !important;
                padding: 5.5mm !important;
                margin: 0 !important;
                border: none !important;
                box-shadow: none !important;
                border-radius: 0 !important;
                page-break-after: always !important;
                break-after: page !important;
                overflow: hidden !important;
                box-sizing: border-box !important;
              }
              .warehouse-a4-sheet:last-child {
                page-break-after: auto !important;
                break-after: auto !important;
              }
              .warehouse-print-input::placeholder {
                color: transparent !important;
              }
            }
          `,
        }}
      />

      {/* Screen Header & Controls (Hidden when printing) */}
      <div className="no-print space-y-4">
        <div
          className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b"
          style={{ borderColor: "var(--color-border-subtle)" }}
        >
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: "var(--color-brand-primary-light)",
                  color: "var(--color-brand-primary)",
                }}
              >
                <Printer size={18} />
              </div>
              <h1
                className="text-xl sm:text-2xl text-[var(--color-text-primary)] tracking-tight"
                style={{ fontWeight: 500 }}
              >
                Warehouse Print
              </h1>
              <span className="px-2 py-0.5 text-xs rounded font-mono bg-slate-100 text-slate-600 border border-slate-200">
                {cards.length} Labels • {Math.max(1, a4Pages.length)} A4 Landscape{" "}
                {a4Pages.length === 1 ? "Sheet" : "Sheets"}
              </span>
              {isSaving ? (
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-[#348bdd] border border-sky-200 text-[10px] font-mono">
                  <Loader2 size={10} className="animate-spin" />
                  Saving...
                </span>
              ) : (
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono">
                  <CheckCircle2 size={10} />
                  {isDirty ? "Unsaved edits" : "Saved"}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              Edit dates or batch numbers directly on the cards (or leave blank for handwriting) and print 25 labels per A4 Landscape sheet.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* View Mode Toggle (A4 5x5 Live Sheet vs Quick Table Input) */}
            <div className="flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("sheet")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  viewMode === "sheet"
                    ? "bg-white text-[#348bdd] shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <LayoutGrid size={12} />
                <span>A4 Sheet (5×5)</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  viewMode === "table"
                    ? "bg-white text-[#348bdd] shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Table2 size={12} />
                <span>Quick Input Table</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer shadow-2xs"
            >
              <Plus size={13} className="text-[#348bdd]" />
              <span>Add Label</span>
            </button>

            <button
              type="button"
              disabled={isSaving}
              onClick={() => persistCards(cards, false)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer shadow-2xs disabled:opacity-50"
            >
              <Save size={13} className="text-emerald-600" />
              <span>Save</span>
            </button>

            <button
              type="button"
              onClick={handlePrintA4}
              disabled={filteredCards.length === 0}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white font-medium cursor-pointer shadow-xs disabled:opacity-50"
            >
              <Printer size={14} />
              <span>Print A4 Sheet</span>
            </button>
          </div>
        </div>

        {/* Filter & Bulk Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-2xs text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {/* Search Filter */}
            <div className="relative w-56">
              <Search size={13} className="absolute left-2.5 top-2 text-slate-400" />
              <input
                type="text"
                placeholder="Search material name or batch..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs focus:outline-none focus:border-[#348bdd]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Bulk Fill Date Received */}
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200">
              <span className="text-slate-500 whitespace-nowrap">Fill Date Received:</span>
              <CustomDatePicker
                value={bulkDateInput}
                onChange={(v) => setBulkDateInput(v || getTodayDateISO())}
                compact
                clearable={false}
              />
              <button
                type="button"
                onClick={handleFillReceivedDateForAll}
                className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium cursor-pointer flex items-center gap-1"
              >
                <Calendar size={12} />
                <span>Apply All</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadMissingFromManufacturing}
              disabled={isImportingStock}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer flex items-center gap-1.5"
              title="Append any items from Manufacturing Stock not already in list"
            >
              {isImportingStock ? (
                <Loader2 size={12} className="animate-spin text-[#348bdd]" />
              ) : (
                <Download size={12} className="text-[#348bdd]" />
              )}
              <span>Import Stock Items</span>
            </button>

            <button
              type="button"
              onClick={handleClearAllValues}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer flex items-center gap-1.5"
              title="Clear all entered dates & batch numbers so boxes print blank"
            >
              <Eraser size={12} className="text-amber-600" />
              <span>Clear Values</span>
            </button>

            <button
              type="button"
              onClick={() => setIsResetModalOpen(true)}
              className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium cursor-pointer flex items-center gap-1.5"
              title="Restore exact 25 default labels"
            >
              <RotateCcw size={12} />
              <span>Reset 25 Defaults</span>
            </button>
          </div>
        </div>
      </div>

      {/* Quick Form / Table Editor (Screen Only when viewMode === "table") */}
      {viewMode === "table" && !isLoading && (
        <div className="no-print bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-mono uppercase text-slate-500">
                  <th className="py-2.5 px-3 w-10 text-center">#</th>
                  <th className="py-2.5 px-3 min-w-[180px]">Material Name</th>
                  <th className="py-2.5 px-3 min-w-[140px]">Date Received</th>
                  <th className="py-2.5 px-3 min-w-[140px]">Processing Date</th>
                  <th className="py-2.5 px-3 min-w-[140px]">Expiry / Best Before</th>
                  <th className="py-2.5 px-3 min-w-[160px]">Supplier Batch / Lot No</th>
                  <th className="py-2.5 px-3 w-12 text-center">Del</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCards.map((card, idx) => (
                  <tr key={card.id} className="hover:bg-slate-50/60">
                    <td className="py-2 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={card.title}
                        onChange={(e) => handleUpdateCardField(card.id, "title", e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-900 focus:outline-none focus:border-[#348bdd]"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        placeholder="DD-MM-YYYY"
                        value={card.dateReceived}
                        onChange={(e) =>
                          handleUpdateCardField(card.id, "dateReceived", e.target.value)
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono focus:outline-none focus:border-[#348bdd]"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        placeholder="DD-MM-YYYY"
                        value={card.processingDate}
                        onChange={(e) =>
                          handleUpdateCardField(card.id, "processingDate", e.target.value)
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono focus:outline-none focus:border-[#348bdd]"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        placeholder="DD-MM-YYYY"
                        value={card.expiryDate}
                        onChange={(e) =>
                          handleUpdateCardField(card.id, "expiryDate", e.target.value)
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono focus:outline-none focus:border-[#348bdd]"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        placeholder="Batch / Lot No"
                        value={card.supplierBatch}
                        onChange={(e) =>
                          handleUpdateCardField(card.id, "supplierBatch", e.target.value)
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono focus:outline-none focus:border-[#348bdd]"
                      />
                    </td>
                    <td className="py-2 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleRemoveCard(card.id)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Remove card"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* A4 LANDSCAPE PRINT SHEETS (Shown visibly on screen in 'sheet' mode & ALWAYS active for window.print) */}
      {isLoading ? (
        <div className="no-print py-24 flex flex-col items-center justify-center gap-2 bg-white rounded-2xl border border-slate-200 text-slate-400 text-xs">
          <Loader2 size={24} className="animate-spin text-[#348bdd]" />
          <span>Loading warehouse labels...</span>
        </div>
      ) : a4Pages.length === 0 ? (
        <div className="no-print py-20 flex flex-col items-center justify-center gap-2 bg-white rounded-2xl border border-slate-200 text-slate-400 text-xs">
          <Boxes size={28} className="text-slate-300" />
          <span className="font-medium text-slate-700">No warehouse labels match your filter</span>
        </div>
      ) : (
        <div
          id="warehouse-print-sheets"
          className={`${
            viewMode === "sheet" ? "block" : "hidden print:block"
          } overflow-x-auto pb-4 space-y-6`}
        >
          {a4Pages.map((pageCards, pageIndex) => (
            <div
              key={`a4_page_${pageIndex}`}
              className="warehouse-a4-sheet mx-auto bg-white border border-slate-200 shadow-lg rounded-xl overflow-hidden print:shadow-none print:border-none"
              style={{
                width: "297mm",
                minWidth: "297mm",
                height: "210mm",
                padding: "5.5mm",
                boxSizing: "border-box",
              }}
            >
              {/* 5 x 5 Grid matching exact attached A4 image */}
              <div
                className="grid grid-cols-5 grid-rows-5 w-full h-full"
                style={{ gap: "3mm" }}
              >
                {pageCards.map((card) => (
                  <div
                    key={card.id}
                    className="group relative flex flex-col bg-white"
                    style={{
                      border: "1.6px solid #2b6748",
                      borderRadius: "7px",
                      padding: "2px",
                      boxSizing: "border-box",
                      overflow: "hidden",
                    }}
                  >
                    {/* Delete Card Button (Screen Only on Hover) */}
                    <button
                      type="button"
                      onClick={() => handleRemoveCard(card.id)}
                      className="no-print opacity-0 group-hover:opacity-100 absolute top-1 right-1 z-10 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center shadow cursor-pointer transition-opacity"
                      title={`Remove ${card.title}`}
                    >
                      <X size={10} />
                    </button>

                    {/* Inner Framed Card */}
                    <div
                      className="flex-1 flex flex-col bg-white overflow-hidden"
                      style={{
                        border: "1px solid #4d8064",
                        borderRadius: "4.5px",
                      }}
                    >
                      {/* Light Mint Header Band */}
                      <div
                        className="px-1.5 py-1 text-center shrink-0"
                        style={{
                          backgroundColor: "#e6f0ea",
                          borderBottom: "1px solid #598c70",
                        }}
                      >
                        <input
                          type="text"
                          value={card.title}
                          onChange={(e) => handleUpdateCardField(card.id, "title", e.target.value)}
                          className="warehouse-print-input w-full text-center bg-transparent border-none focus:outline-none focus:bg-white/70 rounded px-0.5 leading-tight truncate"
                          style={{
                            color: "#1b4d33",
                            fontWeight: 600,
                            fontSize: "10.5pt",
                          }}
                          title="Click to edit title"
                        />
                        <div
                          className="uppercase tracking-wider truncate"
                          style={{
                            color: "#52796f",
                            fontSize: "4.6pt",
                            letterSpacing: "0.04em",
                            marginTop: "0.5px",
                          }}
                        >
                          {card.subtitle || DEFAULT_SUBTITLE}
                        </div>
                      </div>

                      {/* 4 Input Field Rows */}
                      <div className="flex-1 flex flex-col justify-evenly px-1.5 py-1 gap-0.5">
                        {/* 1. Date Received */}
                        <div className="flex items-center justify-between gap-1">
                          <label
                            className="shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: "6.4pt",
                              color: "#1f2937",
                              fontWeight: 500,
                              width: "46%",
                            }}
                          >
                            Date Received
                          </label>
                          <input
                            type="text"
                            value={card.dateReceived}
                            placeholder=""
                            onChange={(e) =>
                              handleUpdateCardField(card.id, "dateReceived", e.target.value)
                            }
                            className="warehouse-print-input flex-1 min-w-0 bg-white focus:outline-none focus:border-[#2b6748] px-1 text-center font-mono"
                            style={{
                              height: "15.5px",
                              fontSize: "6.8pt",
                              color: "#0f172a",
                              border: "0.9px solid #9ca3af",
                              borderRadius: "2.5px",
                            }}
                          />
                        </div>

                        {/* 2. Processing Date */}
                        <div className="flex items-center justify-between gap-1">
                          <label
                            className="shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: "6.4pt",
                              color: "#1f2937",
                              fontWeight: 500,
                              width: "46%",
                            }}
                          >
                            Processing Date
                          </label>
                          <input
                            type="text"
                            value={card.processingDate}
                            placeholder=""
                            onChange={(e) =>
                              handleUpdateCardField(card.id, "processingDate", e.target.value)
                            }
                            className="warehouse-print-input flex-1 min-w-0 bg-white focus:outline-none focus:border-[#2b6748] px-1 text-center font-mono"
                            style={{
                              height: "15.5px",
                              fontSize: "6.8pt",
                              color: "#0f172a",
                              border: "0.9px solid #9ca3af",
                              borderRadius: "2.5px",
                            }}
                          />
                        </div>

                        {/* 3. Expiry / Best Before */}
                        <div className="flex items-center justify-between gap-1">
                          <label
                            className="shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: "6.4pt",
                              color: "#1f2937",
                              fontWeight: 500,
                              width: "46%",
                            }}
                          >
                            Expiry / Best Before
                          </label>
                          <input
                            type="text"
                            value={card.expiryDate}
                            placeholder=""
                            onChange={(e) =>
                              handleUpdateCardField(card.id, "expiryDate", e.target.value)
                            }
                            className="warehouse-print-input flex-1 min-w-0 bg-white focus:outline-none focus:border-[#2b6748] px-1 text-center font-mono"
                            style={{
                              height: "15.5px",
                              fontSize: "6.8pt",
                              color: "#0f172a",
                              border: "0.9px solid #9ca3af",
                              borderRadius: "2.5px",
                            }}
                          />
                        </div>

                        {/* 4. Supplier Batch / Lot No */}
                        <div className="flex items-center justify-between gap-1">
                          <label
                            className="shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: "6.1pt",
                              color: "#1f2937",
                              fontWeight: 500,
                              width: "48%",
                            }}
                          >
                            Supplier Batch / Lot No
                          </label>
                          <input
                            type="text"
                            value={card.supplierBatch}
                            placeholder=""
                            onChange={(e) =>
                              handleUpdateCardField(card.id, "supplierBatch", e.target.value)
                            }
                            className="warehouse-print-input flex-1 min-w-0 bg-white focus:outline-none focus:border-[#2b6748] px-1 text-center font-mono"
                            style={{
                              height: "15.5px",
                              fontSize: "6.8pt",
                              color: "#0f172a",
                              border: "0.9px solid #9ca3af",
                              borderRadius: "2.5px",
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Label Modal */}
      {isAddModalOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setIsAddModalOpen(false)}
        >
          <form
            onSubmit={handleAddCard}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Add Warehouse Label Card</h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Material / Item Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newCardTitle}
                  onChange={(e) => setNewCardTitle(e.target.value)}
                  placeholder="e.g. Ghee / Pistachio / Almond"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:border-[#348bdd]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Subtitle Header
                </label>
                <input
                  type="text"
                  value={newCardSubtitle}
                  onChange={(e) => setNewCardSubtitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:border-[#348bdd]"
                />
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white text-xs font-medium cursor-pointer"
              >
                Add Label
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset 25 Defaults Confirmation */}
      <ConfirmationModal
        isOpen={isResetModalOpen}
        title="Reset to 25 Default Labels?"
        message="This will replace the current label list and clear any custom cards/values back to the original 25 Warehouse Print cards."
        confirmText="Reset Defaults"
        cancelText="Cancel"
        onConfirm={handleResetDefaults}
        onCancel={() => setIsResetModalOpen(false)}
      />
    </div>
  );
}
