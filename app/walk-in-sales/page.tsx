"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  collection,
  doc,
  query,
  orderBy,
  onSnapshot,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { formatDateDDMMYYYY } from "@/lib/dateUtils";
import { usePrinter } from "@/context/PrinterContext";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ToastProvider";
import CustomDatePicker from "@/components/CustomDatePicker";
import ConfirmationModal from "@/components/ConfirmationModal";
import { AdditionalAttachment, UtilityItem } from "@/types/utility";
import * as XLSX from "xlsx";
import {
  ShoppingBag,
  Search,
  Calendar,
  Store,
  User,
  Phone,
  Printer,
  Eye,
  CreditCard,
  Banknote,
  Smartphone,
  Split,
  Boxes,
  Loader2,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  RotateCw,
  X,
  FileText,
  Download,
  FileSpreadsheet,
  Clock,
  AlertCircle,
  CheckCircle2,
  Coins,
  Edit2,
  Trash2,
  Plus,
  Minus,
  Sparkles,
} from "lucide-react";

interface SaleItem {
  id: string;
  productId?: string;
  name: string;
  unit: string;
  rate: number;
  quantity: number;
  totalAmount: number;
}

interface WalkInSaleRecord {
  id: string;
  billNumber: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  items: SaleItem[];
  additionalAttachments?: AdditionalAttachment[];
  attachmentsTotal?: number;
  itemsSubtotal?: number;
  subtotal: number;
  discount: number;
  taxableSubtotal: number;
  cgst: number;
  sgst: number;
  grandTotal: number;
  receivedAmount?: number;
  balanceAmount?: number;
  paymentMethod: string;
  creditPartialMethod?: string;
  splitDetails?: { cash: number; upi: number; card: number };
  paymentStatus: string;
  paymentHistory?: {
    id: string;
    amount: number;
    paymentMethod: string;
    date: string;
    note?: string;
  }[];
  deliveryDate: string;
  deliveryTime: string;
  createdAt: any;
}

interface StoreOption {
  id: string;
  name: string;
  phone?: string;
  address?: string;
}

type DateFilter = "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "all" | "custom";
const PAGE_SIZE = 24;

