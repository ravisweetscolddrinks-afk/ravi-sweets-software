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
  Download,
  Receipt,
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

type ViewFormat = "a4" | "thermal";

/** Build a valid single-page PDF 1.4 containing a JPEG image at exact point dimensions. */
function buildPdfFromJpeg(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
  pageWidthPt: number,
  pageHeightPt: number
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  const pushStr = (s: string) => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    cursor += b.length;
  };

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  const startObj = (id: number) => {
    offsets[id] = cursor;
    pushStr(`${id} 0 obj\n`);
  };

  startObj(1);
  pushStr("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  startObj(2);
  pushStr("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  startObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(
      2
    )}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  startObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr("\nendstream\nendobj\n");

  const contentCmd = `q ${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(
    2
  )} 0 0 cm /Im0 Do Q\n`;
  startObj(5);
  pushStr(`<< /Length ${contentCmd.length} >>\nstream\n${contentCmd}endstream\nendobj\n`);

  const xrefOffset = cursor;
  pushStr("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  );

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

export default function PublicCustomerInvoicePage() {
  const params = useParams<{ billNumber: string }>();
  const billNumber = decodeURIComponent(params?.billNumber || "").trim();

  const [invoice, setInvoice] = useState<PublicInvoiceData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [viewFormat, setViewFormat] = useState<ViewFormat>("a4");
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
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

  const handleDownloadPdf = async () => {
    if (!invoice || isDownloading) return;
    setIsDownloading(true);

    try {
      const logoImg = await loadImage("/logo.png");
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas not supported");

      const items = invoice.items || [];
      const attachments = invoice.additionalAttachments || [];
      const dateDisplay = invoice.deliveryDate
        ? formatDateDDMMYYYY(invoice.deliveryDate)
        : "";

      let pageWidthPt = 595.28; // A4 width in pt
      let pageHeightPt = 841.89; // A4 height in pt

      if (viewFormat === "a4") {
        // High-res A4 (2x scale of 595x842 -> 1190x1684+)
        const scale = 2;
        const w = 595;
        const rowCount = items.length + attachments.length;
        const estimatedH = Math.max(842, 460 + rowCount * 28);
        const h = estimatedH;
        pageWidthPt = w;
        pageHeightPt = h;

        canvas.width = w * scale;
        canvas.height = h * scale;
        ctx.scale(scale, scale);

        // Background
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);

        // Header banner
        ctx.fillStyle = "#eff6ff";
        ctx.fillRect(0, 0, w, 124);
        ctx.strokeStyle = "#dbeafe";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, 124);
        ctx.lineTo(w, 124);
        ctx.stroke();

        let textX = 36;
        if (logoImg) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(36, 26, 56, 56);
          ctx.strokeStyle = "#e2e8f0";
          ctx.strokeRect(36, 26, 56, 56);
          ctx.drawImage(logoImg, 40, 30, 48, 48);
          textX = 104;
        }

        ctx.fillStyle = "#0f172a";
        ctx.font = "600 18px system-ui, -apple-system, sans-serif";
        ctx.fillText(bizProfile.tradeName, textX, 46);

        ctx.fillStyle = "#475569";
        ctx.font = "400 11px system-ui, -apple-system, sans-serif";
        ctx.fillText(bizProfile.address, textX, 64);
        if (bizProfile.phone) {
          ctx.fillText(`Ph: ${bizProfile.phone}`, textX, 80);
        }
        if (bizProfile.gstNumber) {
          ctx.fillText(`GSTIN: ${bizProfile.gstNumber}`, textX, 96);
        }

        // Right invoice meta
        ctx.textAlign = "right";
        ctx.fillStyle = "#1170d6";
        ctx.font = "700 13px system-ui, -apple-system, sans-serif";
        ctx.fillText(
          invoice.cgst > 0 || invoice.sgst > 0 ? "TAX INVOICE" : "INVOICE",
          w - 36,
          44
        );
        ctx.fillStyle = "#0f172a";
        ctx.font = "600 14px monospace";
        ctx.fillText(`#${invoice.billNumber}`, w - 36, 64);
        ctx.fillStyle = "#475569";
        ctx.font = "400 11px system-ui, -apple-system, sans-serif";
        ctx.fillText(
          `${dateDisplay}${invoice.deliveryTime ? " • " + invoice.deliveryTime : ""}`,
          w - 36,
          82
        );
        ctx.textAlign = "left";

        // Customer Box
        let y = 148;
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(36, y, w - 72, 62);
        ctx.strokeStyle = "#e2e8f0";
        ctx.strokeRect(36, y, w - 72, 62);

        ctx.fillStyle = "#94a3b8";
        ctx.font = "600 10px system-ui, -apple-system, sans-serif";
        ctx.fillText("BILLED TO", 48, y + 18);
        ctx.fillStyle = "#0f172a";
        ctx.font = "600 13px system-ui, -apple-system, sans-serif";
        ctx.fillText(invoice.customerName || "Walk-In Customer", 48, y + 36);
        ctx.fillStyle = "#475569";
        ctx.font = "400 11px system-ui, -apple-system, sans-serif";
        if (invoice.customerPhone) {
          ctx.fillText(invoice.customerPhone, 48, y + 52);
        }

        ctx.textAlign = "right";
        const paidLabel =
          invoice.paymentStatus ||
          (Number(invoice.balanceAmount || 0) <= 0 ? "Paid" : "Pending");
        ctx.fillStyle = paidLabel.toLowerCase() === "paid" ? "#047857" : "#b45309";
        ctx.font = "600 12px system-ui, -apple-system, sans-serif";
        ctx.fillText(`Status: ${paidLabel}`, w - 48, y + 28);
        if (invoice.paymentMethod) {
          ctx.fillStyle = "#475569";
          ctx.font = "400 11px system-ui, -apple-system, sans-serif";
          ctx.fillText(`Mode: ${invoice.paymentMethod}`, w - 48, y + 46);
        }
        ctx.textAlign = "left";

        // Table Header
        y = 234;
        ctx.fillStyle = "#f1f5f9";
        ctx.fillRect(36, y, w - 72, 26);
        ctx.fillStyle = "#475569";
        ctx.font = "600 10.5px system-ui, -apple-system, sans-serif";
        ctx.fillText("ITEM", 46, y + 17);
        ctx.textAlign = "right";
        ctx.fillText("QTY", 370, y + 17);
        ctx.fillText("RATE", 455, y + 17);
        ctx.fillText("AMOUNT", w - 46, y + 17);
        ctx.textAlign = "left";

        y += 30;
        ctx.font = "400 11px system-ui, -apple-system, sans-serif";

        const drawLine = (
          name: string,
          qtyStr: string,
          rateNum: number,
          amtNum: number
        ) => {
          ctx.fillStyle = "#0f172a";
          const trimmedName = name.length > 42 ? name.slice(0, 39) + "..." : name;
          ctx.fillText(trimmedName, 46, y + 14);
          ctx.textAlign = "right";
          ctx.fillStyle = "#334155";
          ctx.fillText(qtyStr, 370, y + 14);
          ctx.fillText(`₹${Number(rateNum || 0).toFixed(2)}`, 455, y + 14);
          ctx.fillStyle = "#0f172a";
          ctx.font = "600 11px system-ui, -apple-system, sans-serif";
          ctx.fillText(`₹${Number(amtNum || 0).toFixed(2)}`, w - 46, y + 14);
          ctx.font = "400 11px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "left";

          y += 24;
          ctx.strokeStyle = "#f1f5f9";
          ctx.beginPath();
          ctx.moveTo(36, y);
          ctx.lineTo(w - 36, y);
          ctx.stroke();
          y += 2;
        };

        items.forEach((it) =>
          drawLine(it.name, `${it.quantity} ${it.unit}`, it.rate, it.totalAmount)
        );
        attachments.forEach((att) =>
          drawLine(
            `${att.name} (${att.type || "Attachment"})`,
            String(att.quantity),
            att.rate,
            att.totalAmount
          )
        );

        // Totals
        y += 16;
        const drawTotalRow = (
          label: string,
          value: string,
          bold = false,
          color = "#334155"
        ) => {
          ctx.fillStyle = color;
          ctx.font = `${bold ? "700 13px" : "400 11.5px"} system-ui, -apple-system, sans-serif`;
          ctx.fillText(label, 355, y);
          ctx.textAlign = "right";
          ctx.fillText(value, w - 46, y);
          ctx.textAlign = "left";
          y += bold ? 24 : 18;
        };

        drawTotalRow("Subtotal", `₹${Number(invoice.subtotal || 0).toFixed(2)}`);
        if (Number(invoice.discount || 0) > 0) {
          drawTotalRow(
            "Discount",
            `-₹${Number(invoice.discount).toFixed(2)}`,
            false,
            "#047857"
          );
        }
        if (Number(invoice.cgst || 0) > 0) {
          drawTotalRow("CGST", `₹${Number(invoice.cgst).toFixed(2)}`);
        }
        if (Number(invoice.sgst || 0) > 0) {
          drawTotalRow("SGST", `₹${Number(invoice.sgst).toFixed(2)}`);
        }
        if (Number(invoice.roundOff || 0) !== 0) {
          drawTotalRow("Round Off", `₹${Number(invoice.roundOff).toFixed(2)}`);
        }

        ctx.strokeStyle = "#cbd5e1";
        ctx.beginPath();
        ctx.moveTo(355, y - 6);
        ctx.lineTo(w - 36, y - 6);
        ctx.stroke();
        y += 8;

        drawTotalRow(
          "Grand Total",
          `₹${Number(invoice.grandTotal || 0).toLocaleString("en-IN", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`,
          true,
          "#1170d6"
        );

        if (Number(invoice.balanceAmount || 0) > 0) {
          drawTotalRow("Received", `₹${Number(invoice.receivedAmount || 0).toFixed(2)}`);
          drawTotalRow(
            "Balance Due",
            `₹${Number(invoice.balanceAmount).toFixed(2)}`,
            true,
            "#dc2626"
          );
        }

        // Footer
        ctx.textAlign = "center";
        ctx.fillStyle = "#64748b";
        ctx.font = "400 11px system-ui, -apple-system, sans-serif";
        ctx.fillText(`Thank you for choosing ${bizProfile.tradeName}!`, w / 2, h - 32);
        ctx.textAlign = "left";
      } else {
        // Thermal 80mm Receipt (226pt wide -> 320px logical width at 2.5x scale)
        const scale = 2.5;
        const w = 320;
        const rowCount = items.length + attachments.length;
        const h = Math.max(460, 340 + rowCount * 32);
        pageWidthPt = 226.77; // 80mm in points
        pageHeightPt = (h / w) * pageWidthPt;

        canvas.width = w * scale;
        canvas.height = h * scale;
        ctx.scale(scale, scale);

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);

        let y = 22;
        ctx.textAlign = "center";
        ctx.fillStyle = "#0f172a";
        ctx.font = "700 15px monospace";
        ctx.fillText(bizProfile.tradeName, w / 2, y);
        y += 16;

        ctx.font = "400 10.5px monospace";
        ctx.fillStyle = "#334155";
        const addrLines = wrapTextLines(ctx, bizProfile.address, w - 32);
        addrLines.forEach((line) => {
          ctx.fillText(line, w / 2, y);
          y += 13;
        });
        if (bizProfile.phone) {
          ctx.fillText(`Ph: ${bizProfile.phone}`, w / 2, y);
          y += 13;
        }
        if (bizProfile.gstNumber) {
          ctx.fillText(`GSTIN: ${bizProfile.gstNumber}`, w / 2, y);
          y += 13;
        }

        const drawDashed = () => {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = "#94a3b8";
          ctx.beginPath();
          ctx.moveTo(14, y);
          ctx.lineTo(w - 14, y);
          ctx.stroke();
          ctx.restore();
          y += 14;
        };

        y += 4;
        drawDashed();

        ctx.font = "700 12px monospace";
        ctx.fillStyle = "#0f172a";
        ctx.fillText(
          invoice.cgst > 0 || invoice.sgst > 0 ? "TAX INVOICE" : "COUNTER BILL",
          w / 2,
          y
        );
        y += 16;

        ctx.textAlign = "left";
        ctx.font = "400 10.5px monospace";
        ctx.fillText(`Bill: #${invoice.billNumber}`, 14, y);
        ctx.textAlign = "right";
        ctx.fillText(dateDisplay, w - 14, y);
        y += 14;

        ctx.textAlign = "left";
        ctx.fillText(`Cust: ${invoice.customerName || "Walk-In"}`, 14, y);
        if (invoice.deliveryTime) {
          ctx.textAlign = "right";
          ctx.fillText(invoice.deliveryTime, w - 14, y);
        }
        y += 14;

        if (invoice.customerPhone) {
          ctx.textAlign = "left";
          ctx.fillText(`Ph: ${invoice.customerPhone}`, 14, y);
          y += 14;
        }

        drawDashed();

        ctx.font = "700 10.5px monospace";
        ctx.textAlign = "left";
        ctx.fillText("ITEM", 14, y);
        ctx.textAlign = "right";
        ctx.fillText("AMT", w - 14, y);
        y += 14;

        ctx.font = "400 10.5px monospace";
        const drawThermalRow = (name: string, detail: string, amt: number) => {
          ctx.textAlign = "left";
          ctx.fillStyle = "#0f172a";
          const shortName = name.length > 28 ? name.slice(0, 25) + "..." : name;
          ctx.fillText(shortName, 14, y);
          y += 13;
          ctx.fillStyle = "#475569";
          ctx.fillText(`  ${detail}`, 14, y);
          ctx.textAlign = "right";
          ctx.fillStyle = "#0f172a";
          ctx.fillText(`₹${Number(amt || 0).toFixed(2)}`, w - 14, y);
          y += 15;
        };

        items.forEach((it) =>
          drawThermalRow(
            it.name,
            `${it.quantity} ${it.unit} x ₹${Number(it.rate || 0).toFixed(2)}`,
            it.totalAmount
          )
        );
        attachments.forEach((att) =>
          drawThermalRow(
            att.name,
            `${att.quantity} x ₹${Number(att.rate || 0).toFixed(2)}`,
            att.totalAmount
          )
        );

        drawDashed();

        const drawTRow = (label: string, val: string, bold = false) => {
          ctx.font = `${bold ? "700 12.5px" : "400 10.5px"} monospace`;
          ctx.fillStyle = "#0f172a";
          ctx.textAlign = "left";
          ctx.fillText(label, 14, y);
          ctx.textAlign = "right";
          ctx.fillText(val, w - 14, y);
          y += bold ? 18 : 14;
        };

        drawTRow("Subtotal", `₹${Number(invoice.subtotal || 0).toFixed(2)}`);
        if (Number(invoice.discount || 0) > 0) {
          drawTRow("Discount", `-₹${Number(invoice.discount).toFixed(2)}`);
        }
        if (Number(invoice.cgst || 0) > 0) {
          drawTRow("CGST", `₹${Number(invoice.cgst).toFixed(2)}`);
        }
        if (Number(invoice.sgst || 0) > 0) {
          drawTRow("SGST", `₹${Number(invoice.sgst).toFixed(2)}`);
        }
        drawTRow(
          "TOTAL",
          `₹${Number(invoice.grandTotal || 0).toFixed(2)}`,
          true
        );

        if (invoice.paymentMethod) {
          drawTRow("Paid via", invoice.paymentMethod);
        }

        y += 4;
        drawDashed();
        ctx.textAlign = "center";
        ctx.font = "400 10.5px monospace";
        ctx.fillStyle = "#475569";
        ctx.fillText("Thank you! Visit Again!", w / 2, y);
      }

      // Convert canvas to JPEG bytes and wrap in PDF
      const dataUrl = canvas.toDataURL("image/jpeg", 0.94);
      const base64 = dataUrl.split(",")[1];
      const binary = atob(base64);
      const jpegBytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        jpegBytes[i] = binary.charCodeAt(i);
      }

      const pdfBytes = buildPdfFromJpeg(
        jpegBytes,
        canvas.width,
        canvas.height,
        pageWidthPt,
        pageHeightPt
      );
      const pdfBlob = new Blob([pdfBytes.buffer as ArrayBuffer], {
        type: "application/pdf",
      });
      const fileName = `Invoice-${invoice.billNumber}-${viewFormat === "a4" ? "A4" : "Thermal"}.pdf`;

      const ua = navigator.userAgent || "";
      const isIOS =
        /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

      // On iOS, native Share Sheet with File lets the user tap "Save to Files" reliably
      if (isIOS && typeof navigator.share === "function") {
        const file = new File([pdfBlob], fileName, { type: "application/pdf" });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: `Invoice #${invoice.billNumber}`,
            });
            return;
          } catch (shareErr: any) {
            if (shareErr?.name === "AbortError") return;
          }
        }
      }

      // Standard download for Android, Windows, Mac (and iOS fallback)
      const url = URL.createObjectURL(pdfBlob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      if (isIOS) {
        window.open(url, "_blank", "noopener");
      }
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      console.error("PDF download failed:", err);
      window.print();
    } finally {
      setIsDownloading(false);
    }
  };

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
    <div className="min-h-screen bg-slate-100/80 py-5 px-3 sm:px-6 print:bg-white print:p-0">
      <style jsx global>{`
        @media print {
          @page {
            size: ${viewFormat === "thermal" ? "80mm auto" : "A4 portrait"};
            margin: ${viewFormat === "thermal" ? "2mm" : "10mm"};
          }
        }
      `}</style>

      <div className="max-w-2xl mx-auto space-y-4">
        {/* Top Controls Bar: View Toggle (A4 / Thermal) + Download + Print */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 shadow-2xs print:hidden">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setViewFormat("a4")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-all ${
                viewFormat === "a4"
                  ? "bg-white text-[#1170d6] shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FileText size={13} />
              <span>A4 View</span>
            </button>
            <button
              type="button"
              onClick={() => setViewFormat("thermal")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-all ${
                viewFormat === "thermal"
                  ? "bg-white text-[#1170d6] shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Receipt size={13} />
              <span>Thermal View</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloading}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer shadow-2xs disabled:opacity-60"
            >
              {isDownloading ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Preparing...</span>
                </>
              ) : (
                <>
                  <Download size={13} />
                  <span>Download PDF</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1170d6] hover:bg-[#0d5eb5] text-white text-xs font-medium cursor-pointer shadow-2xs"
            >
              <Printer size={13} />
              <span>Print</span>
            </button>
          </div>
        </div>

        {/* Invoice Display: A4 View vs Thermal 80mm View */}
        {viewFormat === "a4" ? (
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
        ) : (
          /* Thermal 80mm Receipt View */
          <div className="flex justify-center">
            <div className="w-full max-w-[320px] bg-white border border-slate-200 rounded-xl shadow-sm p-4 font-mono text-[11.5px] text-slate-900 print:border-0 print:shadow-none print:rounded-none print:max-w-none print:w-[76mm]">
              <div className="text-center space-y-0.5 pb-3 border-b border-dashed border-slate-300">
                <div className="text-sm font-bold tracking-tight">
                  {bizProfile.tradeName}
                </div>
                <div className="text-[10.5px] text-slate-600">
                  {bizProfile.address}
                </div>
                {bizProfile.phone && (
                  <div className="text-[10.5px] text-slate-600">
                    Ph: {bizProfile.phone}
                  </div>
                )}
                {bizProfile.gstNumber && (
                  <div className="text-[10px] text-slate-600">
                    GSTIN: {bizProfile.gstNumber}
                  </div>
                )}
              </div>

              <div className="py-2.5 border-b border-dashed border-slate-300 space-y-1 text-[10.5px]">
                <div className="text-center font-bold text-xs">
                  {invoice.cgst > 0 || invoice.sgst > 0 ? "TAX INVOICE" : "COUNTER BILL"}
                </div>
                <div className="flex justify-between">
                  <span>Bill: #{invoice.billNumber}</span>
                  <span>
                    {invoice.deliveryDate ? formatDateDDMMYYYY(invoice.deliveryDate) : ""}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Cust: {invoice.customerName || "Walk-In"}</span>
                  <span>{invoice.deliveryTime || ""}</span>
                </div>
                {invoice.customerPhone && (
                  <div>Ph: {invoice.customerPhone}</div>
                )}
              </div>

              <div className="py-2.5 border-b border-dashed border-slate-300 space-y-2">
                <div className="flex justify-between font-bold text-[10.5px] text-slate-600">
                  <span>ITEM</span>
                  <span>AMT</span>
                </div>

                {(invoice.items || []).map((item, idx) => (
                  <div key={item.id || idx} className="space-y-0.5">
                    <div className="font-medium leading-tight">{item.name}</div>
                    <div className="flex justify-between text-[10.5px] text-slate-600 pl-2">
                      <span>
                        {item.quantity} {item.unit} x ₹{Number(item.rate || 0).toFixed(2)}
                      </span>
                      <span className="font-medium text-slate-900">
                        ₹{Number(item.totalAmount || 0).toFixed(2)}
                      </span>
                    </div>
                  </div>
                ))}

                {(invoice.additionalAttachments || []).map((att, idx) => (
                  <div key={`t-att-${idx}`} className="space-y-0.5">
                    <div className="leading-tight">{att.name}</div>
                    <div className="flex justify-between text-[10.5px] text-slate-600 pl-2">
                      <span>
                        {att.quantity} x ₹{Number(att.rate || 0).toFixed(2)}
                      </span>
                      <span className="font-medium text-slate-900">
                        ₹{Number(att.totalAmount || 0).toFixed(2)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="py-2.5 border-b border-dashed border-slate-300 space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>₹{Number(invoice.subtotal || 0).toFixed(2)}</span>
                </div>
                {Number(invoice.discount || 0) > 0 && (
                  <div className="flex justify-between">
                    <span>Discount</span>
                    <span>-₹{Number(invoice.discount).toFixed(2)}</span>
                  </div>
                )}
                {Number(invoice.cgst || 0) > 0 && (
                  <div className="flex justify-between">
                    <span>CGST</span>
                    <span>₹{Number(invoice.cgst).toFixed(2)}</span>
                  </div>
                )}
                {Number(invoice.sgst || 0) > 0 && (
                  <div className="flex justify-between">
                    <span>SGST</span>
                    <span>₹{Number(invoice.sgst).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm pt-1">
                  <span>TOTAL</span>
                  <span>₹{Number(invoice.grandTotal || 0).toFixed(2)}</span>
                </div>
                {invoice.paymentMethod && (
                  <div className="flex justify-between text-[10.5px] text-slate-600">
                    <span>Paid via</span>
                    <span>{invoice.paymentMethod}</span>
                  </div>
                )}
              </div>

              <div className="pt-3 text-center text-[10.5px] text-slate-600">
                Thank you! Visit Again!
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
