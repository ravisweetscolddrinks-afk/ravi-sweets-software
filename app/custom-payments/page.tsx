"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDocs,
  getCountFromServer,
  getAggregateFromServer,
  sum,
  query,
  orderBy,
  where,
  limit,
  startAfter,
  serverTimestamp,
  QueryDocumentSnapshot,
  DocumentData,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ToastProvider";
import CustomDatePicker from "@/components/CustomDatePicker";
import ConfirmationModal from "@/components/ConfirmationModal";
import { formatDateDDMMYYYY, getTodayDateISO } from "@/lib/dateUtils";
import * as XLSX from "xlsx";
import {
  Smartphone,
  Banknote,
  Plus,
  Loader2,
  RotateCw,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  TrendingUp,
  Hash,
  Calculator,
  Calendar,
  Wallet,
  Download,
  CheckCircle2,
  Clock,
} from "lucide-react";

type PaymentTab = "upi" | "cash";

interface CustomPaymentRecord {
  id: string;
  type: PaymentTab;
  amount: number;
  note?: string;
  date: string; // YYYY-MM-DD
  timeStr?: string;
  storeId?: string;
  storeName?: string;
  createdByName?: string;
  createdAt?: any;
}

interface StoreOption {
  id: string;
  name: string;
}

interface TabAnalytics {
  totalCount: number;
  totalAmount: number;
  todayCount: number;
  todayAmount: number;
}

const PAGE_SIZE = 24;

const COLLECTION_BY_TAB: Record<PaymentTab, string> = {
  upi: "custom_upi_payments",
  cash: "custom_cash_payments",
};

