"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  collection,
  query,
  orderBy,
  where,
  onSnapshot,
  doc,
  writeBatch,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ToastProvider";
import { getOptimizedImageUrl } from "@/lib/imageUtils";
import { formatDateDDMMYYYY } from "@/lib/dateUtils";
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
  X,
  Check,
  Barcode,
  Calendar,
  CalendarCheck,
  Lock,
  Equal,
  Pencil,
  ShieldCheck,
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
  lastDate?: string;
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
const STICKY_COL_WIDTH = 285;
const EDITABLE_COL_WIDTH = 345;
const COMPACT_COL_WIDTH = 132;

function getLocalTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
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

export default function StoreStockAnalysisPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const isSuperAdmin = currentUser?.role === "admin";

  // Current real local date tracking
  const [todayStr, setTodayStr] = useState<string>(getLocalTodayStr());
  const nowInitial = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(nowInitial.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(nowInitial.getMonth() + 1); // 1..12

  // Which date column is currently active for editing (Staff: always todayStr; Super Admin: todayStr or clicked past date)
  const [editingDateStr, setEditingDateStr] = useState<string>(getLocalTodayStr());

  // Keep todayStr synced if app stays open past midnight
  useEffect(() => {
    const timer = setInterval(() => {
      const latest = getLocalTodayStr();
      setTodayStr((prev) => {
        if (prev !== latest) {
          setEditingDateStr((cur) => (cur === prev ? latest : cur));
          return latest;
        }
        return prev;
      });
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Ensure non-Super Admin users can only edit Today
  useEffect(() => {
    if (!isSuperAdmin && editingDateStr !== todayStr) {
      setEditingDateStr(todayStr);
    }
  }, [isSuperAdmin, editingDateStr, todayStr]);

  const activeEditDate = isSuperAdmin ? editingDateStr : todayStr;
  const isEditingHistoricalDate = isSuperAdmin && activeEditDate < todayStr;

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

  // Editing state (both direct per-item & Bulk Edit All)
  const [isBulkEditOpen, setIsBulkEditOpen] = useState<boolean>(false);
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({});
  const [globalBulkMode, setGlobalBulkMode] = useState<StockActionMode>("increase");
  const [globalBulkUnit, setGlobalBulkUnit] = useState<InputUnit>("Tray");
  const [applyAllQtyInput, setApplyAllQtyInput] = useState<string>("");
  const [savingProductId, setSavingProductId] = useState<string | null>(null);
  const [isSavingAll, setIsSavingAll] = useState<boolean>(false);

  // Horizontal scroll refs to scroll automatically to Today / active date column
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

  // 2. Subscribe to Daily Logs for Selected Store + Selected Month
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

  // Clear pending drafts when switching active edit date or store
  useEffect(() => {
    setRowDrafts({});
    setApplyAllQtyInput("");
  }, [activeEditDate, selectedStoreId]);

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
          calculatedKg: Number(calculatedKg.toFixed(3)),
          inv,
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

  // Helper: Resolve base native qty for a given product & date column
  const getBaseQtyForDate = useCallback(
    (product: ProductItem, dateStr: string, liveQty: number) => {
      if (dateStr === todayStr) return liveQty;
      const log = dailyLogsMap.get(`${selectedStoreId}_${dateStr}_${product.id}`);
      return log ? Number(log.closingQtyNative || 0) : 0;
    },
    [dailyLogsMap, selectedStoreId, todayStr]
  );

  // Helper: Compute resulting native qty for a given action + input
  const computeResultingStock = useCallback(
    (
      product: ProductItem,
      currentNativeQty: number,
      mode: StockActionMode,
      inputQty: number,
      inputUnit: InputUnit
    ) => {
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

  // Core helper: Apply stock update for a single product on targetDateStr (Today OR Super Admin past date)
  const persistSingleStockForDate = async (
    product: ProductItem,
    baseNativeQty: number,
    mode: StockActionMode,
    inputQty: number,
    inputUnit: InputUnit,
    targetDateStr: string
  ) => {
    if (!selectedStoreId) return;
    if (targetDateStr !== todayStr && !isSuperAdmin) {
      throw new Error("Only Super Admin can edit previous dates.");
    }

    const invKey = `${selectedStoreId}_${product.id}`;
    const existingInv = inventoryMap.get(invKey);

    const { nativeDelta, nextNativeQty, nextKg } = computeResultingStock(
      product,
      baseNativeQty,
      mode,
      inputQty,
      inputUnit
    );
    const inputKg = convertInputToKg(product, inputQty, inputUnit);

    const logId = `${selectedStoreId}_${targetDateStr}_${product.id}`;
    const existingLog = dailyLogsMap.get(logId);
    const prevEntries = existingLog?.entries || [];

    const editorLabel = isSuperAdmin
      ? currentUser?.displayName || "Super Admin"
      : currentUser?.role === "staff"
      ? currentUser.name
      : "Counter";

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

    // Sync live store_inventory if editing Today, or if editing historical date & no newer date was updated
    const shouldSyncInventory =
      targetDateStr === todayStr ||
      !existingInv?.lastDate ||
      existingInv.lastDate <= targetDateStr;

    if (shouldSyncInventory) {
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
          lastDate: targetDateStr,
          lastUpdated: serverTimestamp(),
          lastNote: `${actionWord}${inputQty} ${inputUnit} (~${inputKg} KG) on ${targetDateStr}`,
        },
        { merge: true }
      );
    }

    batch.set(
      doc(db, "store_stock_daily_logs", logId),
      {
        storeId: selectedStoreId,
        storeMonth: `${selectedStoreId}_${targetDateStr.slice(0, 7)}`,
        date: targetDateStr,
        month: targetDateStr.slice(0, 7),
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

  const handleStepRowQty = useCallback(
    (productId: string, action: "increase" | "decrease") => {
      setRowDrafts((prev) => {
        const current = prev[productId] || {
          mode: globalBulkMode,
          quantity: "",
          unit: globalBulkUnit || "Tray",
        };
        const base = current.quantity === "" ? 0 : Number(current.quantity) || 0;

        if (current.mode === "set") {
          const delta = action === "increase" ? 1 : -1;
          const nextVal = Math.max(0, Number((base + delta).toFixed(2)));
          return {
            ...prev,
            [productId]: {
              ...current,
              mode: "set",
              quantity: String(nextVal),
            },
          };
        }

        // Plus => Increment (starts from 1 if coming from Dec); Minus => Decrement (starts from 1 if coming from Inc)
        if (current.mode !== action) {
          return {
            ...prev,
            [productId]: {
              ...current,
              mode: action,
              quantity: "1",
            },
          };
        }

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
    [globalBulkMode, globalBulkUnit]
  );

  // Save single inline cell for targetDateStr
  const handleSaveInlineRow = async (
    product: ProductItem,
    baseNativeQty: number,
    targetDateStr: string
  ) => {
    const draft = getDraftForRow(product.id);
    const numQty = Number(draft.quantity);
    if (draft.quantity === "" || isNaN(numQty) || (draft.mode === "set" ? numQty < 0 : numQty <= 0)) {
      showToast(`Enter a valid quantity for ${product.name}`, "error");
      return;
    }

    setSavingProductId(product.id);
    try {
      const res = await persistSingleStockForDate(
        product,
        baseNativeQty,
        draft.mode,
        numQty,
        draft.unit,
        targetDateStr
      );
      setRowDrafts((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      const actionLabel = draft.mode === "increase" ? "Added" : draft.mode === "decrease" ? "Deducted" : "Set";
      showToast(
        `✓ ${product.name} (${formatDateDDMMYYYY(targetDateStr)}): ${actionLabel} ${numQty} ${draft.unit} • Stock: ${res?.nextNativeQty} ${product.unit} (${res?.nextKg.toFixed(3)} KG)`,
        "success"
      );
    } catch (err: any) {
      showToast("Error saving stock: " + err.message, "error");
    } finally {
      setSavingProductId(null);
    }
  };

  // Toggle Bulk Edit All for active column
  const handleToggleBulkEditAll = (targetDate?: string) => {
    if (targetDate && (targetDate === todayStr || isSuperAdmin)) {
      setEditingDateStr(targetDate);
    }
    if (!isBulkEditOpen) {
      setGlobalBulkMode("increase");
      setGlobalBulkUnit("Tray");
      setApplyAllQtyInput("");
      setIsBulkEditOpen(true);
      setTimeout(() => scrollToTodayColumn("smooth"), 60);
    } else {
      setIsBulkEditOpen(false);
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

  const handleStepBulkQty = (action: "increase" | "decrease") => {
    const base = applyAllQtyInput === "" ? 0 : Number(applyAllQtyInput) || 0;

    if (globalBulkMode === "set") {
      const delta = action === "increase" ? 1 : -1;
      const nextVal = Math.max(0, Number((base + delta).toFixed(2)));
      handleBulkQtyInputChange(String(nextVal));
      return;
    }

    const nextMode: StockActionMode = action;
    const nextQtyStr = globalBulkMode !== action ? "1" : String(Number((base + 1).toFixed(2)));

    setGlobalBulkMode(nextMode);
    setApplyAllQtyInput(nextQtyStr);
    setRowDrafts((prev) => {
      const next = { ...prev };
      stockRows.forEach(({ product }) => {
        const cur = next[product.id] || {
          mode: nextMode,
          quantity: nextQtyStr,
          unit: globalBulkUnit || "Tray",
        };
        next[product.id] = {
          ...cur,
          mode: nextMode,
          quantity: nextQtyStr,
        };
      });
      return next;
    });
  };

  // Quick 1-click preset to set ALL products to 0 Tray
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

  // Bulk Save All at once for activeEditDate
  const handleSaveAllForDate = async () => {
    if (!selectedStoreId || bulkEnteredProducts.length === 0) {
      showToast("Enter quantity for at least one product before saving", "error");
      return;
    }
    if (activeEditDate !== todayStr && !isSuperAdmin) {
      showToast("Only Super Admin can save previous date entries.", "error");
      return;
    }

    setIsSavingAll(true);
    const editorLabel = isSuperAdmin
      ? currentUser?.displayName || "Super Admin"
      : currentUser?.role === "staff"
      ? currentUser.name
      : "Counter";

    try {
      const CHUNK = 200; // 2 writes per item => 400 ops (< 500 batch limit)
      for (let i = 0; i < bulkEnteredProducts.length; i += CHUNK) {
        const slice = bulkEnteredProducts.slice(i, i + CHUNK);
        const batch = writeBatch(db);

        slice.forEach(({ product, currentQty, inv }) => {
          const draft = getDraftForRow(product.id);
          const inputQty = Number(draft.quantity);
          const baseQty = getBaseQtyForDate(product, activeEditDate, currentQty);
          const { nativeDelta, nextNativeQty, nextKg } = computeResultingStock(
            product,
            baseQty,
            draft.mode,
            inputQty,
            draft.unit
          );
          const inputKg = convertInputToKg(product, inputQty, draft.unit);
          const invKey = `${selectedStoreId}_${product.id}`;
          const logId = `${selectedStoreId}_${activeEditDate}_${product.id}`;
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
            editedBy: editorLabel,
          };

          const actionWord = draft.mode === "increase" ? "+" : draft.mode === "decrease" ? "-" : "=";

          const shouldSyncInventory =
            activeEditDate === todayStr ||
            !inv?.lastDate ||
            inv.lastDate <= activeEditDate;

          if (shouldSyncInventory) {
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
                lastDate: activeEditDate,
                lastUpdated: serverTimestamp(),
                lastNote: `Bulk ${actionWord}${inputQty} ${draft.unit} (~${inputKg} KG) on ${activeEditDate}`,
              },
              { merge: true }
            );
          }

          batch.set(
            doc(db, "store_stock_daily_logs", logId),
            {
              storeId: selectedStoreId,
              storeMonth: `${selectedStoreId}_${activeEditDate.slice(0, 7)}`,
              date: activeEditDate,
              month: activeEditDate.slice(0, 7),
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
      setIsBulkEditOpen(false);
      showToast(
        `✓ Successfully saved stock for ${savedCount} products (${formatDateDDMMYYYY(activeEditDate)})!`,
        "success"
      );
    } catch (err: any) {
      console.error("Save all stock error:", err);
      showToast("Error saving all items: " + err.message, "error");
    } finally {
      setIsSavingAll(false);
    }
  };

  const handleJumpToToday = () => {
    const now = new Date();
    const latest = getLocalTodayStr();
    setTodayStr(latest);
    setSelectedYear(now.getFullYear());
    setSelectedMonth(now.getMonth() + 1);
    setEditingDateStr(latest);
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
              Live Sync
            </span>
            {isEditingHistoricalDate && (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-mono font-medium">
                <ShieldCheck size={11} />
                Super Admin Editing: {formatDateDDMMYYYY(activeEditDate)}
              </span>
            )}
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--color-text-muted)" }}>
            {isSuperAdmin
              ? `Monthly store stock matrix • Active date: ${formatDateDDMMYYYY(todayStr)} • Super Admin can view any month & click Edit on any previous date`
              : `Monthly store stock matrix • Only today (${formatDateDDMMYYYY(todayStr)}) is active for Tray/KG/Piece entry & editing`}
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
                setIsBulkEditOpen(false);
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
                setIsBulkEditOpen(false);
              }}
              className="bg-transparent text-xs font-mono text-slate-800 font-medium focus:outline-none cursor-pointer"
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
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#b8daf7] bg-[#ebf4fc] hover:bg-sky-100 text-[#1d5f9f] font-medium transition-colors cursor-pointer shadow-2xs"
            title="Scroll horizontally to Today's date column"
          >
            <CalendarCheck size={13} />
            <span>Today</span>
          </button>

          {/* Total Stock Pill */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-[#ebf4fc]/70 border-[#b8daf7] text-[#1d5f9f] shadow-2xs">
            <Scale size={13} className="text-[#348bdd]" />
            <span className="font-mono font-medium text-xs">{summaryMetrics.totalStockKg} KG</span>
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

        {/* Bulk Controls Toolbar when Edit All is Active OR when unsaved changes exist */}
        {(isViewingCurrentMonth || isEditingHistoricalDate) &&
          (isBulkEditOpen || bulkEnteredProducts.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 bg-white border border-[#b8daf7] rounded-xl px-3 py-1.5 shadow-xs animate-in fade-in duration-150">
              {isBulkEditOpen ? (
                <>
                  <span className="text-[11px] font-mono font-medium text-[#1d5f9f]">
                    Edit All ({formatDateDDMMYYYY(activeEditDate)}):
                  </span>

                  {/* Global Action Mode Switcher (Inc / Dec / Set) */}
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
                      <span>Inc</span>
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
                      <span>Dec</span>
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
                    <option value="Tray">Tray</option>
                    <option value="KG">KG</option>
                    <option value="piece">piece</option>
                    <option value="litre">litre</option>
                  </select>

                  {/* Bulk Minus / Qty / Plus Stepper + 0 Tray Preset */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleStepBulkQty("decrease")}
                      className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                      title="Decrement stock for all items (starts from 1 in Dec mode)"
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
                      className="w-24 px-2 py-1 text-xs font-mono border border-slate-200 rounded-lg bg-white text-center focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                    />
                    <button
                      type="button"
                      onClick={() => handleStepBulkQty("increase")}
                      className="w-7 h-7 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-600 flex items-center justify-center cursor-pointer"
                      title="Increment stock for all items (starts from 1 in Inc mode)"
                    >
                      <Plus size={12} />
                    </button>

                    <button
                      type="button"
                      onClick={handleSetAllZeroTrayPreset}
                      className="ml-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-mono text-rose-700 cursor-pointer"
                      title="Set all items to 0 Tray (click Save All to confirm)"
                    >
                      0 Tray All
                    </button>
                  </div>
                </>
              ) : (
                <span className="text-[11px] font-mono font-medium text-[#1d5f9f]">
                  Changed ({formatDateDDMMYYYY(activeEditDate)}): {bulkEnteredProducts.length}
                </span>
              )}

              {/* Save All Check Button */}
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
                title="Reset / Close bulk edit"
              >
                <X size={14} />
              </button>
            </div>
          )}
      </div>

      {/* 3. Monthly Matrix Table (Sticky Left Product Column + Horizontally Scrolling Date Columns) */}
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
                        <div className="text-xs font-medium text-slate-800">Product Details</div>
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
                    const isActiveColumn =
                      dayInfo.isToday
                        ? activeEditDate === todayStr
                        : isSuperAdmin && activeEditDate === dayInfo.dateStr;
                    const colWidth = isActiveColumn ? EDITABLE_COL_WIDTH : COMPACT_COL_WIDTH;

                    return (
                      <th
                        key={dayInfo.dateStr}
                        ref={dayInfo.isToday ? todayHeaderRef : undefined}
                        style={{ width: colWidth, minWidth: colWidth }}
                        className={`sticky top-0 z-30 border-b border-r px-2.5 py-2 text-center align-middle transition-colors ${
                          isActiveColumn
                            ? dayInfo.isPast
                              ? "bg-amber-50 border-x-2 border-t-2 border-amber-400 text-amber-900"
                              : "bg-[#ebf4fc] border-x-2 border-t-2 border-[#348bdd]/50 border-b-[#348bdd]/40 text-[#1d5f9f]"
                            : dayInfo.isToday
                            ? "bg-blue-50/60 border-slate-200 text-[#1d5f9f]"
                            : "bg-slate-50 border-slate-200 text-slate-500"
                        }`}
                      >
                        <div className="flex flex-col items-center gap-1">
                          <div className="flex items-center justify-center gap-1.5 w-full">
                            <span
                              className={`font-medium text-xs ${
                                dayInfo.isToday || isActiveColumn ? "text-slate-900" : "text-slate-600"
                              }`}
                            >
                              {dayInfo.headerLabel}
                            </span>
                            <span className="text-[10px] font-mono opacity-75">
                              ({dayInfo.weekday})
                            </span>
                          </div>

                          {dayInfo.isToday ? (
                            <div className="flex items-center justify-center gap-1.5 w-full pt-0.5">
                              {isSuperAdmin && activeEditDate !== todayStr ? (
                                <button
                                  type="button"
                                  onClick={() => setEditingDateStr(todayStr)}
                                  className="px-2.5 py-0.5 rounded-full bg-[#348bdd] hover:bg-[#2475c8] text-white text-[10px] font-mono uppercase tracking-wide cursor-pointer"
                                >
                                  Today (Switch)
                                </button>
                              ) : (
                                <>
                                  <span className="px-1.5 py-0.5 rounded-full bg-[#348bdd] text-white text-[9px] font-mono uppercase tracking-wide">
                                    Today
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleBulkEditAll(todayStr)}
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium flex items-center gap-1 transition-all cursor-pointer shadow-2xs border ${
                                      isBulkEditOpen
                                        ? "bg-slate-800 text-white border-slate-800"
                                        : "bg-white hover:bg-[#348bdd] text-[#348bdd] hover:text-white border-[#b8daf7]"
                                    }`}
                                    title={isBulkEditOpen ? "Exit bulk edit all mode" : "Edit all items for Today"}
                                  >
                                    {isBulkEditOpen ? (
                                      <>
                                        <X size={10} />
                                        <span>Close All</span>
                                      </>
                                    ) : (
                                      <>
                                        <Plus size={11} />
                                        <span>Edit All</span>
                                      </>
                                    )}
                                  </button>
                                </>
                              )}
                            </div>
                          ) : dayInfo.isPast && isSuperAdmin ? (
                            <div className="flex items-center justify-center gap-1 pt-0.5">
                              {isActiveColumn ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleBulkEditAll(dayInfo.dateStr)}
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium flex items-center gap-1 cursor-pointer border ${
                                      isBulkEditOpen
                                        ? "bg-slate-800 text-white border-slate-800"
                                        : "bg-white hover:bg-[#348bdd] text-[#348bdd] hover:text-white border-[#b8daf7]"
                                    }`}
                                  >
                                    <Plus size={10} />
                                    <span>{isBulkEditOpen ? "Close" : "Edit All"}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingDateStr(todayStr);
                                      setIsBulkEditOpen(false);
                                    }}
                                    className="px-2 py-0.5 rounded-md bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 text-[10px] font-medium cursor-pointer"
                                  >
                                    Done
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingDateStr(dayInfo.dateStr);
                                    setIsBulkEditOpen(false);
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-white hover:bg-[#ebf4fc] text-[#1d5f9f] border border-slate-200 hover:border-[#b8daf7] text-[10px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                                  title={`View & edit ${formatDateDDMMYYYY(dayInfo.dateStr)} (Super Admin)`}
                                >
                                  <Pencil size={9} />
                                  <span>Edit</span>
                                </button>
                              )}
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

                  return (
                    <tr key={`${product.id}_${idx}`} className="group hover:bg-slate-50/40">
                      {/* Sticky Left Column: Product Card Header Style (Image • Name • Price • Barcode) */}
                      <td
                        className="sticky left-0 z-20 bg-white group-hover:bg-slate-50 border-r-2 border-slate-200 px-3 py-2.5 align-middle shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] transition-colors"
                        style={{ width: STICKY_COL_WIDTH, minWidth: STICKY_COL_WIDTH }}
                      >
                        <div className="flex items-center gap-2.5">
                          {/* Product Image */}
                          <div className="w-11 h-11 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 shadow-2xs">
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

                          {/* Name, Soft Amber Price Pill & Soft Blue Barcode Pill */}
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div
                              className="font-medium text-xs text-slate-900 truncate leading-tight px-2 py-1 rounded-lg border border-slate-200 bg-white"
                              title={product.name}
                            >
                              {product.name}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                              <span className="px-2 py-0.5 rounded-lg bg-[#fffbeb] text-[#b45309] border border-[#fef3c7] font-medium">
                                ₹{product.amount}/{product.unit}
                              </span>
                              {product.barcode && (
                                <span className="flex items-center gap-1 text-[#1d5f9f] bg-[#eff6ff] px-2 py-0.5 rounded-lg border border-[#dbeafe]">
                                  <Barcode size={10} />
                                  <span>{product.barcode}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Date Columns */}
                      {monthDays.map((dayInfo) => {
                        const logId = `${selectedStoreId}_${dayInfo.dateStr}_${product.id}`;
                        const dayLog = dailyLogsMap.get(logId);
                        const isActiveColumn =
                          dayInfo.isToday
                            ? activeEditDate === todayStr
                            : isSuperAdmin && activeEditDate === dayInfo.dateStr;

                        if (!isActiveColumn) {
                          // COMPACT DISPLAY CELL (Past or Future or Inactive Today when Super Admin edits a past column)
                          const cellNativeQty = dayInfo.isToday
                            ? currentQty
                            : dayLog
                            ? Number(dayLog.closingQtyNative || 0)
                            : 0;
                          const cellKg = dayInfo.isToday
                            ? calculatedKg
                            : dayLog
                            ? Number(dayLog.closingKg ?? calculateKg(product, cellNativeQty))
                            : 0;
                          const compactTrays = getTrayCount(product, cellNativeQty, cellKg);
                          const hasContent = dayInfo.isToday || !!dayLog;

                          return (
                            <td
                              key={dayInfo.dateStr}
                              onClick={() => {
                                if (isSuperAdmin && !dayInfo.isFuture) {
                                  setEditingDateStr(dayInfo.dateStr);
                                  setIsBulkEditOpen(false);
                                }
                              }}
                              className={`border-r border-slate-200/80 px-2.5 py-2.5 text-center align-middle transition-colors ${
                                dayInfo.isToday
                                  ? "bg-[#ebf4fc]/35"
                                  : isSuperAdmin && dayInfo.isPast
                                  ? "bg-slate-50/70 hover:bg-[#ebf4fc]/40 cursor-pointer"
                                  : "bg-slate-50/70 text-slate-400 select-none"
                              }`}
                              title={
                                isSuperAdmin && dayInfo.isPast
                                  ? `Click to edit ${product.name} on ${formatDateDDMMYYYY(dayInfo.dateStr)}`
                                  : undefined
                              }
                            >
                              {hasContent ? (
                                <div className="flex flex-col items-center gap-1">
                                  <div className="flex items-center gap-1 text-xs font-mono text-slate-800">
                                    <TraySvgIcon className="w-3.5 h-3.5 text-slate-600" />
                                    <span className="font-medium">
                                      {compactTrays} {compactTrays === 1 ? "Tray" : "Trays"}
                                    </span>
                                  </div>
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-100 text-[10px] font-mono text-emerald-800">
                                    {cellKg.toFixed(3)} KG
                                  </span>
                                  {dayLog && dayLog.lastInputQty !== undefined && (
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9px] font-mono border ${
                                        dayLog.lastMode === "decrease"
                                          ? "bg-rose-50 text-rose-600 border-rose-200"
                                          : dayLog.lastMode === "set"
                                          ? "bg-[#eff6ff] text-[#1d5f9f] border-[#dbeafe]"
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

                        // ACTIVE EDITABLE CELL (Reference Card UI in Ravi Sweets Design Language & Colors)
                        const cellBaseQty = dayInfo.isToday
                          ? currentQty
                          : dayLog
                          ? Number(dayLog.closingQtyNative || 0)
                          : 0;
                        const cellBaseKg = dayInfo.isToday
                          ? calculatedKg
                          : dayLog
                          ? Number(dayLog.closingKg ?? calculateKg(product, cellBaseQty))
                          : 0;
                        const cellTrays = getTrayCount(product, cellBaseQty, cellBaseKg);
                        const resultPreview = hasValidChange
                          ? computeResultingStock(
                              product,
                              cellBaseQty,
                              draft.mode,
                              draftQtyNum,
                              draft.unit
                            )
                          : null;
                        const resultTrays = resultPreview
                          ? getTrayCount(product, resultPreview.nextNativeQty, resultPreview.nextKg)
                          : 0;

                        return (
                          <td
                            key={dayInfo.dateStr}
                            className={`border-x-2 px-3 py-2.5 align-middle transition-colors ${
                              dayInfo.isPast
                                ? "border-amber-300 bg-amber-50/20"
                                : hasValidChange
                                ? "border-[#348bdd]/60 bg-[#ebf4fc]/55"
                                : "border-[#b8daf7] bg-[#ebf4fc]/20"
                            }`}
                          >
                            <div className="flex flex-col gap-2">
                              {/* Top Values Row: Green KG Badge • Tray Icon & Count • Minus / Qty / Plus Stepper */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  {/* Light Mint Weight Pill (0.000 KG) */}
                                  <div className="h-8 px-2.5 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center gap-1.5 shrink-0">
                                    <Scale size={14} className="text-emerald-700 shrink-0" />
                                    <span className="font-mono font-medium text-slate-900 text-xs">
                                      {cellBaseKg.toFixed(3)} KG
                                    </span>
                                  </div>

                                  {/* Tray Icon + Count */}
                                  <div className="flex items-center gap-1 text-slate-800 text-xs shrink-0">
                                    <TraySvgIcon className="w-4 h-4 text-slate-700 shrink-0" />
                                    <span className="font-mono font-medium">
                                      {cellTrays} {cellTrays === 1 ? "Tray" : "Trays"}
                                    </span>
                                  </div>
                                </div>

                                {/* Minus / Quantity / Plus Stepper */}
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleStepRowQty(product.id, "decrease")}
                                    className={`w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                                      draft.mode === "decrease" && draft.quantity !== ""
                                        ? "bg-rose-600 border-rose-600 text-white"
                                        : "bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-600"
                                    }`}
                                    title="Decrement stock (starts from 1)"
                                  >
                                    <Minus size={14} />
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
                                        handleSaveInlineRow(product, cellBaseQty, dayInfo.dateStr);
                                      }
                                    }}
                                    className="w-12 h-8 px-1 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                                  />

                                  <button
                                    type="button"
                                    onClick={() => handleStepRowQty(product.id, "increase")}
                                    className={`w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                                      draft.mode === "increase" && draft.quantity !== ""
                                        ? "bg-emerald-600 border-emerald-600 text-white"
                                        : "bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-600"
                                    }`}
                                    title="Increment stock (starts from 1)"
                                  >
                                    <Plus size={14} />
                                  </button>
                                </div>
                              </div>

                              {/* Bottom Action Row: + Inc • - Dec • = Set • Unit Select • Check Save Button */}
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => updateRowDraft(product.id, { mode: "increase" })}
                                  className={`flex-1 h-8 px-2 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                    draft.mode === "increase"
                                      ? "bg-emerald-600 text-white border-emerald-600 shadow-2xs"
                                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                                  }`}
                                >
                                  <Plus size={11} />
                                  <span>Inc</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => updateRowDraft(product.id, { mode: "decrease" })}
                                  className={`flex-1 h-8 px-2 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                    draft.mode === "decrease"
                                      ? "bg-rose-600 text-white border-rose-600 shadow-2xs"
                                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                                  }`}
                                >
                                  <Minus size={11} />
                                  <span>Dec</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => updateRowDraft(product.id, { mode: "set" })}
                                  className={`flex-1 h-8 px-2 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                    draft.mode === "set"
                                      ? "bg-[#348bdd] text-white border-[#348bdd] shadow-2xs"
                                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                                  }`}
                                >
                                  <Equal size={11} />
                                  <span>Set</span>
                                </button>

                                <select
                                  value={draft.unit}
                                  onChange={(e) =>
                                    updateRowDraft(product.id, { unit: e.target.value as InputUnit })
                                  }
                                  className="h-8 px-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-[11px] font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer min-w-[66px]"
                                >
                                  <option value="Tray">Tray</option>
                                  <option value="KG">KG</option>
                                  <option value="piece">piece</option>
                                  <option value="litre">litre</option>
                                </select>

                                <button
                                  type="button"
                                  disabled={savingProductId === product.id || !hasValidChange}
                                  onClick={() =>
                                    handleSaveInlineRow(product, cellBaseQty, dayInfo.dateStr)
                                  }
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-all border ${
                                    hasValidChange
                                      ? "bg-[#348bdd] hover:bg-[#2475c8] border-[#348bdd] text-white shadow-2xs cursor-pointer"
                                      : "bg-[#eff6ff] border-[#dbeafe] text-[#348bdd]/40 cursor-not-allowed"
                                  }`}
                                  title={
                                    hasValidChange
                                      ? `Save stock for ${formatDateDDMMYYYY(dayInfo.dateStr)}`
                                      : "Change quantity to enable save"
                                  }
                                >
                                  {savingProductId === product.id ? (
                                    <Loader2 size={13} className="animate-spin" />
                                  ) : (
                                    <Check size={14} />
                                  )}
                                </button>
                              </div>

                              {/* Optional Live Change Preview or Last Entry Info */}
                              {hasValidChange && resultPreview ? (
                                <div className="flex items-center justify-between text-[10px] font-mono text-[#1d5f9f] bg-[#ebf4fc] px-2 py-0.5 rounded-md border border-[#b8daf7]">
                                  <span>Entry: {draftKgPreview.toFixed(3)} KG</span>
                                  <span>
                                    New: {resultTrays} {resultTrays === 1 ? "Tray" : "Trays"} (
                                    {resultPreview.nextKg.toFixed(3)} KG)
                                  </span>
                                </div>
                              ) : (isPieceOrLitre || (dayLog && dayLog.lastInputQty !== undefined)) && (
                                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 px-0.5">
                                  <span>
                                    {isPieceOrLitre ? `${cellBaseQty} ${product.unit}` : ""}
                                  </span>
                                  {dayLog && dayLog.lastInputQty !== undefined && (
                                    <span
                                      className={`px-1.5 py-0.2 rounded border text-[9px] ${
                                        dayLog.lastMode === "decrease"
                                          ? "bg-rose-50 text-rose-600 border-rose-200"
                                          : dayLog.lastMode === "set"
                                          ? "bg-[#eff6ff] text-[#1d5f9f] border-[#dbeafe]"
                                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      }`}
                                    >
                                      Last:{" "}
                                      {dayLog.lastMode === "decrease"
                                        ? "-"
                                        : dayLog.lastMode === "set"
                                        ? "="
                                        : "+"}
                                      {dayLog.lastInputQty} {dayLog.lastInputUnit}
                                    </span>
                                  )}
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
    </div>
  );
}
