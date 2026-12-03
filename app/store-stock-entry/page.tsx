"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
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
import { useToast } from "@/components/ToastProvider";
import { getOptimizedImageUrl } from "@/lib/imageUtils";
import {
  ArrowDownToLine,
  Store,
  Search,
  Plus,
  Minus,
  Boxes,
  Loader2,
  AlertTriangle,
  Scale,
  CheckCircle2,
  X,
  Pencil,
  Check,
  Barcode,
  Calendar,
  CalendarCheck,
  Lock,
  Equal,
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

interface InventoryRecord {
  id: string; // `${storeId}_${productId}`
  storeId: string;
  productId: string;
  productName: string;
  quantity: number;
  calculatedKg: number;
  unit: string;
  lastUpdated?: any;
  lastNote?: string;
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

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const STICKY_COL_WIDTH = 280;

function getLocalTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

export default function StoreStockAnalysisPage() {
  const { showToast } = useToast();

  // Current real local date tracking
  const [todayStr, setTodayStr] = useState<string>(getLocalTodayStr());
  const nowInitial = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(nowInitial.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(nowInitial.getMonth() + 1); // 1..12

  // Keep todayStr synced if app stays open past midnight
  useEffect(() => {
    const timer = setInterval(() => {
      const latest = getLocalTodayStr();
      setTodayStr((prev) => (prev !== latest ? latest : prev));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Firestore data
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [inventoryMap, setInventoryMap] = useState<Map<string, InventoryRecord>>(new Map());
  const [dailyLogsMap, setDailyLogsMap] = useState<Map<string, DailyStockLog>>(new Map());
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Today's editing state (both individual inline & Bulk Edit All)
  const [isBulkEditToday, setIsBulkEditToday] = useState<boolean>(false);
  const [inlineEditProductId, setInlineEditProductId] = useState<string | null>(null);
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({});
  const [globalBulkMode, setGlobalBulkMode] = useState<StockActionMode>("increase");
  const [globalBulkUnit, setGlobalBulkUnit] = useState<InputUnit>("Tray");
  const [applyAllQtyInput, setApplyAllQtyInput] = useState<string>("");
  const [savingProductId, setSavingProductId] = useState<string | null>(null);
  const [isSavingAll, setIsSavingAll] = useState<boolean>(false);

  // Quick "+" Modal State (for individual cell `+` click)
  const [plusModalProduct, setPlusModalProduct] = useState<ProductItem | null>(null);
  const [plusMode, setPlusMode] = useState<StockActionMode>("increase");
  const [plusUnit, setPlusUnit] = useState<InputUnit>("Tray");
  const [plusQuantity, setPlusQuantity] = useState<string>("");
  const [isSubmittingModal, setIsSubmittingModal] = useState<boolean>(false);

  // Horizontal scroll refs to scroll automatically to Today column
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const todayHeaderRef = useRef<HTMLTableCellElement>(null);
  const hasAutoScrolledRef = useRef<boolean>(false);

  const selectedYearMonth = useMemo(() => {
    return `${selectedYear}-${String(selectedMonth).padStart(2, "0")}`;
  }, [selectedYear, selectedMonth]);

  // Year options centered around current year
  const yearOptions = useMemo(() => {
    const cy = new Date().getFullYear();
    return [cy - 2, cy - 1, cy, cy + 1];
  }, []);

  // Generate all days for selected Year + Month
  const monthDays = useMemo(() => {
    const daysCount = new Date(selectedYear, selectedMonth, 0).getDate();
    const list: Array<{
      day: number;
      dateStr: string;
      headerLabel: string;
      weekday: string;
      isToday: boolean;
      isPast: boolean;
      isFuture: boolean;
    }> = [];

    for (let d = 1; d <= daysCount; d++) {
      const dd = String(d).padStart(2, "0");
      const mm = String(selectedMonth).padStart(2, "0");
      const dateStr = `${selectedYear}-${mm}-${dd}`;
      const dateObj = new Date(selectedYear, selectedMonth - 1, d);
      const isToday = dateStr === todayStr;
      const isPast = dateStr < todayStr;
      const isFuture = dateStr > todayStr;

      list.push({
        day: d,
        dateStr,
        headerLabel: `${dd} ${SHORT_MONTHS[selectedMonth - 1]}`,
        weekday: WEEKDAYS[dateObj.getDay()],
        isToday,
        isPast,
        isFuture,
      });
    }
    return list;
  }, [selectedYear, selectedMonth, todayStr]);

  const isViewingCurrentMonth = useMemo(() => {
    return todayStr.startsWith(selectedYearMonth);
  }, [todayStr, selectedYearMonth]);

  // 1. Subscribe to Stores, Products, and Store Inventory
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

    const unsubInventory = onSnapshot(
      collection(db, "store_inventory"),
      (snap) => {
        const map = new Map<string, InventoryRecord>();
        snap.docs.forEach((d) => {
          map.set(d.id, {
            id: d.id,
            ...(d.data() as Omit<InventoryRecord, "id">),
          });
        });
        setInventoryMap(map);
      },
      (err) => console.warn("Inventory listener error:", err)
    );

    return () => {
      unsubStores();
      unsubProducts();
      unsubInventory();
    };
  }, [selectedStoreId]);

  // 2. Subscribe to Daily Logs for Selected Store + Selected Month (Single-field query = zero index needed)
  useEffect(() => {
    if (!selectedStoreId || !selectedYearMonth) {
      setDailyLogsMap(new Map());
      return;
    }

    const storeMonthKey = `${selectedStoreId}_${selectedYearMonth}`;
    const qLogs = query(
      collection(db, "store_stock_daily_logs"),
      where("storeMonth", "==", storeMonthKey)
    );

    const unsubLogs = onSnapshot(
      qLogs,
      (snap) => {
        const map = new Map<string, DailyStockLog>();
        snap.docs.forEach((d) => {
          map.set(d.id, {
            id: d.id,
            ...(d.data() as Omit<DailyStockLog, "id">),
          });
        });
        setDailyLogsMap(map);
      },
      (err) => console.warn("Daily logs listener error:", err)
    );

    return () => unsubLogs();
  }, [selectedStoreId, selectedYearMonth]);

  // Scroll horizontally to Today's date column smoothly
  const scrollToTodayColumn = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = tableScrollRef.current;
    const todayTh = todayHeaderRef.current;
    if (!container || !todayTh) return;

    const targetLeft = Math.max(0, todayTh.offsetLeft - STICKY_COL_WIDTH - 12);
    container.scrollTo({ left: targetLeft, behavior });
  }, []);

  // Auto-scroll to Today on initial load and when switching back to current month
  useEffect(() => {
    if (!isLoading && products.length > 0 && isViewingCurrentMonth) {
      const delay = hasAutoScrolledRef.current ? 80 : 180;
      const timer = setTimeout(() => {
        scrollToTodayColumn(hasAutoScrolledRef.current ? "smooth" : "auto");
        hasAutoScrolledRef.current = true;
      }, delay);
      return () => clearTimeout(timer);
    }
  }, [isLoading, products.length, isViewingCurrentMonth, selectedStoreId, scrollToTodayColumn]);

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
      return Number(qty.toFixed(2));
    }
    if (u === "tray" || u.includes("tray")) {
      const kpt = Number(product.kgPerTray) || 2.5;
      return Number((qty * kpt).toFixed(2));
    }
    const ppk = Number(product.piecesPerKg) || 0;
    if (ppk > 0) {
      return Number((qty / ppk).toFixed(2));
    }
    return 0;
  }, []);

  const convertInputToKg = useCallback((product: ProductItem, qty: number, unit: string): number => {
    if (qty <= 0 || isNaN(qty)) return 0;
    const u = unit.toLowerCase().trim();
    if (u === "kg" || u.includes("kilo") || u === "litre" || u === "liter" || u === "ltr") {
      return Number(qty.toFixed(2));
    }
    if (u === "tray" || u.includes("tray")) {
      const kpt = Number(product.kgPerTray) || 2.5;
      return Number((qty * kpt).toFixed(2));
    }
    if (u === "piece" || u === "pieces" || u === "pcs") {
      const ppk = Number(product.piecesPerKg) || 20;
      return Number((qty / ppk).toFixed(2));
    }
    return Number(qty.toFixed(2));
  }, []);

  const convertToNativeUnit = useCallback(
    (product: ProductItem, qty: number, unit: string): number => {
      const nativeU = product.unit.toLowerCase().trim();
      const inputU = unit.toLowerCase().trim();

      if (nativeU === inputU) return Number(qty.toFixed(2));

      const kg = convertInputToKg(product, qty, unit);

      if (nativeU === "kg" || nativeU.includes("kilo") || nativeU === "litre" || nativeU === "liter" || nativeU === "ltr") {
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

  // Filtered products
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
        const invKey = `${selectedStoreId}_${p.id}`;
        const inv = inventoryMap.get(invKey);
        const currentQty = inv?.quantity || 0;
        const calculatedKg = inv?.calculatedKg ?? calculateKg(p, currentQty);
        return {
          product: p,
          currentQty: Number(currentQty.toFixed(2)),
          calculatedKg: Number(calculatedKg.toFixed(2)),
        };
      });
  }, [products, selectedStoreId, inventoryMap, categoryFilter, searchQuery, calculateKg]);

  // Overall Store Summary Metrics
  const summaryMetrics = useMemo(() => {
    let totalStockKg = 0;
    let lowStockCount = 0;
    products.forEach((p) => {
      const invKey = `${selectedStoreId}_${p.id}`;
      const inv = inventoryMap.get(invKey);
      const qty = inv?.quantity || 0;
      const kg = inv?.calculatedKg ?? calculateKg(p, qty);
      totalStockKg += kg;
      if (qty > 0 && kg < 5) lowStockCount += 1;
    });
    return {
      totalStockKg: Number(totalStockKg.toFixed(2)),
      lowStockCount,
    };
  }, [products, selectedStoreId, inventoryMap, calculateKg]);

  // Helper: Compute resulting native qty for a given action + input
  const computeResultingStock = useCallback(
    (product: ProductItem, currentNativeQty: number, mode: StockActionMode, inputQty: number, inputUnit: InputUnit) => {
      const nativeChange = convertToNativeUnit(product, inputQty, inputUnit);
      let nextNativeQty = currentNativeQty;
      let nativeDelta = 0;

      if (mode === "increase") {
        nextNativeQty = Number((currentNativeQty + nativeChange).toFixed(2));
        nativeDelta = nativeChange;
      } else if (mode === "decrease") {
        nextNativeQty = Number(Math.max(0, currentNativeQty - nativeChange).toFixed(2));
        nativeDelta = Number((nextNativeQty - currentNativeQty).toFixed(2));
      } else {
        nextNativeQty = Number(Math.max(0, nativeChange).toFixed(2));
        nativeDelta = Number((nextNativeQty - currentNativeQty).toFixed(2));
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

  // Core helper: Apply stock update for a single product on Today's date
  const persistSingleTodayStock = async (
    product: ProductItem,
    mode: StockActionMode,
    inputQty: number,
    inputUnit: InputUnit
  ) => {
    if (!selectedStoreId) return;
    const invKey = `${selectedStoreId}_${product.id}`;
    const existingInv = inventoryMap.get(invKey);
    const currentNativeQty = Number(existingInv?.quantity || 0);

    const { nativeDelta, nextNativeQty, nextKg } = computeResultingStock(
      product,
      currentNativeQty,
      mode,
      inputQty,
      inputUnit
    );
    const inputKg = convertInputToKg(product, inputQty, inputUnit);

    const logId = `${selectedStoreId}_${todayStr}_${product.id}`;
    const existingLog = dailyLogsMap.get(logId);
    const prevEntries = existingLog?.entries || [];

    const newEntry: DailyEntryItem = {
      id: `ent_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      mode,
      inputQty,
      inputUnit,
      nativeDelta,
      nativeAfter: nextNativeQty,
      kgAfter: nextKg,
      timestamp: new Date().toISOString(),
    };

    const actionWord = mode === "increase" ? "+" : mode === "decrease" ? "-" : "=";
    const batch = writeBatch(db);

    batch.set(
      doc(db, "store_inventory", invKey),
      {
        storeId: selectedStoreId,
        storeName: currentStore?.name || "Store",
        productId: product.id,
        productName: product.name,
        quantity: nextNativeQty,
        calculatedKg: nextKg,
        unit: product.unit,
        lastDate: todayStr,
        lastUpdated: serverTimestamp(),
        lastNote: `${actionWord}${inputQty} ${inputUnit} (~${inputKg} KG) on ${todayStr}`,
      },
      { merge: true }
    );

    batch.set(
      doc(db, "store_stock_daily_logs", logId),
      {
        storeId: selectedStoreId,
        storeMonth: `${selectedStoreId}_${todayStr.slice(0, 7)}`,
        date: todayStr,
        month: todayStr.slice(0, 7),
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

    await batch.commit();
    return { nextNativeQty, nextKg, inputKg };
  };

  // Get draft for a product row (always defaults unit to Tray)
  const getDraftForRow = useCallback(
    (productId: string): RowDraft => {
      return (
        rowDrafts[productId] || {
          mode: globalBulkMode,
          quantity: "",
          unit: globalBulkUnit || "Tray",
        }
      );
    },
    [rowDrafts, globalBulkMode, globalBulkUnit]
  );

  const updateRowDraft = useCallback(
    (productId: string, patch: Partial<RowDraft>) => {
      setRowDrafts((prev) => {
        const current = prev[productId] || {
          mode: globalBulkMode,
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
    [globalBulkMode, globalBulkUnit]
  );

  // Save single inline row
  const handleSaveInlineRow = async (product: ProductItem) => {
    const draft = getDraftForRow(product.id);
    const numQty = Number(draft.quantity);
    if (draft.quantity === "" || isNaN(numQty) || (draft.mode === "set" ? numQty < 0 : numQty <= 0)) {
      showToast(`Enter a valid quantity for ${product.name}`, "error");
      return;
    }

    setSavingProductId(product.id);
    try {
      const res = await persistSingleTodayStock(product, draft.mode, numQty, draft.unit);
      setRowDrafts((prev) => ({
        ...prev,
        [product.id]: {
          ...draft,
          quantity: "",
        },
      }));
      if (inlineEditProductId === product.id) {
        setInlineEditProductId(null);
      }
      const actionLabel = draft.mode === "increase" ? "Added" : draft.mode === "decrease" ? "Deducted" : "Set";
      showToast(
        `✓ ${product.name}: ${actionLabel} ${numQty} ${draft.unit} • Stock now: ${res?.nextNativeQty} ${product.unit} (~${res?.nextKg} KG)`,
        "success"
      );
    } catch (err: any) {
      showToast("Error saving stock: " + err.message, "error");
    } finally {
      setSavingProductId(null);
    }
  };

  // Toggle Bulk Edit All from Today's Column Header "+"
  const handleToggleBulkEditAll = () => {
    if (!isBulkEditToday) {
      setGlobalBulkMode("increase");
      setGlobalBulkUnit("Tray");
      setInlineEditProductId(null);
      setApplyAllQtyInput("");
      setIsBulkEditToday(true);
      setTimeout(() => scrollToTodayColumn("smooth"), 60);
    } else {
      setIsBulkEditToday(false);
    }
  };

  // Change Action Mode for ALL visible products at a time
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

  // Change Unit for ALL visible products at a time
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

  // Live auto-apply quantity to ALL visible rows as user types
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

  // Quick 1-click preset to set ALL products to 0 Tray (user just clicks Save All)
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

  // Count how many items have entered quantities ready to save
  const bulkEnteredProducts = useMemo(() => {
    return stockRows.filter(({ product }) => {
      const d = rowDrafts[product.id];
      if (!d || d.quantity === "") return false;
      const num = Number(d.quantity);
      return !isNaN(num) && (d.mode === "set" ? num >= 0 : num > 0);
    });
  }, [stockRows, rowDrafts]);

  // Bulk Save All at once
  const handleSaveAllToday = async () => {
    if (!selectedStoreId || bulkEnteredProducts.length === 0) {
      showToast("Enter quantity for at least one product before saving", "error");
      return;
    }

    setIsSavingAll(true);
    try {
      const CHUNK = 200; // 2 writes per item => 400 ops (< 500 batch limit)
      for (let i = 0; i < bulkEnteredProducts.length; i += CHUNK) {
        const slice = bulkEnteredProducts.slice(i, i + CHUNK);
        const batch = writeBatch(db);

        slice.forEach(({ product, currentQty }) => {
          const draft = getDraftForRow(product.id);
          const inputQty = Number(draft.quantity);
          const { nativeDelta, nextNativeQty, nextKg } = computeResultingStock(
            product,
            currentQty,
            draft.mode,
            inputQty,
            draft.unit
          );
          const inputKg = convertInputToKg(product, inputQty, draft.unit);
          const invKey = `${selectedStoreId}_${product.id}`;
          const logId = `${selectedStoreId}_${todayStr}_${product.id}`;
          const existingLog = dailyLogsMap.get(logId);
          const prevEntries = existingLog?.entries || [];

          const newEntry: DailyEntryItem = {
            id: `ent_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            mode: draft.mode,
            inputQty,
            inputUnit: draft.unit,
            nativeDelta,
            nativeAfter: nextNativeQty,
            kgAfter: nextKg,
            timestamp: new Date().toISOString(),
          };

          const actionWord = draft.mode === "increase" ? "+" : draft.mode === "decrease" ? "-" : "=";

          batch.set(
            doc(db, "store_inventory", invKey),
            {
              storeId: selectedStoreId,
              storeName: currentStore?.name || "Store",
              productId: product.id,
              productName: product.name,
              quantity: nextNativeQty,
              calculatedKg: nextKg,
              unit: product.unit,
              lastDate: todayStr,
              lastUpdated: serverTimestamp(),
              lastNote: `Bulk ${actionWord}${inputQty} ${draft.unit} (~${inputKg} KG) on ${todayStr}`,
            },
            { merge: true }
          );

          batch.set(
            doc(db, "store_stock_daily_logs", logId),
            {
              storeId: selectedStoreId,
              storeMonth: `${selectedStoreId}_${todayStr.slice(0, 7)}`,
              date: todayStr,
              month: todayStr.slice(0, 7),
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
        });

        await batch.commit();
      }

      const savedCount = bulkEnteredProducts.length;
      setRowDrafts({});
      setApplyAllQtyInput("");
      setIsBulkEditToday(false);
      showToast(`✓ Successfully saved stock for ${savedCount} products!`, "success");
    } catch (err: any) {
      console.error("Save all stock error:", err);
      showToast("Error saving all items: " + err.message, "error");
    } finally {
      setIsSavingAll(false);
    }
  };

  // Open individual "+" Modal (Tray selected by default!)
  const handleOpenPlusModal = (product: ProductItem, initialMode: StockActionMode = "increase") => {
    setPlusModalProduct(product);
    setPlusMode(initialMode);
    setPlusUnit("Tray"); // Always defaults to Tray as requested
    setPlusQuantity("");
  };

  const handleSubmitPlusModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plusModalProduct || !selectedStoreId) return;

    const numQty = Number(plusQuantity);
    if (plusQuantity === "" || isNaN(numQty) || (plusMode === "set" ? numQty < 0 : numQty <= 0)) {
      showToast("Please enter a valid quantity", "error");
      return;
    }

    setIsSubmittingModal(true);
    try {
      const res = await persistSingleTodayStock(plusModalProduct, plusMode, numQty, plusUnit);
      const actionText = plusMode === "increase" ? "Added" : plusMode === "decrease" ? "Decreased" : "Set";
      showToast(
        `✓ ${plusModalProduct.name}: ${actionText} ${numQty} ${plusUnit} • Stock now: ${res?.nextNativeQty} ${plusModalProduct.unit} (~${res?.nextKg} KG)`,
        "success"
      );
      setPlusModalProduct(null);
    } catch (err: any) {
      showToast("Failed to update stock: " + err.message, "error");
    } finally {
      setIsSubmittingModal(false);
    }
  };

  const handleJumpToToday = () => {
    const now = new Date();
    setSelectedYear(now.getFullYear());
    setSelectedMonth(now.getMonth() + 1);
    setTimeout(() => scrollToTodayColumn("smooth"), 100);
  };

  return (
    <div className="p-4 md:p-5 w-full h-[calc(100vh-49px)] flex flex-col gap-3.5 overflow-hidden bg-slate-50/40">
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
              Store Stock Analysis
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
              Live Sync
            </span>
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--color-text-muted)" }}>
            Monthly store stock tracker • Only today&apos;s date ({todayStr}) is active for Tray/KG/Piece entry &amp; editing
          </p>
        </div>

        {/* Store, Year & Month Selectors + Metrics */}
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

          {/* Year & Month Selection (Defaults to Current Year & Current Month) */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1 shadow-2xs">
            <Calendar size={13} className="text-[#348bdd] shrink-0" />
            <select
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(Number(e.target.value));
                setIsBulkEditToday(false);
                setInlineEditProductId(null);
              }}
              className="bg-transparent text-xs text-slate-800 font-medium focus:outline-none cursor-pointer"
              aria-label="Select Month"
            >
              {MONTH_NAMES.map((mName, idx) => (
                <option key={mName} value={idx + 1}>
                  {mName}
                </option>
              ))}
            </select>
            <span className="text-slate-300">/</span>
            <select
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(Number(e.target.value));
                setIsBulkEditToday(false);
                setInlineEditProductId(null);
              }}
              className="bg-transparent text-xs font-mono text-slate-800 font-semibold focus:outline-none cursor-pointer"
              aria-label="Select Year"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          {/* Jump to Today Button */}
          <button
            type="button"
            onClick={handleJumpToToday}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[#348bdd] font-medium transition-colors cursor-pointer shadow-2xs"
            title="Scroll horizontally to Today's date column"
          >
            <CalendarCheck size={13} />
            <span>Today</span>
          </button>

          {/* Total Stock Pill */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-blue-50/50 border-blue-200 text-blue-900 shadow-2xs">
            <Scale size={13} className="text-[#348bdd]" />
            <span className="font-mono font-semibold text-xs">{summaryMetrics.totalStockKg} KG</span>
          </div>

          {summaryMetrics.lowStockCount > 0 && (
            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-amber-50 border-amber-200 text-amber-800 shadow-2xs">
              <AlertTriangle size={13} className="text-amber-600" />
              <span className="font-mono font-medium text-xs">{summaryMetrics.lowStockCount} low</span>
            </div>
          )}
        </div>
      </div>

      {/* 2. Search, Category Filter & Bulk Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          {/* Product Search */}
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

          {/* Category Dropdown */}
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
        </div>

        {/* Bulk Controls Toolbar when Bulk Edit All is Active on Today */}
        {isViewingCurrentMonth && isBulkEditToday && (
          <div className="flex flex-wrap items-center gap-2 bg-white border border-sky-200 rounded-xl px-3 py-1.5 shadow-xs animate-in fade-in duration-150">
            <span className="text-[11px] font-mono font-semibold text-[#1d5f9f]">
              For All Items:
            </span>

            {/* Global Action Mode Switcher (Increase / Decrease / Set) */}
            <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => handleSetAllRowsMode("increase")}
                className={`px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  globalBulkMode === "increase"
                    ? "bg-emerald-600 text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Plus size={11} />
                <span>Increase</span>
              </button>
              <button
                type="button"
                onClick={() => handleSetAllRowsMode("decrease")}
                className={`px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  globalBulkMode === "decrease"
                    ? "bg-rose-600 text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Minus size={11} />
                <span>Decrease</span>
              </button>
              <button
                type="button"
                onClick={() => handleSetAllRowsMode("set")}
                className={`px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  globalBulkMode === "set"
                    ? "bg-[#348bdd] text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Equal size={11} />
                <span>Set</span>
              </button>
            </div>

            {/* Global Unit Selector */}
            <select
              value={globalBulkUnit}
              onChange={(e) => handleSetAllRowsUnit(e.target.value as InputUnit)}
              className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer"
              title="Set unit for all rows"
            >
              <option value="Tray">Tray (Default)</option>
              <option value="KG">KG</option>
              <option value="piece">piece</option>
              <option value="litre">litre</option>
            </select>

            {/* Quick Auto-Fill Qty for All + 0 Tray Preset */}
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min="0"
                step="any"
                placeholder={`Qty for all (${globalBulkUnit})...`}
                value={applyAllQtyInput}
                onChange={(e) => handleBulkQtyInputChange(e.target.value)}
                onWheel={(e) => e.currentTarget.blur()}
                className="w-32 px-2.5 py-1 text-xs font-mono font-semibold border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
              />
              <button
                type="button"
                onClick={handleSetAllZeroTrayPreset}
                className="px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-mono font-semibold text-rose-700 cursor-pointer"
                title="Set all items to 0 Tray (click Save All to apply)"
              >
                0 Tray All
              </button>
            </div>

            {/* Save All Button */}
            <button
              type="button"
              disabled={isSavingAll || bulkEnteredProducts.length === 0}
              onClick={handleSaveAllToday}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-xs font-medium shadow-2xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSavingAll ? (
                <>
                  <Loader2 size={12} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={13} />
                  <span>Save All ({bulkEnteredProducts.length})</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsBulkEditToday(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              title="Close bulk edit mode"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* 3. Monthly Matrix Table (Sticky Product Column + Horizontal Date Columns) */}
      <div
        className="flex-1 min-h-0 rounded-xl border bg-white shadow-xs flex flex-col overflow-hidden"
        style={{ borderColor: "var(--color-border-base)" }}
      >
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 py-20">
            <Loader2
              size={24}
              className="animate-spin"
              style={{ color: "var(--color-brand-primary)" }}
            />
            <span className="text-xs" style={{ color: "var(--color-text-muted)" }}>
              Loading monthly store stock analysis...
            </span>
          </div>
        ) : stockRows.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
              <Boxes size={22} />
            </div>
            <h3 className="text-sm font-medium text-slate-800">No Matching Products</h3>
            <p className="text-xs text-slate-500 mt-1">
              Try clearing your search query or changing the category filter.
            </p>
          </div>
        ) : (
          <div ref={tableScrollRef} className="flex-1 overflow-auto relative">
            <table className="w-max min-w-full border-collapse text-xs text-left">
              <thead>
                <tr>
                  {/* Sticky Top-Left Product Header */}
                  <th
                    className="sticky top-0 left-0 z-40 bg-slate-50 border-b border-r-2 border-slate-200 px-3.5 py-2.5 text-left align-middle shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)]"
                    style={{ width: STICKY_COL_WIDTH, minWidth: STICKY_COL_WIDTH }}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-slate-800">Product Details</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          Image • Name • Price • Barcode
                        </div>
                      </div>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-500">
                        {stockRows.length}
                      </span>
                    </div>
                  </th>

                  {/* Date Columns Headers (1 .. daysInMonth) */}
                  {monthDays.map((dayInfo) => {
                    const isTodayColExpanded =
                      dayInfo.isToday && (isBulkEditToday || inlineEditProductId !== null);
                    const colWidth = dayInfo.isToday
                      ? isTodayColExpanded
                        ? 275
                        : 185
                      : 118;

                    return (
                      <th
                        key={dayInfo.dateStr}
                        ref={dayInfo.isToday ? todayHeaderRef : undefined}
                        style={{ width: colWidth, minWidth: colWidth }}
                        className={`sticky top-0 z-30 border-b border-r px-2.5 py-2 text-center align-middle transition-colors ${
                          dayInfo.isToday
                            ? "bg-blue-50 border-x-2 border-t-2 border-[#348bdd]/50 border-b-[#348bdd]/40 text-[#1d5f9f]"
                            : "bg-slate-50 border-slate-200 text-slate-500"
                        }`}
                      >
                        <div className="flex flex-col items-center gap-1">
                          <div className="flex items-center justify-center gap-1.5 w-full">
                            <span className={`font-semibold text-xs ${dayInfo.isToday ? "text-[#1d5f9f]" : "text-slate-600"}`}>
                              {dayInfo.headerLabel}
                            </span>
                            <span className="text-[10px] font-mono opacity-75">
                              ({dayInfo.weekday})
                            </span>
                          </div>

                          {dayInfo.isToday ? (
                            <div className="flex items-center justify-center gap-1.5 w-full pt-0.5">
                              <span className="px-1.5 py-0.2 rounded-full bg-[#348bdd] text-white text-[9px] font-mono font-bold uppercase tracking-wide">
                                Today
                              </span>

                              {/* Column Header '+' button -> Enable Edit for All Items */}
                              <button
                                type="button"
                                onClick={handleToggleBulkEditAll}
                                className={`px-2 py-0.5 rounded-md text-[10px] font-medium flex items-center gap-1 transition-all cursor-pointer shadow-2xs border ${
                                  isBulkEditToday
                                    ? "bg-slate-800 text-white border-slate-800"
                                    : "bg-white hover:bg-[#348bdd] text-[#348bdd] hover:text-white border-[#348bdd]/40"
                                }`}
                                title={
                                  isBulkEditToday
                                    ? "Exit bulk edit all mode"
                                    : "Enable edit for all items at once"
                                }
                              >
                                {isBulkEditToday ? (
                                  <>
                                    <X size={10} />
                                    <span>Close All</span>
                                  </>
                                ) : (
                                  <>
                                    <Plus size={11} className="stroke-[2.5]" />
                                    <span>Edit All</span>
                                  </>
                                )}
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center gap-1 text-[9px] font-mono text-slate-400">
                              <Lock size={9} />
                              <span>{dayInfo.isPast ? "Past (Locked)" : "Upcoming"}</span>
                            </div>
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {stockRows.map(({ product, currentQty, calculatedKg }, idx) => {
                  const isOutOfStock = currentQty <= 0;
                  const isLowStock = !isOutOfStock && calculatedKg < 5;
                  const trayCount = getTrayCount(product, currentQty, calculatedKg);
                  const isPieceOrLitre =
                    product.unit.toLowerCase() === "piece" ||
                    product.unit.toLowerCase().includes("litre") ||
                    product.unit.toLowerCase() === "ltr";
                  const isRowInlineEditing = isBulkEditToday || inlineEditProductId === product.id;
                  const draft = getDraftForRow(product.id);
                  const draftQtyNum = Number(draft.quantity) || 0;
                  const draftKgPreview =
                    draftQtyNum > 0 ? convertInputToKg(product, draftQtyNum, draft.unit) : 0;

                  return (
                    <tr key={`${product.id}_${idx}`} className="group hover:bg-slate-50/60">
                      {/* Sticky Left Column: Product Image, Name, Price & Barcode */}
                      <td
                        className="sticky left-0 z-20 bg-white group-hover:bg-slate-50 border-r-2 border-slate-200 px-3 py-2.5 align-middle shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] transition-colors"
                        style={{ width: STICKY_COL_WIDTH, minWidth: STICKY_COL_WIDTH }}
                      >
                        <div className="flex items-center gap-2.5">
                          {/* Product Image */}
                          <div className="w-11 h-11 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 shadow-2xs">
                            {product.imageUrl ? (
                              <img
                                src={getOptimizedImageUrl(product.imageUrl, 96)}
                                alt={product.name}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).src = "/logo.png";
                                }}
                              />
                            ) : (
                              <Boxes size={18} className="text-slate-300" />
                            )}
                          </div>

                          {/* Name, Price & Barcode */}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div
                              className="font-semibold text-xs text-slate-900 truncate leading-tight"
                              title={product.name}
                            >
                              {product.name}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                              <span className="font-bold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                                ₹{product.amount}/{product.unit}
                              </span>
                              {product.barcode && (
                                <span className="flex items-center gap-0.5 text-[#348bdd] bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100">
                                  <Barcode size={9} />
                                  <span>{product.barcode}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Date Columns (Past = Disabled, Today = Enabled, Future = Disabled) */}
                      {monthDays.map((dayInfo) => {
                        const logId = `${selectedStoreId}_${dayInfo.dateStr}_${product.id}`;
                        const dayLog = dailyLogsMap.get(logId);

                        if (!dayInfo.isToday) {
                          // DISABLED CELL (Past or Future)
                          const pastTrayCount = dayLog
                            ? getTrayCount(product, dayLog.closingQtyNative, dayLog.closingKg)
                            : 0;
                          return (
                            <td
                              key={dayInfo.dateStr}
                              className="border-r border-slate-200/80 bg-slate-50/70 px-2 py-2 text-center align-middle text-slate-400 select-none opacity-85"
                            >
                              {dayLog ? (
                                <div className="flex flex-col items-center gap-0.5">
                                  <span className="text-sm font-bold font-mono text-slate-700 leading-tight">
                                    {pastTrayCount}{" "}
                                    <span className="text-[10px] font-medium text-slate-500">
                                      {pastTrayCount === 1 ? "Tray" : "Trays"}
                                    </span>
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-500">
                                    {dayLog.closingKg} KG
                                  </span>
                                  {dayLog.lastInputQty !== undefined && (
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9px] font-mono border ${
                                        dayLog.lastMode === "decrease"
                                          ? "bg-rose-50 text-rose-600 border-rose-200"
                                          : dayLog.lastMode === "set"
                                          ? "bg-slate-100 text-slate-600 border-slate-200"
                                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      }`}
                                    >
                                      {dayLog.lastMode === "decrease"
                                        ? "-"
                                        : dayLog.lastMode === "set"
                                        ? "="
                                        : "+"}
                                      {dayLog.lastInputQty} {dayLog.lastInputUnit}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-300 font-mono text-xs">—</span>
                              )}
                            </td>
                          );
                        }

                        // ENABLED TODAY CELL
                        return (
                          <td
                            key={dayInfo.dateStr}
                            className="border-x-2 border-[#348bdd]/30 bg-sky-50/20 px-2.5 py-2 align-middle"
                          >
                            <div className="flex flex-col gap-1.5">
                              {/* Big Bold Tray Count + Smaller Single KG Count */}
                              <div className="flex items-start justify-between gap-1.5">
                                <div>
                                  <div
                                    className={`text-base font-extrabold font-mono leading-none ${
                                      isOutOfStock
                                        ? "text-rose-600"
                                        : isLowStock
                                        ? "text-amber-700"
                                        : "text-slate-900"
                                    }`}
                                  >
                                    {trayCount}{" "}
                                    <span className="text-[11px] font-semibold opacity-75">
                                      {trayCount === 1 ? "Tray" : "Trays"}
                                    </span>
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-500 mt-1">
                                    {calculatedKg} KG
                                    {isPieceOrLitre ? ` • ${currentQty} ${product.unit}` : ""}
                                  </div>
                                </div>

                                {dayLog && dayLog.lastInputQty !== undefined && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold border shrink-0 ${
                                      dayLog.lastMode === "decrease"
                                        ? "bg-rose-50 text-rose-600 border-rose-200"
                                        : dayLog.lastMode === "set"
                                        ? "bg-blue-50 text-[#348bdd] border-blue-200"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    }`}
                                    title="Last logged entry today"
                                  >
                                    {dayLog.lastMode === "decrease"
                                      ? "-"
                                      : dayLog.lastMode === "set"
                                      ? "="
                                      : "+"}
                                    {dayLog.lastInputQty} {dayLog.lastInputUnit}
                                  </span>
                                )}
                              </div>

                              {isRowInlineEditing ? (
                                /* Inline Edit Controls (Single Product Edit OR Bulk Edit All) */
                                <div className="space-y-1.5 pt-1 border-t border-sky-200/70">
                                  {/* Increase / Decrease / Set Mode Switcher */}
                                  <div className="grid grid-cols-3 gap-1 text-[10px] font-mono">
                                    <button
                                      type="button"
                                      onClick={() => updateRowDraft(product.id, { mode: "increase" })}
                                      className={`py-0.5 rounded border font-semibold flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                        draft.mode === "increase"
                                          ? "bg-emerald-600 text-white border-emerald-600"
                                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                                      }`}
                                      title="Increase stock (+)"
                                    >
                                      <Plus size={10} />
                                      <span>Inc</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateRowDraft(product.id, { mode: "decrease" })}
                                      className={`py-0.5 rounded border font-semibold flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                        draft.mode === "decrease"
                                          ? "bg-rose-600 text-white border-rose-600"
                                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                                      }`}
                                      title="Decrease stock (-)"
                                    >
                                      <Minus size={10} />
                                      <span>Dec</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateRowDraft(product.id, { mode: "set" })}
                                      className={`py-0.5 rounded border font-semibold flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                        draft.mode === "set"
                                          ? "bg-[#348bdd] text-white border-[#348bdd]"
                                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                                      }`}
                                      title="Set exact stock (=)"
                                    >
                                      <Equal size={10} />
                                      <span>Set</span>
                                    </button>
                                  </div>

                                  {/* Input + Unit Dropdown (Tray Default) + Individual Save */}
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="any"
                                      min="0"
                                      placeholder="Qty"
                                      value={draft.quantity}
                                      onWheel={(e) => e.currentTarget.blur()}
                                      onChange={(e) =>
                                        updateRowDraft(product.id, { quantity: e.target.value })
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          handleSaveInlineRow(product);
                                        }
                                      }}
                                      className="w-16 px-1.5 py-1 text-xs font-mono font-semibold border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#348bdd] text-center"
                                    />

                                    <select
                                      value={draft.unit}
                                      onChange={(e) =>
                                        updateRowDraft(product.id, { unit: e.target.value as InputUnit })
                                      }
                                      className="flex-1 min-w-[58px] px-1 py-1 text-[11px] border border-slate-300 rounded bg-white text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer"
                                    >
                                      <option value="Tray">Tray</option>
                                      <option value="KG">KG</option>
                                      <option value="piece">piece</option>
                                      <option value="litre">litre</option>
                                    </select>

                                    <button
                                      type="button"
                                      disabled={
                                        savingProductId === product.id ||
                                        draft.quantity === "" ||
                                        Number(draft.quantity) < 0 ||
                                        (draft.mode !== "set" && Number(draft.quantity) <= 0)
                                      }
                                      onClick={() => handleSaveInlineRow(product)}
                                      className="p-1.5 rounded bg-[#348bdd] hover:bg-[#2b7bc4] text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                                      title="Save this item"
                                    >
                                      {savingProductId === product.id ? (
                                        <Loader2 size={12} className="animate-spin" />
                                      ) : (
                                        <Check size={12} className="stroke-[2.5]" />
                                      )}
                                    </button>

                                    {!isBulkEditToday && (
                                      <button
                                        type="button"
                                        onClick={() => setInlineEditProductId(null)}
                                        className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0"
                                        title="Cancel edit"
                                      >
                                        <X size={11} />
                                      </button>
                                    )}
                                  </div>

                                  {draftKgPreview > 0 && (
                                    <div className="text-[9px] font-mono text-[#348bdd] text-right">
                                      = {draftKgPreview} KG
                                    </div>
                                  )}
                                </div>
                              ) : (
                                /* Default Today Cell Buttons: '+' (Add Modal) & 'Edit' (Inline Edit) */
                                <div className="flex items-center gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPlusModal(product, "increase")}
                                    className="flex-1 py-1 px-2 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer shadow-2xs transition-colors"
                                    title="Add / Adjust stock with Tray default"
                                  >
                                    <Plus size={12} className="stroke-[2.5]" />
                                    <span>Add</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInlineEditProductId(product.id);
                                      updateRowDraft(product.id, {
                                        mode: "increase",
                                        unit: "Tray",
                                        quantity: "",
                                      });
                                    }}
                                    className="py-1 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer shadow-2xs transition-colors"
                                    title="Edit inline (+, -, or set)"
                                  >
                                    <Pencil size={11} />
                                    <span>Edit</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 4. Quick "+" Add / Adjust Modal (Default Unit: Tray) */}
      {plusModalProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-2xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-[#348bdd] flex items-center justify-center">
                  <Boxes size={18} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {plusModalProduct.name}
                  </h2>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {currentStore?.name} • Date: {todayStr}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPlusModalProduct(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmitPlusModal} className="p-5 space-y-4 text-xs">
              {/* Current Available Stock Banner */}
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-mono uppercase text-slate-400">
                    Current Available Stock
                  </div>
                  <div className="font-semibold text-slate-900 text-sm font-mono mt-0.5">
                    {inventoryMap.get(`${selectedStoreId}_${plusModalProduct.id}`)?.quantity || 0}{" "}
                    {plusModalProduct.unit}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-xs font-bold text-[#348bdd]">
                    ~
                    {calculateKg(
                      plusModalProduct,
                      inventoryMap.get(`${selectedStoreId}_${plusModalProduct.id}`)?.quantity || 0
                    )}{" "}
                    KG
                  </div>
                  <div className="text-[10px] text-slate-400">
                    1 Tray = {plusModalProduct.kgPerTray || 2.5} KG
                  </div>
                </div>
              </div>

              {/* Action Type: Increase / Decrease / Set */}
              <div>
                <label className="block text-[11px] font-mono font-medium text-slate-600 uppercase mb-1.5">
                  Action
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPlusMode("increase")}
                    className={`py-2 px-2 rounded-xl border font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                      plusMode === "increase"
                        ? "bg-emerald-50 border-emerald-400 text-emerald-800 ring-1 ring-emerald-300"
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <Plus size={14} />
                    <span>Increase</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlusMode("decrease")}
                    className={`py-2 px-2 rounded-xl border font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                      plusMode === "decrease"
                        ? "bg-rose-50 border-rose-400 text-rose-800 ring-1 ring-rose-300"
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <Minus size={14} />
                    <span>Decrease</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlusMode("set")}
                    className={`py-2 px-2 rounded-xl border font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                      plusMode === "set"
                        ? "bg-blue-50 border-[#348bdd] text-[#1d5f9f] ring-1 ring-blue-300"
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <Equal size={14} />
                    <span>Set Exact</span>
                  </button>
                </div>
              </div>

              {/* Unit Selection (Tray Default) & Quantity Input */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-1">
                  <label className="block text-[11px] font-mono font-medium text-slate-600 uppercase mb-1">
                    Unit
                  </label>
                  <select
                    value={plusUnit}
                    onChange={(e) => setPlusUnit(e.target.value as InputUnit)}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 font-semibold focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer"
                  >
                    <option value="Tray">Tray</option>
                    <option value="KG">KG</option>
                    <option value="piece">piece</option>
                    <option value="litre">litre</option>
                  </select>
                </div>

                <div className="col-span-2">
                  <label className="block text-[11px] font-mono font-medium text-slate-600 uppercase mb-1">
                    Quantity ({plusUnit})
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setPlusQuantity((prev) => String(Math.max(0, (Number(prev) || 0) - 1)))
                      }
                      className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Minus size={14} />
                    </button>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      autoFocus
                      required
                      placeholder={`Enter ${plusUnit}...`}
                      value={plusQuantity}
                      onChange={(e) => setPlusQuantity(e.target.value)}
                      onWheel={(e) => e.currentTarget.blur()}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono text-sm font-bold text-center text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPlusQuantity((prev) => String((Number(prev) || 0) + 1))
                      }
                      className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Presets */}
              <div className="flex items-center gap-1.5 justify-center">
                {(plusMode === "set" ? [0, 1, 2, 3, 5, 10] : [1, 2, 3, 5, 10]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPlusQuantity(String(preset))}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-medium cursor-pointer transition-colors ${
                      plusQuantity !== "" && Number(plusQuantity) === preset
                        ? "bg-[#348bdd] text-white border-[#348bdd]"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {preset} {plusUnit}
                  </button>
                ))}
              </div>

              {/* Resulting Stock Preview */}
              {plusQuantity !== "" &&
                Number(plusQuantity) >= 0 &&
                (plusMode === "set" || Number(plusQuantity) > 0) && (() => {
                  const cur =
                    inventoryMap.get(`${selectedStoreId}_${plusModalProduct.id}`)?.quantity || 0;
                  const res = computeResultingStock(
                    plusModalProduct,
                    cur,
                    plusMode,
                    Number(plusQuantity),
                    plusUnit
                  );
                  const inKg = convertInputToKg(plusModalProduct, Number(plusQuantity), plusUnit);
                  const nextTrays = getTrayCount(plusModalProduct, res.nextNativeQty, res.nextKg);
                  return (
                    <div className="p-3 rounded-xl border border-dashed border-[#348bdd]/40 bg-blue-50/50 space-y-1 text-xs font-mono">
                      <div className="flex justify-between text-slate-600">
                        <span>Entry Weight:</span>
                        <span className="font-semibold text-slate-800">{inKg} KG</span>
                      </div>
                      <div className="flex justify-between text-[#1d5f9f] font-bold pt-1 border-t border-blue-200/60 items-baseline">
                        <span>Updated Store Stock:</span>
                        <span className="text-right">
                          <span className="text-sm font-extrabold">
                            {nextTrays} {nextTrays === 1 ? "Tray" : "Trays"}
                          </span>{" "}
                          <span className="text-[11px] font-normal text-slate-600">
                            ({res.nextKg} KG)
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })()}

              {/* Footer */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPlusModalProduct(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmittingModal ||
                    plusQuantity === "" ||
                    Number(plusQuantity) < 0 ||
                    (plusMode !== "set" && Number(plusQuantity) <= 0)
                  }
                  className="px-4 py-2 rounded-xl bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmittingModal ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <Check size={14} />
                      <span>
                        {plusMode === "increase"
                          ? `Add ${plusQuantity || 0} ${plusUnit}`
                          : plusMode === "decrease"
                          ? `Deduct ${plusQuantity || 0} ${plusUnit}`
                          : `Set Stock`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
