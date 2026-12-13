"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ToastProvider";
import SearchableSelect, { SelectOption } from "@/components/SearchableSelect";
import CustomDatePicker from "@/components/CustomDatePicker";
import ConfirmationModal from "@/components/ConfirmationModal";
import { EmployeeAdvance, AdvanceInstallment } from "@/types/advance";
import { formatDateDDMMYYYY, getTodayDateISO } from "@/lib/dateUtils";
import * as XLSX from "xlsx";
import {
  Coins,
  Plus,
  Search,
  Wallet,
  CheckCircle2,
  TrendingDown,
  History,
  Loader2,
  X,
  Calendar,
  User,
  Download,
  Trash2,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Banknote,
} from "lucide-react";

interface EmployeeOption {
  id: string;
  employeeId?: string;
  name: string;
  phone?: string;
  salaryAmount?: number;
  status?: string;
}

const PAGE_SIZE = 24;

export default function EmployeeAdvancesPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const isSuperAdmin = currentUser?.role === "admin";

  // Live Firestore Data
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [advances, setAdvances] = useState<EmployeeAdvance[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Filters & Pagination
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"all" | "Open" | "Paid">("all");
  const [employeeFilter, setEmployeeFilter] = useState<string>("all");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "this_month" | "custom">("all");
  const [customFrom, setCustomFrom] = useState<string>(getTodayDateISO());
  const [customTo, setCustomTo] = useState<string>(getTodayDateISO());
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Add Advance Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("");
  const [advanceDate, setAdvanceDate] = useState<string>(getTodayDateISO());
  const [advanceAmount, setAdvanceAmount] = useState<string>("");
  const [advanceReason, setAdvanceReason] = useState<string>("");
  const [advanceNotes, setAdvanceNotes] = useState<string>("");
  const [isSavingAdvance, setIsSavingAdvance] = useState<boolean>(false);

  // Repayment Installment Modal State
  const [repayingAdvance, setRepayingAdvance] = useState<EmployeeAdvance | null>(null);
  const [instAmount, setInstAmount] = useState<string>("");
  const [instDate, setInstDate] = useState<string>(getTodayDateISO());
  const [instMethod, setInstMethod] = useState<
    "Salary Deduction" | "Cash" | "UPI" | "Bank Transfer"
  >("Salary Deduction");
  const [instNote, setInstNote] = useState<string>("");
  const [isSavingInstallment, setIsSavingInstallment] = useState<boolean>(false);

  // Delete Confirmation Modal State (Super Admin)
  const [deletingAdvance, setDeletingAdvance] = useState<EmployeeAdvance | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // 1. Subscribe to Employees & Employee Advances
  useEffect(() => {
    setIsLoading(true);

    const unsubEmps = onSnapshot(
      query(collection(db, "employees"), orderBy("name", "asc")),
      (snap) => {
        const list: EmployeeOption[] = snap.docs.map((d) => ({
          id: d.id,
          employeeId: d.data().employeeId || "",
          name: d.data().name || "Employee",
          phone: d.data().phone || "",
          salaryAmount: Number(d.data().salaryAmount) || 0,
          status: d.data().status || "Active",
        }));
        setEmployees(list);
      },
      (err) => console.warn("Failed loading employees:", err)
    );

    const unsubAdvances = onSnapshot(
      query(collection(db, "employee_advances"), orderBy("createdAt", "desc")),
      (snap) => {
        const list: EmployeeAdvance[] = snap.docs.map((d) => {
          const data = d.data();
          const amount = Number(data.amount) || 0;
          const installments: AdvanceInstallment[] = Array.isArray(data.installments)
            ? data.installments
            : [];
          const repaidAmount = installments.reduce(
            (sum, inst) => sum + (Number(inst.amount) || 0),
            0
          );
          const balanceAmount = Math.max(0, Number((amount - repaidAmount).toFixed(2)));
          const status: "Open" | "Paid" =
            repaidAmount >= amount && amount > 0 ? "Paid" : data.status === "Paid" ? "Paid" : "Open";

          return {
            id: d.id,
            employeeId: data.employeeId || "",
            employeeCode: data.employeeCode || "",
            employeeName: data.employeeName || "Employee",
            date: data.date || "",
            amount,
            reason: data.reason || "",
            notes: data.notes || "",
            status,
            repaidAmount,
            balanceAmount,
            installments,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
        });

        // Sort: Open advances first, then newest date
        list.sort((a, b) => {
          if (a.status === "Open" && b.status !== "Open") return -1;
          if (a.status !== "Open" && b.status === "Open") return 1;
          return (b.date || "").localeCompare(a.date || "");
        });

        setAdvances(list);
        setIsLoading(false);
      },
      (err) => {
        console.error("Failed loading employee advances:", err);
        showToast("Failed to load employee advances", "error");
        setIsLoading(false);
      }
    );

    return () => {
      unsubEmps();
      unsubAdvances();
    };
  }, [showToast]);

  // Searchable employee options
  const employeeOptions: SelectOption[] = useMemo(() => {
    return employees.map((e) => ({
      value: e.id,
      label: e.name,
      sublabel: [e.employeeId ? `#${e.employeeId}` : "", e.phone || ""].filter(Boolean).join(" • "),
    }));
  }, [employees]);

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, employeeFilter, dateFilter, customFrom, customTo]);

  // Filtered Advances
  const filteredAdvances = useMemo(() => {
    const todayStr = getTodayDateISO();
    const monthPrefix = todayStr.slice(0, 7);

    return advances.filter((adv) => {
      if (statusFilter !== "all" && adv.status !== statusFilter) return false;
      if (employeeFilter !== "all" && adv.employeeId !== employeeFilter) return false;

      if (dateFilter === "today" && adv.date !== todayStr) return false;
      if (dateFilter === "this_month" && !(adv.date || "").startsWith(monthPrefix)) return false;
      if (dateFilter === "custom") {
        if (customFrom && adv.date < customFrom) return false;
        if (customTo && adv.date > customTo) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const mName = (adv.employeeName || "").toLowerCase().includes(q);
        const mCode = (adv.employeeCode || "").toLowerCase().includes(q);
        const mReason = (adv.reason || "").toLowerCase().includes(q);
        if (!mName && !mCode && !mReason) return false;
      }

      return true;
    });
  }, [advances, statusFilter, employeeFilter, dateFilter, customFrom, customTo, searchQuery]);

  // Analytics
  const analytics = useMemo(() => {
    let totalGiven = 0;
    let totalRepaid = 0;
    let totalBalance = 0;
    let openCount = 0;
    let paidCount = 0;

    filteredAdvances.forEach((adv) => {
      totalGiven += adv.amount;
      totalRepaid += adv.repaidAmount;
      totalBalance += adv.balanceAmount;
      if (adv.status === "Open") openCount++;
      else paidCount++;
    });

    return {
      totalGiven,
      totalRepaid,
      totalBalance,
      openCount,
      paidCount,
      totalCount: filteredAdvances.length,
    };
  }, [filteredAdvances]);

  const totalPages = Math.max(1, Math.ceil(filteredAdvances.length / PAGE_SIZE));
  const paginatedAdvances = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredAdvances.slice(start, start + PAGE_SIZE);
  }, [filteredAdvances, currentPage]);

  // Open Add Advance Modal with defaults (Date = Today)
  const handleOpenAddModal = () => {
    setSelectedEmployeeId("");
    setAdvanceDate(getTodayDateISO());
    setAdvanceAmount("");
    setAdvanceReason("");
    setAdvanceNotes("");
    setIsAddModalOpen(true);
  };

  // Save New Advance to employee_advances
  const handleSaveAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployeeId) {
      showToast("Please select an employee.", "error");
      return;
    }
    const emp = employees.find((x) => x.id === selectedEmployeeId);
    if (!emp) {
      showToast("Selected employee not found.", "error");
      return;
    }
    const amountNum = Number(advanceAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      showToast("Please enter a valid advance amount.", "error");
      return;
    }
    if (!advanceReason.trim()) {
      showToast("Please enter a reason for the advance.", "error");
      return;
    }

    setIsSavingAdvance(true);
    try {
      await addDoc(collection(db, "employee_advances"), {
        employeeId: emp.id,
        employeeCode: emp.employeeId || "",
        employeeName: emp.name,
        date: advanceDate || getTodayDateISO(),
        amount: Number(amountNum.toFixed(2)),
        reason: advanceReason.trim(),
        notes: advanceNotes.trim(),
        status: "Open",
        repaidAmount: 0,
        balanceAmount: Number(amountNum.toFixed(2)),
        installments: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      showToast(
        `Advance of ₹${amountNum.toLocaleString("en-IN")} saved for ${emp.name}!`,
        "success"
      );
      setIsAddModalOpen(false);
    } catch (err: any) {
      console.error("Failed to save advance:", err);
      showToast("Failed to save advance: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsSavingAdvance(false);
    }
  };

  // Record Repayment Installment
  const handleOpenRepayModal = (adv: EmployeeAdvance) => {
    setRepayingAdvance(adv);
    setInstAmount(String(adv.balanceAmount || ""));
    setInstDate(getTodayDateISO());
    setInstMethod("Salary Deduction");
    setInstNote("");
  };

  const handleSaveInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayingAdvance) return;

    const amt = Number(instAmount);
    if (isNaN(amt) || amt <= 0) {
      showToast("Please enter a valid repayment amount.", "error");
      return;
    }

    setIsSavingInstallment(true);
    try {
      const newInst: AdvanceInstallment = {
        id: `inst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: instDate || getTodayDateISO(),
        amount: Number(amt.toFixed(2)),
        paymentMethod: instMethod,
        note: instNote.trim(),
        createdAt: new Date().toISOString(),
      };

      const updatedInstallments = [...(repayingAdvance.installments || []), newInst];
      const newRepaid = updatedInstallments.reduce((s, i) => s + (Number(i.amount) || 0), 0);
      const newBalance = Math.max(0, Number((repayingAdvance.amount - newRepaid).toFixed(2)));
      const newStatus: "Open" | "Paid" = newBalance <= 0 ? "Paid" : "Open";

      await updateDoc(doc(db, "employee_advances", repayingAdvance.id), {
        installments: updatedInstallments,
        repaidAmount: newRepaid,
        balanceAmount: newBalance,
        status: newStatus,
        updatedAt: serverTimestamp(),
      });

      showToast(
        newStatus === "Paid"
          ? `Advance for ${repayingAdvance.employeeName} marked as Paid!`
          : `Recorded ₹${amt.toLocaleString("en-IN")} repayment.`,
        "success"
      );
      setRepayingAdvance(null);
    } catch (err: any) {
      console.error("Repayment save error:", err);
      showToast("Failed to save repayment: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsSavingInstallment(false);
    }
  };

  // Delete Advance (Super Admin only)
  const handleConfirmDeleteAdvance = async () => {
    if (!isSuperAdmin || !deletingAdvance) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, "employee_advances", deletingAdvance.id));
      showToast(`Deleted advance for ${deletingAdvance.employeeName}.`, "success");
      setDeletingAdvance(null);
    } catch (err: any) {
      console.error("Delete advance error:", err);
      showToast("Failed to delete advance: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsDeleting(false);
    }
  };

  // Export to Excel
  const handleExportExcel = () => {
    if (filteredAdvances.length === 0) {
      showToast("No advances to export.", "error");
      return;
    }
    try {
      const rows = filteredAdvances.map((adv, idx) => ({
        "S.No": idx + 1,
        "Employee ID": adv.employeeCode || "",
        "Employee Name": adv.employeeName,
        "Date": formatDateDDMMYYYY(adv.date),
        "Reason": adv.reason,
        "Notes": adv.notes || "",
        "Advance Amount (₹)": adv.amount,
        "Repaid Amount (₹)": adv.repaidAmount,
        "Balance Due (₹)": adv.balanceAmount,
        "Status": adv.status,
      }));
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = [
        { wch: 6 },
        { wch: 14 },
        { wch: 24 },
        { wch: 13 },
        { wch: 28 },
        { wch: 24 },
        { wch: 18 },
        { wch: 18 },
        { wch: 18 },
        { wch: 10 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, "Employee Advances");
      XLSX.writeFile(wb, `Ravi_Sweets_Employee_Advances_${formatDateDDMMYYYY(getTodayDateISO())}.xlsx`);
      showToast(`Exported ${filteredAdvances.length} advance records!`, "success");
    } catch (err: any) {
      showToast("Failed to export: " + (err?.message || "Unknown error"), "error");
    }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 w-full space-y-6">
      {/* Header */}
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b"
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
              <Coins size={18} />
            </div>
            <h1
              className="text-xl sm:text-2xl text-[var(--color-text-primary)] tracking-tight"
              style={{ fontWeight: 500 }}
            >
              Employee Advances
            </h1>
            <span className="px-2 py-0.5 text-xs rounded font-mono bg-slate-100 text-slate-600 border border-slate-200">
              {analytics.totalCount} records
            </span>
          </div>
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            Issue staff salary advances and track balances across individual employee profiles
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer shadow-2xs"
          >
            <Download size={13} className="text-[#348bdd]" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            onClick={handleOpenAddModal}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white font-medium cursor-pointer shadow-xs"
          >
            <Plus size={15} />
            <span>Add Advance</span>
          </button>
        </div>
      </div>

      {/* Top Analytics Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>Total Advances Given</span>
            <Wallet size={15} className="text-[#348bdd]" />
          </div>
          <div className="text-lg font-mono font-semibold text-slate-900">
            ₹{analytics.totalGiven.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">{analytics.totalCount} total entries</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>Total Repaid</span>
            <CheckCircle2 size={15} className="text-emerald-600" />
          </div>
          <div className="text-lg font-mono font-semibold text-emerald-700">
            ₹{analytics.totalRepaid.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-emerald-600 mt-0.5">{analytics.paidCount} fully paid</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>Outstanding Balance</span>
            <TrendingDown size={15} className="text-rose-500" />
          </div>
          <div className="text-lg font-mono font-semibold text-rose-600">
            ₹{analytics.totalBalance.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Pending recovery</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>Open Advances</span>
            <History size={15} className="text-amber-500" />
          </div>
          <div className="text-lg font-mono font-semibold text-amber-700">
            {analytics.openCount} Open
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Active staff balances</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          {/* Search */}
          <div className="relative w-56 sm:w-64">
            <Search size={13} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search employee or reason..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:outline-none focus:border-[#348bdd]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Employee Filter */}
          <select
            value={employeeFilter}
            onChange={(e) => setEmployeeFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer focus:outline-none focus:border-[#348bdd]"
          >
            <option value="all">All Employees</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} {e.employeeId ? `(#${e.employeeId})` : ""}
              </option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | "Open" | "Paid")}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer focus:outline-none focus:border-[#348bdd]"
          >
            <option value="all">All Status</option>
            <option value="Open">Open Only</option>
            <option value="Paid">Paid Only</option>
          </select>

          {/* Date Filter */}
          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer focus:outline-none focus:border-[#348bdd]"
          >
            <option value="all">All Dates</option>
            <option value="today">Today</option>
            <option value="this_month">This Month</option>
            <option value="custom">Custom Range</option>
          </select>

          {dateFilter === "custom" && (
            <div className="flex items-center gap-1.5">
              <CustomDatePicker
                value={customFrom}
                onChange={(v) => setCustomFrom(v || getTodayDateISO())}
                compact
                clearable={false}
              />
              <span className="text-slate-400">to</span>
              <CustomDatePicker
                value={customTo}
                onChange={(v) => setCustomTo(v || getTodayDateISO())}
                compact
                clearable={false}
              />
            </div>
          )}
        </div>
      </div>

      {/* Advances Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <Loader2 size={24} className="animate-spin text-[#348bdd]" />
            <span>Loading employee advances...</span>
          </div>
        ) : paginatedAdvances.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <Wallet size={28} className="text-slate-300" />
            <span className="font-medium text-slate-700">No advance records found</span>
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="mt-2 px-3.5 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white text-xs font-medium cursor-pointer flex items-center gap-1.5"
            >
              <Plus size={13} />
              <span>Add Advance</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-mono uppercase text-slate-500">
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Repaid</th>
                  <th className="py-3 px-4 text-right">Balance Due</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedAdvances.map((adv, idx) => (
                  <tr key={adv.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-slate-400">
                      {(currentPage - 1) * PAGE_SIZE + idx + 1}
                    </td>

                    <td className="py-3 px-4">
                      <Link
                        href={`/employees/${adv.employeeId}`}
                        className="group inline-flex flex-col hover:underline"
                      >
                        <span className="font-medium text-slate-900 group-hover:text-[#348bdd] flex items-center gap-1">
                          {adv.employeeName}
                          <ExternalLink size={10} className="text-slate-400 group-hover:text-[#348bdd]" />
                        </span>
                        {adv.employeeCode && (
                          <span className="text-[10px] font-mono text-slate-400">
                            #{adv.employeeCode}
                          </span>
                        )}
                      </Link>
                    </td>

                    <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                      {formatDateDDMMYYYY(adv.date)}
                    </td>

                    <td className="py-3 px-4 max-w-xs">
                      <div className="font-medium text-slate-800 truncate">{adv.reason}</div>
                      {adv.notes && (
                        <div className="text-[10px] text-slate-400 truncate">{adv.notes}</div>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right font-mono font-medium text-slate-900">
                      ₹{adv.amount.toLocaleString("en-IN")}
                    </td>

                    <td className="py-3 px-4 text-right font-mono text-emerald-700">
                      ₹{adv.repaidAmount.toLocaleString("en-IN")}
                    </td>

                    <td className="py-3 px-4 text-right font-mono font-medium text-rose-600">
                      ₹{adv.balanceAmount.toLocaleString("en-IN")}
                    </td>

                    <td className="py-3 px-4 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium uppercase ${
                          adv.status === "Open"
                            ? "bg-amber-50 text-amber-700 border border-amber-200"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        }`}
                      >
                        {adv.status}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {adv.status === "Open" && (
                          <button
                            type="button"
                            onClick={() => handleOpenRepayModal(adv)}
                            className="px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-medium cursor-pointer flex items-center gap-1"
                            title="Record Repayment Installment"
                          >
                            <Banknote size={12} />
                            <span>Repay</span>
                          </button>
                        )}

                        <Link
                          href={`/employees/${adv.employeeId}`}
                          className="p-1.5 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-600"
                          title="Open Employee Details Page"
                        >
                          <User size={12} />
                        </Link>

                        {isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => setDeletingAdvance(adv)}
                            className="p-1.5 rounded-md border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-rose-600 cursor-pointer"
                            title="Delete Advance (Super Admin)"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!isLoading && filteredAdvances.length > PAGE_SIZE && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/50 flex items-center justify-between text-xs">
            <div className="text-slate-500 font-mono text-[11px]">
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filteredAdvances.length)} of{" "}
              {filteredAdvances.length}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                <ChevronLeft size={13} />
                <span>Prev</span>
              </button>
              <span className="px-2.5 py-1 font-mono text-[11px] bg-white border border-slate-200 rounded">
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add Advance Modal */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => !isSavingAdvance && setIsAddModalOpen(false)}
        >
          <form
            onSubmit={handleSaveAdvance}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#ebf4fc] text-[#348bdd] flex items-center justify-center">
                  <Coins size={16} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Add Employee Advance</h3>
                  <p className="text-[11px] text-slate-500">
                    Recorded immediately in Employee Details as well
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSavingAdvance && setIsAddModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* 1. Select Employee */}
              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Select Employee *
                </label>
                <SearchableSelect
                  options={employeeOptions}
                  value={selectedEmployeeId}
                  onChange={setSelectedEmployeeId}
                  placeholder="Search and select employee..."
                />
              </div>

              {/* 2. Date (Defaults to Today) & Amount */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                    Date ({formatDateDDMMYYYY(advanceDate)}) *
                  </label>
                  <CustomDatePicker
                    value={advanceDate}
                    onChange={(v) => setAdvanceDate(v || getTodayDateISO())}
                    clearable={false}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                    Advance Amount (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    value={advanceAmount}
                    onChange={(e) => setAdvanceAmount(e.target.value)}
                    placeholder="e.g. 2000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 focus:outline-none focus:border-[#348bdd]"
                  />
                </div>
              </div>

              {/* Quick Amount Presets */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {[500, 1000, 2000, 5000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAdvanceAmount(String(amt))}
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-mono cursor-pointer transition-colors ${
                      Number(advanceAmount) === amt
                        ? "bg-[#348bdd] text-white border-[#348bdd]"
                        : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    ₹{amt}
                  </button>
                ))}
              </div>

              {/* 3. Reason */}
              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Reason *
                </label>
                <input
                  type="text"
                  required
                  value={advanceReason}
                  onChange={(e) => setAdvanceReason(e.target.value)}
                  placeholder="e.g. Family function / Medical / Salary advance"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 focus:outline-none focus:border-[#348bdd]"
                />
              </div>

              {/* 4. Optional Notes */}
              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Additional Notes (Optional)
                </label>
                <input
                  type="text"
                  value={advanceNotes}
                  onChange={(e) => setAdvanceNotes(e.target.value)}
                  placeholder="Optional remark or deduction plan"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 focus:outline-none focus:border-[#348bdd]"
                />
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSavingAdvance}
                onClick={() => setIsAddModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingAdvance}
                className="px-4 py-2 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSavingAdvance ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={13} />
                    <span>Save Advance</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Repayment Modal */}
      {repayingAdvance && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => !isSavingInstallment && setRepayingAdvance(null)}
        >
          <form
            onSubmit={handleSaveInstallment}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Record Repayment</h3>
                <p className="text-[11px] text-slate-500">
                  {repayingAdvance.employeeName} • Balance Due: ₹
                  {repayingAdvance.balanceAmount.toLocaleString("en-IN")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSavingInstallment && setRepayingAdvance(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                    Repayment Date
                  </label>
                  <CustomDatePicker
                    value={instDate}
                    onChange={(v) => setInstDate(v || getTodayDateISO())}
                    clearable={false}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    value={instAmount}
                    onChange={(e) => setInstAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono focus:outline-none focus:border-[#348bdd]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Method
                </label>
                <select
                  value={instMethod}
                  onChange={(e) => setInstMethod(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-[#348bdd]"
                >
                  <option value="Salary Deduction">Salary Deduction</option>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={instNote}
                  onChange={(e) => setInstNote(e.target.value)}
                  placeholder="Optional repayment remark"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-[#348bdd]"
                />
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSavingInstallment}
                onClick={() => setRepayingAdvance(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingInstallment}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSavingInstallment ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={13} />
                    <span>Save Repayment</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Delete Advance Confirmation */}
      <ConfirmationModal
        isOpen={isSuperAdmin && !!deletingAdvance}
        title="Delete Advance Record?"
        message={
          deletingAdvance
            ? `Are you sure you want to delete the ₹${deletingAdvance.amount.toLocaleString(
                "en-IN"
              )} advance for ${deletingAdvance.employeeName} (${deletingAdvance.reason})?`
            : ""
        }
        confirmText="Delete Advance"
        cancelText="Cancel"
        isDeleting={isDeleting}
        onConfirm={handleConfirmDeleteAdvance}
        onCancel={() => !isDeleting && setDeletingAdvance(null)}
      />
    </div>
  );
}
