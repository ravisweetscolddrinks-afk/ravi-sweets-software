"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDocs,
  getCountFromServer,
  query,
  orderBy,
  serverTimestamp,
  Timestamp,
  onSnapshot,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/components/ToastProvider";
import OffcanvasDrawer from "@/components/OffcanvasDrawer";
import ConfirmationModal from "@/components/ConfirmationModal";
import ViewDetailsModal from "@/components/ViewDetailsModal";
import SearchableSelect from "@/components/SearchableSelect";
import * as XLSX from "xlsx";
import { SAMPLE_80_PRODUCTS } from "./sampleProductsData";
import RoundoffLogicTab from "./RoundoffLogicTab";
import { getOptimizedImageUrl } from "@/lib/imageUtils";
import {
  Plus,
  Search,
  Package,
  Eye,
  Edit2,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ArrowRight,
  Loader2,
  RotateCw,
  Upload,
  Image as ImageIcon,
  Star,
  FileSpreadsheet,
  X,
  Barcode,
  FolderTree,
  ExternalLink,
  Download,
  CheckCircle2,
  AlertCircle,
  FileUp,
  Scale,
  LayoutGrid,
  List,
} from "lucide-react";

export interface ProductItem {
  id: string;
  name: string;
  categoryId?: string;
  categoryName?: string;
  barcode: string;
  shortCode: string;
  unit: "piece" | "KG" | "litre" | string;
  amount: number;
  manufacturingUnitId: string;
  manufacturingUnitName: string;
  packingUnitId: string;
  packingUnitName: string;
  imageUrl?: string;
  costPerPiece?: number | string;
  piecesPerKg?: number | string;
  kgPerTray?: number | string;
  isFavourite?: boolean;
  showInWorksheet?: boolean;
  hasRoundOff?: boolean;
  createdAt?: any;
}

export interface ParsedProductRow {
  name: string;
  categoryName: string;
  barcode: string;
  shortCode: string;
  unit: "piece" | "KG" | "litre";
  amount: number;
  manufacturingUnitName: string;
  packingUnitName: string;
  imageUrl: string;
  costPerPiece: number | "";
  piecesPerKg: number | "";
  kgPerTray: number | "";
  isFavourite: boolean;
  showInWorksheet: boolean;
  isValid: boolean;
  validationError: string;
}

interface DropdownItem {
  id: string;
  name: string;
}

const PAGE_SIZE = 24;

const UNIT_OPTIONS = [
  { value: "piece", label: "Piece" },
  { value: "KG", label: "KG (Kilogram)" },
  { value: "litre", label: "Litre" },
];

