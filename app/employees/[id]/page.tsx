"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  limit,
  onSnapshot,
  addDoc,
  updateDoc,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/components/ToastProvider";
import { EmployeeItem } from "@/app/employees/page";
import { EmployeeAdvance, AdvanceInstallment } from "@/types/advance";
import { formatDateDDMMYYYY, getTodayDateISO } from "@/lib/dateUtils";
import QRCode from "qrcode";
import {
  User,
  Phone,
  Mail,
  MapPin,
  Calendar,
  DollarSign,
  Briefcase,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock,
  QrCode,
  ArrowLeft,
  Plus,
  History,
  TrendingDown,
  TrendingUp,
  CreditCard,
  Building,
  Check,
  X,
  Loader2,
  CalendarCheck,
  Percent,
  Wallet,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Printer,
  ShieldCheck,
  ExternalLink,
} from "lucide-react";

export default function EmployeeDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = React.use(params);
  const { showToast } = useToast();

  // Active Tab
  const [activeTab, setActiveTab] = useState<"profile" | "advances" | "attendance">("profile");

  // Employee Data
  const [employee, setEmployee] = useState<EmployeeItem | null>(null);
  const [isLoadingEmployee, setIsLoadingEmployee] = useState<boolean>(true);
  const [generatedQrUrl, setGeneratedQrUrl] = useState<string>("");

  // Advances State
  const [advances, setAdvances] = useState<EmployeeAdvance[]>([]);
  const [isLoadingAdvances, setIsLoadingAdvances] = useState<boolean>(true);
  const [isAddAdvanceModalOpen, setIsAddAdvanceModalOpen] = useState<boolean>(false);
  const [advanceAmount, setAdvanceAmount] = useState<string>("");
  const [advanceDate, setAdvanceDate] = useState<string>(
    getTodayDateISO()
  );
  const [advanceReason, setAdvanceReason] = useState<string>("");
  const [advanceNotes, setAdvanceNotes] = useState<string>("");
  const [isSavingAdvance, setIsSavingAdvance] = useState<boolean>(false);

  // Installment Modal State
  const [selectedAdvanceForInstallment, setSelectedAdvanceForInstallment] =
    useState<EmployeeAdvance | null>(null);
  const [installmentAmount, setInstallmentAmount] = useState<string>("");
  const [installmentDate, setInstallmentDate] = useState<string>(
    new Date().toISOString().split("T")[0]
  );
  const [installmentMethod, setInstallmentMethod] = useState<
    "Cash" | "Salary Deduction" | "UPI" | "Bank Transfer"
  >("Salary Deduction");
  const [installmentNote, setInstallmentNote] = useState<string>("");
  const [isSavingInstallment, setIsSavingInstallment] = useState<boolean>(false);

  // Attendance in Month State
  const today = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(today.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(today.getMonth()); // 0-indexed
  const [attendanceRecords, setAttendanceRecords] = useState<
    { date: string; status: "Present" | "Absent" | "Half Day"; inTime?: string; notes?: string; verifiedVia?: string }[]
  >([]);
  const [isLoadingAttendance, setIsLoadingAttendance] = useState<boolean>(false);

  // 1. Fetch Employee Profile
  useEffect(() => {
    if (!id) return;
    setIsLoadingEmployee(true);

    const docRef = doc(db, "employees", id);
    const unsubscribe = onSnapshot(
      docRef,
      async (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const emp: EmployeeItem = {
            id: snap.id,
            employeeId: data.employeeId || "",
            name: data.name || "",
            phone: data.phone || "",
            email: data.email || "",
            city: data.city || "",
            address: data.address || "",
            profilePicUrl: data.profilePicUrl || "",
            salaryType: data.salaryType || "monthly",
            salaryAmount: Number(data.salaryAmount) || 0,
            acceptedLeaves: Number(data.acceptedLeaves) || 2,
            emergencyContact: data.emergencyContact || {
              name: "",
              relation: "",
              phone: "",
            },
            locationCoordinates: data.locationCoordinates,
            qrCodeUrl: data.qrCodeUrl,
            status: data.status || "Active",
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
          setEmployee(emp);

          // Generate high quality QR code data URL if not present
          try {
            const qrPayload = JSON.stringify({
              type: "employee_id",
              id: emp.id,
              employeeCode: emp.employeeId,
              name: emp.name,
              phone: emp.phone,
            });
            const qrDataUrl = await QRCode.toDataURL(qrPayload, {
              width: 300,
              margin: 2,
              color: { dark: "#0f172a", light: "#ffffff" },
            });
            setGeneratedQrUrl(qrDataUrl);
          } catch (qrErr) {
            console.error("QR generation error:", qrErr);
          }
        } else {
          showToast("Employee not found", "error");
        }
        setIsLoadingEmployee(false);
      },
      (err) => {
        console.error("Employee fetch error:", err);
        showToast("Error loading employee profile", "error");
        setIsLoadingEmployee(false);
      }
    );

    return () => unsubscribe();
  }, [id, showToast]);

  // 2. Fetch Advances for this Employee (limit 45, open first)
  useEffect(() => {
    if (!id) return;
    setIsLoadingAdvances(true);

    // Limit 45 as requested by user
    const q = query(
      collection(db, "employee_advances"),
      where("employeeId", "==", id),
      limit(45)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const loaded: EmployeeAdvance[] = snapshot.docs.map((d) => {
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
          const status = (repaidAmount >= amount && amount > 0) ? "Paid" : (data.status || "Open");

          return {
            id: d.id,
            employeeId: data.employeeId,
            employeeCode: data.employeeCode || "",
            employeeName: data.employeeName || "",
            date: data.date || "",
            amount,
            reason: data.reason || "",
            notes: data.notes || "",
            status: status as "Open" | "Paid",
            repaidAmount,
            balanceAmount,
            installments,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
        });

        // User requirement: "only open advaces ata first remiang at below"
        loaded.sort((a, b) => {
          if (a.status === "Open" && b.status !== "Open") return -1;
          if (a.status !== "Open" && b.status === "Open") return 1;
          return (b.date || "").localeCompare(a.date || "");
        });

        setAdvances(loaded);
        setIsLoadingAdvances(false);
      },
      (err) => {
        console.error("Advances fetch error:", err);
        showToast("Failed to load employee advances", "error");
        setIsLoadingAdvances(false);
      }
    );

    return () => unsubscribe();
  }, [id, showToast]);

  // 3. Advances Analytics (displayed above all in the Advances tab)
  const advancesAnalytics = useMemo(() => {
    let totalGiven = 0;
    let totalRepaid = 0;
    let totalBalance = 0;
    let openCount = 0;
    let paidCount = 0;

    advances.forEach((adv) => {
      totalGiven += adv.amount;
      totalRepaid += adv.repaidAmount;
      totalBalance += adv.balanceAmount;
      if (adv.status === "Open") {
        openCount++;
      } else {
        paidCount++;
      }
    });

    const recoveryPercent = totalGiven > 0 ? Math.round((totalRepaid / totalGiven) * 100) : 100;

    return {
      totalGiven,
      totalRepaid,
      totalBalance,
      openCount,
      paidCount,
      totalCount: advances.length,
      recoveryPercent,
    };
  }, [advances]);

  // 4. Fetch Attendance for Selected Month
  const daysInSelectedMonth = useMemo(() => {
    return new Date(selectedYear, selectedMonth + 1, 0).getDate();
  }, [selectedYear, selectedMonth]);

  const monthPadded = useMemo(() => {
    return String(selectedMonth + 1).padStart(2, "0");
  }, [selectedMonth]);

  const monthStartDate = `${selectedYear}-${monthPadded}-01`;
  const monthEndDate = `${selectedYear}-${monthPadded}-${String(daysInSelectedMonth).padStart(2, "0")}`;

  useEffect(() => {
    if (!id) return;
    setIsLoadingAttendance(true);

    const q = query(
      collection(db, "employee_attendance"),
      where("employeeId", "==", id),
      where("date", ">=", monthStartDate),
      where("date", "<=", monthEndDate)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const records = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            date: data.date,
            status: data.status as "Present" | "Absent" | "Half Day",
            inTime: data.checkInTime || data.inTime || "",
            notes: data.notes || "",
            verifiedVia: data.verifiedVia || "",
          };
        });
        setAttendanceRecords(records);
        setIsLoadingAttendance(false);
      },
      (err) => {
        console.error("Attendance fetch error:", err);
        setIsLoadingAttendance(false);
      }
    );

    return () => unsubscribe();
  }, [id, monthStartDate, monthEndDate]);

  // Attendance Analytics for the Selected Month
  const attendanceAnalytics = useMemo(() => {
    let presentCount = 0;
    let absentCount = 0;
    let halfDayCount = 0;

    attendanceRecords.forEach((r) => {
      if (r.status === "Present") presentCount++;
      else if (r.status === "Absent") absentCount++;
      else if (r.status === "Half Day") halfDayCount++;
    });

    const totalMarkedDays = attendanceRecords.length;
    const effectivePresent = presentCount + halfDayCount * 0.5;
    const attendancePercentage =
      daysInSelectedMonth > 0
        ? Math.round((effectivePresent / daysInSelectedMonth) * 100)
        : 0;

    return {
      daysInSelectedMonth,
      totalMarkedDays,
      presentCount,
      absentCount,
      halfDayCount,
      attendancePercentage,
    };
  }, [attendanceRecords, daysInSelectedMonth]);

  // Handle Save New Advance
  const handleSaveAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!employee) return;

    const amountNum = Number(advanceAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      showToast("Please enter a valid advance amount", "error");
      return;
    }
    if (!advanceReason.trim()) {
      showToast("Please provide a reason for the advance", "error");
      return;
    }

    setIsSavingAdvance(true);
    try {
      await addDoc(collection(db, "employee_advances"), {
        employeeId: employee.id,
        employeeCode: employee.employeeId || "",
        employeeName: employee.name,
        date: advanceDate,
        amount: amountNum,
        reason: advanceReason.trim(),
        notes: advanceNotes.trim(),
        status: "Open",
        repaidAmount: 0,
        balanceAmount: amountNum,
        installments: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      showToast(`Advance of ₹${amountNum.toLocaleString("en-IN")} recorded successfully!`, "success");
      setIsAddAdvanceModalOpen(false);
      setAdvanceAmount("");
      setAdvanceReason("");
      setAdvanceNotes("");
    } catch (err: any) {
      console.error("Error creating advance:", err);
      showToast("Failed to record advance: " + err.message, "error");
    } finally {
      setIsSavingAdvance(false);
    }
  };

  // Handle Add Installment to a specific advance
  const handleSaveInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdvanceForInstallment) return;

    const instAmount = Number(installmentAmount);
    if (isNaN(instAmount) || instAmount <= 0) {
      showToast("Please enter a valid installment amount", "error");
      return;
    }

    setIsSavingInstallment(true);
    try {
      const newInst: AdvanceInstallment = {
        id: `inst_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        date: installmentDate,
        amount: instAmount,
        paymentMethod: installmentMethod,
        note: installmentNote.trim(),
        createdAt: new Date().toISOString(),
      };

      const updatedInstallments = [
        ...(selectedAdvanceForInstallment.installments || []),
        newInst,
      ];
      const newRepaidAmount = updatedInstallments.reduce(
        (sum, item) => sum + (Number(item.amount) || 0),
        0
      );
      const newBalance = Math.max(
        0,
        Number((selectedAdvanceForInstallment.amount - newRepaidAmount).toFixed(2))
      );
      // User requirement: "once advance is i should be like paid"
      const newStatus = newBalance <= 0 ? "Paid" : "Open";

      const advanceDocRef = doc(db, "employee_advances", selectedAdvanceForInstallment.id);
      await updateDoc(advanceDocRef, {
        installments: updatedInstallments,
        repaidAmount: newRepaidAmount,
        balanceAmount: newBalance,
        status: newStatus,
        updatedAt: serverTimestamp(),
      });

      showToast(
        newStatus === "Paid"
          ? `Installment added! Advance is now FULLY PAID ✓`
          : `Installment of ₹${instAmount.toLocaleString("en-IN")} recorded. Remaining: ₹${newBalance}`,
        "success"
      );
      setSelectedAdvanceForInstallment(null);
      setInstallmentAmount("");
      setInstallmentNote("");
    } catch (err: any) {
      console.error("Error adding installment:", err);
      showToast("Failed to record installment: " + err.message, "error");
    } finally {
      setIsSavingInstallment(false);
    }
  };

  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  if (isLoadingEmployee) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[70vh] gap-3 text-slate-500">
        <Loader2 size={30} className="animate-spin text-[#348bdd]" />
        <span className="text-xs font-medium">Loading employee details...</span>
      </div>
    );
  }

  if (!employee) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[70vh] gap-3 p-6 text-center">
        <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center">
          <AlertCircle size={24} />
        </div>
        <h2 className="text-sm font-bold text-slate-800">Employee Not Found</h2>
        <p className="text-xs text-slate-500 max-w-sm">
          The requested employee record does not exist or may have been deleted.
        </p>
        <Link
          href="/employees"
          className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#348bdd] text-white hover:bg-[#2b75bd] transition-colors"
        >
          <ArrowLeft size={13} />
          <span>Return to Employees</span>
        </Link>
      </div>
    );
  }

  return (
    <div
      className="p-4 md:p-6 lg:p-8 w-full space-y-6 min-h-screen"
      style={{ backgroundColor: "var(--color-bg-canvas)" }}
    >
      {/* Top Banner Navigation & Employee Header */}
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b"
        style={{ borderColor: "var(--color-border-subtle)" }}
      >
        <div>
          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-xs text-slate-400 mb-2">
            <Link
              href="/employees"
              className="hover:text-slate-700 flex items-center gap-1 transition-colors"
            >
              <ArrowLeft size={13} />
              <span>Employees</span>
            </Link>
            <span className="text-slate-300">/</span>
            <span className="text-slate-800 font-medium truncate">{employee.name}</span>
          </div>

          <div className="flex items-center gap-3.5">
            {/* Profile Avatar */}
            <div className="w-12 h-12 rounded-xl border border-slate-200 bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center relative shadow-2xs">
              {employee.profilePicUrl ? (
                <img
                  src={employee.profilePicUrl}
                  alt={employee.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User size={24} className="text-slate-400" />
              )}
              <span
                className={`absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                  employee.status === "Active" ? "bg-emerald-500" : "bg-slate-400"
                }`}
                title={employee.status}
              />
            </div>

            <div>
              <div className="flex items-center gap-2">
                <h1
                  className="text-2xl text-[var(--color-text-primary)] tracking-tight"
                  style={{ fontWeight: 500 }}
                >
                  {employee.name}
                </h1>
                <span
                  className="px-2 py-0.5 text-xs rounded font-normal font-mono"
                  style={{
                    backgroundColor: "var(--color-bg-subtle)",
                    border: "1px solid var(--color-border-base)",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  #{employee.employeeId || "N/A"}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-medium ${
                    employee.status === "Active"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-slate-100 text-slate-600 border border-slate-200"
                  }`}
                >
                  {employee.status}
                </span>
              </div>

              <p
                className="text-xs mt-1"
                style={{ color: "var(--color-text-muted)" }}
              >
                {employee.phone} • {employee.city || "Chirala"} • ₹{employee.salaryAmount.toLocaleString("en-IN")} / {employee.salaryType} • {employee.acceptedLeaves} leaves/mo
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <Link
            href="/scan-attendance"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium bg-sky-50 text-[#348bdd] border-[#348bdd]/30 hover:bg-sky-100 transition-colors shadow-2xs"
          >
            <QrCode size={13} />
            <span>Scan Attendance</span>
          </Link>
          <Link
            href="/employees"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-white hover:bg-slate-50 text-slate-700 border-slate-200 text-xs font-medium shadow-2xs transition-colors"
          >
            <ArrowLeft size={13} />
            <span>All Staff</span>
          </Link>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`pb-3 text-xs font-medium border-b-2 transition-all cursor-pointer flex items-center gap-2 ${
              activeTab === "profile"
                ? "border-[#348bdd] text-[#348bdd]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <User size={15} />
            <span>Employee Profile</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("advances")}
            className={`pb-3 text-xs font-medium border-b-2 transition-all cursor-pointer flex items-center gap-2 ${
              activeTab === "advances"
                ? "border-[#348bdd] text-[#348bdd]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <Wallet size={15} />
            <span>Advances & Loans</span>
            {advancesAnalytics.openCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-50 text-rose-700 border border-rose-200 font-mono">
                {advancesAnalytics.openCount} Open
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("attendance")}
            className={`pb-3 text-xs font-medium border-b-2 transition-all cursor-pointer flex items-center gap-2 ${
              activeTab === "attendance"
                ? "border-[#348bdd] text-[#348bdd]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <CalendarCheck size={15} />
            <span>Monthly Attendance</span>
          </button>
        </div>
      </div>

      {/* Main Tab Content */}
      <div className="w-full space-y-6">
        {/* ==================== TAB 1: PROFILE ==================== */}
        {activeTab === "profile" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Column: Personal & Contact Details */}
            <div className="lg:col-span-2 space-y-6">
              {/* General Information Card */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-4 flex items-center gap-2">
                  <User size={14} className="text-[#348bdd]" />
                  <span>Personal & Contact Information</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Full Name</span>
                    <span className="font-semibold text-slate-800 text-sm">{employee.name}</span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">8-Digit Employee ID</span>
                    <span className="font-mono font-bold text-slate-800">
                      #{employee.employeeId || "N/A"}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Mobile Phone</span>
                    <span className="font-medium text-slate-800 flex items-center gap-1.5">
                      <Phone size={12} className="text-slate-400" />
                      <span>{employee.phone}</span>
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Email Address</span>
                    <span className="font-medium text-slate-800 flex items-center gap-1.5">
                      <Mail size={12} className="text-slate-400" />
                      <span>{employee.email || "Not provided"}</span>
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">City / Town</span>
                    <span className="font-medium text-slate-800 flex items-center gap-1.5">
                      <Building size={12} className="text-slate-400" />
                      <span>{employee.city || "Chirala"}</span>
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Employment Status</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                        employee.status === "Active"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      <CheckCircle2 size={11} />
                      <span>{employee.status}</span>
                    </span>
                  </div>

                  <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                    <span className="text-slate-400 block text-[11px] mb-0.5">Full Residential Address</span>
                    <span className="text-slate-700 leading-relaxed">
                      {employee.address || "No address entered"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Compensation & Working Hours */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-4 flex items-center gap-2">
                  <DollarSign size={14} className="text-emerald-600" />
                  <span>Salary & Leave Allowances</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <span className="text-slate-400 block text-[11px] mb-1">Salary Frequency</span>
                    <span className="font-semibold text-slate-800 capitalize text-sm">
                      {employee.salaryType} Wage
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/60">
                    <span className="text-emerald-700 block text-[11px] mb-1">Salary Amount</span>
                    <span className="font-mono font-bold text-emerald-800 text-base">
                      ₹{employee.salaryAmount.toLocaleString("en-IN")}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-sky-50/60 border border-sky-200/60">
                    <span className="text-[#348bdd] block text-[11px] mb-1">Paid Leaves / Month</span>
                    <span className="font-semibold text-slate-800 text-base">
                      {employee.acceptedLeaves} Days
                    </span>
                  </div>
                </div>
              </div>

              {/* Employee Advances Overview Card (Displayed Directly on Employee Details Page) */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <Wallet size={14} className="text-[#348bdd]" />
                    <span>Employee Advances ({advances.length})</span>
                  </h3>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAdvanceAmount("");
                        setAdvanceReason("");
                        setAdvanceNotes("");
                        setAdvanceDate(getTodayDateISO());
                        setIsAddAdvanceModalOpen(true);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#348bdd] hover:bg-[#2475c8] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>Add Advance</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("advances")}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-medium cursor-pointer"
                    >
                      Manage All →
                    </button>
                  </div>
                </div>

                {/* Quick Advances Totals Strip */}
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
                    <span className="text-[10px] text-slate-400 block">Total Given</span>
                    <span className="font-mono font-bold text-slate-800 text-sm">
                      ₹{advancesAnalytics.totalGiven.toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200/60">
                    <span className="text-[10px] text-emerald-700 block">Repaid</span>
                    <span className="font-mono font-bold text-emerald-700 text-sm">
                      ₹{advancesAnalytics.totalRepaid.toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50/60 border border-rose-200/60">
                    <span className="text-[10px] text-rose-600 block">Balance Due</span>
                    <span className="font-mono font-bold text-rose-600 text-sm">
                      ₹{advancesAnalytics.totalBalance.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                {/* Recent Advances Rows */}
                {isLoadingAdvances ? (
                  <div className="py-4 text-center text-xs text-slate-400">Loading advances...</div>
                ) : advances.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-400 bg-slate-50/60 rounded-xl border border-dashed border-slate-200">
                    No advances recorded for this employee yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {advances.slice(0, 5).map((adv) => (
                      <div
                        key={adv.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50/70"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-800 truncate">{adv.reason}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[9px] font-semibold uppercase ${
                                adv.status === "Open"
                                  ? "bg-amber-50 text-amber-700 border border-amber-200"
                                  : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              }`}
                            >
                              {adv.status}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            Date: {formatDateDDMMYYYY(adv.date)}
                            {adv.notes ? ` • ${adv.notes}` : ""}
                          </div>
                        </div>

                        <div className="text-right font-mono shrink-0">
                          <div className="font-semibold text-slate-800">
                            ₹{adv.amount.toLocaleString("en-IN")}
                          </div>
                          {adv.balanceAmount > 0 && (
                            <div className="text-[10px] text-rose-600">
                              Due: ₹{adv.balanceAmount.toLocaleString("en-IN")}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Emergency Contact */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-4 flex items-center gap-2">
                  <ShieldCheck size={14} className="text-amber-500" />
                  <span>Emergency Contact Details</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Contact Person</span>
                    <span className="font-semibold text-slate-800">
                      {employee.emergencyContact?.name || "Not specified"}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Relationship</span>
                    <span className="font-medium text-slate-800">
                      {employee.emergencyContact?.relation || "Not specified"}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-[11px] mb-0.5">Emergency Phone</span>
                    <span className="font-mono font-medium text-slate-800">
                      {employee.emergencyContact?.phone || "Not specified"}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: QR Code & Geolocation */}
            <div className="space-y-6">
              {/* Employee QR Code Card */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs text-center flex flex-col items-center">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2 self-start flex items-center gap-1.5">
                  <QrCode size={14} className="text-[#348bdd]" />
                  <span>Attendance QR Code</span>
                </h3>
                <p className="text-[11px] text-slate-400 mb-4 self-start">
                  Used by staff to scan and automatically record daily attendance.
                </p>

                {generatedQrUrl ? (
                  <div className="p-3 rounded-2xl border border-slate-200 bg-white shadow-2xs inline-block">
                    <img
                      src={generatedQrUrl}
                      alt={`QR Code for ${employee.name}`}
                      className="w-44 h-44 object-contain"
                    />
                  </div>
                ) : (
                  <div className="w-44 h-44 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400">
                    <Loader2 size={24} className="animate-spin" />
                  </div>
                )}

                <div className="font-mono font-bold text-xs text-slate-800 mt-3">
                  #{employee.employeeId}
                </div>
                <div className="text-[11px] text-slate-500 font-medium">{employee.name}</div>

                {generatedQrUrl && (
                  <a
                    href={generatedQrUrl}
                    download={`QR_${employee.name}_${employee.employeeId}.png`}
                    className="mt-4 w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Printer size={13} />
                    <span>Download / Print QR Card</span>
                  </a>
                )}
              </div>

              {/* Location Coordinates Card */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <MapPin size={14} className="text-rose-500" />
                  <span>Workplace Coordinates</span>
                </h3>
                <p className="text-[11px] text-slate-400 mb-3">
                  GPS coordinates validated during mobile QR attendance scanning.
                </p>

                {employee.locationCoordinates?.latitude && employee.locationCoordinates?.longitude ? (
                  <div className="space-y-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 font-mono text-xs space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-400">Latitude:</span>
                        <span className="font-bold text-slate-800">
                          {employee.locationCoordinates.latitude.toFixed(6)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Longitude:</span>
                        <span className="font-bold text-slate-800">
                          {employee.locationCoordinates.longitude.toFixed(6)}
                        </span>
                      </div>
                    </div>

                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${employee.locationCoordinates.latitude},${employee.locationCoordinates.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-[#348bdd] hover:underline font-medium"
                    >
                      <ExternalLink size={12} />
                      <span>View Location on Google Maps</span>
                    </a>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-center text-xs text-slate-400">
                    No custom GPS coordinates configured. Default Chirala store coordinates apply.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 2: ADVANCES & INSTALLMENTS ==================== */}
        {activeTab === "advances" && (
          <div className="space-y-6">
            {/* Top Advances Analytics Bar (Requested by user: "above all in this tab dsplay anlytics") */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Total Advances</span>
                  <Wallet size={15} className="text-[#348bdd]" />
                </div>
                <div className="text-lg font-bold font-mono text-slate-800">
                  ₹{advancesAnalytics.totalGiven.toLocaleString("en-IN")}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {advancesAnalytics.totalCount} advance records
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Total Repaid</span>
                  <CheckCircle2 size={15} className="text-emerald-600" />
                </div>
                <div className="text-lg font-bold font-mono text-emerald-700">
                  ₹{advancesAnalytics.totalRepaid.toLocaleString("en-IN")}
                </div>
                <div className="text-[11px] text-emerald-600 font-medium mt-0.5">
                  {advancesAnalytics.recoveryPercent}% recovered
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Outstanding Balance</span>
                  <TrendingDown size={15} className="text-rose-500" />
                </div>
                <div className="text-lg font-bold font-mono text-rose-600">
                  ₹{advancesAnalytics.totalBalance.toLocaleString("en-IN")}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Due across active advances
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Open Advances</span>
                  <History size={15} className="text-amber-500" />
                </div>
                <div className="text-lg font-bold font-mono text-amber-700">
                  {advancesAnalytics.openCount} Open
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {advancesAnalytics.paidCount} marked as paid
                </div>
              </div>
            </div>

            {/* Advances Action Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <div>
                <h3 className="text-sm font-bold text-slate-800">
                  Staff Advances & Repayment Installments
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Open advances are displayed first. Installments directly reduce the balance until fully paid.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setAdvanceAmount("");
                  setAdvanceReason("");
                  setAdvanceNotes("");
                  setAdvanceDate(new Date().toISOString().split("T")[0]);
                  setIsAddAdvanceModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-[#348bdd] hover:bg-[#2b75bd] shadow-2xs transition-colors cursor-pointer shrink-0"
              >
                <Plus size={14} />
                <span>Record New Advance</span>
              </button>
            </div>

            {/* Advances List */}
            {isLoadingAdvances ? (
              <div className="py-16 text-center text-slate-400 flex flex-col items-center justify-center gap-2">
                <Loader2 size={24} className="animate-spin text-[#348bdd]" />
                <span className="text-xs">Loading advances...</span>
              </div>
            ) : advances.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center flex flex-col items-center justify-center">
                <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-3">
                  <Wallet size={22} />
                </div>
                <h4 className="text-xs font-semibold text-slate-800">No Advances on Record</h4>
                <p className="text-[11px] text-slate-400 max-w-sm mt-1 mb-4">
                  This employee has no registered advances or loans yet.
                </p>
                <button
                  type="button"
                  onClick={() => setIsAddAdvanceModalOpen(true)}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#348bdd] hover:bg-[#2b75bd] transition-colors cursor-pointer"
                >
                  <Plus size={13} />
                  <span>Give Advance</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {advances.map((adv) => {
                  const percentPaid =
                    adv.amount > 0 ? Math.min(100, Math.round((adv.repaidAmount / adv.amount) * 100)) : 100;
                  const isOpen = adv.status === "Open";

                  return (
                    <div
                      key={adv.id}
                      className={`bg-white border rounded-2xl p-4 sm:p-5 transition-all shadow-2xs ${
                        isOpen
                          ? "border-amber-300 ring-1 ring-amber-200/50"
                          : "border-slate-200 opacity-90"
                      }`}
                    >
                      {/* Advance Row Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                        <div className="flex items-start gap-3">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isOpen
                                ? "bg-amber-50 text-amber-600"
                                : "bg-emerald-50 text-emerald-600"
                            }`}
                          >
                            <Wallet size={18} />
                          </div>

                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="text-xs font-bold text-slate-800">{adv.reason}</h4>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                                  isOpen
                                    ? "bg-amber-50 text-amber-700 border border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                }`}
                              >
                                {adv.status}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                              <span>Date: {formatDateDDMMYYYY(adv.date)}</span>
                              {adv.notes && (
                                <>
                                  <span>•</span>
                                  <span className="italic">{adv.notes}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Financial Figures */}
                        <div className="flex items-center gap-4 sm:text-right">
                          <div>
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">
                              Advance Amount
                            </span>
                            <span className="font-mono font-bold text-slate-800 text-sm">
                              ₹{adv.amount.toLocaleString("en-IN")}
                            </span>
                          </div>

                          <div>
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">
                              Balance Due
                            </span>
                            <span
                              className={`font-mono font-bold text-sm ${
                                isOpen ? "text-rose-600" : "text-emerald-600"
                              }`}
                            >
                              ₹{adv.balanceAmount.toLocaleString("en-IN")}
                            </span>
                          </div>

                          {isOpen && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAdvanceForInstallment(adv);
                                setInstallmentAmount(String(adv.balanceAmount));
                                setInstallmentDate(new Date().toISOString().split("T")[0]);
                                setInstallmentMethod("Salary Deduction");
                                setInstallmentNote("");
                              }}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition-colors cursor-pointer shrink-0"
                            >
                              + Add Installment
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Repayment Progress Bar */}
                      <div className="pt-3 pb-2">
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 mb-1">
                          <span>
                            Repaid: ₹{adv.repaidAmount.toLocaleString("en-IN")} of ₹
                            {adv.amount.toLocaleString("en-IN")}
                          </span>
                          <span className="font-semibold">{percentPaid}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              isOpen ? "bg-[#348bdd]" : "bg-emerald-500"
                            }`}
                            style={{ width: `${percentPaid}%` }}
                          />
                        </div>
                      </div>

                      {/* Installments History for this advance */}
                      {adv.installments && adv.installments.length > 0 && (
                        <div className="mt-3 pt-3 border-t border-slate-100">
                          <div className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                            <History size={12} className="text-[#348bdd]" />
                            <span>Recorded Installments ({adv.installments.length})</span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                            {adv.installments.map((inst, iIdx) => (
                              <div
                                key={inst.id || iIdx}
                                className="p-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60 text-xs flex items-center justify-between"
                              >
                                <div>
                                  <div className="font-mono font-bold text-slate-800">
                                    ₹{Number(inst.amount).toLocaleString("en-IN")}
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    {inst.date} • {inst.paymentMethod}
                                  </div>
                                  {inst.note && (
                                    <div className="text-[10px] text-slate-500 italic truncate max-w-[150px]">
                                      {inst.note}
                                    </div>
                                  )}
                                </div>
                                <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: ATTENDANCE IN MONTH ==================== */}
        {activeTab === "attendance" && (
          <div className="space-y-6">
            {/* Month & Year Navigation Selector */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedMonth === 0) {
                      setSelectedMonth(11);
                      setSelectedYear((y) => y - 1);
                    } else {
                      setSelectedMonth((m) => m - 1);
                    }
                  }}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                  title="Previous month"
                >
                  <ChevronLeft size={16} />
                </button>

                <div className="text-sm font-bold text-slate-800 px-2 min-w-[150px] text-center">
                  {MONTH_NAMES[selectedMonth]} {selectedYear}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (selectedMonth === 11) {
                      setSelectedMonth(0);
                      setSelectedYear((y) => y + 1);
                    } else {
                      setSelectedMonth((m) => m + 1);
                    }
                  }}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                  title="Next month"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-400">
                  {daysInSelectedMonth} Total Calendar Days
                </span>
                <Link
                  href="/scan-attendance"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#348bdd] text-white hover:bg-[#2b75bd] transition-colors"
                >
                  <QrCode size={13} />
                  <span>Launch QR Scanner</span>
                </Link>
              </div>
            </div>

            {/* Attendance Analytics for the Selected Month */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Days Present</span>
                  <CheckCircle2 size={15} className="text-emerald-500" />
                </div>
                <div className="text-lg font-bold font-mono text-emerald-700">
                  {attendanceAnalytics.presentCount} Days
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Full day attendance marked
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Days Absent</span>
                  <XCircle size={15} className="text-rose-500" />
                </div>
                <div className="text-lg font-bold font-mono text-rose-600">
                  {attendanceAnalytics.absentCount} Days
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Allowed paid leaves: {employee.acceptedLeaves}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Half Days</span>
                  <Clock size={15} className="text-amber-500" />
                </div>
                <div className="text-lg font-bold font-mono text-amber-700">
                  {attendanceAnalytics.halfDayCount} Days
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Counted as 0.5 working day
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span>Attendance Rate</span>
                  <Percent size={15} className="text-[#348bdd]" />
                </div>
                <div className="text-lg font-bold font-mono text-[#348bdd]">
                  {attendanceAnalytics.attendancePercentage}%
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {attendanceAnalytics.totalMarkedDays} days recorded
                </div>
              </div>
            </div>

            {/* Monthly Attendance Calendar / Day Grid View */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
              <div className="flex items-center justify-between mb-4">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar size={14} className="text-[#348bdd]" />
                  <span>
                    Daily Attendance Breakdown • {MONTH_NAMES[selectedMonth]} {selectedYear}
                  </span>
                </h4>

                {/* Legend */}
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="flex items-center gap-1 text-emerald-700">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" /> Present
                  </span>
                  <span className="flex items-center gap-1 text-rose-700">
                    <span className="w-2 h-2 rounded-full bg-rose-500" /> Absent
                  </span>
                  <span className="flex items-center gap-1 text-amber-700">
                    <span className="w-2 h-2 rounded-full bg-amber-500" /> Half Day
                  </span>
                  <span className="flex items-center gap-1 text-slate-400">
                    <span className="w-2 h-2 rounded-full bg-slate-300" /> Unmarked
                  </span>
                </div>
              </div>

              {isLoadingAttendance ? (
                <div className="py-16 text-center text-slate-400 flex flex-col items-center justify-center gap-2">
                  <Loader2 size={24} className="animate-spin text-[#348bdd]" />
                  <span className="text-xs">Loading monthly attendance grid...</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
                  {Array.from({ length: daysInSelectedMonth }, (_, index) => {
                    const dayNum = index + 1;
                    const dateStr = `${selectedYear}-${monthPadded}-${String(dayNum).padStart(2, "0")}`;
                    const record = attendanceRecords.find((r) => r.date === dateStr);
                    const dayOfWeek = new Date(selectedYear, selectedMonth, dayNum).toLocaleDateString(
                      "en-US",
                      { weekday: "short" }
                    );

                    let statusClass = "bg-slate-50 border-slate-200/80 text-slate-400";
                    let badge = "Unmarked";
                    let badgeClass = "bg-slate-100 text-slate-500";

                    if (record) {
                      if (record.status === "Present") {
                        statusClass = "bg-emerald-50/60 border-emerald-300 text-emerald-900";
                        badge = "Present";
                        badgeClass = "bg-emerald-100 text-emerald-800 font-bold";
                      } else if (record.status === "Absent") {
                        statusClass = "bg-rose-50/60 border-rose-300 text-rose-900";
                        badge = "Absent";
                        badgeClass = "bg-rose-100 text-rose-800 font-bold";
                      } else if (record.status === "Half Day") {
                        statusClass = "bg-amber-50/60 border-amber-300 text-amber-900";
                        badge = "Half Day";
                        badgeClass = "bg-amber-100 text-amber-800 font-bold";
                      }
                    }

                    return (
                      <div
                        key={dayNum}
                        className={`p-3 rounded-xl border flex flex-col justify-between min-h-[90px] transition-all hover:shadow-2xs ${statusClass}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-sm">{dayNum}</span>
                          <span className="text-[10px] uppercase font-semibold opacity-70">
                            {dayOfWeek}
                          </span>
                        </div>

                        <div className="mt-2">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] ${badgeClass}`}
                          >
                            {badge}
                          </span>

                          {record?.inTime && (
                            <div className="text-[10px] font-mono mt-1 opacity-80 flex items-center gap-1">
                              <Clock size={10} />
                              <span>{record.inTime}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ==================== MODAL: RECORD NEW ADVANCE ==================== */}
      {isAddAdvanceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-2xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-sky-50 text-[#348bdd] flex items-center justify-center">
                  <Wallet size={15} />
                </div>
                <h3 className="text-sm font-bold text-slate-800">
                  Record Advance for {employee.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddAdvanceModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveAdvance} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Advance Amount (₹) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  placeholder="e.g. 5000"
                  value={advanceAmount}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-mono font-bold focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date of Advance <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={advanceDate}
                  onChange={(e) => setAdvanceDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-mono focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason / Purpose <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Festival advance, Medical emergency, Family event"
                  value={advanceReason}
                  onChange={(e) => setAdvanceReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes / Repayment Terms <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. To be deducted in 2 monthly installments of ₹2500"
                  value={advanceNotes}
                  onChange={(e) => setAdvanceNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddAdvanceModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs text-slate-600 hover:text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingAdvance}
                  className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#348bdd] hover:bg-[#2b75bd] rounded-lg shadow-2xs cursor-pointer"
                >
                  {isSavingAdvance && <Loader2 size={13} className="animate-spin" />}
                  <span>Save Advance</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ADD INSTALLMENT ==================== */}
      {selectedAdvanceForInstallment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-2xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CreditCard size={15} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-800">Record Repayment Installment</h3>
                  <div className="text-[11px] text-slate-400">
                    For advance: {selectedAdvanceForInstallment.reason} (Due: ₹
                    {selectedAdvanceForInstallment.balanceAmount})
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAdvanceForInstallment(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveInstallment} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Installment Amount (₹) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  max={selectedAdvanceForInstallment.balanceAmount}
                  placeholder={`Max ₹${selectedAdvanceForInstallment.balanceAmount}`}
                  value={installmentAmount}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) => setInstallmentAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-mono font-bold focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Installment Date <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={installmentDate}
                  onChange={(e) => setInstallmentDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-mono focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Repayment Method <span className="text-rose-500">*</span>
                </label>
                <select
                  value={installmentMethod}
                  onChange={(e) => setInstallmentMethod(e.target.value as any)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                >
                  <option value="Salary Deduction">Salary Deduction</option>
                  <option value="Cash">Cash Return</option>
                  <option value="UPI">UPI Payment</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Note <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Deducted from October 2026 salary"
                  value={installmentNote}
                  onChange={(e) => setInstallmentNote(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedAdvanceForInstallment(null)}
                  className="px-3.5 py-1.5 text-xs text-slate-600 hover:text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingInstallment}
                  className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-2xs cursor-pointer"
                >
                  {isSavingInstallment && <Loader2 size={13} className="animate-spin" />}
                  <span>Save Installment</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