export default function WalkInSalesPage() {
  const { printReceipt, maskPhoneNumber } = usePrinter();
  const { showToast } = useToast();
  const { currentUser } = useAuth();
  const isSuperAdmin = currentUser?.role === "admin";

  // Data states
  const [sales, setSales] = useState<WalkInSaleRecord[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [businessProfile, setBusinessProfile] = useState({
    tradeName: "Ravi Sweets & Cold Drinks",
    legalName: "Ravi Sweets",
    phone: "",
    email: "",
    address: "",
    city: "Chirala",
    state: "Andhra Pradesh",
    pincode: "",
  });
  const [gstConfig, setGstConfig] = useState<{
    enabled: boolean;
    percentage: number;
    pricingType: "inclusive" | "exclusive";
    gstNumber: string;
  }>({
    enabled: true,
    percentage: 5,
    pricingType: "inclusive",
    gstNumber: "",
  });

  // Filters & Pagination
  const [selectedStoreId, setSelectedStoreId] = useState<string>("all");
  const [dateFilter, setDateFilter] = useState<DateFilter>("today");
  const [customStartDate, setCustomStartDate] = useState<string>("");
  const [customEndDate, setCustomEndDate] = useState<string>("");
  const [paymentFilter, setPaymentFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [currentPage, setCurrentPage] = useState<number>(1);

  // View modal
  const [viewingSale, setViewingSale] = useState<WalkInSaleRecord | null>(null);

  // Utilities catalog for Super Admin attachment editing
  const [availableUtilities, setAvailableUtilities] = useState<UtilityItem[]>([]);

  // Super Admin: Edit & Delete Bill State
  const [editingSale, setEditingSale] = useState<WalkInSaleRecord | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [editCustomerName, setEditCustomerName] = useState<string>("");
  const [editCustomerPhone, setEditCustomerPhone] = useState<string>("");
  const [editItems, setEditItems] = useState<SaleItem[]>([]);
  const [editAttachments, setEditAttachments] = useState<AdditionalAttachment[]>([]);
  const [editDiscount, setEditDiscount] = useState<string>("0");
  const [editPaymentMethod, setEditPaymentMethod] = useState<string>("Cash");
  const [editReceivedAmount, setEditReceivedAmount] = useState<string>("0");
  const [editSplitCash, setEditSplitCash] = useState<string>("0");
  const [editSplitUpi, setEditSplitUpi] = useState<string>("0");
  const [editSplitCard, setEditSplitCard] = useState<string>("0");

  // Edit Bill -> Attachment sub-form state
  const [showEditAttForm, setShowEditAttForm] = useState<boolean>(false);
  const [editingBillAttId, setEditingBillAttId] = useState<string | null>(null);
  const [attFormType, setAttFormType] = useState<"box" | "sticker">("box");
  const [attFormUtilityId, setAttFormUtilityId] = useState<string>("");
  const [attFormName, setAttFormName] = useState<string>("");
  const [attFormQty, setAttFormQty] = useState<string>("1");
  const [attFormRate, setAttFormRate] = useState<string>("0");

  // Edit Bill -> Add Item sub-form state
  const [showEditAddItemForm, setShowEditAddItemForm] = useState<boolean>(false);
  const [newItemName, setNewItemName] = useState<string>("");
  const [newItemUnit, setNewItemUnit] = useState<string>("KG");
  const [newItemQty, setNewItemQty] = useState<string>("1");
  const [newItemRate, setNewItemRate] = useState<string>("0");

  // Super Admin: Delete Bill State
  const [deletingSale, setDeletingSale] = useState<WalkInSaleRecord | null>(null);
  const [isDeletingSale, setIsDeletingSale] = useState<boolean>(false);

  // Collect Due Payment State
  const [collectAmount, setCollectAmount] = useState<string>("");
  const [collectPaymentMode, setCollectPaymentMode] = useState<"Cash" | "UPI" | "Card">("Cash");
  const [collectNote, setCollectNote] = useState<string>("");
  const [isCollecting, setIsCollecting] = useState<boolean>(false);

  // Synchronize collect due input when viewing sale changes
  useEffect(() => {
    if (viewingSale && viewingSale.balanceAmount !== undefined && Number(viewingSale.balanceAmount) > 0) {
      setCollectAmount(String(viewingSale.balanceAmount));
      setCollectNote("Counter Credit Due Clearance");
    } else {
      setCollectAmount("");
      setCollectNote("");
    }
  }, [viewingSale]);

  // Handle Collecting Remaining Credit Due for a Walk-In Bill
  const handleCollectDuePayment = async () => {
    if (!viewingSale) return;
    const numAmt = Number(collectAmount);
    if (isNaN(numAmt) || numAmt <= 0) {
      showToast("Please enter a valid payment amount", "error");
      return;
    }
    const currentReceived = Number(viewingSale.receivedAmount) || 0;
    const grandTotal = Number(viewingSale.grandTotal) || 0;
    const newReceived = Math.min(grandTotal, Number((currentReceived + numAmt).toFixed(2)));
    const newBalance = Math.max(0, Number((grandTotal - newReceived).toFixed(2)));
    const newStatus = newBalance <= 0 ? "Done" : "Partial";

    setIsCollecting(true);
    try {
      const newHistoryItem = {
        id: `inst_${Date.now()}`,
        amount: numAmt,
        paymentMethod: collectPaymentMode,
        date: new Date().toISOString(),
        note: collectNote.trim() || `Collected ₹${numAmt} via ${collectPaymentMode}`,
      };

      const updatedHistory = [...(viewingSale.paymentHistory || []), newHistoryItem];

      await updateDoc(doc(db, "walk_in_sales", viewingSale.id), {
        receivedAmount: newReceived,
        balanceAmount: newBalance,
        paymentStatus: newStatus,
        paymentHistory: updatedHistory,
      });

      setViewingSale((prev) =>
        prev
          ? {
              ...prev,
              receivedAmount: newReceived,
              balanceAmount: newBalance,
              paymentStatus: newStatus,
              paymentHistory: updatedHistory,
            }
          : null
      );

      showToast(`Recorded payment of ₹${numAmt}! Remaining balance: ₹${newBalance}`, "success");
    } catch (err: any) {
      console.error("Error collecting payment:", err);
      showToast("Failed to record payment: " + err.message, "error");
    } finally {
      setIsCollecting(false);
    }
  };

  // 1. Subscribe to Walk-In Sales & Stores in Real-Time
  useEffect(() => {
    setIsLoading(true);

    const qSales = query(collection(db, "walk_in_sales"), orderBy("createdAt", "desc"));
    const unsubSales = onSnapshot(
      qSales,
      (snap) => {
        const list: WalkInSaleRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WalkInSaleRecord, "id">),
        }));
        setSales(list);
        setIsLoading(false);
      },
      (err) => {
        console.error("Sales listener error:", err);
        setIsLoading(false);
      }
    );

    const qStores = query(collection(db, "stores"), orderBy("name", "asc"));
    const unsubStores = onSnapshot(
      qStores,
      (snap) => {
        setStores(
          snap.docs.map((d) => ({
            id: d.id,
            name: d.data().name || "Store",
            phone: d.data().phone || "",
            address: d.data().address || "",
          }))
        );
      },
      (err) => console.warn("Stores error:", err)
    );

    const unsubProfile = onSnapshot(
      doc(db, "settings", "business_profile"),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setBusinessProfile((prev) => ({
            ...prev,
            tradeName: d.tradeName || prev.tradeName,
            legalName: d.legalName || prev.legalName,
            phone: d.phone || prev.phone,
            email: d.email || prev.email,
            address: d.address || prev.address,
            city: d.city || prev.city,
            state: d.state || prev.state,
            pincode: d.pincode || prev.pincode,
          }));
        }
      },
      () => {}
    );

    const unsubGst = onSnapshot(
      doc(db, "settings", "gst_settings"),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setGstConfig({
            enabled: !!d.enabled,
            percentage: Number(d.gstPercentage) || 5,
            pricingType: d.pricingType === "exclusive" ? "exclusive" : "inclusive",
            gstNumber: d.gstNumber || "",
          });
        }
      },
      () => {}
    );

    const unsubUtilities = onSnapshot(
      collection(db, "utilities_items"),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) } as UtilityItem))
          .filter((u) => u.isActive !== false);
        setAvailableUtilities(list);
      },
      () => {}
    );

    return () => {
      unsubSales();
      unsubStores();
      unsubProfile();
      unsubGst();
      unsubUtilities();
    };
  }, []);

  // Recalculate totals for the bill currently being edited by Super Admin
  const editFinancials = useMemo(() => {
    const itemsSubtotal = Number(
      editItems.reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0).toFixed(2)
    );
    const attachmentsTotal = Number(
      editAttachments.reduce((sum, a) => sum + (Number(a.totalAmount) || 0), 0).toFixed(2)
    );
    const subtotal = Number((itemsSubtotal + attachmentsTotal).toFixed(2));
    const discountNum = Math.max(0, Number(editDiscount) || 0);

    const anySale = (editingSale || {}) as any;
    const isGstEnabled =
      anySale.isGstEnabled !== undefined
        ? !!anySale.isGstEnabled
        : Number(editingSale?.cgst) > 0 || Number(editingSale?.sgst) > 0 || gstConfig.enabled;
    const gstPct = isGstEnabled ? Number(anySale.gstPercentage) || gstConfig.percentage || 5 : 0;
    const gstType = anySale.gstType || gstConfig.pricingType || "inclusive";

    const afterDiscount = Math.max(0, Number((subtotal - discountNum).toFixed(2)));
    let taxableSubtotal = afterDiscount;
    let cgst = 0;
    let sgst = 0;
    let totalGst = 0;
    let rawTotal = afterDiscount;

    if (isGstEnabled && gstPct > 0) {
      if (gstType === "exclusive") {
        taxableSubtotal = afterDiscount;
        totalGst = Number((taxableSubtotal * (gstPct / 100)).toFixed(2));
        cgst = Number((totalGst / 2).toFixed(2));
        sgst = Number((totalGst - cgst).toFixed(2));
        rawTotal = Number((taxableSubtotal + totalGst).toFixed(2));
      } else {
        taxableSubtotal = Number((afterDiscount / (1 + gstPct / 100)).toFixed(2));
        totalGst = Number((afterDiscount - taxableSubtotal).toFixed(2));
        cgst = Number((totalGst / 2).toFixed(2));
        sgst = Number((totalGst - cgst).toFixed(2));
        rawTotal = afterDiscount;
      }
    }

    const grandTotal = Math.round(rawTotal);
    const roundOff = Number((grandTotal - rawTotal).toFixed(2));

    return {
      itemsSubtotal,
      attachmentsTotal,
      subtotal,
      discount: discountNum,
      taxableSubtotal,
      cgst,
      sgst,
      totalGst,
      gstPct,
      gstType,
      isGstEnabled,
      roundOff,
      grandTotal,
    };
  }, [editItems, editAttachments, editDiscount, editingSale, gstConfig]);

  const handleOpenEditSale = (sale: WalkInSaleRecord) => {
    if (!isSuperAdmin) {
      showToast("Only Super Admin can edit settled bills.", "error");
      return;
    }
    setEditingSale(sale);
    setEditCustomerName(sale.customerName || "Walk-In Customer");
    setEditCustomerPhone(sale.customerPhone || "");
    setEditItems(
      (sale.items || []).map((it, idx) => ({
        ...it,
        id: it.id || `item_${idx}_${Date.now()}`,
        quantity: Number(it.quantity) || 0,
        rate: Number(it.rate) || 0,
        totalAmount: Number(it.totalAmount) || 0,
      }))
    );
    setEditAttachments(
      (sale.additionalAttachments || []).map((att, idx) => ({
        ...att,
        id: att.id || `att_${idx}_${Date.now()}`,
        quantity: Number(att.quantity) || 0,
        rate: Number(att.rate) || 0,
        totalAmount: Number(att.totalAmount) || 0,
      }))
    );
    setEditDiscount(String(Number(sale.discount) || 0));
    setEditPaymentMethod(sale.paymentMethod || "Cash");
    setEditReceivedAmount(
      String(sale.receivedAmount !== undefined ? sale.receivedAmount : sale.grandTotal || 0)
    );
    setEditSplitCash(String(sale.splitDetails?.cash || 0));
    setEditSplitUpi(String(sale.splitDetails?.upi || 0));
    setEditSplitCard(String(sale.splitDetails?.card || 0));
    setShowEditAttForm(false);
    setEditingBillAttId(null);
    setShowEditAddItemForm(false);
  };

  const resetAttForm = (type: "box" | "sticker" = "box") => {
    setEditingBillAttId(null);
    setAttFormType(type);
    setAttFormUtilityId("");
    setAttFormName("");
    setAttFormQty("1");
    setAttFormRate("0");
  };

  const handleSaveAttachmentInEdit = () => {
    const qty = Number(attFormQty);
    const rate = Number(attFormRate);
    if (!attFormName.trim()) {
      showToast("Please enter an attachment name or select a utility item.", "error");
      return;
    }
    if (isNaN(qty) || qty <= 0) {
      showToast("Please enter a valid attachment quantity.", "error");
      return;
    }
    if (isNaN(rate) || rate < 0) {
      showToast("Please enter a valid attachment rate.", "error");
      return;
    }
    const totalAmount = Number((qty * rate).toFixed(2));
    if (editingBillAttId) {
      setEditAttachments((prev) =>
        prev.map((a) =>
          a.id === editingBillAttId
            ? {
                ...a,
                utilityId: attFormUtilityId || a.utilityId,
                type: attFormType,
                name: attFormName.trim(),
                quantity: qty,
                rate,
                totalAmount,
              }
            : a
        )
      );
    } else {
      setEditAttachments((prev) => [
        ...prev,
        {
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          utilityId: attFormUtilityId || undefined,
          type: attFormType,
          name: attFormName.trim(),
          quantity: qty,
          rate,
          totalAmount,
        },
      ]);
    }
    resetAttForm();
    setShowEditAttForm(false);
  };

  const handleAddCustomItemInEdit = () => {
    const qty = Number(newItemQty);
    const rate = Number(newItemRate);
    if (!newItemName.trim()) {
      showToast("Please enter an item name.", "error");
      return;
    }
    if (isNaN(qty) || qty <= 0) {
      showToast("Please enter a valid quantity.", "error");
      return;
    }
    if (isNaN(rate) || rate < 0) {
      showToast("Please enter a valid rate.", "error");
      return;
    }
    setEditItems((prev) => [
      ...prev,
      {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: newItemName.trim(),
        unit: newItemUnit,
        quantity: qty,
        rate,
        totalAmount: Number((qty * rate).toFixed(2)),
      },
    ]);
    setNewItemName("");
    setNewItemUnit("KG");
    setNewItemQty("1");
    setNewItemRate("0");
    setShowEditAddItemForm(false);
  };

  const handleSaveEditedBill = async () => {
    if (!isSuperAdmin || !editingSale) return;
    if (editItems.length === 0 && editAttachments.length === 0) {
      showToast("A bill must have at least one item or attachment.", "error");
      return;
    }

    const { grandTotal, itemsSubtotal, attachmentsTotal, subtotal, discount, taxableSubtotal, cgst, sgst, roundOff } =
      editFinancials;

    let finalReceived = grandTotal;
    let finalBalance = 0;
    let finalStatus: "Done" | "Partial" | "Unpaid" = "Done";

    if (editPaymentMethod === "Credit") {
      const rec = Math.max(0, Number(editReceivedAmount) || 0);
      finalReceived = Math.min(grandTotal, Number(rec.toFixed(2)));
      finalBalance = Math.max(0, Number((grandTotal - finalReceived).toFixed(2)));
      finalStatus = finalBalance <= 0 ? "Done" : finalReceived > 0 ? "Partial" : "Unpaid";
    }

    const splitDetailsPayload =
      editPaymentMethod === "Split"
        ? {
            cash: Number(editSplitCash) || 0,
            upi: Number(editSplitUpi) || 0,
            card: Number(editSplitCard) || 0,
          }
        : undefined;

    setIsSavingEdit(true);
    try {
      const updatePayload: any = {
        customerName: editCustomerName.trim() || "Walk-In Customer",
        customerPhone: editCustomerPhone.trim(),
        items: editItems,
        additionalAttachments: editAttachments,
        itemsSubtotal,
        attachmentsTotal,
        subtotal,
        discount,
        taxableSubtotal,
        cgst,
        sgst,
        roundOff,
        grandTotal,
        paymentMethod: editPaymentMethod,
        receivedAmount: finalReceived,
        balanceAmount: finalBalance,
        paymentStatus: finalStatus,
        updatedAt: serverTimestamp(),
      };
      if (splitDetailsPayload) {
        updatePayload.splitDetails = splitDetailsPayload;
      }

      await updateDoc(doc(db, "walk_in_sales", editingSale.id), updatePayload);

      if (viewingSale && viewingSale.id === editingSale.id) {
        setViewingSale({
          ...viewingSale,
          ...updatePayload,
        });
      }

      showToast(
        `Bill ${editingSale.billNumber || editingSale.orderNumber} updated successfully.`,
        "success"
      );
      setEditingSale(null);
    } catch (err: any) {
      console.error("Failed to update bill:", err);
      showToast("Failed to update bill: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDeleteSale = async () => {
    if (!isSuperAdmin || !deletingSale) {
      showToast("Only Super Admin can delete bills.", "error");
      return;
    }
    setIsDeletingSale(true);
    try {
      await deleteDoc(doc(db, "walk_in_sales", deletingSale.id));
      if (viewingSale?.id === deletingSale.id) {
        setViewingSale(null);
      }
      if (editingSale?.id === deletingSale.id) {
        setEditingSale(null);
      }
      showToast(
        `Deleted bill ${deletingSale.billNumber || deletingSale.orderNumber}.`,
        "success"
      );
      setDeletingSale(null);
    } catch (err: any) {
      console.error("Delete bill error:", err);
      showToast("Failed to delete bill: " + (err?.message || "Unknown error"), "error");
    } finally {
      setIsDeletingSale(false);
    }
  };

  // Helper for Date Filtering
  const isDateInRange = useCallback(
    (dateStr?: string, filter?: DateFilter) => {
      if (!dateStr || filter === "all") return true;
      const todayStr = new Date().toISOString().split("T")[0];

      const getOffsetDate = (days: number) => {
        const d = new Date();
        d.setDate(d.getDate() + days);
        return d.toISOString().split("T")[0];
      };

      const now = new Date();

      switch (filter) {
        case "today":
          return dateStr === todayStr;
        case "yesterday":
          return dateStr === getOffsetDate(-1);
        case "this_week": {
          const firstDayOfWeek = new Date(now);
          firstDayOfWeek.setDate(now.getDate() - now.getDay());
          const start = firstDayOfWeek.toISOString().split("T")[0];
          return dateStr >= start && dateStr <= todayStr;
        }
        case "last_week": {
          const d = new Date(now);
          d.setDate(now.getDate() - now.getDay() - 7);
          const start = d.toISOString().split("T")[0];
          const end = getOffsetDate(-now.getDay() - 1);
          return dateStr >= start && dateStr <= end;
        }
        case "this_month": {
          const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
          return dateStr >= start;
        }
        case "custom": {
          if (!customStartDate && !customEndDate) return true;
          if (customStartDate && customEndDate) {
            return dateStr >= customStartDate && dateStr <= customEndDate;
          }
          if (customStartDate) {
            return dateStr >= customStartDate;
          }
          if (customEndDate) {
            return dateStr <= customEndDate;
          }
          return true;
        }
        default:
          return true;
      }
    },
    [customStartDate, customEndDate]
  );

  // Filtered Sales List
  const filteredSales = useMemo(() => {
    return sales.filter((sale) => {
      // Store filter
      if (selectedStoreId !== "all" && sale.storeId !== selectedStoreId) {
        return false;
      }

      // Date filter
      const dateToCheck = sale.deliveryDate || (sale.createdAt?.toDate ? sale.createdAt.toDate().toISOString().split("T")[0] : "");
      if (!isDateInRange(dateToCheck, dateFilter)) {
        return false;
      }

      // Payment filter
      if (paymentFilter !== "all" && sale.paymentMethod !== paymentFilter) {
        return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesBill = sale.billNumber?.toLowerCase().includes(q) || sale.orderNumber?.toLowerCase().includes(q);
        const matchesCust = sale.customerName?.toLowerCase().includes(q) || sale.customerPhone?.toLowerCase().includes(q);
        const matchesStore = sale.storeName?.toLowerCase().includes(q);
        const matchesItem = sale.items?.some((i) => i.name.toLowerCase().includes(q));
        if (!matchesBill && !matchesCust && !matchesStore && !matchesItem) return false;
      }

      return true;
    });
  }, [sales, selectedStoreId, dateFilter, customStartDate, customEndDate, paymentFilter, searchQuery, isDateInRange]);

  // Paginated Sales
  const totalPages = Math.max(1, Math.ceil(filteredSales.length / PAGE_SIZE));
  const paginatedSales = useMemo(() => {
    const startIndex = (currentPage - 1) * PAGE_SIZE;
    return filteredSales.slice(startIndex, startIndex + PAGE_SIZE);
  }, [filteredSales, currentPage]);

  // Revenue & Tender Metrics
  const metrics = useMemo(() => {
    let totalRevenue = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let cardTotal = 0;

    filteredSales.forEach((s) => {
      totalRevenue += s.grandTotal || 0;
      if (s.paymentMethod === "Cash") cashTotal += s.grandTotal || 0;
      else if (s.paymentMethod === "UPI") upiTotal += s.grandTotal || 0;
      else if (s.paymentMethod === "Card") cardTotal += s.grandTotal || 0;
      else if (s.paymentMethod === "Split" && s.splitDetails) {
        cashTotal += Number(s.splitDetails.cash || 0);
        upiTotal += Number(s.splitDetails.upi || 0);
        cardTotal += Number(s.splitDetails.card || 0);
      }
    });

    return {
      totalRevenue,
      billsCount: filteredSales.length,
      cashTotal,
      upiTotal,
      cardTotal,
    };
  }, [filteredSales]);

  // Helper: Resolve complete tax breakdown for any walk-in sale
  const getSaleTaxSummary = (sale: WalkInSaleRecord) => {
    const anySale = sale as any;
    let subtotal = Number(sale.subtotal) || 0;
    let discount = Number(sale.discount) || 0;
    let taxableSubtotal = Number(sale.taxableSubtotal) || 0;
    let cgst = Number(sale.cgst) || 0;
    let sgst = Number(sale.sgst) || 0;
    const grandTotal = Number(sale.grandTotal) || 0;
    let gstPct = Number(anySale.gstPercentage) || (gstConfig.enabled ? gstConfig.percentage : 0);
    const gstType = anySale.gstType || gstConfig.pricingType || "inclusive";

    if (cgst <= 0 && sgst <= 0 && gstConfig.enabled && gstConfig.percentage > 0 && grandTotal > 0) {
      gstPct = gstConfig.percentage;
      const baseNet = Number((grandTotal / (1 + gstPct / 100)).toFixed(2));
      const totalTax = Number((grandTotal - baseNet).toFixed(2));
      const halfTax = Number((totalTax / 2).toFixed(2));
      cgst = halfTax;
      sgst = Number((totalTax - halfTax).toFixed(2));
      taxableSubtotal = baseNet;
      if (discount > 0) {
        const baseDiscount = Number((discount / (1 + gstPct / 100)).toFixed(2));
        discount = baseDiscount;
        subtotal = Number((baseNet + baseDiscount).toFixed(2));
      } else {
        subtotal = baseNet;
      }
    } else if (taxableSubtotal <= 0 && subtotal > 0) {
      taxableSubtotal = Number(Math.max(0, subtotal - discount).toFixed(2));
    }

    const totalGst = Number((cgst + sgst).toFixed(2));
    const hasGst = totalGst > 0 || (gstPct > 0 && (anySale.isGstEnabled || gstConfig.enabled));
    const cgstPct =
      gstPct > 0
        ? Number((gstPct / 2).toFixed(2))
        : taxableSubtotal > 0 && cgst > 0
        ? Number(((cgst / taxableSubtotal) * 100).toFixed(2))
        : 0;
    const sgstPct =
      gstPct > 0
        ? Number((gstPct / 2).toFixed(2))
        : taxableSubtotal > 0 && sgst > 0
        ? Number(((sgst / taxableSubtotal) * 100).toFixed(2))
        : 0;
    const expectedTotal = Number((taxableSubtotal + totalGst).toFixed(2));
    const diff = Number((grandTotal - expectedTotal).toFixed(2));
    const roundOff =
      anySale.roundOff !== undefined
        ? Number(anySale.roundOff)
        : Math.abs(diff) >= 0.01 && Math.abs(diff) < 1
        ? diff
        : 0;

    return {
      subtotal,
      discount,
      taxableSubtotal,
      cgst,
      sgst,
      totalGst,
      gstPct: gstPct || Number((cgstPct + sgstPct).toFixed(2)),
      cgstPct,
      sgstPct,
      gstType,
      roundOff,
      grandTotal,
      hasGst,
    };
  };

  // Handle Reprint with Complete Business, GST & Customer Details
  const handleReprintReceipt = async (sale: WalkInSaleRecord) => {
    const tax = getSaleTaxSummary(sale);
    const anySale = sale as any;
    const storeObj = stores.find((s) => s.id === sale.storeId);
    const fullBizAddress = [
      businessProfile.address,
      businessProfile.city,
      businessProfile.state,
      businessProfile.pincode,
    ]
      .filter(Boolean)
      .join(", ");

    const computedItemsSubtotal =
      anySale.itemsSubtotal !== undefined
        ? Number(anySale.itemsSubtotal)
        : Number((sale.items || []).reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0).toFixed(2));
    const computedAttachmentsTotal =
      anySale.attachmentsTotal !== undefined
        ? Number(anySale.attachmentsTotal)
        : Number(
            (sale.additionalAttachments || [])
              .reduce((sum, a) => sum + (Number(a.totalAmount) || 0), 0)
              .toFixed(2)
          );

    await printReceipt({
      orderNumber: sale.billNumber || sale.orderNumber,
      dateStr: sale.deliveryDate || new Date().toISOString().split("T")[0],
      timeStr: sale.deliveryTime || "",
      billTitle: tax.hasGst ? "TAX INVOICE" : "COUNTER BILL",
      tradeName: businessProfile.tradeName || "Ravi Sweets",
      legalName: businessProfile.legalName || "",
      storeName: "",
      storePhone: storeObj?.phone || businessProfile.phone || "",
      storeAddress: storeObj?.address || fullBizAddress || "Chirala, AP",
      storeEmail: businessProfile.email || "",
      gstNumber: anySale.gstNumber || gstConfig.gstNumber || "",
      customerName: sale.customerName,
      customerPhone: sale.customerPhone,
      customerAddress: sale.customerAddress || "",
      customerGstNumber: anySale.customerGstNumber || "",
      items: sale.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unit: i.unit,
        rate: i.rate,
        totalAmount: i.totalAmount,
      })),
      additionalAttachments: (sale.additionalAttachments || []).map((a) => ({
        name: a.name,
        type: a.type,
        quantity: a.quantity,
        rate: a.rate,
        totalAmount: a.totalAmount,
      })),
      attachmentsTotal: computedAttachmentsTotal,
      itemsSubtotal: computedItemsSubtotal,
      subtotal: tax.subtotal,
      discount: tax.discount,
      taxableSubtotal: tax.taxableSubtotal,
      cgst: tax.cgst,
      sgst: tax.sgst,
      gstPercentage: tax.gstPct,
      cgstPercentage: tax.cgstPct,
      sgstPercentage: tax.sgstPct,
      isGstEnabled: tax.hasGst,
      gstType: tax.gstType,
      roundOff: tax.roundOff,
      grandTotal: tax.grandTotal,
      receivedAmount: sale.receivedAmount !== undefined ? sale.receivedAmount : tax.grandTotal,
      balanceAmount: sale.balanceAmount !== undefined ? sale.balanceAmount : 0,
      paymentStatus: sale.paymentStatus || "Done",
      paymentMethod: sale.paymentMethod,
      splitDetails: sale.splitDetails,
    });
  };

  // Export filtered walk-in sales bills to Excel (.xlsx)
  const handleExportSalesExcel = () => {
    try {
      if (filteredSales.length === 0) {
        showToast("No walk-in sales bills available to export", "error");
        return;
      }

      // Sheet 1: Sales Bills Summary
      const summaryRows = filteredSales.map((sale, index) => {
        const tax = getSaleTaxSummary(sale);
        const rawDateStr = sale.deliveryDate || (sale.createdAt?.toDate ? sale.createdAt.toDate().toISOString().split("T")[0] : "");
        const dateStr = formatDateDDMMYYYY(rawDateStr);
        const timeStr = sale.deliveryTime || (sale.createdAt?.toDate ? sale.createdAt.toDate().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "");
        const itemsOverview = sale.items?.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(", ") || "";
        const totalQty = sale.items?.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0) || 0;
        const attachmentsOverview =
          sale.additionalAttachments?.map((a) => `${a.name} (${a.quantity} pc)`).join(", ") || "";
        const attTotal =
          sale.attachmentsTotal !== undefined
            ? Number(sale.attachmentsTotal)
            : Number(
                (sale.additionalAttachments || [])
                  .reduce((sum, a) => sum + (Number(a.totalAmount) || 0), 0)
                  .toFixed(2)
              );
        const sweetsSub =
          sale.itemsSubtotal !== undefined
            ? Number(sale.itemsSubtotal)
            : Number((sale.items || []).reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0).toFixed(2));
        const paidAmt = sale.receivedAmount !== undefined ? sale.receivedAmount : tax.grandTotal;
        const dueAmt = sale.balanceAmount !== undefined ? sale.balanceAmount : 0;

        return {
          "S.No": index + 1,
          "Bill No": sale.billNumber || sale.orderNumber || "",
          "Date": dateStr,
          "Time": timeStr,
          "Store Name": sale.storeName || "",
          "Customer Name": sale.customerName || "Walk-In Customer",
          "Customer Phone": sale.customerPhone || "",
          "Total Items Count": sale.items?.length || 0,
          "Total Quantity": totalQty,
          "Items Details": itemsOverview,
          "Sweets Subtotal (₹)": sweetsSub,
          "Attachments Details": attachmentsOverview,
          "Attachments Total (₹)": attTotal,
          "Subtotal (₹)": tax.subtotal,
          "Discount (₹)": tax.discount,
          "Taxable Value (₹)": tax.taxableSubtotal,
          "CGST (₹)": tax.cgst,
          "SGST (₹)": tax.sgst,
          "Total GST (₹)": tax.totalGst,
          "Round Off (₹)": tax.roundOff,
          "Grand Total (₹)": tax.grandTotal,
          "Paid Amount (₹)": paidAmt,
          "Balance Due (₹)": dueAmt,
          "Payment Mode": sale.paymentMethod || "Cash",
          "Cash (₹)": sale.paymentMethod === "Cash" ? tax.grandTotal : (sale.splitDetails?.cash || 0),
          "UPI (₹)": sale.paymentMethod === "UPI" ? tax.grandTotal : (sale.splitDetails?.upi || 0),
          "Card (₹)": sale.paymentMethod === "Card" ? tax.grandTotal : (sale.splitDetails?.card || 0),
          "Payment Status": sale.paymentStatus || "Done",
        };
      });

      // Sheet 2: Item Wise Details
      const itemRows: any[] = [];
      let itemIdx = 1;
      filteredSales.forEach((sale) => {
        const dateStr = formatDateDDMMYYYY(
          sale.deliveryDate || (sale.createdAt?.toDate ? sale.createdAt.toDate().toISOString().split("T")[0] : "")
        );
        sale.items?.forEach((item) => {
          itemRows.push({
            "S.No": itemIdx++,
            "Bill No": sale.billNumber || sale.orderNumber || "",
            "Date": dateStr,
            "Store Name": sale.storeName || "",
            "Customer Name": sale.customerName || "Walk-In Customer",
            "Item Name": item.name || "",
            "Unit": item.unit || "",
            "Quantity": Number(item.quantity) || 0,
            "Rate (₹)": Number(item.rate) || 0,
            "Amount (₹)": Number(item.totalAmount) || 0,
            "Payment Mode": sale.paymentMethod || "Cash",
          });
        });
      });

      const workbook = XLSX.utils.book_new();

      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      wsSummary["!cols"] = [
        { wch: 6 },  // S.No
        { wch: 16 }, // Bill No
        { wch: 12 }, // Date
        { wch: 10 }, // Time
        { wch: 20 }, // Store Name
        { wch: 22 }, // Customer Name
        { wch: 15 }, // Customer Phone
        { wch: 16 }, // Total Items Count
        { wch: 14 }, // Total Quantity
        { wch: 40 }, // Items Details
        { wch: 16 }, // Sweets Subtotal
        { wch: 32 }, // Attachments Details
        { wch: 18 }, // Attachments Total
        { wch: 14 }, // Subtotal
        { wch: 14 }, // Discount
        { wch: 16 }, // Taxable Value
        { wch: 12 }, // CGST
        { wch: 12 }, // SGST
        { wch: 14 }, // Total GST
        { wch: 12 }, // Round Off
        { wch: 16 }, // Grand Total
        { wch: 14 }, // Paid Amount
        { wch: 14 }, // Balance Due
        { wch: 14 }, // Payment Mode
        { wch: 12 }, // Cash
        { wch: 12 }, // UPI
        { wch: 12 }, // Card
        { wch: 14 }, // Payment Status
      ];
      XLSX.utils.book_append_sheet(workbook, wsSummary, "Bills Summary");

      if (itemRows.length > 0) {
        const wsItems = XLSX.utils.json_to_sheet(itemRows);
        wsItems["!cols"] = [
          { wch: 6 },
          { wch: 16 },
          { wch: 12 },
          { wch: 20 },
          { wch: 22 },
          { wch: 30 },
          { wch: 10 },
          { wch: 12 },
          { wch: 12 },
          { wch: 14 },
          { wch: 14 },
        ];
        XLSX.utils.book_append_sheet(workbook, wsItems, "Item Wise Details");
      }

      const attachmentRows: any[] = [];
      let attIdx = 1;
      filteredSales.forEach((sale) => {
        const dateStr = formatDateDDMMYYYY(
          sale.deliveryDate || (sale.createdAt?.toDate ? sale.createdAt.toDate().toISOString().split("T")[0] : "")
        );
        sale.additionalAttachments?.forEach((att) => {
          attachmentRows.push({
            "S.No": attIdx++,
            "Bill No": sale.billNumber || sale.orderNumber || "",
            "Date": dateStr,
            "Store Name": sale.storeName || "",
            "Customer Name": sale.customerName || "Walk-In Customer",
            "Type": att.type === "box" ? "Box" : "Sticker",
            "Attachment Name": att.name || "",
            "Quantity": Number(att.quantity) || 0,
            "Rate (₹)": Number(att.rate) || 0,
            "Amount (₹)": Number(att.totalAmount) || 0,
          });
        });
      });

      if (attachmentRows.length > 0) {
        const wsAttachments = XLSX.utils.json_to_sheet(attachmentRows);
        wsAttachments["!cols"] = [
          { wch: 6 },
          { wch: 16 },
          { wch: 12 },
          { wch: 20 },
          { wch: 22 },
          { wch: 10 },
          { wch: 28 },
          { wch: 12 },
          { wch: 12 },
          { wch: 14 },
        ];
        XLSX.utils.book_append_sheet(workbook, wsAttachments, "Attachment Details");
      }

      const dateStamp = new Date().toISOString().split("T")[0];
      const rangeTag =
        dateFilter === "custom"
          ? `custom_${customStartDate || "start"}_to_${customEndDate || "end"}`
          : dateFilter;
      const fileName = `Ravi_Sweets_WalkIn_Bills_${rangeTag}_${dateStamp}.xlsx`;
      XLSX.writeFile(workbook, fileName);
      showToast(`Exported ${filteredSales.length} walk-in bills to Excel!`, "success");
    } catch (err: any) {
      console.error("Export sales error:", err);
      showToast("Failed to export sales: " + err.message, "error");
    }
  };

  // Export a single walk-in sale bill to Excel (.xlsx)
  const handleExportSingleBillExcel = (sale: WalkInSaleRecord) => {
    try {
      const tax = getSaleTaxSummary(sale);
      const dateStr = formatDateDDMMYYYY(
        sale.deliveryDate || (sale.createdAt?.toDate ? sale.createdAt.toDate().toISOString().split("T")[0] : "")
      );
      const timeStr = sale.deliveryTime || (sale.createdAt?.toDate ? sale.createdAt.toDate().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "");

      const billHeaderData = [
        { Field: "Business Name", Value: businessProfile.tradeName || "Ravi Sweets & Cold Drinks" },
        { Field: "Bill Number", Value: sale.billNumber || sale.orderNumber || "" },
        { Field: "Date & Time", Value: `${dateStr} ${timeStr}`.trim() },
        { Field: "Store", Value: sale.storeName || "" },
        { Field: "Customer Name", Value: sale.customerName || "Walk-In Customer" },
        { Field: "Customer Phone", Value: sale.customerPhone || "N/A" },
        { Field: "Payment Method", Value: sale.paymentMethod || "Cash" },
        { Field: "Payment Status", Value: sale.paymentStatus || "Done" },
        {
          Field: "Sweets Subtotal (₹)",
          Value:
            sale.itemsSubtotal !== undefined
              ? sale.itemsSubtotal
              : Number((sale.items || []).reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0).toFixed(2)),
        },
        {
          Field: "Attachments Total (₹)",
          Value:
            sale.attachmentsTotal !== undefined
              ? sale.attachmentsTotal
              : Number(
                  (sale.additionalAttachments || [])
                    .reduce((sum, a) => sum + (Number(a.totalAmount) || 0), 0)
                    .toFixed(2)
                ),
        },
        { Field: "Bill Subtotal (₹)", Value: tax.subtotal },
        { Field: "Discount (₹)", Value: tax.discount },
        { Field: "Taxable Value (₹)", Value: tax.taxableSubtotal },
        { Field: "CGST (₹)", Value: tax.cgst },
        { Field: "SGST (₹)", Value: tax.sgst },
        { Field: "Total GST (₹)", Value: tax.totalGst },
        { Field: "Round Off (₹)", Value: tax.roundOff },
        { Field: "Grand Total Paid (₹)", Value: tax.grandTotal },
      ];

      const itemRows = (sale.items || []).map((item, idx) => ({
        "S.No": idx + 1,
        "Item Name": item.name,
        "Unit": item.unit,
        "Quantity": Number(item.quantity) || 0,
        "Rate (₹)": Number(item.rate) || 0,
        "Total Amount (₹)": Number(item.totalAmount) || 0,
      }));

      const workbook = XLSX.utils.book_new();

      const wsItems = XLSX.utils.json_to_sheet(itemRows);
      wsItems["!cols"] = [
        { wch: 6 },
        { wch: 32 },
        { wch: 10 },
        { wch: 12 },
        { wch: 14 },
        { wch: 16 },
      ];
      XLSX.utils.book_append_sheet(workbook, wsItems, "Purchased Items");

      const wsInfo = XLSX.utils.json_to_sheet(billHeaderData);
      wsInfo["!cols"] = [{ wch: 24 }, { wch: 36 }];
      XLSX.utils.book_append_sheet(workbook, wsInfo, "Bill Information");

      if ((sale.additionalAttachments || []).length > 0) {
        const attRows = (sale.additionalAttachments || []).map((att, idx) => ({
          "S.No": idx + 1,
          "Type": att.type === "box" ? "Box" : "Sticker",
          "Attachment Name": att.name,
          "Quantity": Number(att.quantity) || 0,
          "Rate (₹)": Number(att.rate) || 0,
          "Total Amount (₹)": Number(att.totalAmount) || 0,
        }));
        const wsAtt = XLSX.utils.json_to_sheet(attRows);
        wsAtt["!cols"] = [
          { wch: 6 },
          { wch: 10 },
          { wch: 32 },
          { wch: 12 },
          { wch: 14 },
          { wch: 16 },
        ];
        XLSX.utils.book_append_sheet(workbook, wsAtt, "Additional Attachments");
      }

      const safeBill = (sale.billNumber || sale.orderNumber || "Bill").replace(/[^a-zA-Z0-9_-]/g, "_");
      XLSX.writeFile(workbook, `Ravi_Sweets_Bill_${safeBill}.xlsx`);
      showToast(`Exported bill ${sale.billNumber || sale.orderNumber} to Excel!`, "success");
    } catch (err: any) {
      console.error("Export bill error:", err);
      showToast("Failed to export bill: " + err.message, "error");
    }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 w-full space-y-6">
      {/* Top Header */}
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
              <ShoppingBag size={18} />
            </div>
            <h1
              className="text-2xl text-[var(--color-text-primary)] tracking-tight"
              style={{ fontWeight: 500 }}
            >
              Walk In Sales
            </h1>
            <span
              className="px-2 py-0.5 text-xs rounded font-normal font-mono"
              style={{
                backgroundColor: "var(--color-bg-subtle)",
                border: "1px solid var(--color-border-base)",
                color: "var(--color-text-secondary)",
              }}
            >
              {filteredSales.length} total
            </span>
            {dateFilter === "custom" && (customStartDate || customEndDate) && (
              <span className="px-2 py-0.5 text-xs rounded font-normal font-mono bg-sky-50 text-[#348bdd] border border-sky-200">
                {customStartDate || "Start"} → {customEndDate || "End"}
              </span>
            )}
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Sync
            </span>
          </div>
          <p
            className="text-xs mt-1"
            style={{ color: "var(--color-text-muted)" }}
          >
            Chronological counter billing receipts, cashier tender summaries, and instant thermal reprints.
          </p>
        </div>

        {/* Revenue Metric Pills */}
        <div className="flex items-center gap-2 sm:gap-3 text-xs">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-blue-50/50 border-blue-200 text-blue-900 shadow-2xs">
            <TrendingUp size={14} className="text-[#348bdd]" />
            <div className="flex flex-col">
              <span className="text-[9px] text-blue-600 uppercase font-mono">Total Sales</span>
              <span className="font-semibold text-xs font-mono">
                ₹{metrics.totalRevenue.toLocaleString()} ({metrics.billsCount} bills)
              </span>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-emerald-50/60 border-emerald-200 text-emerald-800 shadow-2xs">
            <Banknote size={14} className="text-emerald-600" />
            <div className="flex flex-col">
              <span className="text-[9px] text-emerald-600 uppercase font-mono">Cash</span>
              <span className="font-semibold text-xs font-mono">
                ₹{metrics.cashTotal.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-indigo-50/60 border-indigo-200 text-indigo-800 shadow-2xs">
            <Smartphone size={14} className="text-indigo-600" />
            <div className="flex flex-col">
              <span className="text-[9px] text-indigo-600 uppercase font-mono">UPI / QR</span>
              <span className="font-semibold text-xs font-mono">
                ₹{metrics.upiTotal.toLocaleString()}
              </span>
            </div>
          </div>

          <button
            onClick={handleExportSalesExcel}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border font-normal cursor-pointer bg-white hover:bg-slate-50 transition-colors shadow-2xs border-slate-200 text-slate-700 shrink-0"
            title="Export filtered walk-in sales bills to Excel (.xlsx)"
          >
            <Download size={14} className="text-[#348bdd]" />
            <span>Export Bills</span>
          </button>
        </div>
      </div>

      {/* Search and Filters Toolbar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* Store Selector */}
          <div className="flex items-center gap-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg p-1">
            <Store size={13} className="text-[#348bdd] ml-1" />
            <select
              value={selectedStoreId}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="bg-white border border-slate-200 rounded px-2 py-1 text-xs text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer shadow-2xs"
            >
              <option value="all">All Retail Stores</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Date Filter Pills */}
          <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-white shadow-2xs text-xs">
            {(
              [
                { id: "today", label: "Today" },
                { id: "yesterday", label: "Yesterday" },
                { id: "this_week", label: "This Week" },
                { id: "this_month", label: "This Month" },
                { id: "all", label: "All Time" },
                { id: "custom", label: "Custom Range" },
              ] as { id: DateFilter; label: string }[]
            ).map((f) => (
              <button
                key={f.id}
                onClick={() => {
                  setDateFilter(f.id);
                  setCurrentPage(1);
                  if (f.id === "custom" && !customStartDate && !customEndDate) {
                    const todayStr = new Date().toISOString().split("T")[0];
                    setCustomStartDate(todayStr);
                    setCustomEndDate(todayStr);
                  }
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  dateFilter === f.id
                    ? "bg-[#348bdd] text-white shadow-2xs font-semibold"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Custom Date Range Picker Inputs */}
          {dateFilter === "custom" && (
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 px-2 py-0.5 rounded-lg shadow-2xs text-xs animate-in fade-in duration-150">
              <Calendar size={13} className="text-[#348bdd] shrink-0" />
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">From</span>
              <CustomDatePicker
                value={customStartDate}
                onChange={(val) => {
                  setCustomStartDate(val);
                  setCurrentPage(1);
                }}
                compact
                placeholder="Start Date"
              />
              <span className="text-slate-300">→</span>
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">To</span>
              <CustomDatePicker
                value={customEndDate}
                onChange={(val) => {
                  setCustomEndDate(val);
                  setCurrentPage(1);
                }}
                compact
                placeholder="End Date"
              />
              {(customStartDate || customEndDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomStartDate("");
                    setCustomEndDate("");
                    setCurrentPage(1);
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                  title="Clear custom range"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          {/* Payment Filter */}
          <select
            value={paymentFilter}
            onChange={(e) => {
              setPaymentFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-[#348bdd] cursor-pointer shadow-2xs"
          >
            <option value="all">All Payment Modes</option>
            <option value="Cash">Cash</option>
            <option value="UPI">UPI</option>
            <option value="Card">Card</option>
            <option value="Split">Split</option>
            <option value="Credit">Unpaid / Credit (Due/Partial)</option>
          </select>

          {/* Search Box */}
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-md border w-full sm:w-60 bg-white"
            style={{
              borderColor: "var(--color-border-base)",
            }}
          >
            <Search size={14} style={{ color: "var(--color-text-muted)" }} />
            <input
              type="text"
              placeholder="Search bill #, customer..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full text-xs bg-transparent focus:outline-none"
              style={{ color: "var(--color-text-primary)" }}
            />
          </div>
        </div>

        <div
          className="text-xs self-end sm:self-center font-normal"
          style={{ color: "var(--color-text-muted)" }}
        >
          Showing {paginatedSales.length} of {filteredSales.length} (Limit: 24/page)
        </div>
      </div>

      {/* Main Table / Grid List (Supabase Table Editor Grid Style) */}
      <div
        className="rounded-lg border bg-white overflow-hidden shadow-xs"
        style={{ borderColor: "var(--color-border-base)" }}
      >
        {isLoading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3">
            <Loader2
              size={24}
              className="animate-spin"
              style={{ color: "var(--color-brand-primary)" }}
            />
            <span className="text-xs" style={{ color: "var(--color-text-muted)" }}>
              Loading counter sales records...
            </span>
          </div>
        ) : paginatedSales.length === 0 ? (
          <div className="py-20 flex flex-col items-center justify-center text-center p-6">
            <div
              className="w-12 h-12 rounded-full flex items-center justify-center mb-3"
              style={{
                backgroundColor: "var(--color-bg-subtle)",
                color: "var(--color-text-muted)",
              }}
            >
              <ShoppingBag size={22} />
            </div>
            <h3
              className="text-sm text-[var(--color-text-primary)]"
              style={{ fontWeight: 500 }}
            >
              No Walk-In Bills Found
            </h3>
            <p className="text-xs mt-1 max-w-sm" style={{ color: "var(--color-text-muted)" }}>
              {searchQuery
                ? "No bills match your search keyword or selected store/date filters."
                : "No counter sales settled yet for the selected period. Settle bills in POS to see them appear live."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border-t" style={{ borderColor: "var(--color-border-base)" }}>
            <table className="w-full text-left text-xs border-collapse">
              <thead
                className="border-b select-none sticky top-0 z-10"
                style={{
                  backgroundColor: "var(--color-bg-surface)",
                  borderColor: "var(--color-border-base)",
                  color: "var(--color-text-secondary)",
                }}
              >
                <tr className="divide-x divide-slate-200 text-[11px]">
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 min-w-[140px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-800">bill_number</span>
                      <span className="text-[10px] font-mono text-slate-400">varchar</span>
                    </div>
                  </th>
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 min-w-[140px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-800">date_time</span>
                      <span className="text-[10px] font-mono text-slate-400">timestamp</span>
                    </div>
                  </th>
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 min-w-[180px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-800">customer</span>
                      <span className="text-[10px] font-mono text-slate-400">entity</span>
                    </div>
                  </th>
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 min-w-[140px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-800">store_outlet</span>
                      <span className="text-[10px] font-mono text-slate-400">varchar</span>
                    </div>
                  </th>
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 min-w-[200px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-800">items</span>
                      <span className="text-[10px] font-mono text-slate-400">array</span>
                    </div>
                  </th>
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 text-center min-w-[110px]">
                    <div className="flex items-center justify-center gap-1.5">
                      <span className="font-medium text-slate-800">payment_mode</span>
                      <span className="text-[10px] font-mono text-slate-400">status</span>
                    </div>
                  </th>
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 text-right min-w-[120px]">
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="font-medium text-slate-800">grand_total</span>
                      <span className="text-[10px] font-mono text-slate-400">numeric</span>
                    </div>
                  </th>
                  <th className="px-3 py-2 font-medium text-right bg-slate-50/50 w-28">
                    <div className="flex items-center justify-end gap-1">
                      <span className="font-medium text-slate-800">actions</span>
                      <span className="text-[10px] font-mono text-slate-400">menu</span>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {paginatedSales.map((sale, idx) => {
                  const maskedPhone = maskPhoneNumber(sale.customerPhone);

                  return (
                    <tr
                      key={sale.id ? `${sale.id}_${idx}` : `sale_${idx}`}
                      className="divide-x divide-slate-200 hover:bg-slate-50/70 transition-colors"
                    >
                      {/* Bill Number */}
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                        <span className="text-[#348bdd]">#{sale.billNumber || sale.orderNumber}</span>
                      </td>

                      {/* Date & Time */}
                      <td className="py-2.5 px-3 font-mono text-slate-600 text-[11px]">
                        <div>{formatDateDDMMYYYY(sale.deliveryDate)}</div>
                        <div className="text-[10px] text-slate-400">{sale.deliveryTime}</div>
                      </td>

                      {/* Customer */}
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 text-xs">
                          {sale.customerName || "Walk-In Customer"}
                        </div>
                        {sale.customerPhone && (
                          <div className="text-[11px] font-mono text-slate-500">
                            {maskedPhone}
                          </div>
                        )}
                      </td>

                      {/* Store Outlet */}
                      <td className="py-2.5 px-3 font-mono text-slate-600 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                          {sale.storeName}
                        </span>
                      </td>

                      {/* Items Summary */}
                      <td className="py-2.5 px-3 text-slate-700 text-xs max-w-xs truncate">
                        {sale.items?.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(", ") || "—"}
                      </td>

                      {/* Payment Mode */}
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border font-mono ${
                            sale.paymentMethod === "Cash"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : sale.paymentMethod === "UPI"
                              ? "bg-sky-50 text-sky-700 border-sky-200"
                              : sale.paymentMethod === "Card"
                              ? "bg-purple-50 text-purple-700 border-purple-200"
                              : sale.paymentMethod === "Credit"
                              ? sale.paymentStatus === "Unpaid"
                                ? "bg-rose-100 text-rose-800 border-rose-300 font-bold"
                                : sale.paymentStatus === "Partial"
                                ? "bg-amber-100 text-amber-800 border-amber-300 font-bold"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200 font-medium"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                        >
                          {sale.paymentMethod === "Credit"
                            ? sale.paymentStatus === "Unpaid"
                              ? "Unpaid"
                              : sale.paymentStatus === "Partial"
                              ? "Partial Paid"
                              : "Paid"
                            : sale.paymentMethod}
                        </span>
                      </td>

                      {/* Grand Total */}
                      <td className="py-2.5 px-3 text-right font-mono bg-blue-50/25">
                        <div className="font-extrabold text-sm text-[#348bdd]">
                          ₹{sale.grandTotal}
                        </div>
                        {sale.balanceAmount !== undefined && Number(sale.balanceAmount) > 0 && (
                          <div className="text-[10px] text-rose-600 font-bold font-mono">
                            Due: ₹{sale.balanceAmount}
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleReprintReceipt(sale)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-[11px] font-medium transition-colors cursor-pointer shadow-2xs"
                            title="Print Thermal Receipt Slip"
                          >
                            <Printer size={12} />
                            <span>Print</span>
                          </button>
                          <button
                            onClick={() => handleExportSingleBillExcel(sale)}
                            className="p-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer shadow-2xs"
                            title="Export Bill to Excel (.xlsx)"
                          >
                            <Download size={13} className="text-[#348bdd]" />
                          </button>
                          <button
                            onClick={() => setViewingSale(sale)}
                            className="p-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer shadow-2xs"
                            title="View Full Bill Details"
                          >
                            <Eye size={13} />
                          </button>
                          {isSuperAdmin && (
                            <>
                              <button
                                onClick={() => handleOpenEditSale(sale)}
                                className="p-1 rounded border border-slate-200 hover:bg-amber-50 hover:border-amber-200 text-amber-600 transition-colors cursor-pointer shadow-2xs"
                                title="Edit Bill (Super Admin)"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                onClick={() => setDeletingSale(sale)}
                                className="p-1 rounded border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-rose-600 transition-colors cursor-pointer shadow-2xs"
                                title="Delete Bill (Super Admin)"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          </div>
        )}

        {/* Pagination Bar */}
        {!isLoading && filteredSales.length > 0 && (
          <div
            className="flex items-center justify-between px-4 py-3 border-t bg-white"
            style={{ borderColor: "var(--color-border-base)" }}
          >
            <div className="text-xs" style={{ color: "var(--color-text-muted)" }}>
              Page {currentPage} of {totalPages}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded border hover:bg-slate-50 transition-colors disabled:opacity-40 cursor-pointer"
                style={{ borderColor: "var(--color-border-base)" }}
              >
                <ChevronLeft size={15} />
              </button>

              <button
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded border hover:bg-slate-50 transition-colors disabled:opacity-40 cursor-pointer"
                style={{ borderColor: "var(--color-border-base)" }}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 4. View Bill Modal */}
      {viewingSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-2xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-[#348bdd] flex items-center justify-center shadow-2xs">
                  <FileText size={18} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
                    Counter Bill Details #{viewingSale.billNumber || viewingSale.orderNumber}
                  </h2>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {viewingSale.storeName} • {formatDateDDMMYYYY(viewingSale.deliveryDate)} {viewingSale.deliveryTime}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setViewingSale(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              {/* Customer Banner */}
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Customer</span>
                  <div className="font-semibold text-slate-900 text-xs">
                    {viewingSale.customerName || "Walk-In Customer"}
                  </div>
                </div>
                {viewingSale.customerPhone && (
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 font-mono uppercase">Masked Phone</span>
                    <div className="font-mono text-slate-700 font-medium">
                      {maskPhoneNumber(viewingSale.customerPhone)}
                    </div>
                  </div>
                )}
              </div>

              {/* Items List */}
              <div>
                <div className="text-[11px] font-mono text-slate-500 uppercase mb-1.5">
                  Items Purchased ({viewingSale.items?.length || 0})
                </div>
                <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                  {viewingSale.items?.map((item, i) => (
                    <div key={i} className="p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{item.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          ₹{item.rate} / {item.unit}
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="text-slate-600">{item.quantity} {item.unit}</div>
                        <div className="font-bold text-slate-900">₹{item.totalAmount.toFixed(2)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Additional Attachments List */}
              {(viewingSale.additionalAttachments || []).length > 0 && (
                <div>
                  <div className="text-[11px] font-mono text-slate-500 uppercase mb-1.5 flex items-center gap-1.5">
                    <Sparkles size={12} className="text-[#348bdd]" />
                    <span>Additional Attachments ({viewingSale.additionalAttachments?.length || 0})</span>
                  </div>
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                    {viewingSale.additionalAttachments?.map((att, i) => (
                      <div key={att.id || i} className="p-2.5 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase shrink-0 ${
                              att.type === "box"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-sky-100 text-sky-800"
                            }`}
                          >
                            {att.type}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{att.name}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              ₹{Number(att.rate || 0).toFixed(2)} / pc
                            </div>
                          </div>
                        </div>
                        <div className="text-right font-mono shrink-0 ml-2">
                          <div className="text-slate-600">{att.quantity} pc</div>
                          <div className="font-bold text-slate-900">₹{Number(att.totalAmount || 0).toFixed(2)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Financial Breakdown */}
              {(() => {
                const saleTax = getSaleTaxSummary(viewingSale);
                const bizGst = (viewingSale as any).gstNumber || gstConfig.gstNumber || "";
                const sweetsSubtotal =
                  viewingSale.itemsSubtotal !== undefined
                    ? Number(viewingSale.itemsSubtotal)
                    : Number(
                        (viewingSale.items || [])
                          .reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0)
                          .toFixed(2)
                      );
                const attachmentsTotal =
                  viewingSale.attachmentsTotal !== undefined
                    ? Number(viewingSale.attachmentsTotal)
                    : Number(
                        (viewingSale.additionalAttachments || [])
                          .reduce((sum, a) => sum + (Number(a.totalAmount) || 0), 0)
                          .toFixed(2)
                      );
                return (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 font-mono text-xs">
                    {bizGst && (
                      <div className="flex justify-between text-slate-500 text-[10px] pb-1 border-b border-slate-200">
                        <span>Supplier GSTIN:</span>
                        <span className="font-semibold text-slate-700">{bizGst}</span>
                      </div>
                    )}
                    {attachmentsTotal > 0 ? (
                      <>
                        <div className="flex justify-between text-slate-600">
                          <span>Sweets Subtotal:</span>
                          <span>₹{sweetsSubtotal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Attachments Total:</span>
                          <span>₹{attachmentsTotal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-700 font-medium">
                          <span>Bill Subtotal:</span>
                          <span>₹{saleTax.subtotal.toFixed(2)}</span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between text-slate-600">
                        <span>Items Subtotal:</span>
                        <span>₹{saleTax.subtotal.toFixed(2)}</span>
                      </div>
                    )}
                    {saleTax.discount > 0 && (
                      <div className="flex justify-between text-emerald-600">
                        <span>Discount:</span>
                        <span>-₹{saleTax.discount.toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-700 pt-1 border-t border-slate-200/70">
                      <span>Taxable Value:</span>
                      <span>₹{saleTax.taxableSubtotal.toFixed(2)}</span>
                    </div>
                    {saleTax.hasGst && (
                      <>
                        <div className="flex justify-between text-slate-500 text-[11px]">
                          <span>CGST ({saleTax.cgstPct}%):</span>
                          <span>₹{saleTax.cgst.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-500 text-[11px]">
                          <span>SGST ({saleTax.sgstPct}%):</span>
                          <span>₹{saleTax.sgst.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-700 text-[11px] font-medium">
                          <span>Total GST ({saleTax.gstPct}% {saleTax.gstType === "exclusive" ? "Excl." : "Incl."}):</span>
                          <span>₹{saleTax.totalGst.toFixed(2)}</span>
                        </div>
                      </>
                    )}
                    {Math.abs(saleTax.roundOff) >= 0.01 && (
                      <div className="flex justify-between text-slate-500 text-[11px]">
                        <span>Round Off:</span>
                        <span>
                          {saleTax.roundOff > 0 ? "+" : "-"}₹{Math.abs(saleTax.roundOff).toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-sm text-slate-900">
                      <span>Grand Total:</span>
                      <span className="text-[#348bdd]">₹{saleTax.grandTotal.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700 text-xs font-semibold">
                      <span>Amount Received:</span>
                      <span className="text-emerald-700 font-mono">
                        ₹{(viewingSale.receivedAmount !== undefined ? viewingSale.receivedAmount : saleTax.grandTotal).toFixed(2)}
                      </span>
                    </div>
                    {viewingSale.balanceAmount !== undefined && Number(viewingSale.balanceAmount) > 0 && (
                      <div className="flex justify-between text-rose-700 text-xs font-bold pt-1 border-t border-rose-100">
                        <span>Balance Due (Unpaid):</span>
                        <span className="font-mono">₹{Number(viewingSale.balanceAmount).toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-500 text-[11px] pt-1">
                      <span>Payment Status:</span>
                      <span
                        className={`font-semibold px-2 py-0.5 rounded text-[10px] ${
                          viewingSale.paymentStatus === "Unpaid"
                            ? "bg-rose-100 text-rose-800 border border-rose-200"
                            : viewingSale.paymentStatus === "Partial"
                            ? "bg-amber-100 text-amber-800 border border-amber-200"
                            : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        }`}
                      >
                        {viewingSale.paymentStatus || "Done"}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500 text-[11px]">
                      <span>Payment Mode:</span>
                      <span className="font-semibold text-slate-800">{viewingSale.paymentMethod}</span>
                    </div>
                    {viewingSale.paymentMethod === "Split" && viewingSale.splitDetails && (
                      <div className="text-[10px] text-slate-600 bg-white px-2 py-1 rounded border border-slate-200 flex items-center justify-between">
                        <span>Cash: ₹{viewingSale.splitDetails.cash || 0}</span>
                        <span>UPI: ₹{viewingSale.splitDetails.upi || 0}</span>
                        <span>Card: ₹{viewingSale.splitDetails.card || 0}</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Payment History Timeline */}
              {viewingSale.paymentHistory && viewingSale.paymentHistory.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-mono text-slate-500 uppercase flex items-center justify-between">
                    <span>Payment History ({viewingSale.paymentHistory.length})</span>
                    <Clock size={12} className="text-slate-400" />
                  </div>
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 bg-slate-50/50">
                    {viewingSale.paymentHistory.map((inst, hIdx) => (
                      <div key={hIdx} className="p-2.5 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-slate-800">
                            ₹{inst.amount.toFixed(2)}{" "}
                            <span className="text-[11px] font-normal text-slate-500">
                              via {inst.paymentMethod}
                            </span>
                          </div>
                          {inst.note && (
                            <div className="text-[10px] text-slate-400 mt-0.5">{inst.note}</div>
                          )}
                        </div>
                        <div className="text-right text-[10px] font-mono text-slate-500">
                          {inst.date ? formatDateDDMMYYYY(inst.date.split("T")[0]) : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Collect Due Payment Form */}
              {viewingSale.balanceAmount !== undefined && Number(viewingSale.balanceAmount) > 0 && (
                <div className="p-3 rounded-xl border border-rose-200 bg-rose-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                      <Coins size={14} className="text-rose-600" />
                      Collect Due Payment (Balance: ₹{viewingSale.balanceAmount})
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-slate-600 font-medium block mb-1">
                        Amount to Collect (₹)
                      </label>
                      <input
                        type="number"
                        min="1"
                        max={viewingSale.balanceAmount}
                        step="any"
                        value={collectAmount}
                        onChange={(e) => setCollectAmount(e.target.value)}
                        className="w-full px-2.5 py-1 text-xs border border-rose-300 rounded-lg bg-white font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-rose-500 shadow-2xs"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-600 font-medium block mb-1">
                        Payment Method
                      </label>
                      <div className="grid grid-cols-3 gap-1">
                        {(["Cash", "UPI", "Card"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setCollectPaymentMode(m)}
                            className={`py-1 text-[10px] font-semibold rounded border cursor-pointer transition-colors ${
                              collectPaymentMode === m
                                ? "bg-rose-600 text-white border-rose-600 shadow-2xs font-bold"
                                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isCollecting || !collectAmount || Number(collectAmount) <= 0}
                    onClick={handleCollectDuePayment}
                    className="w-full py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-[0.99] disabled:opacity-50 text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    {isCollecting ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        <span>Recording Payment...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={13} />
                        <span>Record Payment of ₹{collectAmount || 0}</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleReprintReceipt(viewingSale)}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-xs font-semibold cursor-pointer shadow-2xs"
                >
                  <Printer size={13} />
                  <span>Reprint Receipt Slip</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportSingleBillExcel(viewingSale)}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer shadow-2xs"
                  title="Export Bill to Excel (.xlsx)"
                >
                  <Download size={13} className="text-[#348bdd]" />
                  <span>Export Bill</span>
                </button>

                {isSuperAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOpenEditSale(viewingSale)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-medium cursor-pointer shadow-2xs"
                      title="Edit Bill (Super Admin)"
                    >
                      <Edit2 size={13} />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingSale(viewingSale)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium cursor-pointer shadow-2xs"
                      title="Delete Bill (Super Admin)"
                    >
                      <Trash2 size={13} />
                      <span>Delete</span>
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setViewingSale(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-medium cursor-pointer hover:bg-slate-100"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin: Edit Bill Modal */}
      {isSuperAdmin && editingSale && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => !isSavingEdit && setEditingSale(null)}
        >
          <div
            className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-mono font-semibold uppercase">
                    Super Admin
                  </span>
                  <h3 className="text-base font-bold text-slate-900">
                    Edit Bill #{editingSale.billNumber || editingSale.orderNumber}
                  </h3>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {editingSale.storeName} • {formatDateDDMMYYYY(editingSale.deliveryDate)} {editingSale.deliveryTime}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSavingEdit && setEditingSale(null)}
                className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 text-xs overflow-y-auto flex-1">
              {/* Customer Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                    Customer Name
                  </label>
                  <input
                    type="text"
                    value={editCustomerName}
                    onChange={(e) => setEditCustomerName(e.target.value)}
                    placeholder="Walk-In Customer"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs focus:outline-none focus:border-[#348bdd]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                    Customer Phone
                  </label>
                  <input
                    type="text"
                    value={editCustomerPhone}
                    onChange={(e) => setEditCustomerPhone(e.target.value)}
                    placeholder="Optional phone"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-mono focus:outline-none focus:border-[#348bdd]"
                  />
                </div>
              </div>

              {/* Items Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase text-slate-500">
                    Bill Items ({editItems.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowEditAddItemForm((v) => !v)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#348bdd]/30 bg-[#348bdd]/5 text-[#348bdd] text-[11px] font-medium hover:bg-[#348bdd]/10 cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>Add Item</span>
                  </button>
                </div>

                {showEditAddItemForm && (
                  <div className="p-3 rounded-xl border border-[#348bdd]/30 bg-sky-50/40 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="col-span-2 sm:col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Item Name</label>
                        <input
                          type="text"
                          value={newItemName}
                          onChange={(e) => setNewItemName(e.target.value)}
                          placeholder="e.g. Kaju Katli"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#348bdd]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Unit</label>
                        <select
                          value={newItemUnit}
                          onChange={(e) => setNewItemUnit(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#348bdd]"
                        >
                          <option value="KG">KG</option>
                          <option value="piece">piece</option>
                          <option value="box">box</option>
                          <option value="pkt">pkt</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Qty</label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={newItemQty}
                          onChange={(e) => setNewItemQty(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono focus:outline-none focus:border-[#348bdd]"
                        />
                      </div>
                    </div>
                    <div className="flex items-end justify-between gap-2">
                      <div className="w-36">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Rate (₹)</label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={newItemRate}
                          onChange={(e) => setNewItemRate(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono focus:outline-none focus:border-[#348bdd]"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowEditAddItemForm(false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-[11px] font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleAddCustomItemInEdit}
                          className="px-3 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-[11px] font-medium cursor-pointer"
                        >
                          Add to Bill
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                  {editItems.length === 0 ? (
                    <div className="p-4 text-center text-slate-400">No sweet items in this bill.</div>
                  ) : (
                    editItems.map((item) => (
                      <div key={item.id} className="p-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">Unit: {item.unit}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="w-20">
                            <label className="block text-[9px] text-slate-400 font-mono">QTY</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={item.quantity}
                              onChange={(e) => {
                                const qty = Math.max(0, Number(e.target.value) || 0);
                                setEditItems((prev) =>
                                  prev.map((it) =>
                                    it.id === item.id
                                      ? { ...it, quantity: qty, totalAmount: Number((qty * it.rate).toFixed(2)) }
                                      : it
                                  )
                                );
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-200 font-mono text-xs focus:outline-none focus:border-[#348bdd]"
                            />
                          </div>
                          <div className="w-24">
                            <label className="block text-[9px] text-slate-400 font-mono">RATE (₹)</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={item.rate}
                              onChange={(e) => {
                                const rate = Math.max(0, Number(e.target.value) || 0);
                                setEditItems((prev) =>
                                  prev.map((it) =>
                                    it.id === item.id
                                      ? { ...it, rate, totalAmount: Number((it.quantity * rate).toFixed(2)) }
                                      : it
                                  )
                                );
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-200 font-mono text-xs focus:outline-none focus:border-[#348bdd]"
                            />
                          </div>
                          <div className="w-20 text-right font-mono">
                            <div className="text-[9px] text-slate-400">TOTAL</div>
                            <div className="font-bold text-slate-900">₹{Number(item.totalAmount || 0).toFixed(2)}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setEditItems((prev) => prev.filter((it) => it.id !== item.id))}
                            className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Remove item"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Additional Attachments Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase text-slate-500 flex items-center gap-1.5">
                    <Sparkles size={12} className="text-[#348bdd]" />
                    <span>Additional Attachments ({editAttachments.length})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetAttForm("box");
                      setShowEditAttForm((v) => !v);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#348bdd]/30 bg-[#348bdd]/5 text-[#348bdd] text-[11px] font-medium hover:bg-[#348bdd]/10 cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>Add Attachment</span>
                  </button>
                </div>

                {showEditAttForm && (
                  <div className="p-3.5 rounded-xl border border-[#348bdd]/30 bg-sky-50/40 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-800">
                        {editingBillAttId ? "Edit Attachment" : "Add Attachment (Box / Sticker)"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(["box", "sticker"] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              setAttFormType(t);
                              setAttFormUtilityId("");
                            }}
                            className={`px-2.5 py-0.5 rounded text-[11px] font-medium capitalize cursor-pointer border ${
                              attFormType === t
                                ? "bg-[#348bdd] text-white border-[#348bdd]"
                                : "bg-white text-slate-600 border-slate-200"
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>

                    {availableUtilities.filter((u) => u.type === attFormType).length > 0 && (
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">
                          Select Utility Item (or type custom below)
                        </label>
                        <select
                          value={attFormUtilityId}
                          onChange={(e) => {
                            const uid = e.target.value;
                            setAttFormUtilityId(uid);
                            const found = availableUtilities.find((u) => u.id === uid);
                            if (found) {
                              setAttFormName(found.name);
                              setAttFormRate(String(found.price || 0));
                            }
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#348bdd]"
                        >
                          <option value="">-- Custom / Select {attFormType} --</option>
                          {availableUtilities
                            .filter((u) => u.type === attFormType)
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name} (₹{u.price})
                              </option>
                            ))}
                        </select>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Name</label>
                        <input
                          type="text"
                          value={attFormName}
                          onChange={(e) => setAttFormName(e.target.value)}
                          placeholder="Attachment name"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#348bdd]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Qty (pc)</label>
                        <input
                          type="number"
                          step="any"
                          min="1"
                          value={attFormQty}
                          onChange={(e) => setAttFormQty(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono focus:outline-none focus:border-[#348bdd]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Rate (₹)</label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={attFormRate}
                          onChange={(e) => setAttFormRate(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono focus:outline-none focus:border-[#348bdd]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowEditAttForm(false);
                          resetAttForm();
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-[11px] font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveAttachmentInEdit}
                        className="px-3.5 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-[11px] font-medium cursor-pointer"
                      >
                        {editingBillAttId ? "Update Attachment" : "Add Attachment"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                  {editAttachments.length === 0 ? (
                    <div className="p-3 text-center text-slate-400">
                      No additional attachments on this bill.
                    </div>
                  ) : (
                    editAttachments.map((att) => (
                      <div key={att.id} className="p-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase shrink-0 ${
                              att.type === "box"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-sky-100 text-sky-800"
                            }`}
                          >
                            {att.type}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{att.name}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {att.quantity} pc × ₹{Number(att.rate || 0).toFixed(2)} ={" "}
                              <span className="text-slate-800 font-semibold">
                                ₹{Number(att.totalAmount || 0).toFixed(2)}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBillAttId(att.id);
                              setAttFormType(att.type);
                              setAttFormUtilityId(att.utilityId || "");
                              setAttFormName(att.name);
                              setAttFormQty(String(att.quantity));
                              setAttFormRate(String(att.rate));
                              setShowEditAttForm(true);
                            }}
                            className="p-1.5 rounded border border-amber-200 text-amber-600 hover:bg-amber-50 cursor-pointer"
                            title="Edit attachment"
                          >
                            <Edit2 size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                            className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Delete attachment"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Payment & Totals */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                      Discount (₹)
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={editDiscount}
                      onChange={(e) => setEditDiscount(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs focus:outline-none focus:border-[#348bdd]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                      Payment Method
                    </label>
                    <select
                      value={editPaymentMethod}
                      onChange={(e) => {
                        const mode = e.target.value;
                        setEditPaymentMethod(mode);
                        if (mode !== "Credit") {
                          setEditReceivedAmount(String(editFinancials.grandTotal));
                        }
                      }}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#348bdd]"
                    >
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="Card">Card</option>
                      <option value="Split">Split</option>
                      <option value="Credit">Unpaid / Credit</option>
                    </select>
                  </div>
                  {editPaymentMethod === "Credit" && (
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                        Received Amount (₹)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={editReceivedAmount}
                        onChange={(e) => setEditReceivedAmount(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs focus:outline-none focus:border-[#348bdd]"
                      />
                    </div>
                  )}
                  {editPaymentMethod === "Split" && (
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="block text-[9px] text-slate-500 font-mono">Cash</label>
                        <input
                          type="number"
                          value={editSplitCash}
                          onChange={(e) => setEditSplitCash(e.target.value)}
                          className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] text-slate-500 font-mono">UPI</label>
                        <input
                          type="number"
                          value={editSplitUpi}
                          onChange={(e) => setEditSplitUpi(e.target.value)}
                          className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] text-slate-500 font-mono">Card</label>
                        <input
                          type="number"
                          value={editSplitCard}
                          onChange={(e) => setEditSplitCard(e.target.value)}
                          className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 font-mono text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Sweets Subtotal:</span>
                    <span>₹{editFinancials.itemsSubtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Attachments Total:</span>
                    <span>₹{editFinancials.attachmentsTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700 font-medium pt-1 border-t border-slate-200/70">
                    <span>Bill Subtotal:</span>
                    <span>₹{editFinancials.subtotal.toFixed(2)}</span>
                  </div>
                  {editFinancials.discount > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Discount:</span>
                      <span>-₹{editFinancials.discount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>Taxable Value:</span>
                    <span>₹{editFinancials.taxableSubtotal.toFixed(2)}</span>
                  </div>
                  {editFinancials.isGstEnabled && (
                    <div className="flex justify-between text-slate-500 text-[11px]">
                      <span>GST ({editFinancials.gstPct}% {editFinancials.gstType === "exclusive" ? "Excl." : "Incl."}):</span>
                      <span>₹{editFinancials.totalGst.toFixed(2)}</span>
                    </div>
                  )}
                  {Math.abs(editFinancials.roundOff) >= 0.01 && (
                    <div className="flex justify-between text-slate-500 text-[11px]">
                      <span>Round Off:</span>
                      <span>
                        {editFinancials.roundOff > 0 ? "+" : "-"}₹{Math.abs(editFinancials.roundOff).toFixed(2)}
                      </span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-sm text-slate-900">
                    <span>Grand Total:</span>
                    <span className="text-[#348bdd]">₹{editFinancials.grandTotal.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingSale(null)}
                className="px-4 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-medium cursor-pointer hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={handleSaveEditedBill}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-xs font-semibold cursor-pointer shadow-2xs disabled:opacity-50"
              >
                {isSavingEdit ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={13} />
                    <span>Save Bill Changes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin: Delete Bill Confirmation Modal */}
      <ConfirmationModal
        isOpen={isSuperAdmin && !!deletingSale}
        title="Delete Bill Permanently?"
        message={
          deletingSale
            ? `Are you sure you want to delete bill ${
                deletingSale.billNumber || deletingSale.orderNumber
              } (Grand Total: ₹${deletingSale.grandTotal})? This action cannot be undone.`
            : ""
        }
        confirmText="Delete Bill"
        cancelText="Cancel"
        isDeleting={isDeletingSale}
        onConfirm={handleConfirmDeleteSale}
        onCancel={() => !isDeletingSale && setDeletingSale(null)}
      />
    </div>
  );
}