export default function ProductsPage() {
  const { showToast } = useToast();

  // State
  const [activeMainTab, setActiveMainTab] = useState<"catalog" | "roundoff">("catalog");
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>("all");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<"card" | "table">("card");

  // Re-sequence Barcodes Modal State
  const [isResequenceModalOpen, setIsResequenceModalOpen] = useState<boolean>(false);
  const [isResequencing, setIsResequencing] = useState<boolean>(false);
  const [resequenceStartNumber, setResequenceStartNumber] = useState<number>(123102);

  // Dynamic dropdown collections
  const [categories, setCategories] = useState<DropdownItem[]>([]);
  const [manufacturingUnits, setManufacturingUnits] = useState<DropdownItem[]>([]);
  const [packingUnits, setPackingUnits] = useState<DropdownItem[]>([]);

  // Drawer & Modals state
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [viewingProduct, setViewingProduct] = useState<ProductItem | null>(null);
  const [deletingProduct, setDeletingProduct] = useState<ProductItem | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Bulk Upload Modal State
  const [isBulkModalOpen, setIsBulkModalOpen] = useState<boolean>(false);
  const [isBulkUploading, setIsBulkUploading] = useState<boolean>(false);
  const [bulkFileName, setBulkFileName] = useState<string>("");
  const [parsedProducts, setParsedProducts] = useState<ParsedProductRow[]>([]);
  const [bulkProgress, setBulkProgress] = useState<{
    current: number;
    total: number;
    currentName: string;
  }>({
    current: 0,
    total: 0,
    currentName: "",
  });

  // Form fields - NO preselected default values
  const [formData, setFormData] = useState({
    name: "",
    categoryId: "",
    barcode: "",
    shortCode: "",
    unit: "" as "piece" | "KG" | "litre" | "",
    amount: "" as number | "",
    manufacturingUnitId: "",
    packingUnitId: "",
    costPerPiece: "" as number | string,
    piecesPerKg: "" as number | string,
    kgPerTray: "" as number | string,
    isFavourite: false,
    showInWorksheet: false,
  });

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>("");
  const [formErrors, setFormErrors] = useState<{ [key: string]: string }>({});

  // Manual refresh helper
  const fetchProductsData = useCallback(async () => {
    setIsLoading(true);
    try {
      const q = query(collection(db, "products"), orderBy("createdAt", "desc"));
      const snapshot = await getDocs(q);
      const items: ProductItem[] = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...(docSnap.data() as Omit<ProductItem, "id">),
      }));
      setProducts(items);
      setTotalCount(items.length);
    } catch (err) {
      console.error("Refresh products error:", err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Realtime Listeners for Products & Dropdown Units
  useEffect(() => {
    setIsLoading(true);

    // Products Realtime Listener
    const prodCol = collection(db, "products");
    const q = query(prodCol, orderBy("createdAt", "desc"));
    const unsubProducts = onSnapshot(
      q,
      (snapshot) => {
        const itemsMap = new Map<string, ProductItem>();
        snapshot.docs.forEach((docSnap) => {
          itemsMap.set(docSnap.id, {
            id: docSnap.id,
            ...(docSnap.data() as Omit<ProductItem, "id">),
          });
        });
        const items = Array.from(itemsMap.values());
        setProducts(items);
        setTotalCount(items.length);
        setIsLoading(false);
      },
      (err) => {
        console.error("Realtime products error:", err);
        setIsLoading(false);
      }
    );

    // Categories Realtime Listener
    const unsubCats = onSnapshot(
      query(collection(db, "product_categories"), orderBy("name", "asc")),
      (catSnap) => {
        setCategories(
          catSnap.docs.map((d) => ({
            id: d.id,
            name: (d.data().name as string) || "Unnamed Category",
          }))
        );
      },
      (err) => console.warn("Realtime categories error:", err)
    );

    // Manufacturing Units Realtime Listener
    const unsubMfg = onSnapshot(
      query(collection(db, "manufacturing_units"), orderBy("name", "asc")),
      (mfgSnap) => {
        setManufacturingUnits(
          mfgSnap.docs.map((d) => ({
            id: d.id,
            name: (d.data().name as string) || "Unnamed Unit",
          }))
        );
      },
      (err) => console.warn("Realtime mfg units error:", err)
    );

    // Packing Units Realtime Listener
    const unsubPack = onSnapshot(
      query(collection(db, "packing_units"), orderBy("name", "asc")),
      (packSnap) => {
        setPackingUnits(
          packSnap.docs.map((d) => ({
            id: d.id,
            name: (d.data().name as string) || "Unnamed Unit",
          }))
        );
      },
      (err) => console.warn("Realtime packing units error:", err)
    );

    return () => {
      unsubProducts();
      unsubCats();
      unsubMfg();
      unsubPack();
    };
  }, []);

  // Deduplicated unique products list
  const uniqueProducts = useMemo(() => {
    const seen = new Set<string>();
    return products.filter((p) => {
      if (!p.id || seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [products]);

  // Combined Category Filter Options (from product_categories + any product categoryName)
  const categoryFilterOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; count: number }>();

    categories.forEach((cat) => {
      const key = cat.name.toLowerCase().trim();
      if (key && !map.has(key)) {
        map.set(key, { value: cat.name, label: cat.name, count: 0 });
      }
    });

    let uncategorizedCount = 0;
    uniqueProducts.forEach((p) => {
      const catName = (p.categoryName || "").trim();
      if (!catName) {
        uncategorizedCount++;
        return;
      }
      const key = catName.toLowerCase();
      if (map.has(key)) {
        map.get(key)!.count += 1;
      } else {
        map.set(key, { value: catName, label: catName, count: 1 });
      }
    });

    const sorted = Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
    if (uncategorizedCount > 0) {
      sorted.push({ value: "__uncategorized__", label: "Uncategorized", count: uncategorizedCount });
    }
    return sorted;
  }, [categories, uniqueProducts]);

  // Category + Search filtering
  const filteredProducts = useMemo(() => {
    return uniqueProducts.filter((p) => {
      // 1. Category filter
      if (selectedCategoryFilter !== "all") {
        const prodCatName = (p.categoryName || "").trim().toLowerCase();
        if (selectedCategoryFilter === "__uncategorized__") {
          if (prodCatName !== "") return false;
        } else {
          if (prodCatName !== selectedCategoryFilter.trim().toLowerCase()) return false;
        }
      }

      // 2. Search query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matches =
          (p.name || "").toLowerCase().includes(q) ||
          (p.barcode || "").toLowerCase().includes(q) ||
          (p.shortCode || "").toLowerCase().includes(q) ||
          (p.categoryName && p.categoryName.toLowerCase().includes(q)) ||
          (p.manufacturingUnitName && p.manufacturingUnitName.toLowerCase().includes(q)) ||
          (p.packingUnitName && p.packingUnitName.toLowerCase().includes(q));
        if (!matches) return false;
      }

      return true;
    });
  }, [uniqueProducts, selectedCategoryFilter, searchQuery]);

  // Paginated data (24 per page)
  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const paginatedProducts = useMemo(() => {
    const startIndex = (currentPage - 1) * PAGE_SIZE;
    return filteredProducts.slice(startIndex, startIndex + PAGE_SIZE);
  }, [filteredProducts, currentPage]);

  // Row selection handlers
  const handleToggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    setSelectedIds((prev) => {
      const allSelected = paginatedProducts.every((p) => prev.has(p.id));
      if (allSelected) {
        return new Set();
      } else {
        return new Set(paginatedProducts.map((p) => p.id));
      }
    });
  };

  // Toggle Favourite Status
  const handleToggleFavorite = async (e: React.MouseEvent, productId: string, currentFav?: boolean) => {
    e.stopPropagation();
    try {
      await updateDoc(doc(db, "products", productId), {
        isFavourite: !currentFav,
      });
      setProducts((prev) =>
        prev.map((p) => (p.id === productId ? { ...p, isFavourite: !currentFav } : p))
      );
      showToast(!currentFav ? "Pinned to favourites ⭐" : "Removed from favourites", "info");
    } catch (err: any) {
      showToast("Failed to update favourite: " + err.message, "error");
    }
  };

  // Helper: Find highest numeric barcode and return highest + 1 (starting at 123102)
  const getNextSequentialBarcode = (productList: { barcode?: string }[]) => {
    let maxCode = 123101;
    for (const p of productList) {
      const raw = String(p.barcode || "").trim();
      const num = parseInt(raw, 10);
      if (!isNaN(num) && num > maxCode) {
        maxCode = num;
      }
    }
    return String(maxCode + 1);
  };

  // Re-sequence all product barcodes sequentially starting from 123102
  const handleResequenceAllBarcodes = async () => {
    if (uniqueProducts.length === 0) {
      showToast("No products found to re-sequence", "error");
      return;
    }

    setIsResequencing(true);
    try {
      // Sort all unique products stably: by createdAt ascending, then name ascending
      const sorted = [...uniqueProducts].sort((a, b) => {
        const timeA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0;
        const timeB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0;
        if (timeA && timeB && timeA !== timeB) return timeA - timeB;
        return (a.name || "").localeCompare(b.name || "");
      });

      const startNum = Number(resequenceStartNumber) || 123102;
      const CHUNK_SIZE = 450;

      for (let i = 0; i < sorted.length; i += CHUNK_SIZE) {
        const chunk = sorted.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);

        chunk.forEach((prod, chunkIdx) => {
          const assignedBarcode = String(startNum + (i + chunkIdx));
          const prodRef = doc(db, "products", prod.id);
          batch.update(prodRef, {
            barcode: assignedBarcode,
            updatedAt: serverTimestamp(),
          });
        });

        await batch.commit();
      }

      // Update local state immediately so UI updates instantly
      const barcodeMap = new Map<string, string>();
      sorted.forEach((p, idx) => {
        barcodeMap.set(p.id, String(startNum + idx));
      });
      setProducts((prev) =>
        prev.map((p) => {
          const newCode = barcodeMap.get(p.id);
          return newCode ? { ...p, barcode: newCode } : p;
        })
      );

      const endNum = startNum + sorted.length - 1;
      showToast(
        `Successfully re-sequenced ${sorted.length} barcodes (${startNum} → ${endNum})! Next barcode will be ${endNum + 1}.`,
        "success"
      );
      setIsResequenceModalOpen(false);
    } catch (err: any) {
      console.error("Resequence barcodes error:", err);
      showToast("Failed to re-sequence barcodes: " + err.message, "error");
    } finally {
      setIsResequencing(false);
    }
  };

  // Open drawer for Add - pre-fills next sequential barcode (highest + 1)
  const handleOpenAdd = () => {
    setEditingProduct(null);
    const nextBarcode = getNextSequentialBarcode(products);
    setFormData({
      name: "",
      categoryId: "",
      barcode: nextBarcode,
      shortCode: "",
      unit: "",
      amount: "",
      manufacturingUnitId: "",
      packingUnitId: "",
      costPerPiece: "",
      piecesPerKg: "",
      kgPerTray: "",
      isFavourite: false,
      showInWorksheet: false,
    });
    setImageFile(null);
    setImagePreview("");
    setFormErrors({});
    setIsDrawerOpen(true);
  };

  // Open drawer for Edit
  const handleOpenEdit = (p: ProductItem) => {
    setEditingProduct(p);
    setFormData({
      name: p.name,
      categoryId: p.categoryId || "",
      barcode: p.barcode,
      shortCode: p.shortCode,
      unit: (p.unit as any) || "",
      amount: p.amount,
      manufacturingUnitId: p.manufacturingUnitId || "",
      packingUnitId: p.packingUnitId || "",
      costPerPiece: p.costPerPiece ?? "",
      piecesPerKg: p.piecesPerKg ?? "",
      kgPerTray: p.kgPerTray ?? "",
      isFavourite: !!p.isFavourite,
      showInWorksheet: !!p.showInWorksheet,
    });
    setImageFile(null);
    setImagePreview(p.imageUrl || "");
    setFormErrors({});
    setIsDrawerOpen(true);
  };

  // Image file change
  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    }
  };

  // Form Validation
  const validateForm = () => {
    const errors: { [key: string]: string } = {};
    if (!formData.name.trim()) errors.name = "Product Name is mandatory";
    if (!formData.categoryId) errors.categoryId = "Category selection is mandatory";
    if (!formData.barcode.trim() && editingProduct) errors.barcode = "Barcode is mandatory";
    if (!formData.shortCode.trim()) errors.shortCode = "Short Code is mandatory";
    if (!formData.unit) errors.unit = "Unit selection is mandatory";
    if (formData.amount === "" || Number(formData.amount) <= 0) {
      errors.amount = "Valid amount is mandatory";
    }
    if (!formData.manufacturingUnitId) {
      errors.manufacturingUnitId = "Manufacturing Unit is mandatory";
    }
    if (!formData.packingUnitId) {
      errors.packingUnitId = "Packing Unit is mandatory";
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // Upload image to ImageKit via API route
  const uploadToImageKit = async (file: File): Promise<string> => {
    const uploadData = new FormData();
    uploadData.append("file", file);

    const res = await fetch("/api/upload", {
      method: "POST",
      body: uploadData,
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.error || "ImageKit upload failed");
    }

    const data = await res.json();
    return data.url;
  };

  // Save Product (Add or Edit)
  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;

    setIsSubmitting(true);
    try {
      let finalImageUrl = editingProduct?.imageUrl || "";

      // If user selected a new image file, upload to ImageKit
      if (imageFile) {
        showToast("Uploading image to ImageKit...", "info");
        try {
          finalImageUrl = await uploadToImageKit(imageFile);
        } catch (uploadErr: any) {
          console.error("Image upload error:", uploadErr);
          showToast("Failed to upload image: " + uploadErr.message, "error");
          setIsSubmitting(false);
          return;
        }
      }

      // Resolve names from IDs
      const catName =
        categories.find((c) => c.id === formData.categoryId)?.name || "General Category";
      const mfgName =
        manufacturingUnits.find((m) => m.id === formData.manufacturingUnitId)?.name ||
        "Default Manufacturing Unit";
      const packName =
        packingUnits.find((p) => p.id === formData.packingUnitId)?.name ||
        "Default Packing Unit";

      // Auto-assign sequential barcode if adding new product and barcode is empty
      let finalBarcode = formData.barcode.trim();
      if (!editingProduct && !finalBarcode) {
        finalBarcode = getNextSequentialBarcode(products);
      }

      const productPayload = {
        name: formData.name.trim(),
        categoryId: formData.categoryId,
        categoryName: catName,
        barcode: finalBarcode || formData.barcode.trim(),
        shortCode: formData.shortCode.trim(),
        unit: formData.unit,
        amount: Number(formData.amount),
        manufacturingUnitId: formData.manufacturingUnitId,
        manufacturingUnitName: mfgName,
        packingUnitId: formData.packingUnitId,
        packingUnitName: packName,
        imageUrl: finalImageUrl,
        costPerPiece: formData.costPerPiece !== "" ? Number(formData.costPerPiece) : "",
        piecesPerKg: formData.piecesPerKg !== "" ? Number(formData.piecesPerKg) : "",
        kgPerTray: formData.kgPerTray !== "" ? Number(formData.kgPerTray) : "",
        isFavourite: formData.isFavourite,
        showInWorksheet: formData.showInWorksheet,
        updatedAt: serverTimestamp(),
      };

      if (editingProduct) {
        // Update product
        const prodRef = doc(db, "products", editingProduct.id);
        await updateDoc(prodRef, productPayload);

        setProducts((prev) =>
          prev.map((p) =>
            p.id === editingProduct.id
              ? {
                  ...p,
                  ...productPayload,
                }
              : p
          )
        );

        showToast(`Product "${formData.name.trim()}" updated successfully!`, "success");
      } else {
        // Add new product
        const prodCol = collection(db, "products");
        const docRef = await addDoc(prodCol, {
          ...productPayload,
          createdAt: serverTimestamp(),
        });

        const newProduct: ProductItem = {
          id: docRef.id,
          ...productPayload,
          createdAt: Timestamp.now(),
        };

        setProducts((prev) => [newProduct, ...prev.filter((p) => p.id !== newProduct.id)]);
        setTotalCount((prev) => prev + 1);

        showToast(`Product "${formData.name.trim()}" saved successfully!`, "success");
      }

      setIsDrawerOpen(false);
    } catch (err: any) {
      console.error("Save product error:", err);
      showToast("Error saving product: " + (err.message || "Unknown error"), "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete Product
  const handleConfirmDelete = async () => {
    if (!deletingProduct) return;

    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, "products", deletingProduct.id));

      setProducts((prev) => prev.filter((p) => p.id !== deletingProduct.id));
      setTotalCount((prev) => Math.max(0, prev - 1));

      showToast(`Product "${deletingProduct.name}" deleted successfully`, "info");
      setDeletingProduct(null);
    } catch (err: any) {
      console.error("Delete error:", err);
      showToast("Error deleting product: " + (err.message || "Unknown error"), "error");
    } finally {
      setIsDeleting(false);
    }
  };

  const formatDate = (ts: any) => {
    if (!ts) return "Just now";
    if (ts.toDate) {
      return ts.toDate().toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
    return "Recently";
  };

  // Export Products to Excel (.xlsx) with complete product data
  const handleExportProductsExcel = () => {
    try {
      const exportList = filteredProducts;
      if (exportList.length === 0) {
        showToast("No products available to export", "error");
        return;
      }

      const rows = exportList.map((p, index) => ({
        "S.No": index + 1,
        "Product Name": p.name || "",
        "Category Name": p.categoryName || "",
        "Barcode": p.barcode || "",
        "Short Code": p.shortCode || "",
        "Unit": p.unit || "",
        "Selling Price / Amount": Number(p.amount) || 0,
        "Manufacturing Unit Name": p.manufacturingUnitName || "",
        "Packing Unit Name": p.packingUnitName || "",
        "Cost Per Piece":
          p.costPerPiece !== undefined && p.costPerPiece !== ""
            ? Number(p.costPerPiece)
            : "",
        "Pieces Per KG":
          p.piecesPerKg !== undefined && p.piecesPerKg !== ""
            ? Number(p.piecesPerKg)
            : "",
        "KG Per Tray":
          p.kgPerTray !== undefined && p.kgPerTray !== ""
            ? Number(p.kgPerTray)
            : "",
        "Is Favourite": p.isFavourite ? "Yes" : "No",
        "Show in Worksheet": p.showInWorksheet ? "Yes" : "No",
        "Roundoff Enabled": p.hasRoundOff ? "Yes" : "No",
        "Image URL": p.imageUrl || "",
        "Created Date": formatDate(p.createdAt),
        "Product ID": p.id,
      }));

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet["!cols"] = [
        { wch: 7 },  // S.No
        { wch: 32 }, // Product Name
        { wch: 22 }, // Category Name
        { wch: 16 }, // Barcode
        { wch: 14 }, // Short Code
        { wch: 12 }, // Unit
        { wch: 22 }, // Selling Price / Amount
        { wch: 26 }, // Manufacturing Unit Name
        { wch: 24 }, // Packing Unit Name
        { wch: 15 }, // Cost Per Piece
        { wch: 15 }, // Pieces Per KG
        { wch: 14 }, // KG Per Tray
        { wch: 14 }, // Is Favourite
        { wch: 18 }, // Show in Worksheet
        { wch: 18 }, // Roundoff Enabled
        { wch: 36 }, // Image URL
        { wch: 16 }, // Created Date
        { wch: 24 }, // Product ID
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Products");

      const dateStamp = new Date().toISOString().split("T")[0];
      const safeCat =
        selectedCategoryFilter === "all"
          ? "All"
          : selectedCategoryFilter === "__uncategorized__"
          ? "Uncategorized"
          : selectedCategoryFilter.replace(/[^a-zA-Z0-9]+/g, "_");
      const fileName = `Ravi_Sweets_Products_${safeCat}_${dateStamp}.xlsx`;

      XLSX.writeFile(workbook, fileName);
      showToast(`Exported ${exportList.length} products to ${fileName}!`, "success");
    } catch (err: any) {
      console.error("Error exporting products Excel:", err);
      showToast("Failed to export products: " + (err.message || "Unknown error"), "error");
    }
  };

  // Download Sample Excel Template (80 Realistic Products)
  const handleDownloadSampleExcel = () => {
    try {
      const worksheet = XLSX.utils.json_to_sheet(SAMPLE_80_PRODUCTS);
      worksheet["!cols"] = [
        { wch: 34 }, // Product Name
        { wch: 22 }, // Category Name
        { wch: 14 }, // Barcode
        { wch: 14 }, // Short Code
        { wch: 22 }, // Unit
        { wch: 24 }, // Selling Price / Amount
        { wch: 26 }, // Manufacturing Unit Name
        { wch: 24 }, // Packing Unit Name
        { wch: 20 }, // Image URL
        { wch: 16 }, // Cost Per Piece
        { wch: 16 }, // Pieces Per KG
        { wch: 14 }, // KG Per Tray
        { wch: 20 }, // Is Favourite
        { wch: 24 }, // Show in Worksheet
      ];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Products Template");
      XLSX.writeFile(workbook, "Ravi_Sweets_Products_Template.xlsx");
      showToast("Downloaded sample Excel template with 80 products!", "success");
    } catch (err: any) {
      console.error("Error creating template:", err);
      showToast("Could not generate Excel template: " + err.message, "error");
    }
  };

  // Handle Excel/CSV file selection and parsing
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setBulkFileName(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const rawRows: any[] = XLSX.utils.sheet_to_json(ws);

        if (!rawRows || rawRows.length === 0) {
          showToast("The uploaded Excel file has no records", "error");
          setParsedProducts([]);
          return;
        }

        // Filter out completely blank rows where every single column is empty/whitespace
        const nonEmptyRows = rawRows.filter((r) =>
          Object.values(r).some(
            (v) => v !== null && v !== undefined && String(v).trim() !== ""
          )
        );
        const rowsToProcess = nonEmptyRows.length > 0 ? nonEmptyRows : rawRows;

        const parsed: ParsedProductRow[] = rowsToProcess.map((row) => {
          const getVal = (patterns: string[], exclude: string[] = []) => {
            // Priority 1: Exact match on sanitized key
            for (const key of Object.keys(row)) {
              const cleanKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
              if (exclude.some((ex) => cleanKey.includes(ex))) continue;
              for (const p of patterns) {
                if (cleanKey === p) return String(row[key] ?? "").trim();
              }
            }
            // Priority 2: Substring match
            for (const key of Object.keys(row)) {
              const cleanKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
              if (exclude.some((ex) => cleanKey.includes(ex))) continue;
              for (const p of patterns) {
                if (cleanKey.includes(p)) return String(row[key] ?? "").trim();
              }
            }
            return "";
          };

          const name = getVal(
            ["productname", "name", "itemname", "item"],
            ["short", "category", "unit", "mfg", "pack", "image"]
          );
          const categoryName = getVal(["categoryname", "category", "catname", "cat"]);
          const barcode = getVal(
            ["barcode", "barcodenumber", "code", "upc", "sku"],
            ["short"]
          );
          const shortCode =
            getVal(["shortcode", "short", "itemcode"], ["barcode"]) ||
            barcode ||
            (name ? name.slice(0, 4).toUpperCase() : "");

          const rawUnit = getVal(["unit", "measurementunit", "uom"]);
          let unit: "piece" | "KG" | "litre" = "KG";
          if (
            rawUnit.toLowerCase().includes("piece") ||
            rawUnit.toLowerCase().includes("pc")
          ) {
            unit = "piece";
          } else if (
            rawUnit.toLowerCase().includes("litre") ||
            rawUnit.toLowerCase().includes("ltr")
          ) {
            unit = "litre";
          } else if (rawUnit.toLowerCase().includes("kg")) {
            unit = "KG";
          }

          const rawAmount = getVal(
            ["sellingprice", "amount", "price", "rate", "mrp"],
            ["piece", "costperpiece", "mfg", "pack"]
          );
          const cleanAmountStr = rawAmount.replace(/[^0-9.]/g, "");
          const amount = cleanAmountStr ? Number(cleanAmountStr) || 0 : 0;

          const manufacturingUnitName =
            getVal(["manufacturingunitname", "manufacturingunit", "mfgunit", "mfg"], ["pack"]);
          const packingUnitName =
            getVal(["packingunitname", "packingunit", "packunit", "pack"], ["mfg"]);

          const rawImg = getVal(["imageurl", "image", "photo", "pic", "img"]);
          // User Requirement: "if no image use default image as product image"
          const imageUrl = rawImg && rawImg.startsWith("http") ? rawImg : "/logo.png";

          const rawCost = getVal(["costperpiece", "piececost"]);
          const costPerPiece = rawCost !== "" && !isNaN(Number(rawCost)) ? Number(rawCost) : "";

          const rawPcs = getVal(["piecesperkg", "pieceskg"]);
          const piecesPerKg = rawPcs !== "" && !isNaN(Number(rawPcs)) ? Number(rawPcs) : "";

          const rawTray = getVal(["kgpertray", "traykg"]);
          const kgPerTray = rawTray !== "" && !isNaN(Number(rawTray)) ? Number(rawTray) : "";

          const rawFav = getVal(["isfavourite", "favourite", "favorite"]);
          const isFavourite =
            rawFav.toLowerCase().includes("yes") ||
            rawFav.toLowerCase().includes("true") ||
            rawFav === "1";

          const rawWs = getVal(["showinworksheet", "worksheet"]);
          const showInWorksheet =
            rawWs.toLowerCase().includes("yes") ||
            rawWs.toLowerCase().includes("true") ||
            rawWs === "1";

          // User Requirement: Allow import even if values are empty!
          const isValid = true;
          const validationError = "";

          return {
            name,
            categoryName: categoryName || "",
            barcode,
            shortCode,
            unit,
            amount,
            manufacturingUnitName,
            packingUnitName,
            imageUrl,
            costPerPiece,
            piecesPerKg,
            kgPerTray,
            isFavourite,
            showInWorksheet,
            isValid,
            validationError,
          };
        });

        setParsedProducts(parsed);
        showToast(`Loaded ${parsed.length} products ready for import`, "info");
      } catch (err: any) {
        console.error("Excel parse error:", err);
        showToast("Failed to parse file: " + err.message, "error");
      }
    };
    reader.readAsBinaryString(file);
  };

  // Start Bulk Upload of Products to Firestore
  const handleStartBulkUpload = async () => {
    if (parsedProducts.length === 0) {
      showToast("No product rows to import", "error");
      return;
    }

    setIsBulkUploading(true);
    setBulkProgress({ current: 0, total: parsedProducts.length, currentName: "" });

    // Local caching maps for categories, mfg units, and packing units to minimize Firestore writes
    const catMap = new Map<string, { id: string; name: string }>();
    categories.forEach((c) => {
      if (c.name) catMap.set(c.name.toLowerCase().trim(), c);
    });

    const mfgMap = new Map<string, { id: string; name: string }>();
    manufacturingUnits.forEach((m) => {
      if (m.name) mfgMap.set(m.name.toLowerCase().trim(), m);
    });

    const packMap = new Map<string, { id: string; name: string }>();
    packingUnits.forEach((p) => {
      if (p.name) packMap.set(p.name.toLowerCase().trim(), p);
    });

    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < parsedProducts.length; i++) {
      const row = parsedProducts[i];
      setBulkProgress({
        current: i + 1,
        total: parsedProducts.length,
        currentName: row.name || `Product #${i + 1}`,
      });

      try {
        // Resolve or create Category (only if provided)
        let catId = "";
        let catName = (row.categoryName || "").trim();
        if (catName) {
          const cKey = catName.toLowerCase().trim();
          if (catMap.has(cKey)) {
            const matched = catMap.get(cKey)!;
            catId = matched.id;
            catName = matched.name;
          } else {
            try {
              const catDoc = await addDoc(collection(db, "product_categories"), {
                name: catName,
                createdAt: serverTimestamp(),
              });
              catId = catDoc.id;
              catMap.set(cKey, { id: catId, name: catName });
            } catch (e) {
              catId = categories[0]?.id || "";
              catName = categories[0]?.name || catName;
            }
          }
        }

        // Resolve or create Manufacturing Unit (only if provided)
        let mfgId = "";
        let mfgName = (row.manufacturingUnitName || "").trim();
        if (mfgName) {
          const mKey = mfgName.toLowerCase().trim();
          if (mfgMap.has(mKey)) {
            const matched = mfgMap.get(mKey)!;
            mfgId = matched.id;
            mfgName = matched.name;
          } else {
            try {
              const mfgDoc = await addDoc(collection(db, "manufacturing_units"), {
                name: mfgName,
                createdAt: serverTimestamp(),
              });
              mfgId = mfgDoc.id;
              mfgMap.set(mKey, { id: mfgId, name: mfgName });
            } catch (e) {
              mfgId = manufacturingUnits[0]?.id || "";
              mfgName = manufacturingUnits[0]?.name || mfgName;
            }
          }
        }

        // Resolve or create Packing Unit (only if provided)
        let packId = "";
        let packName = (row.packingUnitName || "").trim();
        if (packName) {
          const pKey = packName.toLowerCase().trim();
          if (packMap.has(pKey)) {
            const matched = packMap.get(pKey)!;
            packId = matched.id;
            packName = matched.name;
          } else {
            try {
              const packDoc = await addDoc(collection(db, "packing_units"), {
                name: packName,
                createdAt: serverTimestamp(),
              });
              packId = packDoc.id;
              packMap.set(pKey, { id: packId, name: packName });
            } catch (e) {
              packId = packingUnits[0]?.id || "";
              packName = packingUnits[0]?.name || packName;
            }
          }
        }

        // Add to products collection (allowing empty values as requested)
        await addDoc(collection(db, "products"), {
          name: (row.name || "").trim(),
          categoryId: catId,
          categoryName: catName,
          barcode: String(row.barcode || "").trim(),
          shortCode: String(row.shortCode || "").trim(),
          unit: row.unit || "",
          amount: Number(row.amount) || 0,
          manufacturingUnitId: mfgId,
          manufacturingUnitName: mfgName,
          packingUnitId: packId,
          packingUnitName: packName,
          imageUrl: row.imageUrl || "/logo.png",
          costPerPiece: row.costPerPiece !== "" ? Number(row.costPerPiece) : "",
          piecesPerKg: row.piecesPerKg !== "" ? Number(row.piecesPerKg) : "",
          kgPerTray: row.kgPerTray !== "" ? Number(row.kgPerTray) : "",
          isFavourite: !!row.isFavourite,
          showInWorksheet: !!row.showInWorksheet,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        successCount++;
      } catch (err: any) {
        console.error(`Error importing row for ${row.name}:`, err);
        failCount++;
      }
    }

    setIsBulkUploading(false);
    if (successCount > 0) {
      showToast(
        `Successfully imported ${successCount} products${failCount > 0 ? ` (${failCount} failed)` : ""}!`,
        "success"
      );
      setIsBulkModalOpen(false);
      setParsedProducts([]);
      setBulkFileName("");
      fetchProductsData();
    } else {
      showToast("Bulk upload failed. Please verify your file.", "error");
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
              <Package size={18} />
            </div>
            <h1
              className="text-2xl text-[var(--color-text-primary)] tracking-tight"
              style={{ fontWeight: 500 }}
            >
              Products
            </h1>
            <span
              className="px-2 py-0.5 text-xs rounded font-normal font-mono"
              style={{
                backgroundColor: "var(--color-bg-subtle)",
                border: "1px solid var(--color-border-base)",
                color: "var(--color-text-secondary)",
              }}
            >
              {totalCount} total
            </span>
          </div>
          <p
            className="text-xs mt-1"
            style={{ color: "var(--color-text-muted)" }}
          >
            Manage inventory catalogue, selling prices, barcodes, units, and manufacturing mappings.
          </p>
        </div>

        {/* Actions: Refresh, Bulk Upload & Add Product Button (Catalog Only) */}
        {activeMainTab === "catalog" && (
          <div className="flex items-center gap-2.5">
            <button
              onClick={fetchProductsData}
              title="Refresh list"
              disabled={isLoading}
              className="p-2 rounded-md border bg-white hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer"
              style={{
                borderColor: "var(--color-border-base)",
                color: "var(--color-text-secondary)",
              }}
            >
              <RotateCw size={15} className={isLoading ? "animate-spin" : ""} />
            </button>

            <button
              onClick={handleExportProductsExcel}
              disabled={isLoading || filteredProducts.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border font-normal cursor-pointer bg-white hover:bg-slate-50 transition-colors shadow-2xs border-slate-200 text-slate-700 disabled:opacity-50"
              title="Export Products to Excel (.xlsx)"
            >
              <Download size={14} className="text-[#348bdd]" />
              <span>
                Export Excel{selectedCategoryFilter !== "all" || searchQuery.trim() ? ` (${filteredProducts.length})` : ""}
              </span>
            </button>

            <button
              onClick={() => {
                setBulkFileName("");
                setParsedProducts([]);
                setIsBulkModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border font-normal cursor-pointer bg-white hover:bg-slate-50 transition-colors shadow-2xs border-slate-200 text-slate-700"
              title="Bulk Upload Products via Excel"
            >
              <FileSpreadsheet size={14} className="text-emerald-600" />
              <span>Bulk Upload</span>
            </button>

            {/* <button
              onClick={() => {
                setResequenceStartNumber(123102);
                setIsResequenceModalOpen(true);
              }}
              disabled={isLoading || products.length === 0 || isResequencing}
              className="flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border font-normal cursor-pointer bg-white hover:bg-slate-50 transition-colors shadow-2xs border-slate-200 text-slate-700 disabled:opacity-50"
              title="Re-sequence all product barcodes sequentially starting from 123102"
            >
              <Barcode size={14} className="text-[#348bdd]" />
              <span>Re-sequence Barcodes</span>
            </button> */}

            <button
              onClick={handleOpenAdd}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs rounded-md text-white transition-opacity hover:opacity-90 font-normal shadow-xs cursor-pointer"
              style={{ backgroundColor: "var(--color-brand-primary)" }}
            >
              <Plus size={15} />
              <span>Add Product</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Page Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setActiveMainTab("catalog")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-all cursor-pointer ${
            activeMainTab === "catalog"
              ? "border-[#348bdd] text-[#348bdd] font-semibold"
              : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300"
          }`}
        >
          <Package size={16} />
          <span>Products Catalog</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeMainTab === "catalog"
                ? "bg-blue-100 text-[#348bdd]"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            {totalCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveMainTab("roundoff")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-all cursor-pointer ${
            activeMainTab === "roundoff"
              ? "border-[#348bdd] text-[#348bdd] font-semibold"
              : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300"
          }`}
        >
          <Scale size={16} />
          <span>Roundoff Logic</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeMainTab === "roundoff"
                ? "bg-blue-100 text-[#348bdd]"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            Tolerance & Scale
          </span>
        </button>
      </div>

      {activeMainTab === "roundoff" ? (
        <RoundoffLogicTab />
      ) : (
        <>
          {/* Search and Filters Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-md border w-full sm:w-80 bg-white"
            style={{
              borderColor: "var(--color-border-base)",
            }}
          >
            <Search size={14} style={{ color: "var(--color-text-muted)" }} />
            <input
              type="text"
              placeholder="Search by name, barcode, code, category..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full text-xs bg-transparent focus:outline-none"
              style={{ color: "var(--color-text-primary)" }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setCurrentPage(1);
                }}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
                title="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Category Filter Dropdown */}
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-md border bg-white sm:w-64"
            style={{ borderColor: "var(--color-border-base)" }}
          >
            <FolderTree size={14} style={{ color: "var(--color-brand-primary)" }} className="shrink-0" />
            <select
              value={selectedCategoryFilter}
              onChange={(e) => {
                setSelectedCategoryFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full text-xs bg-transparent focus:outline-none cursor-pointer"
              style={{ color: "var(--color-text-primary)" }}
            >
              <option value="all">All Categories ({uniqueProducts.length})</option>
              {categoryFilterOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.count})
                </option>
              ))}
            </select>
          </div>

          {(selectedCategoryFilter !== "all" || searchQuery.trim()) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryFilter("all");
                setSearchQuery("");
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center gap-1 cursor-pointer transition-colors shrink-0"
            >
              <X size={12} />
              <span>Clear Filters</span>
            </button>
          )}
        </div>

        <div
          className="text-xs self-end sm:self-center shrink-0 flex items-center gap-3"
          style={{ color: "var(--color-text-muted)" }}
        >
          <span>Showing {paginatedProducts.length} of {filteredProducts.length} (Limit: 24/page)</span>

          {/* View Mode Switcher */}
          <div className="flex items-center p-0.5 rounded-lg border border-slate-200 bg-slate-50">
            <button
              type="button"
              onClick={() => setViewMode("card")}
              className={`p-1.5 rounded-md flex items-center gap-1 text-xs font-medium transition-all cursor-pointer ${
                viewMode === "card"
                  ? "bg-white text-[#348bdd] shadow-2xs font-semibold"
                  : "text-slate-500 hover:text-slate-800"
              }`}
              title="Card View"
            >
              <LayoutGrid size={14} />
              <span className="hidden sm:inline text-[11px]">Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`p-1.5 rounded-md flex items-center gap-1 text-xs font-medium transition-all cursor-pointer ${
                viewMode === "table"
                  ? "bg-white text-[#348bdd] shadow-2xs font-semibold"
                  : "text-slate-500 hover:text-slate-800"
              }`}
              title="Table View"
            >
              <List size={14} />
              <span className="hidden sm:inline text-[11px]">Table</span>
            </button>
          </div>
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
              Loading products from Firestore...
            </span>
          </div>
        ) : paginatedProducts.length === 0 ? (
          <div className="py-20 flex flex-col items-center justify-center text-center p-6">
            <div
              className="w-12 h-12 rounded-full flex items-center justify-center mb-3"
              style={{
                backgroundColor: "var(--color-bg-subtle)",
                color: "var(--color-text-muted)",
              }}
            >
              <Package size={22} />
            </div>
            <h3
              className="text-sm text-[var(--color-text-primary)]"
              style={{ fontWeight: 500 }}
            >
              {searchQuery || selectedCategoryFilter !== "all"
                ? "No matching products found"
                : "No products added yet"}
            </h3>
            <p className="text-xs mt-1 max-w-sm" style={{ color: "var(--color-text-muted)" }}>
              {searchQuery || selectedCategoryFilter !== "all"
                ? "Try selecting a different category or clearing the search filter."
                : "Get started by adding your first sweet or snack product."}
            </p>
            {!searchQuery && selectedCategoryFilter === "all" && (
              <button
                onClick={handleOpenAdd}
                className="mt-4 flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md text-white font-normal cursor-pointer"
                style={{ backgroundColor: "var(--color-brand-primary)" }}
              >
                <Plus size={14} />
                <span>Add Product Now</span>
              </button>
            )}
          </div>
        ) : viewMode === "card" ? (
          /* Card Type UI */
          <div className="p-4 sm:p-5 flex flex-col gap-4">
            {/* Top Bulk Selection Strip */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 select-none">
                <input
                  type="checkbox"
                  checked={
                    paginatedProducts.length > 0 &&
                    paginatedProducts.every((p) => selectedIds.has(p.id))
                  }
                  onChange={handleToggleSelectAll}
                  className="rounded border-slate-300 text-[#348bdd] focus:ring-0 cursor-pointer h-4 w-4"
                />
                <span className="font-medium text-xs">
                  Select All on Page ({paginatedProducts.length})
                </span>
              </label>

              {selectedIds.size > 0 && (
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#348bdd] text-[11px] font-mono font-medium border border-blue-200">
                    {selectedIds.size} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-[11px] text-slate-400 hover:text-slate-600 underline cursor-pointer"
                  >
                    Clear selection
                  </button>
                </div>
              )}
            </div>

            {/* Product Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {paginatedProducts.map((p) => {
                const isSelected = selectedIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    className={`perf-card-item bg-white rounded-xl border transition-colors flex flex-col justify-between overflow-hidden group hover:shadow-sm hover:border-[#348bdd]/60 relative ${
                      isSelected
                        ? "border-[#348bdd] ring-1 ring-[#348bdd] bg-blue-50/10 shadow-sm"
                        : "border-slate-200/90 shadow-2xs"
                    }`}
                  >
                    {/* Card Top: Image Area */}
                    <div className="relative w-full aspect-square bg-slate-50/80 border-b border-slate-100 flex items-center justify-center overflow-hidden p-2">
                      <img
                        src={getOptimizedImageUrl(p.imageUrl, 260) || "/logo.png"}
                        alt={p.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-contain"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = "/logo.png";
                        }}
                      />

                      {/* Top Left: Checkbox + Category */}
                      <div className="absolute top-2 left-2 flex items-center gap-1.5 z-10">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectRow(p.id)}
                          className="rounded border-slate-300 text-[#348bdd] focus:ring-0 cursor-pointer h-4 w-4 bg-white/95 shadow-xs"
                          title="Select product"
                        />
                        {p.categoryName && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/95 text-slate-700 border border-slate-200/80 shadow-2xs truncate max-w-[110px]">
                            {p.categoryName}
                          </span>
                        )}
                      </div>

                      {/* Top Right: Favourite & Worksheet */}
                      <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
                        <button
                          type="button"
                          onClick={(e) => handleToggleFavorite(e, p.id, p.isFavourite)}
                          title={p.isFavourite ? "Remove from favourites" : "Pin to favourites"}
                          className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                            p.isFavourite
                              ? "bg-amber-50 text-amber-500 border border-amber-400/40 shadow-2xs"
                              : "bg-white/95 text-slate-300 hover:text-amber-500 hover:bg-white shadow-2xs opacity-0 group-hover:opacity-100 border border-slate-200/60"
                          }`}
                        >
                          <Star
                            size={12}
                            className={p.isFavourite ? "fill-amber-500 stroke-amber-500" : "stroke-current"}
                          />
                        </button>
                        {p.showInWorksheet && (
                          <span
                            className="p-1 rounded-full bg-emerald-50 border border-emerald-400/30 text-emerald-600 shadow-2xs"
                            title="Included in Worksheet"
                          >
                            <FileSpreadsheet size={12} />
                          </span>
                        )}
                      </div>

                      {/* Quick View Button on Image Hover */}
                      <button
                        type="button"
                        onClick={() => setViewingProduct(p)}
                        className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-white/90 hover:bg-white text-slate-700 text-[10px] font-medium shadow-sm border border-slate-200/80 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 cursor-pointer"
                        title="View Details"
                      >
                        <Eye size={11} className="text-[#348bdd]" />
                        <span>View</span>
                      </button>
                    </div>

                    {/* Card Body */}
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <h3
                          className="font-semibold text-xs text-slate-900 group-hover:text-[#348bdd] transition-colors line-clamp-2 leading-tight"
                          title={p.name}
                        >
                          {p.name}
                        </h3>

                        {/* Barcode & Short Code Badges */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                          {p.shortCode && (
                            <span
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/70"
                              title="Short Code"
                            >
                              #{p.shortCode}
                            </span>
                          )}
                          {p.barcode && (
                            <span
                              className="px-1.5 py-0.5 rounded bg-blue-50 text-[#348bdd] border border-blue-100 flex items-center gap-1"
                              title="Barcode"
                            >
                              <Barcode size={10} />
                              <span>{p.barcode}</span>
                            </span>
                          )}
                        </div>

                        {/* Manufacturing & Packing Mapping */}
                        {(p.manufacturingUnitName || p.packingUnitName) && (
                          <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 font-mono">
                            {p.manufacturingUnitName && (
                              <span className="truncate" title={`Manufacturing: ${p.manufacturingUnitName}`}>
                                🏭 {p.manufacturingUnitName}
                              </span>
                            )}
                            {p.packingUnitName && (
                              <span className="truncate" title={`Packing: ${p.packingUnitName}`}>
                                📦 {p.packingUnitName}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Card Footer: Price & Action Buttons */}
                      <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-1">
                          <span className="text-base font-bold text-slate-900 font-mono">
                            ₹{Number(p.amount || 0).toFixed(2)}
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono">
                            /{p.unit || "piece"}
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleOpenEdit(p)}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-amber-50 text-slate-500 hover:text-amber-600 border border-slate-200/80 transition-colors cursor-pointer shadow-2xs"
                            title="Edit Product"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            onClick={() => setDeletingProduct(p)}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-200/80 transition-colors cursor-pointer shadow-2xs"
                            title="Delete Product"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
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
                  {/* Select All Checkbox */}
                  <th className="w-10 px-3 py-2 text-center bg-slate-50/50">
                    <input
                      type="checkbox"
                      checked={
                        paginatedProducts.length > 0 &&
                        paginatedProducts.every((p) => selectedIds.has(p.id))
                      }
                      onChange={handleToggleSelectAll}
                      className="rounded border-slate-300 text-[var(--color-brand-primary)] focus:ring-0 cursor-pointer h-3.5 w-3.5"
                    />
                  </th>

                  {/* ID */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">id</span>
                        <span className="text-[10px] font-mono text-slate-400">uuid</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Image */}
                  <th className="px-3 py-2 font-medium bg-slate-50/50 w-12 text-center">
                    <span className="font-medium text-slate-800">image</span>
                  </th>

                  {/* Name */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 min-w-[150px]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">name</span>
                        <span className="text-[10px] font-mono text-slate-400">text</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Category */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">category</span>
                        <span className="text-[10px] font-mono text-slate-400">text</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Barcode */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">barcode</span>
                        <span className="text-[10px] font-mono text-slate-400">varchar</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Short Code */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">short_code</span>
                        <span className="text-[10px] font-mono text-slate-400">varchar</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Unit */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">unit</span>
                        <span className="text-[10px] font-mono text-slate-400">varchar</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Amount / Price */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="font-medium text-slate-800">amount</span>
                      <span className="text-[10px] font-mono text-slate-400">numeric</span>
                    </div>
                  </th>

                  {/* Manufacturing Unit */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">mfg_unit</span>
                        <span className="text-[10px] font-mono text-slate-400">text</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Packing Unit */}
                  <th className="px-3.5 py-2 font-medium bg-slate-50/50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">packing_unit</span>
                        <span className="text-[10px] font-mono text-slate-400">text</span>
                      </div>
                      <ChevronDown size={12} className="text-slate-400 cursor-pointer hover:text-slate-600" />
                    </div>
                  </th>

                  {/* Flags (Favourite / Worksheet) */}
                  <th className="px-3 py-2 font-medium bg-slate-50/50 text-center w-16">
                    <span className="font-medium text-slate-800">flags</span>
                  </th>

                  {/* Actions */}
                  <th className="px-3 py-2 font-medium text-right bg-slate-50/50 w-28">
                    <div className="flex items-center justify-end gap-1">
                      <span className="font-medium text-slate-800">actions</span>
                      <span className="text-[10px] font-mono text-slate-400">menu</span>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {paginatedProducts.map((p) => {
                  const isSelected = selectedIds.has(p.id);
                  return (
                    <tr
                      key={p.id}
                      className={`divide-x divide-slate-200 transition-colors ${
                        isSelected
                          ? "bg-sky-50/60"
                          : "hover:bg-slate-50/80"
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectRow(p.id)}
                          className="rounded border-slate-300 text-[var(--color-brand-primary)] focus:ring-0 cursor-pointer h-3.5 w-3.5"
                        />
                      </td>

                      {/* ID with Arrow Button */}
                      <td className="px-3.5 py-2 font-mono text-[11px] text-slate-600">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate max-w-[100px]">{p.id}</span>
                          <button
                            onClick={() => setViewingProduct(p)}
                            className="w-5 h-5 rounded flex items-center justify-center bg-slate-100 hover:bg-sky-50 text-slate-500 hover:text-[#348bdd] border border-slate-200/70 transition-colors cursor-pointer"
                            title="View product details"
                          >
                            <ArrowRight size={11} />
                          </button>
                        </div>
                      </td>

                      {/* Image Thumbnail */}
                      <td className="px-2 py-1.5 text-center">
                        <img
                          src={getOptimizedImageUrl(p.imageUrl, 80) || "/logo.png"}
                          alt={p.name}
                          loading="lazy"
                          decoding="async"
                          className="w-7 h-7 rounded object-contain border border-slate-200 mx-auto bg-white p-0.5 shadow-2xs"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = "/logo.png";
                          }}
                        />
                      </td>

                      {/* Name */}
                      <td className="px-3.5 py-2 text-slate-900 font-medium">
                        {p.name || <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>}
                      </td>

                      {/* Category */}
                      <td className="px-3.5 py-2 text-slate-700 truncate max-w-[120px]">
                        {p.categoryName || <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>}
                      </td>

                      {/* Barcode */}
                      <td className="px-3.5 py-2 font-mono text-[11px] text-slate-700">
                        {p.barcode || <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>}
                      </td>

                      {/* Short Code */}
                      <td className="px-3.5 py-2 font-mono text-[11px] text-slate-700">
                        {p.shortCode || <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>}
                      </td>

                      {/* Unit */}
                      <td className="px-3.5 py-2 text-slate-700 font-mono text-[11px]">
                        {p.unit ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px]">
                            {p.unit}
                          </span>
                        ) : (
                          <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>
                        )}
                      </td>

                      {/* Amount / Price */}
                      <td className="px-3.5 py-2 text-right font-mono text-slate-900 font-medium">
                        ₹{Number(p.amount || 0).toFixed(2)}
                      </td>

                      {/* Manufacturing Unit */}
                      <td className="px-3.5 py-2 text-slate-700 truncate max-w-[120px]">
                        {p.manufacturingUnitName || <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>}
                      </td>

                      {/* Packing Unit */}
                      <td className="px-3.5 py-2 text-slate-700 truncate max-w-[120px]">
                        {p.packingUnitName || <span className="font-mono text-slate-300 italic text-[11px]">NULL</span>}
                      </td>

                      {/* Flags (Favourite / Worksheet) */}
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          {p.isFavourite && (
                            <span title="Favourite" className="text-amber-500">
                              <Star size={13} fill="currentColor" />
                            </span>
                          )}
                          {p.showInWorksheet && (
                            <span title="In Worksheet" className="text-emerald-600">
                              <FileSpreadsheet size={13} />
                            </span>
                          )}
                          {!p.isFavourite && !p.showInWorksheet && (
                            <span className="text-slate-300 font-mono text-[10px]">—</span>
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* View - Primary Blue */}
                          <button
                            onClick={() => setViewingProduct(p)}
                            className="w-7 h-7 rounded-md flex items-center justify-center transition-all bg-sky-50 text-[#348bdd] hover:bg-sky-100 hover:text-[#2377c8] border border-sky-100 cursor-pointer shadow-2xs"
                            title="View details"
                          >
                            <Eye size={13} />
                          </button>

                          {/* Edit - Amber */}
                          <button
                            onClick={() => handleOpenEdit(p)}
                            className="w-7 h-7 rounded-md flex items-center justify-center transition-all bg-amber-50 text-amber-600 hover:bg-amber-100 hover:text-amber-700 border border-amber-100 cursor-pointer shadow-2xs"
                            title="Edit"
                          >
                            <Edit2 size={13} />
                          </button>

                          {/* Delete - Rose */}
                          <button
                            onClick={() => setDeletingProduct(p)}
                            className="w-7 h-7 rounded-md flex items-center justify-center transition-all bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-700 border border-rose-100 cursor-pointer shadow-2xs"
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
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
        {!isLoading && filteredProducts.length > 0 && (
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
      </>
      )}

      {/* Offcanvas Drawer for Add / Edit Product */}
      <OffcanvasDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title={editingProduct ? "Edit Product" : "Add New Product"}
        subtitle={
          editingProduct
            ? `Update details for "${editingProduct.name}"`
            : "Fill in the product specifications to create a new record."
        }
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          {/* Product Image (Optional) */}
          <div>
            <label
              className="block text-xs uppercase tracking-wider mb-1.5"
              style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
            >
              Product Image <span className="text-slate-400 font-normal lowercase">(optional)</span>
            </label>

            <div className="flex items-center gap-3">
              {imagePreview ? (
                <div className="relative w-16 h-16 rounded-lg border border-slate-200 overflow-hidden shrink-0 group">
                  <img
                    src={imagePreview}
                    alt="Preview"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setImageFile(null);
                      setImagePreview("");
                    }}
                    className="absolute top-1 right-1 p-0.5 bg-black/60 rounded-full text-white hover:bg-red-600 transition-colors cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <label className="w-16 h-16 rounded-lg border-2 border-dashed border-slate-200 hover:border-[var(--color-brand-primary)] bg-slate-50/70 flex flex-col items-center justify-center cursor-pointer transition-colors shrink-0">
                  <Upload size={16} className="text-slate-400" />
                  <span className="text-[9px] text-slate-400 mt-0.5">Upload</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageChange}
                    className="hidden"
                  />
                </label>
              )}

              <div className="text-[11px] text-slate-500 leading-snug">
                Supported formats: JPG, PNG, WebP. Automatically hosted and optimized on ImageKit CDN upon saving.
              </div>
            </div>
          </div>

          <div className="border-t my-2" style={{ borderColor: "var(--color-border-subtle)" }} />

          {/* Mandatory Fields Group */}
          <div className="space-y-3">
            <div className="text-[11px] uppercase tracking-wider font-mono text-slate-400">
              Mandatory Details
            </div>

            {/* Name */}
            <div>
              <label
                className="block text-xs uppercase tracking-wider mb-1"
                style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
              >
                Product Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                placeholder="e.g. Kaju Katli (Special Pure Ghee)"
                value={formData.name}
                onChange={(e) => {
                  setFormData({ ...formData, name: e.target.value });
                  if (formErrors.name) setFormErrors({ ...formErrors, name: "" });
                }}
                className="w-full text-xs px-3 py-2 rounded-md border bg-white focus:outline-none focus:ring-1 focus:ring-[var(--color-brand-primary)]"
                style={{
                  borderColor: formErrors.name ? "#f87171" : "var(--color-border-base)",
                  color: "var(--color-text-primary)",
                }}
              />
              {formErrors.name && (
                <p className="text-[11px] text-red-500 mt-1">{formErrors.name}</p>
              )}
            </div>

            {/* Category Dropdown (Searchable, No preselected default) */}
            <div>
              <label
                className="block text-xs uppercase tracking-wider mb-1"
                style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
              >
                Category <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                options={categories.map((c) => ({
                  value: c.id,
                  label: c.name,
                }))}
                value={formData.categoryId}
                onChange={(val) => {
                  setFormData({ ...formData, categoryId: val });
                  if (formErrors.categoryId) setFormErrors({ ...formErrors, categoryId: "" });
                }}
                placeholder="Select Category..."
                error={formErrors.categoryId}
              />
            </div>

            {/* Barcode & Short Code */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    className="block text-xs uppercase tracking-wider"
                    style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                  >
                    Barcode <span className="text-red-500">*</span>
                  </label>
                  {!editingProduct && formData.barcode && (
                    <span className="text-[10px] font-mono text-[#348bdd] font-semibold">
                      (Next ID: #{formData.barcode})
                    </span>
                  )}
                </div>
                <div
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md border bg-white focus-within:ring-1 focus-within:ring-[var(--color-brand-primary)]"
                  style={{
                    borderColor: formErrors.barcode ? "#f87171" : "var(--color-border-base)",
                  }}
                >
                  <Barcode size={14} className="text-slate-400 shrink-0" />
                  <input
                    type="text"
                    placeholder="89012345678"
                    value={formData.barcode}
                    onChange={(e) => {
                      setFormData({ ...formData, barcode: e.target.value });
                      if (formErrors.barcode) setFormErrors({ ...formErrors, barcode: "" });
                    }}
                    className="w-full text-xs bg-transparent focus:outline-none font-mono"
                    style={{ color: "var(--color-text-primary)" }}
                  />
                </div>
                {formErrors.barcode && (
                  <p className="text-[11px] text-red-500 mt-1">{formErrors.barcode}</p>
                )}
              </div>

              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  Short Code <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="KK-01"
                  value={formData.shortCode}
                  onChange={(e) => {
                    setFormData({ ...formData, shortCode: e.target.value.toUpperCase() });
                    if (formErrors.shortCode) setFormErrors({ ...formErrors, shortCode: "" });
                  }}
                  className="w-full text-xs px-3 py-2 rounded-md border bg-white focus:outline-none focus:ring-1 focus:ring-[var(--color-brand-primary)] font-mono"
                  style={{
                    borderColor: formErrors.shortCode ? "#f87171" : "var(--color-border-base)",
                    color: "var(--color-text-primary)",
                  }}
                />
                {formErrors.shortCode && (
                  <p className="text-[11px] text-red-500 mt-1">{formErrors.shortCode}</p>
                )}
              </div>
            </div>

            {/* Unit & Amount */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  Unit <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  options={UNIT_OPTIONS}
                  value={formData.unit}
                  onChange={(val) => {
                    setFormData({ ...formData, unit: val as any });
                    if (formErrors.unit) setFormErrors({ ...formErrors, unit: "" });
                  }}
                  placeholder="Select Unit..."
                  error={formErrors.unit}
                />
              </div>

              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  Amount (₹) <span className="text-red-500">*</span>
                </label>
                <div
                  className="flex items-center gap-1 px-3 py-2 rounded-md border bg-white focus-within:ring-1 focus-within:ring-[var(--color-brand-primary)]"
                  style={{
                    borderColor: formErrors.amount ? "#f87171" : "var(--color-border-base)",
                  }}
                >
                  <span className="text-slate-400 text-xs">₹</span>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Enter amount"
                    value={formData.amount}
                    onWheel={(e) => (e.target as HTMLElement).blur()}
                    onChange={(e) => {
                      setFormData({
                        ...formData,
                        amount: e.target.value === "" ? "" : Number(e.target.value),
                      });
                      if (formErrors.amount) setFormErrors({ ...formErrors, amount: "" });
                    }}
                    className="w-full text-xs bg-transparent focus:outline-none font-mono"
                    style={{ color: "var(--color-text-primary)" }}
                  />
                </div>
                {formErrors.amount && (
                  <p className="text-[11px] text-red-500 mt-1">{formErrors.amount}</p>
                )}
              </div>
            </div>

            {/* Manufacturing Unit & Packing Unit Dropdowns */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  Manufacturing Unit <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  options={manufacturingUnits.map((m) => ({
                    value: m.id,
                    label: m.name,
                  }))}
                  value={formData.manufacturingUnitId}
                  onChange={(val) => {
                    setFormData({ ...formData, manufacturingUnitId: val });
                    if (formErrors.manufacturingUnitId) {
                      setFormErrors({ ...formErrors, manufacturingUnitId: "" });
                    }
                  }}
                  placeholder="Select Manufacturing Unit..."
                  error={formErrors.manufacturingUnitId}
                />
              </div>

              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  Packing Unit <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  options={packingUnits.map((p) => ({
                    value: p.id,
                    label: p.name,
                  }))}
                  value={formData.packingUnitId}
                  onChange={(val) => {
                    setFormData({ ...formData, packingUnitId: val });
                    if (formErrors.packingUnitId) {
                      setFormErrors({ ...formErrors, packingUnitId: "" });
                    }
                  }}
                  placeholder="Select Packing Unit..."
                  error={formErrors.packingUnitId}
                />
              </div>
            </div>
          </div>

          <div className="border-t my-3" style={{ borderColor: "var(--color-border-subtle)" }} />

          {/* Optional Production & Batch Metrics */}
          <div className="space-y-3">
            <div className="text-[11px] uppercase tracking-wider font-mono text-slate-400">
              Batch & Cost Metrics (Optional)
            </div>

            {/* Cost of one piece */}
            <div>
              <label
                className="block text-xs uppercase tracking-wider mb-1"
                style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
              >
                Cost of one piece (₹)
              </label>
              <input
                type="number"
                step="0.01"
                placeholder="Enter cost per piece"
                value={formData.costPerPiece}
                onWheel={(e) => (e.target as HTMLElement).blur()}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    costPerPiece: e.target.value === "" ? "" : Number(e.target.value),
                  })
                }
                className="w-full text-xs px-3 py-2 rounded-md border bg-white focus:outline-none focus:ring-1 focus:ring-[var(--color-brand-primary)] font-mono"
                style={{
                  borderColor: "var(--color-border-base)",
                  color: "var(--color-text-primary)",
                }}
              />
            </div>

            {/* Pieces for KG & KG for one Tray */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  Pieces for KG
                </label>
                <input
                  type="number"
                  placeholder="Enter pieces count"
                  value={formData.piecesPerKg}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      piecesPerKg: e.target.value === "" ? "" : Number(e.target.value),
                    })
                  }
                  className="w-full text-xs px-3 py-2 rounded-md border bg-white focus:outline-none focus:ring-1 focus:ring-[var(--color-brand-primary)] font-mono"
                  style={{
                    borderColor: "var(--color-border-base)",
                    color: "var(--color-text-primary)",
                  }}
                />
              </div>

              <div>
                <label
                  className="block text-xs uppercase tracking-wider mb-1"
                  style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}
                >
                  KG for one Tray
                </label>
                <input
                  type="number"
                  step="0.1"
                  placeholder="Enter KG capacity"
                  value={formData.kgPerTray}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      kgPerTray: e.target.value === "" ? "" : Number(e.target.value),
                    })
                  }
                  className="w-full text-xs px-3 py-2 rounded-md border bg-white focus:outline-none focus:ring-1 focus:ring-[var(--color-brand-primary)] font-mono"
                  style={{
                    borderColor: "var(--color-border-base)",
                    color: "var(--color-text-primary)",
                  }}
                />
              </div>
            </div>

            {/* Add to Favourite & Show in Worksheet Checkboxes */}
            <div className="pt-2 space-y-2">
              <label className="flex items-center gap-2.5 p-2 rounded-md border bg-slate-50/60 hover:bg-slate-50 cursor-pointer transition-colors" style={{ borderColor: "var(--color-border-base)" }}>
                <input
                  type="checkbox"
                  checked={formData.isFavourite}
                  onChange={(e) =>
                    setFormData({ ...formData, isFavourite: e.target.checked })
                  }
                  className="rounded border-slate-300 text-[var(--color-brand-primary)] focus:ring-0 cursor-pointer h-4 w-4"
                />
                <div>
                  <div className="text-xs text-[var(--color-text-primary)]" style={{ fontWeight: 500 }}>
                    Add to favourite
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Quickly accessible on POS counter fast-pick menu
                  </div>
                </div>
              </label>

              <label className="flex items-center gap-2.5 p-2 rounded-md border bg-slate-50/60 hover:bg-slate-50 cursor-pointer transition-colors" style={{ borderColor: "var(--color-border-base)" }}>
                <input
                  type="checkbox"
                  checked={formData.showInWorksheet}
                  onChange={(e) =>
                    setFormData({ ...formData, showInWorksheet: e.target.checked })
                  }
                  className="rounded border-slate-300 text-[var(--color-brand-primary)] focus:ring-0 cursor-pointer h-4 w-4"
                />
                <div>
                  <div className="text-xs text-[var(--color-text-primary)]" style={{ fontWeight: 500 }}>
                    Show in Worksheet
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Display item in daily manufacturing production worksheets
                  </div>
                </div>
              </label>
            </div>
          </div>

          {/* Form Actions */}
          <div
            className="pt-4 border-t flex items-center justify-end gap-2.5 sticky bottom-0 bg-white"
            style={{ borderColor: "var(--color-border-subtle)" }}
          >
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setIsDrawerOpen(false)}
              className="px-4 py-2 text-xs rounded-md border hover:bg-slate-50 transition-colors cursor-pointer"
              style={{
                borderColor: "var(--color-border-base)",
                color: "var(--color-text-secondary)",
              }}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 px-4 py-2 text-xs rounded-md text-white transition-opacity hover:opacity-90 disabled:opacity-50 font-normal cursor-pointer shadow-xs"
              style={{ backgroundColor: "var(--color-brand-primary)" }}
            >
              {isSubmitting && <Loader2 size={13} className="animate-spin" />}
              <span>{editingProduct ? "Update Product" : "Save Product"}</span>
            </button>
          </div>
        </form>
      </OffcanvasDrawer>

      {/* View Product Details Modal */}
      <ViewDetailsModal
        isOpen={!!viewingProduct}
        onClose={() => setViewingProduct(null)}
        title={viewingProduct?.name || "Product Details"}
        badge="PRODUCT SPECIFICATION"
        image={viewingProduct?.imageUrl || "/logo.png"}
        fields={[
          { label: "PRODUCT ID", value: viewingProduct?.id },
          { label: "NAME", value: viewingProduct?.name },
          { label: "CATEGORY", value: viewingProduct?.categoryName || "—" },
          { label: "BARCODE", value: viewingProduct?.barcode },
          { label: "SHORT CODE", value: viewingProduct?.shortCode },
          { label: "UNIT", value: viewingProduct?.unit },
          { label: "SELLING PRICE", value: viewingProduct ? `₹${Number(viewingProduct.amount).toFixed(2)}` : "" },
          { label: "MANUFACTURING UNIT", value: viewingProduct?.manufacturingUnitName },
          { label: "PACKING UNIT", value: viewingProduct?.packingUnitName },
          { label: "COST OF ONE PIECE", value: viewingProduct?.costPerPiece ? `₹${viewingProduct.costPerPiece}` : "—" },
          { label: "PIECES PER KG", value: viewingProduct?.piecesPerKg ? `${viewingProduct.piecesPerKg} pcs` : "—" },
          { label: "KG PER TRAY", value: viewingProduct?.kgPerTray ? `${viewingProduct.kgPerTray} KG` : "—" },
          { label: "FAVOURITE", value: viewingProduct?.isFavourite ? "Yes (Pinned)" : "No" },
          { label: "IN WORKSHEET", value: viewingProduct?.showInWorksheet ? "Yes (Active)" : "No" },
          {
            label: "PRODUCT IMAGE",
            colSpan: 2,
            value: (
              <div className="flex items-center gap-3">
                <img
                  src={viewingProduct?.imageUrl || "/logo.png"}
                  alt={viewingProduct?.name || "Product"}
                  className="w-12 h-12 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shadow-2xs"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = "/logo.png";
                  }}
                />
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-800 font-medium">
                    {viewingProduct?.imageUrl ? "Hosted on ImageKit" : "Default Brand Logo (logo.png)"}
                  </div>
                  <a
                    href={viewingProduct?.imageUrl || "/logo.png"}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-[#348bdd] hover:underline inline-flex items-center gap-1 font-mono"
                  >
                    <span>View full size</span>
                    <ExternalLink size={11} />
                  </a>
                </div>
              </div>
            ),
          },
          { label: "CREATED ON", value: formatDate(viewingProduct?.createdAt) },
        ]}
      />

      {/* =========================================================================
          BULK UPLOAD PRODUCTS MODAL
         ========================================================================= */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/60">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center border border-emerald-100 shrink-0">
                  <FileSpreadsheet size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-medium text-slate-900">Bulk Upload Products</h3>
                  <p className="text-[11px] text-slate-500">
                    Import products spreadsheet. Sample with 80 sweet & snack items ready to download.
                  </p>
                </div>
              </div>
              <button
                disabled={isBulkUploading}
                onClick={() => {
                  if (!isBulkUploading) setIsBulkModalOpen(false);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer disabled:opacity-40"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              {/* Step 1: Download Sample Excel Template */}
              <div className="p-4 rounded-xl border bg-slate-50/70 border-slate-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <span className="text-xs font-medium text-slate-800 flex items-center gap-1.5">
                    <Download size={14} className="text-emerald-600" />
                    Step 1: Download Sample Template
                  </span>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Pre-filled with 80 complete dummy records across Sweets, Hot Snacks & Beverages (Name, Category, Barcode, Short Code, Unit, Selling Price, Mfg/Packing units). If no image is provided, default brand logo is assigned automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadSampleExcel}
                  className="px-3 py-1.5 text-xs rounded-lg border bg-white text-emerald-700 hover:bg-emerald-50 border-emerald-200 shadow-2xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <FileSpreadsheet size={13} />
                  <span>Download Sample Excel (80 Products)</span>
                </button>
              </div>

              {/* Step 2: Select File */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-800 flex items-center gap-1.5">
                  <FileUp size={14} className="text-[#348bdd]" />
                  Step 2: Choose Excel or CSV Spreadsheet
                </label>
                <div className="relative border-2 border-dashed rounded-xl p-5 border-slate-200 hover:border-[#348bdd] bg-slate-50/40 text-center transition-colors">
                  <input
                    type="file"
                    accept=".xlsx, .xls, .csv"
                    disabled={isBulkUploading}
                    onChange={handleFileUpload}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <div className="flex flex-col items-center justify-center gap-1.5">
                    <div className="w-10 h-10 rounded-full bg-white shadow-2xs border border-slate-200 flex items-center justify-center text-slate-400">
                      <Upload size={18} className="text-[#348bdd]" />
                    </div>
                    {bulkFileName ? (
                      <div>
                        <span className="text-xs font-medium text-slate-800 font-mono block">
                          {bulkFileName}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Click to select a different file
                        </span>
                      </div>
                    ) : (
                      <div>
                        <span className="text-xs font-medium text-slate-700 block">
                          Drag & drop products spreadsheet here, or{" "}
                          <span className="text-[#348bdd] underline">browse</span>
                        </span>
                        <span className="text-[10px] text-slate-400">
                          Supports multiple rows with auto-detected columns
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Step 3: Parsed Data Preview */}
              {parsedProducts.length > 0 && (
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-800">
                      Step 3: Preview Data ({parsedProducts.length} items found)
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                        ✓ {parsedProducts.length} Ready to Import
                      </span>
                    </div>
                  </div>

                  <div className="border rounded-xl overflow-hidden border-slate-200/80 max-h-56 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium sticky top-0">
                        <tr>
                          <th className="py-2 px-3 text-[10px] uppercase tracking-wider">Status</th>
                          <th className="py-2 px-2 text-[10px] uppercase tracking-wider w-10 text-center">Image</th>
                          <th className="py-2 px-3 text-[10px] uppercase tracking-wider">Name</th>
                          <th className="py-2 px-3 text-[10px] uppercase tracking-wider">Category</th>
                          <th className="py-2 px-3 text-[10px] uppercase tracking-wider">Barcode</th>
                          <th className="py-2 px-3 text-[10px] uppercase tracking-wider">Unit</th>
                          <th className="py-2 px-3 text-[10px] uppercase tracking-wider text-right">Price</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {parsedProducts.map((row, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/50">
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                <CheckCircle2 size={10} /> Ready
                              </span>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <img
                                src={row.imageUrl || "/logo.png"}
                                alt={row.name || "Product"}
                                className="w-6 h-6 rounded object-contain border border-slate-200 mx-auto bg-white p-0.5 shadow-2xs"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).src = "/logo.png";
                                }}
                              />
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800">{row.name || <span className="text-slate-400 italic">Empty</span>}</td>
                            <td className="py-2 px-3 text-slate-500">{row.categoryName || <span className="text-slate-400 italic">Empty</span>}</td>
                            <td className="py-2 px-3 font-mono text-slate-600 text-[11px]">{row.barcode || <span className="text-slate-400 italic">Empty</span>}</td>
                            <td className="py-2 px-3 font-mono text-slate-600 text-[11px]">{row.unit || <span className="text-slate-400 italic">Empty</span>}</td>
                            <td className="py-2 px-3 font-mono text-slate-800 text-right font-medium">
                              {row.amount > 0 ? `₹${row.amount}` : <span className="text-slate-400 italic">₹0</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Progress indicator during bulk upload */}
              {isBulkUploading && (
                <div className="p-4 rounded-xl border bg-sky-50/60 border-sky-200 space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between text-xs text-sky-900 font-medium">
                    <span className="flex items-center gap-2">
                      <Loader2 size={14} className="animate-spin text-[#348bdd]" />
                      Importing product: {bulkProgress.currentName}
                    </span>
                    <span className="font-mono">
                      {bulkProgress.current} / {bulkProgress.total} (
                      {Math.round((bulkProgress.current / Math.max(1, bulkProgress.total)) * 100)}%)
                    </span>
                  </div>
                  <div className="w-full bg-sky-100 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-[#348bdd] h-full transition-all duration-300 rounded-full"
                      style={{
                        width: `${Math.round(
                          (bulkProgress.current / Math.max(1, bulkProgress.total)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                  <p className="text-[10px] text-sky-600">
                    Resolving categories, manufacturing units, packing units, and saving products to inventory...
                  </p>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isBulkUploading}
                onClick={() => setIsBulkModalOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border bg-white text-slate-700 hover:bg-slate-50 font-medium cursor-pointer border-slate-200 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isBulkUploading || parsedProducts.length === 0}
                onClick={handleStartBulkUpload}
                className="px-5 py-2 text-xs rounded-lg text-white font-medium cursor-pointer shadow-sm flex items-center gap-2 disabled:opacity-40"
                style={{ backgroundColor: "var(--color-brand-primary)" }}
              >
                {isBulkUploading ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Processing {bulkProgress.current}/{bulkProgress.total}...</span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet size={14} />
                    <span>
                      Import {parsedProducts.length} Products
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Confirmation Modal for Delete */}
      <ConfirmationModal
        isOpen={!!deletingProduct}
        title="Delete Product"
        message={`Are you sure you want to delete "${deletingProduct?.name}"? This action cannot be undone.`}
        confirmText="Confirm Delete"
        isDeleting={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingProduct(null)}
      />

      {/* Re-sequence Barcodes Modal */}
      {isResequenceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs animate-in fade-in duration-200">
          <div
            className="w-full max-w-md rounded-2xl border p-6 bg-white shadow-xl animate-in zoom-in-95 duration-200 space-y-4"
            style={{ borderColor: "var(--color-border-base)" }}
          >
            {/* Modal Header */}
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0 text-[#348bdd]">
                <Barcode size={20} />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 tracking-tight">
                  Re-sequence All Product Barcodes
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Generate sequential numeric barcodes for all catalogue products in order.
                </p>
              </div>
            </div>

            {/* Sequence Preview Box */}
            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-medium">Starting Barcode ID:</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="1"
                    value={resequenceStartNumber}
                    onChange={(e) => setResequenceStartNumber(Math.max(1, parseInt(e.target.value) || 123102))}
                    className="w-24 px-2 py-1 text-right font-mono font-bold text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-[#348bdd]"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200/80 space-y-1.5 text-[11px] font-mono text-slate-600">
                <div className="flex justify-between">
                  <span>Total Products to Update:</span>
                  <span className="font-bold text-slate-800">{uniqueProducts.length} items</span>
                </div>
                <div className="flex justify-between text-blue-700 font-semibold">
                  <span>Barcode Range:</span>
                  <span>
                    {resequenceStartNumber} → {Number(resequenceStartNumber) + Math.max(0, uniqueProducts.length - 1)}
                  </span>
                </div>
                <div className="flex justify-between text-emerald-700 font-semibold pt-1 border-t border-slate-200/60">
                  <span>Next New Product Will Get:</span>
                  <span>#{Number(resequenceStartNumber) + uniqueProducts.length}</span>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
              <AlertCircle size={15} className="text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Existing barcodes will be re-assigned starting sequentially from <strong>{resequenceStartNumber}</strong>. When you add any new product later, it will automatically receive the next highest sequential barcode number.
              </p>
            </div>

            {/* Actions */}
            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isResequencing}
                onClick={() => setIsResequenceModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-xs font-medium hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isResequencing}
                onClick={handleResequenceAllBarcodes}
                className="px-4 py-2 rounded-lg bg-[#348bdd] hover:bg-[#2b7bc4] text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isResequencing ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Updating {uniqueProducts.length} barcodes...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={13} />
                    <span>Confirm & Re-sequence</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