export default function CustomPaymentsPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const isSuperAdmin = currentUser?.role === "admin";

  // Active Tab: First tab UPI, next tab Cash
  const [activeTab, setActiveTab] = useState<PaymentTab>("upi");

  // Entry form state
  const [amountInput, setAmountInput] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>("");
  const [entryDate, setEntryDate] = useState<string>(getTodayDateISO());
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Stores reference
  const [stores, setStores] = useState<StoreOption[]>([]);

  // Paginated list state (limit 24 per fetch)
  const [payments, setPayments] = useState<CustomPaymentRecord[]>([]);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [currentPage, setCurrentPage] = useState<number>(1);
  // cursorStack[i] holds the startAfter cursor for page (i + 1); cursorStack[0] is always null
  const [cursorStack, setCursorStack] = useState<(QueryDocumentSnapshot<DocumentData> | null)[]>([
    null,
  ]);
  const [hasMorePages, setHasMorePages] = useState<boolean>(false);

  // Server-computed analytics & counts (using getCountFromServer & getAggregateFromServer)
  const [tabAnalytics, setTabAnalytics] = useState<Record<PaymentTab, TabAnalytics>>({
    upi: { totalCount: 0, totalAmount: 0, todayCount: 0, todayAmount: 0 },
    cash: { totalCount: 0, totalAmount: 0, todayCount: 0, todayAmount: 0 },
  });
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState<boolean>(true);

  // Delete confirmation modal state
  const [deletingPayment, setDeletingPayment] = useState<CustomPaymentRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Load stores once (limited)
  useEffect(() => {
    const loadStores = async () => {
      try {
        const snap = await getDocs(query(collection(db, "stores"), limit(50)));
        const storeList: StoreOption[] = snap.docs.map((d) => ({
          id: d.id,
          name: (d.data() as any).name || "Store",
        }));
        setStores(storeList);
        if (storeList.length > 0) {
          setSelectedStoreId((prev) => prev || storeList[0].id);
        }
      } catch (err) {
        console.warn("Failed loading stores for custom payments:", err);
      }
    };
    loadStores();
  }, []);

  // Fetch counts & computed total amounts for a tab (and refresh badge counts for both tabs)
  const fetchTabAnalytics = useCallback(async (tab: PaymentTab) => {
    const colRef = collection(db, COLLECTION_BY_TAB[tab]);
    const todayISO = getTodayDateISO();
    const todayQuery = query(colRef, where("date", "==", todayISO));

    const [totalCountSnap, totalSumSnap, todayCountSnap, todaySumSnap] = await Promise.all([
      getCountFromServer(colRef),
      getAggregateFromServer(colRef, { totalAmount: sum("amount") }),
      getCountFromServer(todayQuery),
      getAggregateFromServer(todayQuery, { totalAmount: sum("amount") }),
    ]);

    return {
      totalCount: totalCountSnap.data().count || 0,
      totalAmount: Number(totalSumSnap.data().totalAmount) || 0,
      todayCount: todayCountSnap.data().count || 0,
      todayAmount: Number(todaySumSnap.data().totalAmount) || 0,
    };
  }, []);

  const refreshAllAnalytics = useCallback(async () => {
    setIsLoadingAnalytics(true);
    try {
      const [upiStats, cashStats] = await Promise.all([
        fetchTabAnalytics("upi"),
        fetchTabAnalytics("cash"),
      ]);
      setTabAnalytics({ upi: upiStats, cash: cashStats });
    } catch (err) {
      console.error("Failed loading custom payment analytics:", err);
    } finally {
      setIsLoadingAnalytics(false);
    }
  }, [fetchTabAnalytics]);

  // Fetch a specific page of up to 24 payments using Firestore limit(24) and startAfter cursor
  const fetchPaymentsPage = useCallback(
    async (
      tab: PaymentTab,
      pageNumber: number,
      stackSnapshot: (QueryDocumentSnapshot<DocumentData> | null)[]
    ) => {
      setIsLoadingList(true);
      try {
        const colRef = collection(db, COLLECTION_BY_TAB[tab]);
        const startCursor = stackSnapshot[pageNumber - 1] || null;

        const q = startCursor
          ? query(
              colRef,
              orderBy("createdAt", "desc"),
              startAfter(startCursor),
              limit(PAGE_SIZE)
            )
          : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

        const snap = await getDocs(q);
        const rows: CustomPaymentRecord[] = snap.docs.map((d) => {
          const data = d.data() as any;
          return {
            id: d.id,
            type: tab,
            amount: Number(data.amount) || 0,
            note: data.note || "",
            date: data.date || getTodayDateISO(),
            timeStr: data.timeStr || "",
            storeId: data.storeId || "",
            storeName: data.storeName || "",
            createdByName: data.createdByName || "",
            createdAt: data.createdAt,
          };
        });

        setPayments(rows);
        setCurrentPage(pageNumber);

        // Save cursor for next page if we received a full 24-item batch
        const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        if (lastDoc && snap.docs.length === PAGE_SIZE) {
          setCursorStack((prev) => {
            const next = [...prev.slice(0, pageNumber)];
            next[pageNumber] = lastDoc;
            return next;
          });
          setHasMorePages(true);
        } else {
          setHasMorePages(false);
        }
      } catch (err: any) {
        console.error(`Failed loading ${tab} payments:`, err);
        showToast("Failed to fetch payments: " + (err?.message || "Unknown error"), "error");
      } finally {
        setIsLoadingList(false);
      }
    },
    [showToast]
  );

  // Initial load & when switching between UPI and Cash tabs
  useEffect(() => {
    const initialStack: (QueryDocumentSnapshot<DocumentData> | null)[] = [null];
    setCursorStack(initialStack);
    setCurrentPage(1);
    fetchPaymentsPage(activeTab, 1, initialStack);
    refreshAllAnalytics();
  }, [activeTab, fetchPaymentsPage, refreshAllAnalytics]);

  // Derived active tab metrics
  const currentStats = tabAnalytics[activeTab];
  const totalPages = Math.max(1, Math.ceil(currentStats.totalCount / PAGE_SIZE));
  const combinedCustomTotal = tabAnalytics.upi.totalAmount + tabAnalytics.cash.totalAmount;
  const combinedCustomCount = tabAnalytics.upi.totalCount + tabAnalytics.cash.totalCount;

  const averageAmount =
    currentStats.totalCount > 0 ? currentStats.totalAmount / currentStats.totalCount : 0;

  const currentPageStats = useMemo(() => {
    const pageSum = payments.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
    const maxEntry = payments.reduce((max, p) => (p.amount > max ? p.amount : max), 0);
    return { pageSum, maxEntry };
  }, [payments]);

  // Save a new UPI or Cash payment
  const handleSavePayment = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const numAmount = Number(amountInput);
    if (isNaN(numAmount) || numAmount <= 0) {
      showToast("Please enter a valid payment amount greater than 0.", "error");
      return;
    }

    setIsSaving(true);
    try {
      const now = new Date();
      const timeStr = now.toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const selectedStore = stores.find((s) => s.id === selectedStoreId);
      const createdByName =
        currentUser?.role === "admin"
          ? currentUser.displayName || "Super Admin"
          : currentUser?.role === "staff"
          ? currentUser.name || "Staff"
          : "Counter";

      await addDoc(collection(db, COLLECTION_BY_TAB[activeTab]), {
        type: activeTab,
        amount: Number(numAmount.toFixed(2)),
        note: noteInput.trim(),
        date: entryDate || getTodayDateISO(),
        timeStr,
        storeId: selectedStore?.id || "",
        storeName: selectedStore?.name || "General",
        createdByName,
        createdAt: serverTimestamp(),
      });

      showToast(
        `Saved ${activeTab === "upi" ? "UPI" : "Cash"} payment of ₹${numAmount.toFixed(2)}.`,
        "success"
      );
      setAmountInput("");
      setNoteInput("");

      const resetStack: (QueryDocumentSnapshot<DocumentData> | null)[] = [null];
      setCursorStack(resetStack);
      await Promise.all([
        fetchPaymentsPage(activeTab, 1, resetStack),
        refreshAllAnalytics(),
      ]);
    } catch (err: any) {
      console.error("Failed saving custom payment:", err);
      showToast("Failed to save payment: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsSaving(false);
    }
  };

  // Pagination handlers
  const handleNextPage = () => {
    if (isLoadingList) return;
    if (currentPage >= totalPages && !hasMorePages) return;
    if (!cursorStack[currentPage]) return;
    fetchPaymentsPage(activeTab, currentPage + 1, cursorStack);
  };

  const handlePrevPage = () => {
    if (isLoadingList || currentPage <= 1) return;
    fetchPaymentsPage(activeTab, currentPage - 1, cursorStack);
  };

  const handleFirstPage = () => {
    if (isLoadingList || currentPage === 1) return;
    fetchPaymentsPage(activeTab, 1, cursorStack);
  };

  const handleRefresh = () => {
    const resetStack: (QueryDocumentSnapshot<DocumentData> | null)[] = [null];
    setCursorStack(resetStack);
    fetchPaymentsPage(activeTab, 1, resetStack);
    refreshAllAnalytics();
  };

  // Delete entry (Super Admin only)
  const handleConfirmDelete = async () => {
    if (!isSuperAdmin || !deletingPayment) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, COLLECTION_BY_TAB[deletingPayment.type], deletingPayment.id));
      showToast(`Deleted payment of ₹${deletingPayment.amount.toFixed(2)}.`, "success");
      setDeletingPayment(null);

      const resetStack: (QueryDocumentSnapshot<DocumentData> | null)[] = [null];
      setCursorStack(resetStack);
      await Promise.all([
        fetchPaymentsPage(activeTab, 1, resetStack),
        refreshAllAnalytics(),
      ]);
    } catch (err: any) {
      console.error("Failed deleting payment:", err);
      showToast("Failed to delete payment: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsDeleting(false);
    }
  };

  // Export currently fetched page (up to 24 rows) to Excel
  const handleExportCurrentPage = () => {
    if (payments.length === 0) {
      showToast("No payments on this page to export.", "error");
      return;
    }
    try {
      const rows = payments.map((p, idx) => ({
        "S.No": (currentPage - 1) * PAGE_SIZE + idx + 1,
        "Mode": p.type === "upi" ? "UPI" : "Cash",
        "Date": formatDateDDMMYYYY(p.date),
        "Time": p.timeStr || "",
        "Store": p.storeName || "General",
        "Note / Reference": p.note || "—",
        "Recorded By": p.createdByName || "—",
        "Amount (₹)": Number(p.amount) || 0,
      }));
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = [
        { wch: 6 },
        { wch: 8 },
        { wch: 13 },
        { wch: 12 },
        { wch: 20 },
        { wch: 28 },
        { wch: 18 },
        { wch: 14 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, `${activeTab.toUpperCase()} Page ${currentPage}`);
      XLSX.writeFile(
        wb,
        `Ravi_Sweets_Custom_${activeTab.toUpperCase()}_Page_${currentPage}_${formatDateDDMMYYYY(
          getTodayDateISO()
        )}.xlsx`
      );
      showToast(`Exported ${payments.length} ${activeTab.toUpperCase()} entries!`, "success");
    } catch (err: any) {
      showToast("Export failed: " + (err?.message || "Unknown error"), "error");
    }
  };

  const rangeStart = currentStats.totalCount === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min((currentPage - 1) * PAGE_SIZE + payments.length, currentStats.totalCount);

  return (
    <div className="p-4 md:p-6 lg:p-8 w-full space-y-6">
      {/* Header */}
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b"
        style={{ borderColor: "var(--color-border-subtle)" }}
      >
        <div>
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
              style={{
                backgroundColor: "var(--color-brand-primary-light)",
                color: "var(--color-brand-primary)",
              }}
            >
              <Wallet size={18} />
            </div>
            <h1
              className="text-2xl text-[var(--color-text-primary)] tracking-tight"
              style={{ fontWeight: 500 }}
            >
              Custom Payments
            </h1>
            <span className="px-2 py-0.5 text-xs rounded font-normal font-mono bg-slate-100 text-slate-600 border border-slate-200">
              {combinedCustomCount} Total Entries
            </span>
          </div>
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            Record direct UPI and Cash amounts separately with computed totals and paginated history (24 per fetch)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs flex items-center gap-2 shadow-2xs">
            <span className="text-slate-500">Combined UPI + Cash:</span>
            <span className="font-mono font-semibold text-[#348bdd]">
              ₹{combinedCustomTotal.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isLoadingList || isLoadingAnalytics}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors shadow-2xs cursor-pointer disabled:opacity-60"
          >
            <RotateCw size={13} className={isLoadingList || isLoadingAnalytics ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Tab Selector: First Tab UPI, Next Tab Cash */}
      <div className="flex items-center gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab("upi")}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
            activeTab === "upi"
              ? "bg-[#348bdd] text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
          }`}
        >
          <Smartphone size={15} />
          <span>UPI Payments</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeTab === "upi"
                ? "bg-white/20 text-white"
                : "bg-white text-slate-700 border border-slate-200"
            }`}
          >
            {tabAnalytics.upi.totalCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("cash")}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
            activeTab === "cash"
              ? "bg-emerald-600 text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
          }`}
        >
          <Banknote size={15} />
          <span>Cash Payments</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeTab === "cash"
                ? "bg-white/20 text-white"
                : "bg-white text-slate-700 border border-slate-200"
            }`}
          >
            {tabAnalytics.cash.totalCount}
          </span>
        </button>
      </div>

      {/* Save Payment Entry Form for Active Tab */}
      <form
        onSubmit={handleSavePayment}
        className={`rounded-2xl border p-5 bg-white shadow-2xs space-y-4 ${
          activeTab === "upi" ? "border-sky-200/80" : "border-emerald-200/80"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center ${
                activeTab === "upi"
                  ? "bg-sky-50 text-[#348bdd] border border-sky-200"
                  : "bg-emerald-50 text-emerald-600 border border-emerald-200"
              }`}
            >
              {activeTab === "upi" ? <Smartphone size={15} /> : <Banknote size={15} />}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Add {activeTab === "upi" ? "UPI" : "Cash"} Amount
              </h2>
              <p className="text-[11px] text-slate-500">
                Enter received {activeTab === "upi" ? "UPI" : "Cash"} amount below to save and update analytics
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {[100, 500, 1000, 2000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() =>
                  setAmountInput((prev) => String((Number(prev) || 0) + preset))
                }
                className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-mono text-slate-700 cursor-pointer transition-colors"
              >
                +₹{preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          {/* Amount Input */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
              {activeTab === "upi" ? "UPI" : "Cash"} Amount (₹) *
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-sm">
                ₹
              </span>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0.00"
                className="w-full pl-7 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-mono font-semibold focus:outline-none focus:border-[#348bdd] focus:ring-2 focus:ring-[#348bdd]/15"
              />
            </div>
          </div>

          {/* Date Picker */}
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
              Date ({formatDateDDMMYYYY(entryDate)})
            </label>
            <CustomDatePicker
              value={entryDate}
              onChange={(val) => setEntryDate(val || getTodayDateISO())}
              clearable={false}
            />
          </div>

          {/* Store Selector */}
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
              Store / Outlet
            </label>
            <select
              value={selectedStoreId}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs focus:outline-none focus:border-[#348bdd]"
            >
              {stores.length === 0 && <option value="">Main Store</option>}
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Note / Reference */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
              Note / Reference (Optional)
            </label>
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder={
                activeTab === "upi"
                  ? "Customer name / UTR ref..."
                  : "Counter cash / remark..."
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs focus:outline-none focus:border-[#348bdd]"
            />
          </div>

          {/* Save Button */}
          <div className="lg:col-span-2">
            <button
              type="submit"
              disabled={isSaving || !amountInput || Number(amountInput) <= 0}
              className={`w-full py-2 px-4 rounded-lg text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs disabled:opacity-50 ${
                activeTab === "upi"
                  ? "bg-[#348bdd] hover:bg-[#2b7bc4]"
                  : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {isSaving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Plus size={14} />
                  <span>Save {activeTab === "upi" ? "UPI" : "Cash"}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Computed Analytics Cards for Active Tab */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* 1. Total Computed Amount */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase text-slate-500">
              Total {activeTab === "upi" ? "UPI" : "Cash"} Amount
            </span>
            <TrendingUp
              size={15}
              className={activeTab === "upi" ? "text-[#348bdd]" : "text-emerald-600"}
            />
          </div>
          <div
            className={`text-xl font-mono font-semibold ${
              activeTab === "upi" ? "text-[#348bdd]" : "text-emerald-700"
            }`}
          >
            ₹{currentStats.totalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-400">
            Computed across all {currentStats.totalCount} saved {activeTab.toUpperCase()} payments
          </div>
        </div>

        {/* 2. Today's Computed Total */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase text-slate-500">
              Today&apos;s {activeTab === "upi" ? "UPI" : "Cash"} ({formatDateDDMMYYYY(getTodayDateISO())})
            </span>
            <Calendar size={15} className="text-amber-500" />
          </div>
          <div className="text-xl font-mono font-semibold text-slate-900">
            ₹{currentStats.todayAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-400">
            {currentStats.todayCount} {currentStats.todayCount === 1 ? "payment" : "payments"} recorded today
          </div>
        </div>

        {/* 3. Total Payment Count (via getCountFromServer) */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase text-slate-500">
              Total {activeTab === "upi" ? "UPI" : "Cash"} Count
            </span>
            <Hash size={15} className="text-indigo-500" />
          </div>
          <div className="text-xl font-mono font-semibold text-slate-900">
            {currentStats.totalCount.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-slate-400">
            Server count • Fetching max {PAGE_SIZE} per page
          </div>
        </div>

        {/* 4. Average & Page Total */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase text-slate-500">
              Average / Page Total
            </span>
            <Calculator size={15} className="text-slate-500" />
          </div>
          <div className="text-xl font-mono font-semibold text-slate-900">
            ₹{averageAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-400">
            This page ({payments.length} items): ₹
            {currentPageStats.pageSum.toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
        </div>
      </div>

      {/* Paginated Payments List (limit 24 + Count + Pagination) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-slate-900">
              {activeTab === "upi" ? "UPI" : "Cash"} Payments List
            </h3>
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-mono text-slate-600">
              {currentStats.totalCount} payments
            </span>
            <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-[11px] font-mono text-[#348bdd]">
              Limit: {PAGE_SIZE}/page
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCurrentPage}
              disabled={payments.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download size={13} className="text-[#348bdd]" />
              <span>Export Page (Excel)</span>
            </button>
          </div>
        </div>

        {isLoadingList ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <Loader2 size={22} className="animate-spin text-[#348bdd]" />
            <span>Loading {activeTab === "upi" ? "UPI" : "Cash"} payments (limit {PAGE_SIZE})...</span>
          </div>
        ) : payments.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <CheckCircle2 size={26} className="text-slate-300" />
            <span className="font-medium text-slate-600">
              No {activeTab === "upi" ? "UPI" : "Cash"} custom payments recorded yet
            </span>
            <span>Use the form above to record your first entry.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-mono uppercase text-slate-500">
                  <th className="py-2.5 px-4 w-14">#</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-4">Store</th>
                  <th className="py-2.5 px-4">Note / Reference</th>
                  <th className="py-2.5 px-4">Recorded By</th>
                  <th className="py-2.5 px-4 text-right">Amount (₹)</th>
                  {isSuperAdmin && <th className="py-2.5 px-4 text-right w-20">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {payments.map((p, idx) => (
                  <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-slate-400">
                      {(currentPage - 1) * PAGE_SIZE + idx + 1}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">
                      {formatDateDDMMYYYY(p.date)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 text-[11px] whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={11} className="text-slate-400" />
                        {p.timeStr || "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] text-slate-700">
                        {p.storeName || "General"}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 max-w-xs truncate">
                      {p.note || <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 text-[11px]">
                      {p.createdByName || "—"}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded ${
                          p.type === "upi"
                            ? "bg-sky-50 text-[#348bdd]"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        ₹{Number(p.amount || 0).toLocaleString("en-IN", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </td>
                    {isSuperAdmin && (
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setDeletingPayment(p)}
                          className="p-1.5 rounded border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-rose-600 transition-colors cursor-pointer"
                          title="Delete Entry (Super Admin)"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="text-slate-500 font-mono text-[11px]">
            Showing <span className="font-semibold text-slate-800">{rangeStart}</span>–
            <span className="font-semibold text-slate-800">{rangeEnd}</span> of{" "}
            <span className="font-semibold text-slate-800">{currentStats.totalCount}</span>{" "}
            {activeTab === "upi" ? "UPI" : "Cash"} payments (max {PAGE_SIZE} fetched per page)
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleFirstPage}
              disabled={isLoadingList || currentPage <= 1}
              className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40 cursor-pointer flex items-center gap-1"
              title="First Page"
            >
              <ChevronsLeft size={13} />
              <span className="hidden sm:inline">First</span>
            </button>
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={isLoadingList || currentPage <= 1}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 cursor-pointer flex items-center gap-1"
            >
              <ChevronLeft size={13} />
              <span>Prev</span>
            </button>

            <span className="px-3 py-1 rounded bg-white border border-slate-200 font-mono text-[11px] text-slate-700">
              Page {currentPage} of {totalPages}
            </span>

            <button
              type="button"
              onClick={handleNextPage}
              disabled={isLoadingList || !hasMorePages || currentPage >= totalPages}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 cursor-pointer flex items-center gap-1"
            >
              <span>Next</span>
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      <ConfirmationModal
        isOpen={isSuperAdmin && !!deletingPayment}
        title="Delete Custom Payment?"
        message={
          deletingPayment
            ? `Are you sure you want to delete this ${
                deletingPayment.type === "upi" ? "UPI" : "Cash"
              } payment of ₹${deletingPayment.amount.toFixed(2)} dated ${formatDateDDMMYYYY(
                deletingPayment.date
              )}?`
            : ""
        }
        confirmText="Delete Payment"
        cancelText="Cancel"
        isDeleting={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => !isDeleting && setDeletingPayment(null)}
      />
    </div>
  );
}
