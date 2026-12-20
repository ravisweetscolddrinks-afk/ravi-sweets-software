"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  getDoc,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { formatDateDDMMYYYY } from "@/lib/dateUtils";
import {
  Loader2,
  Printer,
  FileText,
  Phone,
  MapPin,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

interface InvoiceItem {
  id?: string;
  name: string;
  unit: string;
  rate: number;
  quantity: number;
  totalAmount: number;
}

interface AttachmentItem {
  name: string;
  type?: string;
  quantity: number;
  rate: number;
  totalAmount: number;
}

interface PublicInvoiceData {
  id: string;
  billNumber: string;
  storeName?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  items: InvoiceItem[];
  additionalAttachments?: AttachmentItem[];
  attachmentsTotal?: number;
  itemsSubtotal?: number;
  subtotal: number;
  discount: number;
  taxableSubtotal?: number;
  cgst: number;
  sgst: number;
  roundOff?: number;
  grandTotal: number;
  receivedAmount?: number;
  balanceAmount?: number;
  paymentMethod?: string;
  paymentStatus?: string;
  deliveryDate?: string;
  deliveryTime?: string;
}

export default function PublicCustomerInvoicePage() {
  const params = useParams<{ billNumber: string }>();
  const billNumber = decodeURIComponent(params?.billNumber || "").trim();

  const [invoice, setInvoice] = useState<PublicInvoiceData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [bizProfile, setBizProfile] = useState({
    tradeName: "Ravi Sweets & Cold Drinks",
    legalName: "Ravi Sweets",
    phone: "",
    address: "Chirala, Andhra Pradesh",
    gstNumber: "",
  });

  useEffect(() => {
    if (!billNumber) {
      setErrorMsg("Invalid invoice number.");
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const loadInvoice = async () => {
      setIsLoading(true);
      setErrorMsg("");
      try {
        // Fetch business profile & GST settings (best-effort)
        try {
          const [bizSnap, gstSnap] = await Promise.all([
            getDoc(doc(db, "settings", "business_profile")),
            getDoc(doc(db, "settings", "gst")),
          ]);
          if (!cancelled) {
            const biz = bizSnap.exists() ? bizSnap.data() : {};
            const gst = gstSnap.exists() ? gstSnap.data() : {};
            const fullAddr = [biz.address, biz.city, biz.state, biz.pincode]
              .filter(Boolean)
              .join(", ");
            setBizProfile({
              tradeName: biz.tradeName || "Ravi Sweets & Cold Drinks",
              legalName: biz.legalName || "Ravi Sweets",
              phone: biz.phone || "",
              address: fullAddr || "Chirala, Andhra Pradesh",
              gstNumber: gst.gstNumber || "",
            });
          }
        } catch {
          // ignore settings read errors on public view
        }

        const q = query(
          collection(db, "walk_in_sales"),
          where("billNumber", "==", billNumber)
        );
        const snap = await getDocs(q);

        if (cancelled) return;

        if (snap.empty) {
          setErrorMsg(`Invoice #${billNumber} was not found.`);
          setInvoice(null);
        } else {
          const docSnap = snap.docs[0];
          setInvoice({
            id: docSnap.id,
            ...(docSnap.data() as Omit<PublicInvoiceData, "id">),
          });
        }
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(err?.message || "Failed to load invoice.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    loadInvoice();
    return () => {
      cancelled = true;
    };
  }, [billNumber]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <Loader2 size={28} className="animate-spin text-[#348bdd] mb-3" />
        <p className="text-sm text-slate-600">Loading invoice #{billNumber}...</p>
      </div>
    );
  }

  if (errorMsg || !invoice) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 text-center shadow-sm">
          <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center mx-auto mb-3">
            <AlertCircle size={24} />
          </div>
          <h1 className="text-base font-medium text-slate-900 mb-1">
            Invoice Not Found
          </h1>
          <p className="text-xs text-slate-500">
            {errorMsg || "The requested invoice could not be loaded."}
          </p>
        </div>
      </div>
    );
  }

  const isPaid =
    (invoice.paymentStatus || "").toLowerCase() === "paid" ||
    Number(invoice.balanceAmount || 0) <= 0;

  return (
    <div className="min-h-screen bg-slate-100/80 py-6 px-3 sm:px-6 print:bg-white print:p-0">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Top Action Bar (hidden when printing) */}
        <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-2xs print:hidden">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <FileText size={15} className="text-[#348bdd]" />
            <span>
              Invoice <strong className="font-mono text-slate-900">#{invoice.billNumber}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1170d6] hover:bg-[#0d5eb5] text-white text-xs font-medium cursor-pointer shadow-2xs"
          >
            <Printer size={14} />
            <span>Print / Save PDF</span>
          </button>
        </div>

        {/* Invoice Card */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden print:border-0 print:shadow-none print:rounded-none">
          {/* Header */}
          <div className="p-5 sm:p-6 border-b border-slate-200 bg-gradient-to-r from-[#ebf4fc]/60 to-white">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-xl border border-slate-200 bg-white p-1.5 shrink-0 flex items-center justify-center">
                  <img
                    src="/logo.png"
                    alt={bizProfile.tradeName}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <h1 className="text-lg font-medium text-slate-900">
                    {bizProfile.tradeName}
                  </h1>
                  <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                    <MapPin size={11} className="shrink-0" />
                    <span>{bizProfile.address}</span>
                  </p>
                  {bizProfile.phone && (
                    <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                      <Phone size={11} className="shrink-0" />
                      <span>{bizProfile.phone}</span>
                    </p>
                  )}
                  {bizProfile.gstNumber && (
                    <p className="text-[11px] font-mono text-slate-600 mt-1">
                      GSTIN: {bizProfile.gstNumber}
                    </p>
                  )}
                </div>
              </div>

              <div className="sm:text-right">
                <span className="inline-block px-2.5 py-1 rounded-md bg-[#eff6ff] border border-[#dbeafe] text-[#1d5f9f] text-[11px] font-mono font-medium uppercase">
                  {invoice.cgst > 0 || invoice.sgst > 0 ? "Tax Invoice" : "Invoice"}
                </span>
                <div className="text-sm font-mono font-medium text-slate-900 mt-1.5">
                  #{invoice.billNumber}
                </div>
                <div className="flex sm:justify-end items-center gap-2 text-xs text-slate-500 mt-1">
                  {invoice.deliveryDate && (
                    <span className="flex items-center gap-1">
                      <Calendar size={11} />
                      {formatDateDDMMYYYY(invoice.deliveryDate)}
                    </span>
                  )}
                  {invoice.deliveryTime && (
                    <span className="flex items-center gap-1">
                      <Clock size={11} />
                      {invoice.deliveryTime}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Customer & Payment Status */}
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                Billed To
              </div>
              <div className="text-sm font-medium text-slate-900 mt-0.5">
                {invoice.customerName || "Walk-In Customer"}
              </div>
              {invoice.customerPhone && (
                <div className="text-xs text-slate-600 font-mono mt-0.5">
                  {invoice.customerPhone}
                </div>
              )}
              {invoice.customerAddress && (
                <div className="text-xs text-slate-500 mt-0.5">
                  {invoice.customerAddress}
                </div>
              )}
            </div>

            <div className="sm:text-right">
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                  isPaid
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-amber-50 text-amber-700 border-amber-200"
                }`}
              >
                <CheckCircle2 size={13} />
                <span>{invoice.paymentStatus || (isPaid ? "Paid" : "Pending")}</span>
              </div>
              {invoice.paymentMethod && (
                <div className="text-xs text-slate-500 mt-1">
                  Mode: <strong className="text-slate-700">{invoice.paymentMethod}</strong>
                </div>
              )}
            </div>
          </div>

          {/* Items Table */}
          <div className="p-5 sm:p-6">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2 pr-3 font-medium">Item</th>
                    <th className="py-2 px-2 text-right font-medium">Qty</th>
                    <th className="py-2 px-2 text-right font-medium">Rate</th>
                    <th className="py-2 pl-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {(invoice.items || []).map((item, idx) => (
                    <tr key={item.id || idx}>
                      <td className="py-2.5 pr-3 text-slate-900 font-medium">
                        {item.name}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-700 whitespace-nowrap">
                        {item.quantity} {item.unit}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-700 whitespace-nowrap">
                        ₹{Number(item.rate || 0).toFixed(2)}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono font-medium text-slate-900 whitespace-nowrap">
                        ₹{Number(item.totalAmount || 0).toFixed(2)}
                      </td>
                    </tr>
                  ))}

                  {(invoice.additionalAttachments || []).map((att, idx) => (
                    <tr key={`att-${idx}`} className="bg-slate-50/40">
                      <td className="py-2 pr-3 text-slate-700">
                        {att.name}{" "}
                        <span className="text-[10px] text-slate-400">
                          ({att.type || "Attachment"})
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-700">
                        {att.quantity}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-700">
                        ₹{Number(att.rate || 0).toFixed(2)}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono font-medium text-slate-900">
                        ₹{Number(att.totalAmount || 0).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals Summary */}
            <div className="mt-5 pt-4 border-t border-slate-200 flex justify-end">
              <div className="w-full sm:w-64 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono">
                    ₹{Number(invoice.subtotal || 0).toFixed(2)}
                  </span>
                </div>
                {Number(invoice.discount || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="font-mono">
                      -₹{Number(invoice.discount).toFixed(2)}
                    </span>
                  </div>
                )}
                {Number(invoice.cgst || 0) > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>CGST</span>
                    <span className="font-mono">
                      ₹{Number(invoice.cgst).toFixed(2)}
                    </span>
                  </div>
                )}
                {Number(invoice.sgst || 0) > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>SGST</span>
                    <span className="font-mono">
                      ₹{Number(invoice.sgst).toFixed(2)}
                    </span>
                  </div>
                )}
                {Number(invoice.roundOff || 0) !== 0 && (
                  <div className="flex justify-between text-slate-500">
                    <span>Round Off</span>
                    <span className="font-mono">
                      ₹{Number(invoice.roundOff).toFixed(2)}
                    </span>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-medium text-slate-900">
                  <span>Grand Total</span>
                  <span className="font-mono text-[#1170d6]">
                    ₹{Number(invoice.grandTotal || 0).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>

                {Number(invoice.balanceAmount || 0) > 0 && (
                  <>
                    <div className="flex justify-between text-slate-600 pt-1">
                      <span>Received</span>
                      <span className="font-mono">
                        ₹{Number(invoice.receivedAmount || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-rose-600 font-medium">
                      <span>Balance Due</span>
                      <span className="font-mono">
                        ₹{Number(invoice.balanceAmount).toFixed(2)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 text-center text-xs text-slate-500">
            Thank you for choosing {bizProfile.tradeName}!
          </div>
        </div>
      </div>
    </div>
  );
}
