"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  collection,
  query,
  orderBy,
  where,
  onSnapshot,
  doc,
  setDoc,
  writeBatch,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ToastProvider";
import CustomDatePicker from "@/components/CustomDatePicker";
import { getOptimizedImageUrl } from "@/lib/imageUtils";
import { formatDateDDMMYYYY, getTodayDateISO } from "@/lib/dateUtils";
import {
  ArrowDownToLine,
  Store,
  Search,
  Plus,
  Minus,
  Boxes,
  Loader2,
  Scale,
  X,
  Check,
  Barcode,
  Calendar,
  CalendarCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Equal,
  ShieldCheck,
  StickyNote,
} from "lucide-react";

interface StoreOption {
  id: string;
  name: string;
  phone?: string;
  address?: string;
}

interface ProductItem {
  id: string;
  name: string;
  unit: string;
  amount: number;
  imageUrl?: string;
  categoryName?: string;
  barcode?: string;
  shortCode?: string;
  piecesPerKg?: number | string;
  kgPerTray?: number | string;
}

type StockActionMode = "increase" | "decrease" | "set";
type InputUnit = "Tray" | "KG" | "piece" | "litre";

interface DailyEntryItem {
  id: string;
  mode: StockActionMode;
  inputQty: number;
  inputUnit: InputUnit;
  nativeDelta: number;
  nativeAfter: number;
  kgAfter: number;
  timestamp: string;
  editedBy?: string;
}

interface DailyStockLog {
  id: string; // `${storeId}_${dateStr}_${productId}`
  storeId: string;
  storeMonth: string; // `${storeId}_${YYYY-MM}`
  date: string; // `YYYY-MM-DD`
  month: string; // `YYYY-MM`
  productId: string;
  productName: string;
  closingQtyNative: number;
  closingKg: number;
  unit: string;
  lastMode?: StockActionMode;
  lastInputQty?: number;
  lastInputUnit?: InputUnit;
  entries?: DailyEntryItem[];
  updatedAt?: any;
}

interface RowDraft {
  mode: StockActionMode;
  quantity: string;
  unit: InputUnit;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3) return getTodayDateISO();
  const d = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function TraySvgIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 9l2-4h14l2 4" />
      <path d="M2 9h20l-2 9H4L2 9z" />
      <path d="M8.5 9v9" />
      <path d="M15.5 9v9" />
    </svg>
  );
}

export default function StoreStockEntryPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const isSuperAdmin = currentUser?.role === "admin";

  // Date State: By default today is selected; Super Admin can switch to previous dates
  const [todayStr, setTodayStr] = useState<string>(getTodayDateISO());
  const [selectedDateStr, setSelectedDateStr] = useState<string>(getTodayDateISO());

  // Sync today's date if app stays open past midnight
  useEffect(() => {
    const timer = setInterval(() => {
      const latest = getTodayDateISO();
      setTodayStr((prev) => {
        if (prev !== latest) {
          setSelectedDateStr((cur) => (cur === prev ? latest : cur));
          return latest;
        }
        return prev;
      });
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Lock non-Super Admin strictly to today's date
  useEffect(() => {
    if (!isSuperAdmin && selectedDateStr !== todayStr) {
      setSelectedDateStr(todayStr);
    }
  }, [isSuperAdmin, selectedDateStr, todayStr]);

  const effectiveDateStr = isSuperAdmin ? selectedDateStr : todayStr;
  const isViewingPreviousDate = isSuperAdmin && effectiveDateStr < todayStr;

  // Firestore data (no carry-forward: strictly day-by-day from store_stock_daily_logs)
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [dayLogsMap, setDayLogsMap] = useState<Map<string, DailyStockLog>>(new Map());
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Filters & Card expansion
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});

  // Editing State (per-card drafts + Edit All bulk bar)
  const [isBulkEditOpen, setIsBulkEditOpen] = useState<boolean>(false);
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({});
  const [globalBulkMode, setGlobalBulkMode] = useState<StockActionMode>("set");
  const [globalBulkUnit, setGlobalBulkUnit] = useState<InputUnit>("Tray");
  const [applyAllQtyInput, setApplyAllQtyInput] = useState<string>("");
  const [savingProductId, setSavingProductId] = useState<string | null>(null);
  const [isSavingAll, setIsSavingAll] = useState<boolean>(false);

  // Daily Note State (separate per store + date)
  const [dailyNoteText, setDailyNoteText] = useState<string>("");
  const [savedDailyNote, setSavedDailyNote] = useState<string>("");
  const [dailyNoteUpdatedBy, setDailyNoteUpdatedBy] = useState<string>("");
  const [isSavingNote, setIsSavingNote] = useState<boolean>(false);

  // 1. Subscribe to Stores & Products
  useEffect(() => {
    setIsLoading(true);

    const unsubStores = onSnapshot(
      query(collection(db, "stores"), orderBy("name", "asc")),
      (snap) => {
        const list: StoreOption[] = snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name || "Store",
          phone: d.data().phone,
          address: d.data().address,
        }));
        setStores(list);
        if (list.length > 0 && !selectedStoreId) {
          setSelectedStoreId(list[0].id);
        }
      },
      (err) => console.warn("Stores listener error:", err)
    );

    const unsubProducts = onSnapshot(
      query(collection(db, "products"), orderBy("name", "asc")),
      (snap) => {
        const pList: ProductItem[] = snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name || "",
          unit: d.data().unit || "piece",
          amount: Number(d.data().amount) || 0,
          imageUrl: d.data().imageUrl || "",
          categoryName: d.data().categoryName || "General",
          barcode: d.data().barcode || "",
          shortCode: d.data().shortCode || "",
          piecesPerKg: d.data().piecesPerKg || "",
          kgPerTray: d.data().kgPerTray || "",
        }));
        setProducts(pList);
        setIsLoading(false);
      },
      (err) => {
        console.error("Products listener error:", err);
        setIsLoading(false);
      }
    );

    return () => {
      unsubStores();
      unsubProducts();
    };
  }, [selectedStoreId]);

  // 2. Subscribe strictly to logs for the selected date (NO carry-forward from earlier dates)
  useEffect(() => {
    if (!selectedStoreId || !effectiveDateStr) {
      setDayLogsMap(new Map());
      return;
    }

    const qDayLogs = query(
      collection(db, "store_stock_daily_logs"),
      where("date", "==", effectiveDateStr)
    );

    const unsubDayLogs = onSnapshot(
      qDayLogs,
      (snap) => {
        const map = new Map<string, DailyStockLog>();
        snap.docs.forEach((d) => {
          const data = d.data() as Omit<DailyStockLog, "id">;
          if (data.storeId === selectedStoreId) {
            map.set(data.productId, {
              id: d.id,
              ...data,
            });
          }
        });
        setDayLogsMap(map);
      },
      (err) => console.warn("Daily logs listener error:", err)
    );

    return () => unsubDayLogs();
  }, [selectedStoreId, effectiveDateStr]);

  // Clear pending drafts whenever date or store changes
  useEffect(() => {
    setRowDrafts({});
    setApplyAllQtyInput("");
  }, [effectiveDateStr, selectedStoreId]);

  // 3. Subscribe strictly to daily note for the selected store + date
  useEffect(() => {
    if (!selectedStoreId || !effectiveDateStr) {
      setDailyNoteText("");
      setSavedDailyNote("");
      setDailyNoteUpdatedBy("");
      return;
    }

    const noteDocRef = doc(
      db,
      "store_stock_daily_notes",
      `${selectedStoreId}_${effectiveDateStr}`
    );

    const unsubNote = onSnapshot(
      noteDocRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const noteVal = typeof data.note === "string" ? data.note : "";
          setDailyNoteText(noteVal);
          setSavedDailyNote(noteVal);
          setDailyNoteUpdatedBy(data.updatedBy || "");
        } else {
          setDailyNoteText("");
          setSavedDailyNote("");
          setDailyNoteUpdatedBy("");
        }
      },
      (err) => console.warn("Daily note listener error:", err)
    );

    return () => unsubNote();
  }, [selectedStoreId, effectiveDateStr]);

  const handleSaveDailyNote = async () => {
    if (!selectedStoreId || !effectiveDateStr) return;
    if (effectiveDateStr !== todayStr && !isSuperAdmin) {
      showToast("Only Super Admin can edit notes for previous dates.", "error");
      return;
    }

    setIsSavingNote(true);
    const editorLabel = isSuperAdmin
      ? currentUser?.displayName || "Super Admin"
      : currentUser?.role === "staff"
      ? currentUser.name
      : "Counter";

    try {
      const noteDocId = `${selectedStoreId}_${effectiveDateStr}`;
      await setDoc(
        doc(db, "store_stock_daily_notes", noteDocId),
        {
          storeId: selectedStoreId,
          storeName: currentStore?.name || "Store",
          date: effectiveDateStr,
          month: effectiveDateStr.slice(0, 7),
          note: dailyNoteText.trim(),
          updatedBy: editorLabel,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setSavedDailyNote(dailyNoteText.trim());
      setDailyNoteText(dailyNoteText.trim());
      showToast(
        `✓ Saved note for ${formatDateDDMMYYYY(effectiveDateStr)}`,
        "success"
      );
    } catch (err: any) {
      showToast("Error saving note: " + err.message, "error");
    } finally {
      setIsSavingNote(false);
    }
  };

  const currentStore = useMemo(() => {
    return stores.find((s) => s.id === selectedStoreId) || stores[0];
  }, [stores, selectedStoreId]);

  // Unit & KG conversion helpers
  const getTrayCount = useCallback((product: ProductItem, nativeQty: number, kgVal: number): number => {
    const u = product.unit.toLowerCase().trim();
    if (u === "tray" || u.includes("tray")) {
      return Number(nativeQty.toFixed(2));
    }
    const kpt = Number(product.kgPerTray) || 2.5;
    if (kpt <= 0) return 0;
    return Number((kgVal / kpt).toFixed(2));
  }, []);

  const calculateKg = useCallback((product: ProductItem, qty: number): number => {
    if (qty <= 0) return 0;
    const u = product.unit.toLowerCase().trim();
    if (u === "kg" || u.includes("kilo") || u === "litre" || u === "liter" || u === "ltr") {
      return Number(qty.toFixed(3));
    }
    if (u === "tray" || u.includes("tray")) {
      const kpt = Number(product.kgPerTray) || 2.5;
      return Number((qty * kpt).toFixed(3));
    }
    const ppk = Number(product.piecesPerKg) || 0;
    if (ppk > 0) {
      return Number((qty / ppk).toFixed(3));
    }
    return 0;
  }, []);

  const convertInputToKg = useCallback((product: ProductItem, qty: number, unit: string): number => {
    if (qty <= 0 || isNaN(qty)) return 0;
    const u = unit.toLowerCase().trim();
    if (u === "kg" || u.includes("kilo") || u === "litre" || u === "liter" || u === "ltr") {
      return Number(qty.toFixed(3));
    }
    if (u === "tray" || u.includes("tray")) {
      const kpt = Number(product.kgPerTray) || 2.5;
      return Number((qty * kpt).toFixed(3));
    }
    if (u === "piece" || u === "pieces" || u === "pcs") {
      const ppk = Number(product.piecesPerKg) || 20;
      return Number((qty / ppk).toFixed(3));
    }
    return Number(qty.toFixed(3));
  }, []);

  const convertToNativeUnit = useCallback(
    (product: ProductItem, qty: number, unit: string): number => {
      const nativeU = product.unit.toLowerCase().trim();
      const inputU = unit.toLowerCase().trim();

      if (nativeU === inputU) return Number(qty.toFixed(2));

      const kg = convertInputToKg(product, qty, unit);

      if (
        nativeU === "kg" ||
        nativeU.includes("kilo") ||
        nativeU === "litre" ||
        nativeU === "liter" ||
        nativeU === "ltr"
      ) {
        return Number(kg.toFixed(2));
      }
      if (nativeU === "tray" || nativeU.includes("tray")) {
        const kpt = Number(product.kgPerTray) || 2.5;
        return Number((kg / kpt).toFixed(2));
      }
      if (nativeU === "piece" || nativeU === "pieces" || nativeU === "pcs") {
        const ppk = Number(product.piecesPerKg) || 20;
        return Math.round(kg * ppk);
      }
      return Number(kg.toFixed(2));
    },
    [convertInputToKg]
  );

  // Categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.categoryName) set.add(p.categoryName);
    });
    return Array.from(set);
  }, [products]);

  // Filtered product list with strictly THAT date's quantity (defaults to 0 each day)
  const stockRows = useMemo(() => {
    if (!selectedStoreId) return [];
    return products
      .filter((p) => {
        if (categoryFilter !== "all" && p.categoryName !== categoryFilter) {
          return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const mName = p.name.toLowerCase().includes(q);
          const mBar = (p.barcode || "").toLowerCase().includes(q);
          const mShort = (p.shortCode || "").toLowerCase().includes(q);
          if (!mName && !mBar && !mShort) return false;
        }
        return true;
      })
      .map((p) => {
        const dayLog = dayLogsMap.get(p.id);
        const dayQty = dayLog ? Number(dayLog.closingQtyNative || 0) : 0;
        const dayKg = dayLog
          ? Number(dayLog.closingKg ?? calculateKg(p, dayQty))
          : 0;
        return {
          product: p,
          dayQty: Number(dayQty.toFixed(2)),
          dayKg: Number(dayKg.toFixed(3)),
          dayLog,
        };
      });
  }, [products, selectedStoreId, dayLogsMap, categoryFilter, searchQuery, calculateKg]);

  // Selected-date total KG & entered items count
  const daySummary = useMemo(() => {
    let totalKg = 0;
    let enteredItemsCount = 0;
    products.forEach((p) => {
      const log = dayLogsMap.get(p.id);
      if (log) {
        const kg = Number(log.closingKg ?? calculateKg(p, Number(log.closingQtyNative || 0)));
        totalKg += kg;
        if (Number(log.closingQtyNative || 0) > 0 || (log.entries?.length || 0) > 0) {
          enteredItemsCount += 1;
        }
      }
    });
    return {
      totalKg: Number(totalKg.toFixed(3)),
      enteredItemsCount,
    };
  }, [products, dayLogsMap, calculateKg]);

  // Compute resulting stock for a given action + input
  const computeResultingStock = useCallback(
    (
      product: ProductItem,
      baseDayNativeQty: number,
      mode: StockActionMode,
      inputQty: number,
      inputUnit: InputUnit
    ) => {
      const nativeChange = convertToNativeUnit(product, inputQty, inputUnit);
      let nextNativeQty = baseDayNativeQty;
      let nativeDelta = 0;

      if (mode === "increase") {
        nextNativeQty = Number((baseDayNativeQty + nativeChange).toFixed(2));
        nativeDelta = nativeChange;
      } else if (mode === "decrease") {
        nextNativeQty = Number(Math.max(0, baseDayNativeQty - nativeChange).toFixed(2));
        nativeDelta = Number((nextNativeQty - baseDayNativeQty).toFixed(2));
      } else {
        nextNativeQty = Number(Math.max(0, nativeChange).toFixed(2));
        nativeDelta = Number((nextNativeQty - baseDayNativeQty).toFixed(2));
      }

      const nextKg = calculateKg(product, nextNativeQty);
      return {
        nativeChange,
        nativeDelta,
        nextNativeQty,
        nextKg,
      };
    },
    [calculateKg, convertToNativeUnit]
  );

  // Persist single card update strictly to selected date's daily log (and sync store_inventory only when Today)
  const persistSingleDayStock = async (
    product: ProductItem,
    baseDayQty: number,
    mode: StockActionMode,
    inputQty: number,
    inputUnit: InputUnit
  ) => {
    if (!selectedStoreId) return;
    if (!isSuperAdmin) {
      throw new Error("Only Super Admin can set store stock.");
    }
    if (effectiveDateStr !== todayStr && !isSuperAdmin) {
      throw new Error("Only Super Admin can edit previous dates.");
    }

    const { nativeDelta, nextNativeQty, nextKg } = computeResultingStock(
      product,
      baseDayQty,
      mode,
      inputQty,
      inputUnit
    );
    const inputKg = convertInputToKg(product, inputQty, inputUnit);

    const logId = `${selectedStoreId}_${effectiveDateStr}_${product.id}`;
    const existingLog = dayLogsMap.get(product.id);
    const prevEntries = existingLog?.entries || [];

    const editorLabel = currentUser?.displayName || "Super Admin";

    const newEntry: DailyEntryItem = {
      id: `ent_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      mode,
      inputQty,
      inputUnit,
      nativeDelta,
      nativeAfter: nextNativeQty,
      kgAfter: nextKg,
      timestamp: new Date().toISOString(),
      editedBy: editorLabel,
    };

    const actionWord = mode === "increase" ? "+" : mode === "decrease" ? "-" : "=";
    const batch = writeBatch(db);

    batch.set(
      doc(db, "store_stock_daily_logs", logId),
      {
        storeId: selectedStoreId,
        storeMonth: `${selectedStoreId}_${effectiveDateStr.slice(0, 7)}`,
        date: effectiveDateStr,
        month: effectiveDateStr.slice(0, 7),
        productId: product.id,
        productName: product.name,
        closingQtyNative: nextNativeQty,
        closingKg: nextKg,
        unit: product.unit,
        lastMode: mode,
        lastInputQty: inputQty,
        lastInputUnit: inputUnit,
        entries: [...prevEntries, newEntry],
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    if (effectiveDateStr === todayStr) {
      batch.set(
        doc(db, "store_inventory", `${selectedStoreId}_${product.id}`),
        {
          storeId: selectedStoreId,
          storeName: currentStore?.name || "Store",
          productId: product.id,
          productName: product.name,
          quantity: nextNativeQty,
          calculatedKg: nextKg,
          unit: product.unit,
          lastDate: effectiveDateStr,
          lastUpdated: serverTimestamp(),
          lastNote: `${actionWord}${inputQty} ${inputUnit} (~${inputKg} KG) on ${effectiveDateStr}`,
        },
        { merge: true }
      );
    }

    await batch.commit();
    return { nextNativeQty, nextKg, inputKg };
  };

  // Draft helpers (Tray selected by default, Set mode by default)
  const getDraftForRow = useCallback(
    (productId: string): RowDraft => {
      return (
        rowDrafts[productId] || {
          mode: "set",
          quantity: "",
          unit: globalBulkUnit || "Tray",
        }
      );
    },
    [rowDrafts, globalBulkUnit]
  );

  const updateRowDraft = useCallback(
    (productId: string, patch: Partial<RowDraft>) => {
      setRowDrafts((prev) => {
        const current = prev[productId] || {
          mode: "set",
          quantity: "",
          unit: globalBulkUnit || "Tray",
        };
        return {
          ...prev,
          [productId]: {
            ...current,
            ...patch,
          },
        };
      });
    },
    [globalBulkUnit]
  );

  const handleStepRowQty = useCallback(
    (productId: string, action: "increase" | "decrease") => {
      setRowDrafts((prev) => {
        const current = prev[productId] || {
          mode: "set",
          quantity: "",
          unit: globalBulkUnit || "Tray",
        };
        if (current.mode !== action || current.quantity === "") {
          return {
            ...prev,
            [productId]: {
              ...current,
              mode: action,
              quantity: "1",
            },
          };
        }
        const base = Number(current.quantity) || 0;
        const nextVal = Number((base + 1).toFixed(2));
        return {
          ...prev,
          [productId]: {
            ...current,
            mode: action,
            quantity: String(nextVal),
          },
        };
      });
    },
    [globalBulkUnit]
  );

  // Save single card
  const handleSaveCard = async (product: ProductItem, baseDayQty: number) => {
    const draft = getDraftForRow(product.id);
    const numQty = Number(draft.quantity);
    if (draft.quantity === "" || isNaN(numQty) || (draft.mode === "set" ? numQty < 0 : numQty <= 0)) {
      showToast(`Enter a valid quantity for ${product.name}`, "error");
      return;
    }

    setSavingProductId(product.id);
    try {
      const res = await persistSingleDayStock(product, baseDayQty, draft.mode, numQty, draft.unit);
      setRowDrafts((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      const actionLabel = draft.mode === "increase" ? "Added" : draft.mode === "decrease" ? "Deducted" : "Set";
      showToast(
        `✓ ${product.name} (${formatDateDDMMYYYY(effectiveDateStr)}): ${actionLabel} ${numQty} ${draft.unit} • Day Stock: ${res?.nextNativeQty} ${product.unit} (${res?.nextKg.toFixed(3)} KG)`,
        "success"
      );
    } catch (err: any) {
      showToast("Error saving stock: " + err.message, "error");
    } finally {
      setSavingProductId(null);
    }
  };

  // Bulk Edit All handlers
  const handleToggleBulkEditAll = () => {
    if (!isSuperAdmin) return;
    if (!isBulkEditOpen) {
      setGlobalBulkMode("set");
      setGlobalBulkUnit("Tray");
      setApplyAllQtyInput("");
      setIsBulkEditOpen(true);
    } else {
      setIsBulkEditOpen(false);
    }
  };

  const handleSetAllRowsMode = (mode: StockActionMode) => {
    setGlobalBulkMode(mode);
    setRowDrafts((prev) => {
      const next = { ...prev };
      stockRows.forEach(({ product }) => {
        const cur = next[product.id] || {
          mode,
          quantity: applyAllQtyInput.trim(),
          unit: globalBulkUnit || "Tray",
        };
        next[product.id] = {
          ...cur,
          mode,
          quantity: cur.quantity !== "" ? cur.quantity : applyAllQtyInput.trim(),
        };
      });
      return next;
    });
  };

  const handleSetAllRowsUnit = (unit: InputUnit) => {
    setGlobalBulkUnit(unit);
    setRowDrafts((prev) => {
      const next = { ...prev };
      stockRows.forEach(({ product }) => {
        const cur = next[product.id] || {
          mode: globalBulkMode,
          quantity: applyAllQtyInput.trim(),
          unit,
        };
        next[product.id] = { ...cur, unit };
      });
      return next;
    });
  };

  const handleBulkQtyInputChange = (val: string) => {
    setApplyAllQtyInput(val);
    if (val === "") {
      setRowDrafts((prev) => {
        const next = { ...prev };
        stockRows.forEach(({ product }) => {
          if (next[product.id]) {
            next[product.id] = { ...next[product.id], quantity: "" };
          }
        });
        return next;
      });
      return;
    }
    if (!isNaN(Number(val)) && Number(val) >= 0) {
      setRowDrafts((prev) => {
        const next = { ...prev };
        stockRows.forEach(({ product }) => {
          const cur = next[product.id] || {
            mode: globalBulkMode,
            quantity: val,
            unit: globalBulkUnit || "Tray",
          };
          next[product.id] = { ...cur, quantity: val };
        });
        return next;
      });
    }
  };

  const handleStepBulkQty = (action: "increase" | "decrease") => {
    const base = applyAllQtyInput === "" ? 0 : Number(applyAllQtyInput) || 0;
    const delta = action === "increase" ? 1 : -1;
    const nextVal = Math.max(0, Number((base + delta).toFixed(2)));
    setGlobalBulkMode("set");
    handleBulkQtyInputChange(String(nextVal));
  };

  const handleSetAllZeroTrayPreset = () => {
    setGlobalBulkMode("set");
    setGlobalBulkUnit("Tray");
    setApplyAllQtyInput("0");
    setRowDrafts(() => {
      const next: Record<string, RowDraft> = {};
      stockRows.forEach(({ product }) => {
        next[product.id] = {
          mode: "set",
          unit: "Tray",
          quantity: "0",
        };
      });
      return next;
    });
    showToast(`All ${stockRows.length} items set to 0 Tray — click Save All to confirm`, "info");
  };

  const bulkEnteredProducts = useMemo(() => {
    return stockRows.filter(({ product }) => {
      const d = rowDrafts[product.id];
      if (!d || d.quantity === "") return false;
      const num = Number(d.quantity);
      return !isNaN(num) && (d.mode === "set" ? num >= 0 : num > 0);
    });
  }, [stockRows, rowDrafts]);

  const handleSaveAllForDate = async () => {
    if (!isSuperAdmin) {
      showToast("Only Super Admin can set store stock.", "error");
      return;
    }
    if (!selectedStoreId || bulkEnteredProducts.length === 0) {
      showToast("Enter quantity for at least one product before saving", "error");
      return;
    }
    if (effectiveDateStr !== todayStr && !isSuperAdmin) {
      showToast("Only Super Admin can edit previous dates.", "error");
      return;
    }

    setIsSavingAll(true);
    const editorLabel = currentUser?.displayName || "Super Admin";

    try {
      const CHUNK = 200;
      for (let i = 0; i < bulkEnteredProducts.length; i += CHUNK) {
        const slice = bulkEnteredProducts.slice(i, i + CHUNK);
        const batch = writeBatch(db);

        slice.forEach(({ product, dayQty, dayLog }) => {
          const draft = getDraftForRow(product.id);
          const inputQty = Number(draft.quantity);
          const { nativeDelta, nextNativeQty, nextKg } = computeResultingStock(
            product,
            dayQty,
            draft.mode,
            inputQty,
            draft.unit
          );
          const inputKg = convertInputToKg(product, inputQty, draft.unit);
          const logId = `${selectedStoreId}_${effectiveDateStr}_${product.id}`;
          const prevEntries = dayLog?.entries || [];

          const newEntry: DailyEntryItem = {
            id: `ent_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            mode: draft.mode,
            inputQty,
            inputUnit: draft.unit,
            nativeDelta,
            nativeAfter: nextNativeQty,
            kgAfter: nextKg,
            timestamp: new Date().toISOString(),
            editedBy: editorLabel,
          };

          const actionWord = draft.mode === "increase" ? "+" : draft.mode === "decrease" ? "-" : "=";

          batch.set(
            doc(db, "store_stock_daily_logs", logId),
            {
              storeId: selectedStoreId,
              storeMonth: `${selectedStoreId}_${effectiveDateStr.slice(0, 7)}`,
              date: effectiveDateStr,
              month: effectiveDateStr.slice(0, 7),
              productId: product.id,
              productName: product.name,
              closingQtyNative: nextNativeQty,
              closingKg: nextKg,
              unit: product.unit,
              lastMode: draft.mode,
              lastInputQty: inputQty,
              lastInputUnit: draft.unit,
              entries: [...prevEntries, newEntry],
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );

          if (effectiveDateStr === todayStr) {
            batch.set(
              doc(db, "store_inventory", `${selectedStoreId}_${product.id}`),
              {
                storeId: selectedStoreId,
                storeName: currentStore?.name || "Store",
                productId: product.id,
                productName: product.name,
                quantity: nextNativeQty,
                calculatedKg: nextKg,
                unit: product.unit,
                lastDate: effectiveDateStr,
                lastUpdated: serverTimestamp(),
                lastNote: `Bulk ${actionWord}${inputQty} ${draft.unit} (~${inputKg} KG) on ${effectiveDateStr}`,
              },
              { merge: true }
            );
          }
        });

        await batch.commit();
      }

      const savedCount = bulkEnteredProducts.length;
      setRowDrafts({});
      setApplyAllQtyInput("");
      setIsBulkEditOpen(false);
      showToast(
        `✓ Saved stock for ${savedCount} products (${formatDateDDMMYYYY(effectiveDateStr)})!`,
        "success"
      );
    } catch (err: any) {
      console.error("Save all stock error:", err);
      showToast("Error saving all items: " + err.message, "error");
    } finally {
      setIsSavingAll(false);
    }
  };

  return (
    <div className="p-4 md:p-5 w-full min-h-[calc(100vh-49px)] flex flex-col gap-3.5 bg-slate-50/40">
      {/* 1. Header Bar */}
      <div
        className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b shrink-0"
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
              <ArrowDownToLine size={18} />
            </div>
            <h1
              className="text-xl sm:text-2xl text-[var(--color-text-primary)] tracking-tight"
              style={{ fontWeight: 500 }}
            >
              Store Stock Entry
            </h1>
            <span
              className="px-2 py-0.5 text-xs rounded font-normal font-mono"
              style={{
                backgroundColor: "var(--color-bg-subtle)",
                border: "1px solid var(--color-border-base)",
                color: "var(--color-text-secondary)",
              }}
            >
              {stockRows.length} items
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Separate Day-by-Day
            </span>
            {isViewingPreviousDate && (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-mono font-medium">
                <ShieldCheck size={11} />
                Past Date: {formatDateDDMMYYYY(effectiveDateStr)}
              </span>
            )}
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--color-text-muted)" }}>
            Showing entries for{" "}
            <strong className="text-slate-700">{formatDateDDMMYYYY(effectiveDateStr)}</strong> •{" "}
            {daySummary.enteredItemsCount} items entered today (quantities do not carry forward)
          </p>
        </div>

        {/* Store Selector, Date Control & Summary Pills */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Store Selector */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 shadow-2xs">
            <Store size={13} className="text-[#348bdd] shrink-0" />
            <select
              value={selectedStoreId}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="bg-transparent text-xs text-slate-800 font-medium focus:outline-none cursor-pointer"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Single Date Selector (Defaults to Today; Super Admin can browse & edit past dates) */}
          {isSuperAdmin ? (
            <div
              className={`flex items-center gap-1 rounded-lg border p-0.5 shadow-2xs ${
                isViewingPreviousDate
                  ? "bg-amber-50/80 border-amber-300"
                  : "bg-white border-slate-200"
              }`}
            >
              <button
                type="button"
                onClick={() => setSelectedDateStr(shiftIsoDate(selectedDateStr, -1))}
                className="p-1.5 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                title="Previous Date"
              >
                <ChevronLeft size={13} />
              </button>

              <CustomDatePicker
                value={selectedDateStr}
                max={todayStr}
                onChange={(val) => setSelectedDateStr(val || todayStr)}
                compact
                clearable={false}
                title="Select date (defaults to Today)"
              />

              <button
                type="button"
                disabled={selectedDateStr >= todayStr}
                onClick={() => {
                  const next = shiftIsoDate(selectedDateStr, 1);
                  setSelectedDateStr(next > todayStr ? todayStr : next);
                }}
                className="p-1.5 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                title="Next Date"
              >
                <ChevronRight size={13} />
              </button>

              {selectedDateStr !== todayStr && (
                <button
                  type="button"
                  onClick={() => setSelectedDateStr(todayStr)}
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#348bdd] hover:bg-[#2475c8] text-white text-[11px] font-medium cursor-pointer ml-0.5"
                  title="Jump back to Today"
                >
                  <CalendarCheck size={12} />
                  <span>Today</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 shadow-2xs text-slate-700 font-mono text-xs">
              <Calendar size={13} className="text-[#348bdd]" />
              <span>Date: {formatDateDDMMYYYY(todayStr)}</span>
            </div>
          )}

          {/* Selected Date Total KG Pill */}
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-[#ebf4fc]/70 border-[#b8daf7] text-[#1d5f9f] shadow-2xs">
            <Scale size={13} className="text-[#348bdd]" />
            <span className="font-mono font-medium text-xs">
              {daySummary.totalKg.toFixed(3)} KG
            </span>
          </div>
        </div>
      </div>

      {/* 1.5 Daily Notes (Separate for every day & store) */}
      <div className="bg-white border border-slate-200/90 rounded-xl px-3 py-2 shadow-2xs flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center shrink-0">
            <StickyNote size={14} />
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-medium text-slate-800 leading-tight">
              Daily Note ({formatDateDDMMYYYY(effectiveDateStr)})
            </span>
            {dailyNoteUpdatedBy && savedDailyNote && (
              <span className="text-[10px] text-slate-400 font-mono leading-tight">
                By {dailyNoteUpdatedBy}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-0">
          <input
            type="text"
            value={dailyNoteText}
            onChange={(e) => setDailyNoteText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && dailyNoteText.trim() !== savedDailyNote) {
                e.preventDefault();
                handleSaveDailyNote();
              }
            }}
            placeholder={`Add note for ${formatDateDDMMYYYY(effectiveDateStr)} (e.g. festival demand, wastage, special order)...`}
            className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50/60 focus:bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
          />

          <button
            type="button"
            disabled={isSavingNote || dailyNoteText.trim() === savedDailyNote}
            onClick={handleSaveDailyNote}
            className={`h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0 transition-all border ${
              dailyNoteText.trim() !== savedDailyNote
                ? "bg-[#1170d6] hover:bg-[#0d5eb5] border-[#1170d6] text-white shadow-2xs cursor-pointer"
                : "bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed"
            }`}
          >
            {isSavingNote ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Check size={13} />
                <span>{savedDailyNote && dailyNoteText.trim() === savedDailyNote ? "Saved" : "Save Note"}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 2. Search, Category Filter & Edit All Bulk Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-white w-56 sm:w-64 shadow-2xs"
            style={{ borderColor: "var(--color-border-base)" }}
          >
            <Search size={13} className="text-slate-400 shrink-0" />
            <input
              type="text"
              placeholder="Search name, barcode..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full text-xs bg-transparent focus:outline-none text-slate-800"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer shadow-2xs"
          >
            <option value="all">All Categories ({products.length})</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={handleToggleBulkEditAll}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all cursor-pointer shadow-2xs ${
                isBulkEditOpen
                  ? "bg-slate-800 text-white border-slate-800"
                  : "bg-white hover:bg-[#ebf4fc] text-[#348bdd] border-[#b8daf7]"
              }`}
            >
              {isBulkEditOpen ? <X size={13} /> : <Plus size={13} />}
              <span>{isBulkEditOpen ? "Close Edit All" : "Edit All"}</span>
            </button>
          )}
        </div>

        {/* Bulk Controls Toolbar (Super Admin Only) */}
        {isSuperAdmin && (isBulkEditOpen || bulkEnteredProducts.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 bg-white border border-[#b8daf7] rounded-xl px-3 py-1.5 shadow-xs animate-in fade-in duration-150">
            {isBulkEditOpen ? (
              <>
                <span className="text-[11px] font-mono font-medium text-[#1d5f9f]">
                  Edit All ({formatDateDDMMYYYY(effectiveDateStr)}):
                </span>

                <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => handleSetAllRowsMode("set")}
                    className="px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer transition-colors bg-[#348bdd] text-white shadow-2xs"
                  >
                    <Equal size={11} />
                    <span>Set</span>
                  </button>
                </div>

                <select
                  value={globalBulkUnit}
                  onChange={(e) => handleSetAllRowsUnit(e.target.value as InputUnit)}
                  className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer"
                >
                  <option value="Tray">Tray</option>
                  <option value="KG">KG</option>
                  <option value="piece">piece</option>
                  <option value="litre">litre</option>
                </select>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStepBulkQty("decrease")}
                    className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                    title="Decrement for all items (starts from 1)"
                  >
                    <Minus size={12} />
                  </button>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder={`Qty (${globalBulkUnit})`}
                    value={applyAllQtyInput}
                    onChange={(e) => handleBulkQtyInputChange(e.target.value)}
                    onWheel={(e) => e.currentTarget.blur()}
                    className="w-20 px-2 py-1 text-xs font-mono border border-slate-200 rounded-lg bg-white text-center focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                  />
                  <button
                    type="button"
                    onClick={() => handleStepBulkQty("increase")}
                    className="w-7 h-7 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-600 flex items-center justify-center cursor-pointer"
                    title="Increment for all items (starts from 1)"
                  >
                    <Plus size={12} />
                  </button>

                  <button
                    type="button"
                    onClick={handleSetAllZeroTrayPreset}
                    className="ml-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-mono text-rose-700 cursor-pointer"
                  >
                    0 Tray All
                  </button>
                </div>
              </>
            ) : (
              <span className="text-[11px] font-mono font-medium text-[#1d5f9f]">
                Changed ({formatDateDDMMYYYY(effectiveDateStr)}): {bulkEnteredProducts.length}
              </span>
            )}

            <button
              type="button"
              disabled={isSavingAll || bulkEnteredProducts.length === 0}
              onClick={handleSaveAllForDate}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white text-xs font-medium shadow-2xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSavingAll ? (
                <>
                  <Loader2 size={12} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check size={13} />
                  <span>Save All ({bulkEnteredProducts.length})</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsBulkEditOpen(false);
                setApplyAllQtyInput("");
                setRowDrafts({});
              }}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* 3. Product Cards Grid (4 Columns per Row, Day-by-Day Only, Attached Card UI) */}
      {isLoading ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 py-20 rounded-2xl border bg-white">
          <Loader2
            size={24}
            className="animate-spin"
            style={{ color: "var(--color-brand-primary)" }}
          />
          <span className="text-xs" style={{ color: "var(--color-text-muted)" }}>
            Loading store stock items...
          </span>
        </div>
      ) : stockRows.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-10 rounded-2xl border bg-white">
          <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
            <Boxes size={22} />
          </div>
          <h3 className="text-sm font-medium text-slate-800">No Matching Products</h3>
          <p className="text-xs text-slate-500 mt-1">
            Try clearing your search query or changing the category filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3 pb-6">
          {stockRows.map(({ product, dayQty, dayKg, dayLog }) => {
            const trayCount = getTrayCount(product, dayQty, dayKg);
            const isPieceOrLitre =
              product.unit.toLowerCase() === "piece" ||
              product.unit.toLowerCase().includes("litre") ||
              product.unit.toLowerCase() === "ltr";
            const draft = getDraftForRow(product.id);
            const draftQtyNum = Number(draft.quantity);
            const hasValidChange =
              draft.quantity !== "" &&
              !isNaN(draftQtyNum) &&
              (draft.mode === "set" ? draftQtyNum >= 0 : draftQtyNum > 0);
            const draftKgPreview = hasValidChange
              ? convertInputToKg(product, draftQtyNum, draft.unit)
              : 0;
            const resultPreview = hasValidChange
              ? computeResultingStock(product, dayQty, draft.mode, draftQtyNum, draft.unit)
              : null;
            const resultTrays = resultPreview
              ? getTrayCount(product, resultPreview.nextNativeQty, resultPreview.nextKg)
              : 0;
            const isExpanded = !!expandedCardIds[product.id];
            const dateEntries = dayLog?.entries || [];

            return (
              <div
                key={product.id}
                className={`rounded-2xl border bg-white p-2.5 shadow-2xs transition-colors flex flex-col gap-2 ${
                  hasValidChange
                    ? "border-[#348bdd]/60 ring-1 ring-[#348bdd]/15"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
                {/* Top Section: Left Square Image + Right Product Info & Stepper */}
                <div className="flex items-stretch gap-2.5 min-w-0">
                  {/* Left Side: Large Square Product Image */}
                  <div className="w-24 sm:w-28 aspect-square rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 shadow-2xs self-center">
                    {product.imageUrl ? (
                      <img
                        src={getOptimizedImageUrl(product.imageUrl, 256)}
                        alt={product.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = "/logo.png";
                        }}
                      />
                    ) : (
                      <Boxes size={32} className="text-slate-300" />
                    )}
                  </div>

                  {/* Right Side: Name, Price & Barcode, Weight & Trays, Qty Stepper */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                    {/* Row 1: Name Dropdown Button */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCardIds((prev) => ({
                          ...prev,
                          [product.id]: !prev[product.id],
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-between gap-1 text-left cursor-pointer transition-colors"
                      title={`${product.name} — Click to view ${formatDateDDMMYYYY(effectiveDateStr)} entries`}
                    >
                      <span className="font-medium text-xs text-slate-900 truncate">
                        {product.name}
                      </span>
                      <ChevronDown
                        size={13}
                        className={`text-slate-500 shrink-0 transition-transform ${
                          isExpanded ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {/* Row 2: Price & Barcode */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <div className="h-6 px-2 rounded-lg bg-[#fffbeb] border border-[#fef3c7] text-[#b45309] flex items-center justify-center font-medium text-[10.5px] shrink-0 whitespace-nowrap">
                        ₹{product.amount}/{product.unit}
                      </div>

                      {product.barcode && (
                        <div className="h-6 px-2 rounded-lg bg-[#eff6ff] border border-[#dbeafe] text-[#1d5f9f] flex items-center gap-1 font-mono text-[10.5px] shrink-0">
                          <Barcode size={10} />
                          <span>{product.barcode}</span>
                        </div>
                      )}
                    </div>

                    {/* Row 3: Weight & Tray Count Pills */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <div className="h-6 px-2 rounded-lg bg-emerald-50 border border-emerald-200/80 flex items-center gap-1 shrink-0">
                        <Scale size={11} className="text-emerald-700 shrink-0" />
                        <span className="font-mono font-medium text-slate-900 text-[10.5px] whitespace-nowrap">
                          {dayKg.toFixed(3)} KG
                        </span>
                      </div>

                      <div className="h-6 px-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-1 text-slate-800 text-[10.5px] font-mono shrink-0 whitespace-nowrap">
                        <TraySvgIcon className="w-3.5 h-3.5 text-slate-700 shrink-0" />
                        <span className="font-medium">
                          {trayCount} {trayCount === 1 ? "Tray" : "Trays"}
                        </span>
                      </div>
                    </div>

                    {/* Row 4: Qty Stepper (Super Admin Only) */}
                    {isSuperAdmin && (
                      <div className="flex items-center gap-1 sm:gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleStepRowQty(product.id, "decrease")}
                          className={`w-7 sm:w-8 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                            draft.mode === "decrease" && draft.quantity !== ""
                              ? "bg-rose-600 border-rose-600 text-white"
                              : "bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-600"
                          }`}
                          title="Decrease stock (starts from 1)"
                        >
                          <Minus size={12} />
                        </button>

                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="0"
                          value={draft.quantity}
                          onWheel={(e) => e.currentTarget.blur()}
                          onChange={(e) =>
                            updateRowDraft(product.id, { quantity: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && hasValidChange) {
                              e.preventDefault();
                              handleSaveCard(product, dayQty);
                            }
                          }}
                          className="flex-1 min-w-[36px] h-7 px-1 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                        />

                        <button
                          type="button"
                          onClick={() => handleStepRowQty(product.id, "increase")}
                          className={`w-7 sm:w-8 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                            draft.mode === "increase" && draft.quantity !== ""
                              ? "bg-emerald-600 border-emerald-600 text-white"
                              : "bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-600"
                          }`}
                          title="Increase stock (starts from 1)"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Full-Width Row: = Set (Super Admin Only) • Unit Select • Check Save Button */}
                {isSuperAdmin && (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (draft.mode !== "set") {
                          updateRowDraft(product.id, { mode: "set" });
                        } else if (hasValidChange) {
                          handleSaveCard(product, dayQty);
                        }
                      }}
                      className={`flex-1 h-8 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                        draft.mode === "set"
                          ? "bg-[#1170d6] hover:bg-[#0d5eb5] text-white border-[#1170d6] shadow-2xs"
                          : "bg-white hover:bg-[#eff6ff] text-[#1170d6] border-[#bfdbfe]"
                      }`}
                      title={
                        draft.mode === "set" && hasValidChange
                          ? `Set stock to ${draft.quantity} ${draft.unit}`
                          : "Switch to Set mode"
                      }
                    >
                      <Equal size={13} />
                      <span>Set</span>
                    </button>

                    <select
                      value={draft.unit}
                      onChange={(e) =>
                        updateRowDraft(product.id, { unit: e.target.value as InputUnit })
                      }
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer min-w-[74px] shrink-0"
                    >
                      <option value="Tray">Tray</option>
                      <option value="KG">KG</option>
                      <option value="piece">piece</option>
                      <option value="litre">litre</option>
                    </select>

                    <button
                      type="button"
                      disabled={savingProductId === product.id || !hasValidChange}
                      onClick={() => handleSaveCard(product, dayQty)}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-all border ${
                        hasValidChange
                          ? "bg-[#1170d6] hover:bg-[#0d5eb5] border-[#1170d6] text-white shadow-2xs cursor-pointer"
                          : "bg-[#eff6ff] border-[#bfdbfe] text-[#1170d6]/70 cursor-not-allowed"
                      }`}
                      title={
                        hasValidChange
                          ? `Set stock for ${formatDateDDMMYYYY(effectiveDateStr)}`
                          : "Enter quantity to enable save"
                      }
                    >
                      {savingProductId === product.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Check size={14} />
                      )}
                    </button>
                  </div>
                )}

                {/* Live Change Preview */}
                {hasValidChange && resultPreview && (
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#1d5f9f] bg-[#ebf4fc] px-2 py-0.5 rounded-lg border border-[#b8daf7]">
                    <span>
                      {draft.mode === "decrease" ? "-" : draft.mode === "set" ? "=" : "+"}
                      {draftKgPreview.toFixed(3)} KG
                    </span>
                    <span className="font-medium">
                      Day Total: {resultTrays} {resultTrays === 1 ? "Tray" : "Trays"} (
                      {resultPreview.nextKg.toFixed(3)} KG)
                    </span>
                  </div>
                )}

                {/* Expandable Date Log Drawer */}
                {isExpanded && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5 text-[10px]">
                    <div className="flex items-center justify-between text-slate-500 font-mono">
                      <span>
                        {formatDateDDMMYYYY(effectiveDateStr)}:{" "}
                        <strong className="text-slate-800">
                          {dayQty} {product.unit}
                        </strong>
                        {isPieceOrLitre && product.piecesPerKg
                          ? ` (${product.piecesPerKg}/KG)`
                          : ""}
                      </span>
                      <span>1 Tray = {product.kgPerTray || 2.5} KG</span>
                    </div>

                    {dateEntries.length === 0 ? (
                      <div className="text-slate-400 font-mono py-0.5">
                        No entries recorded on {formatDateDDMMYYYY(effectiveDateStr)}.
                      </div>
                    ) : (
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {dateEntries
                          .slice()
                          .reverse()
                          .map((ent) => (
                            <div
                              key={ent.id}
                              className="flex items-center justify-between px-2 py-1 rounded bg-slate-50 border border-slate-200/70 font-mono"
                            >
                              <span
                                className={`font-medium ${
                                  ent.mode === "decrease"
                                    ? "text-rose-600"
                                    : ent.mode === "set"
                                    ? "text-[#1d5f9f]"
                                    : "text-emerald-700"
                                }`}
                              >
                                {ent.mode === "decrease" ? "-" : ent.mode === "set" ? "=" : "+"}
                                {ent.inputQty} {ent.inputUnit} → {ent.kgAfter.toFixed(3)} KG
                              </span>
                              <span className="text-[9px] text-slate-400">
                                {ent.timestamp
                                  ? new Date(ent.timestamp).toLocaleTimeString("en-IN", {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })
                                  : ""}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
