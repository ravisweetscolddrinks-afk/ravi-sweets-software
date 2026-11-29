"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import {
  collection,
  doc,
  setDoc,
  query,
  orderBy,
  serverTimestamp,
  onSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/components/ToastProvider";
import {
  AttendanceScanSettings,
  defaultAttendanceScanSettings,
} from "@/types/attendance_settings";
import { getImageEmbedding, cosineSimilarity } from "@/lib/imageMatching";
import {
  QrCode,
  MapPin,
  Camera,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Loader2,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  User,
  Clock,
  Volume2,
  VolumeX,
  FlipHorizontal,
  ChevronLeft,
  Settings,
  Search,
  ExternalLink,
  RotateCw,
  Building,
  Navigation,
} from "lucide-react";

export interface EmployeeItem {
  id: string;
  employeeId: string;
  name: string;
  phone: string;
  city: string;
  profilePicUrl?: string;
  salaryType?: string;
  status?: string;
}

type ScanStep = "scan_qr" | "checking_location" | "face_recognition" | "saving" | "success" | "error";

// Web Audio API synthesizer for clean, pleasant tone feedback
function playAudioTone(type: "step" | "success" | "error") {
  try {
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (type === "step") {
      // Pleasant acknowledgment pip
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } else if (type === "success") {
      // 3-tone celebratory chime in D major (D5 -> G5 -> D6)
      const notes = [587.33, 783.99, 1174.66];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.1);
        gain.gain.setValueAtTime(0, ctx.currentTime + i * 0.1);
        gain.gain.linearRampToValueAtTime(0.2, ctx.currentTime + i * 0.1 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.1 + 0.38);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.1);
        osc.stop(ctx.currentTime + i * 0.1 + 0.4);
      });
    } else if (type === "error") {
      // Soft low tone error alert
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    }
  } catch {
    // Audio context may be restricted before user interaction
  }
}

// Haversine formula to compute distance in meters between two GPS coordinates
function getHaversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export default function ScanAttendancePage() {
  const { showToast } = useToast();

  // Settings
  const [settings, setSettings] = useState<AttendanceScanSettings>(defaultAttendanceScanSettings);
  const [isLoadingSettings, setIsLoadingSettings] = useState<boolean>(true);

  // Employees List
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [isLoadingEmployees, setIsLoadingEmployees] = useState<boolean>(true);

  // Kiosk & Camera State
  const [currentStep, setCurrentStep] = useState<ScanStep>("scan_qr");
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Active Scanned Employee
  const [scannedEmployee, setScannedEmployee] = useState<EmployeeItem | null>(null);
  const [qrRawInput, setQrRawInput] = useState<string>("");

  // Location Verification State
  const [locationDistance, setLocationDistance] = useState<number | null>(null);
  const [locationStatus, setLocationStatus] = useState<"pending" | "success" | "failed">("pending");
  const [locationErrorMessage, setLocationErrorMessage] = useState<string>("");

  // Face Recognition State
  const [isFaceModelLoading, setIsFaceModelLoading] = useState<boolean>(false);
  const [faceSimilarityScore, setFaceSimilarityScore] = useState<number | null>(null);
  const [faceStatus, setFaceStatus] = useState<"idle" | "evaluating" | "match" | "mismatch">("idle");
  const [faceErrorMessage, setFaceErrorMessage] = useState<string>("");

  // Result & Countdown State
  const [checkInTimeFormatted, setCheckInTimeFormatted] = useState<string>("");
  const [resetCountdown, setResetCountdown] = useState<number>(3);
  const [manualSelectQuery, setManualSelectQuery] = useState<string>("");
  const [isManualModalOpen, setIsManualModalOpen] = useState<boolean>(false);

  // Element Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const qrDetectionIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const faceDetectionIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const profileEmbeddingCacheRef = useRef<Map<string, number[]>>(new Map());

  // 1. Subscribe to Attendance Scan Settings from Firestore
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, "settings", "attendance_scan_settings"),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setSettings({
            enableLocationValidation: d.enableLocationValidation ?? true,
            enableProfilePicValidation: d.enableProfilePicValidation ?? true,
            workplaceLatitude: Number(d.workplaceLatitude) || 15.8234,
            workplaceLongitude: Number(d.workplaceLongitude) || 80.3541,
            allowedRadiusMeters: Number(d.allowedRadiusMeters) || 150,
            workplaceName: d.workplaceName || "Ravi Sweets Chirala Store",
            faceSimilarityThreshold:
              Number(d.faceSimilarityThreshold) || Number(d.similarityThreshold) || 70,
          });
        }
        setIsLoadingSettings(false);
      },
      (err) => {
        console.warn("Error loading scan settings:", err);
        setIsLoadingSettings(false);
      }
    );
    return () => unsub();
  }, []);

  // 2. Load Active Employees
  useEffect(() => {
    const colRef = collection(db, "employees");
    const q = query(colRef, orderBy("name", "asc"));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list: EmployeeItem[] = [];
        snapshot.docs.forEach((d) => {
          const data = d.data();
          if (data.status !== "Inactive") {
            list.push({
              id: d.id,
              employeeId: data.employeeId || "",
              name: data.name || "",
              phone: data.phone || "",
              city: data.city || "",
              profilePicUrl: data.profilePicUrl || "",
              salaryType: data.salaryType || "monthly",
              status: data.status || "Active",
            });
          }
        });
        setEmployees(list);
        setIsLoadingEmployees(false);
      },
      (err) => {
        console.error("Error loading employees:", err);
        setIsLoadingEmployees(false);
      }
    );
    return () => unsub();
  }, []);

  // 3. Initialize Camera Stream
  const startCamera = useCallback(async () => {
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
    } catch (err: unknown) {
      console.error("Camera access error:", err);
      const msg = err instanceof Error ? err.message : "Camera permission denied or camera not available";
      setCameraError(msg);
      setCameraActive(false);
    }
  }, [facingMode]);

  useEffect(() => {
    startCamera();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (qrDetectionIntervalRef.current) clearInterval(qrDetectionIntervalRef.current);
      if (faceDetectionIntervalRef.current) clearInterval(faceDetectionIntervalRef.current);
    };
  }, [startCamera]);

  // Play Sound helper
  const triggerSound = useCallback(
    (type: "step" | "success" | "error") => {
      if (soundEnabled) {
        playAudioTone(type);
      }
    },
    [soundEnabled]
  );

  // 4. Employee Resolution: parses QR string and matches against employees
  const resolveEmployeeFromCode = useCallback(
    (code: string): EmployeeItem | null => {
      if (!code || !code.trim()) return null;
      const clean = code.trim();

      // Check if code is JSON payload
      try {
        if (clean.startsWith("{") && clean.endsWith("}")) {
          const parsed = JSON.parse(clean);
          if (parsed.id) {
            const match = employees.find((e) => e.id === parsed.id);
            if (match) return match;
          }
          if (parsed.employeeCode) {
            const match = employees.find(
              (e) => e.employeeId?.toLowerCase() === parsed.employeeCode?.toLowerCase()
            );
            if (match) return match;
          }
        }
      } catch {
        // Not JSON, continue to string match
      }

      // Check against Firestore Doc ID
      const byId = employees.find((e) => e.id === clean);
      if (byId) return byId;

      // Check against employeeId (e.g. EMP-001)
      const byEmpCode = employees.find(
        (e) => e.employeeId?.toLowerCase() === clean.toLowerCase()
      );
      if (byEmpCode) return byEmpCode;

      // Check against phone number
      const byPhone = employees.find((e) => e.phone === clean);
      if (byPhone) return byPhone;

      return null;
    },
    [employees]
  );

  // 5. Automated Step 2: Location Validation
  const processLocationCheck = useCallback(
    async (emp: EmployeeItem) => {
      setCurrentStep("checking_location");
      setLocationStatus("pending");
      setLocationErrorMessage("");

      if (!settings.enableLocationValidation) {
        // Validation skipped by configuration
        setLocationStatus("success");
        setLocationDistance(0);
        triggerSound("step");
        // Proceed to Step 3
        processFaceRecognition(emp);
        return;
      }

      if (!navigator.geolocation) {
        setLocationStatus("failed");
        setLocationErrorMessage("Geolocation is not supported by your browser/device.");
        triggerSound("error");
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const userLat = pos.coords.latitude;
          const userLng = pos.coords.longitude;
          const distance = getHaversineDistanceMeters(
            userLat,
            userLng,
            settings.workplaceLatitude ?? 15.8281,
            settings.workplaceLongitude ?? 80.3524
          );

          setLocationDistance(Math.round(distance));

          if (distance <= settings.allowedRadiusMeters) {
            setLocationStatus("success");
            triggerSound("step");
            // Automatically advance to Step 3 after brief pause
            setTimeout(() => {
              processFaceRecognition(emp);
            }, 600);
          } else {
            setLocationStatus("failed");
            setLocationErrorMessage(
              `You are ${Math.round(distance)}m away from "${settings.workplaceName}". Allowed radius is ${settings.allowedRadiusMeters}m.`
            );
            triggerSound("error");
          }
        },
        (err) => {
          setLocationStatus("failed");
          setLocationErrorMessage(`GPS Location error: ${err.message}. Please allow location access.`);
          triggerSound("error");
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, triggerSound]
  );

  // 6. Automated Step 3: Face Recognition
  const processFaceRecognition = useCallback(
    async (emp: EmployeeItem) => {
      setCurrentStep("face_recognition");
      setFaceStatus("idle");
      setFaceSimilarityScore(null);
      setFaceErrorMessage("");

      if (!settings.enableProfilePicValidation) {
        // Face recognition skipped by configuration
        setFaceStatus("match");
        setFaceSimilarityScore(100);
        triggerSound("step");
        // Proceed to Step 4
        finalizeAttendance(emp, 100);
        return;
      }

      if (!emp.profilePicUrl) {
        setFaceStatus("mismatch");
        setFaceErrorMessage(
          `Employee "${emp.name}" does not have a registered profile photo. Please upload a photo in Employee Details.`
        );
        triggerSound("error");
        return;
      }

      // Pre-fetch or load profile photo embedding
      setIsFaceModelLoading(true);
      let profileEmbedding: number[] | null = profileEmbeddingCacheRef.current.get(emp.id) || null;

      if (!profileEmbedding) {
        try {
          const img = new Image();
          img.crossOrigin = "anonymous";
          const imgLoaded = new Promise<boolean>((resolve) => {
            img.onload = () => resolve(true);
            img.onerror = () => resolve(false);
          });
          img.src = emp.profilePicUrl;

          const isLoaded = await imgLoaded;
          if (isLoaded) {
            profileEmbedding = await getImageEmbedding(img);
            if (profileEmbedding) {
              profileEmbeddingCacheRef.current.set(emp.id, profileEmbedding);
            }
          }
        } catch (embErr) {
          console.warn("Error loading profile picture embedding:", embErr);
        }
      }

      setIsFaceModelLoading(false);

      if (!profileEmbedding) {
        setFaceStatus("mismatch");
        setFaceErrorMessage(
          "Could not analyze profile photo (check image permissions). You can bypass or retry."
        );
        triggerSound("error");
        return;
      }

      // Start continuous video frame analysis loop
      setFaceStatus("evaluating");
      const targetEmbedding = profileEmbedding;

      let attempts = 0;
      const maxAttempts = 15; // 15 attempts (~12 seconds)

      const intervalId = setInterval(async () => {
        if (!videoRef.current || videoRef.current.readyState < 2) return;
        attempts++;

        try {
          // Extract current video frame embedding
          const frameEmbedding = await getImageEmbedding(videoRef.current);
          if (!frameEmbedding) return;

          const rawSim = cosineSimilarity(frameEmbedding, targetEmbedding);
          // Scale to percentage (typically 0.6 - 0.9 range)
          const matchPercent = Math.max(0, Math.min(100, Math.round(rawSim * 100)));
          setFaceSimilarityScore(matchPercent);

          if (matchPercent >= settings.faceSimilarityThreshold) {
            clearInterval(intervalId);
            setFaceStatus("match");
            triggerSound("step");
            setTimeout(() => {
              finalizeAttendance(emp, matchPercent);
            }, 500);
          } else if (attempts >= maxAttempts) {
            clearInterval(intervalId);
            setFaceStatus("mismatch");
            setFaceErrorMessage(
              `Face match score (${matchPercent}%) is below required threshold (${settings.faceSimilarityThreshold}%). Look directly at the camera in good lighting.`
            );
            triggerSound("error");
          }
        } catch (simErr) {
          console.warn("Face analysis frame error:", simErr);
        }
      }, 750);

      faceDetectionIntervalRef.current = intervalId;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, triggerSound]
  );

  // 7. Automated Step 4: Finalize Attendance in Firestore
  const finalizeAttendance = useCallback(
    async (emp: EmployeeItem, verifiedScore?: number) => {
      setCurrentStep("saving");
      try {
        const todayStr = new Date().toISOString().split("T")[0];
        const now = new Date();
        const timeFormatted = now.toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        });
        setCheckInTimeFormatted(timeFormatted);

        // Document ID: `${date}_${employeeId}`
        const recordDocId = `${todayStr}_${emp.id}`;
        const recordRef = doc(db, "employee_attendance", recordDocId);

        await setDoc(
          recordRef,
          {
            date: todayStr,
            employeeId: emp.id,
            employeeName: emp.name,
            employeeCode: emp.employeeId,
            status: "Present",
            checkInTime: timeFormatted,
            markedVia: "scan_attendance_kiosk",
            verificationMethods: {
              qrCode: true,
              locationChecked: settings.enableLocationValidation,
              locationDistanceMeters: locationDistance,
              faceRecognitionChecked: settings.enableProfilePicValidation,
              faceSimilarityScore: verifiedScore ?? null,
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        setCurrentStep("success");
        triggerSound("success");
        showToast(`Attendance marked for ${emp.name}!`, "success");

        // Start countdown to auto-reset for next employee
        let countdown = 3;
        setResetCountdown(countdown);
        const timer = setInterval(() => {
          countdown--;
          setResetCountdown(countdown);
          if (countdown <= 0) {
            clearInterval(timer);
            resetForNextScan();
          }
        }, 1000);
      } catch (err: unknown) {
        console.error("Error saving attendance record:", err);
        const msg = err instanceof Error ? err.message : "Failed to record attendance";
        showToast(msg, "error");
        setCurrentStep("error");
        triggerSound("error");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, locationDistance, triggerSound, showToast]
  );

  // Reset to initial scan state
  const resetForNextScan = useCallback(() => {
    if (faceDetectionIntervalRef.current) {
      clearInterval(faceDetectionIntervalRef.current);
    }
    setScannedEmployee(null);
    setQrRawInput("");
    setLocationDistance(null);
    setLocationStatus("pending");
    setLocationErrorMessage("");
    setFaceSimilarityScore(null);
    setFaceStatus("idle");
    setFaceErrorMessage("");
    setCurrentStep("scan_qr");
  }, []);

  // Handle Scanned QR Code
  const handleQrDetected = useCallback(
    (code: string) => {
      if (currentStep !== "scan_qr") return;
      const emp = resolveEmployeeFromCode(code);
      if (emp) {
        setScannedEmployee(emp);
        triggerSound("step");
        showToast(`Employee Identified: ${emp.name}`, "info");
        // Automatically start Step 2
        processLocationCheck(emp);
      } else {
        triggerSound("error");
        showToast(`Unrecognized QR code or employee not found: "${code}"`, "error");
      }
    },
    [currentStep, resolveEmployeeFromCode, triggerSound, showToast, processLocationCheck]
  );

  // Native BarcodeDetector loop for camera
  useEffect(() => {
    if (currentStep !== "scan_qr" || !cameraActive) return;

    // Check if BarcodeDetector API is natively supported in this browser
    const hasNativeBarcodeDetector =
      typeof window !== "undefined" && "BarcodeDetector" in window;

    if (hasNativeBarcodeDetector) {
      try {
        const barcodeDetector = new (window as unknown as {
          BarcodeDetector: new (opts: { formats: string[] }) => {
            detect: (elem: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
          };
        }).BarcodeDetector({ formats: ["qr_code", "code_128", "ean_13"] });

        const interval = setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const detected = await barcodeDetector.detect(videoRef.current);
            if (detected && detected.length > 0) {
              const raw = detected[0].rawValue;
              if (raw) {
                handleQrDetected(raw);
              }
            }
          } catch {
            // Frame detection error, ignore
          }
        }, 300);

        qrDetectionIntervalRef.current = interval;
        return () => clearInterval(interval);
      } catch (err) {
        console.warn("BarcodeDetector initialization failed:", err);
      }
    }
  }, [currentStep, cameraActive, handleQrDetected]);

  // Filtered employees for manual fallback modal
  const filteredEmployees = employees.filter(
    (e) =>
      e.name.toLowerCase().includes(manualSelectQuery.toLowerCase()) ||
      e.employeeId.toLowerCase().includes(manualSelectQuery.toLowerCase()) ||
      e.phone.includes(manualSelectQuery)
  );

  return (
    <div
      className="p-4 md:p-6 lg:p-8 w-full space-y-6 min-h-screen"
      style={{ backgroundColor: "var(--color-bg-canvas)" }}
    >
      {/* Hidden canvas for image capture */}
      <canvas ref={canvasRef} className="hidden" />

      {/* Top Header - Strictly matching Ravi Sweets Design System */}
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
              <QrCode size={18} />
            </div>
            <h1
              className="text-2xl text-[var(--color-text-primary)] tracking-tight"
              style={{ fontWeight: 500 }}
            >
              Scan Attendance
            </h1>
            <span
              className="px-2 py-0.5 text-xs rounded font-normal font-mono"
              style={{
                backgroundColor: "var(--color-bg-subtle)",
                border: "1px solid var(--color-border-base)",
                color: "var(--color-text-secondary)",
              }}
            >
              Automated Kiosk
            </span>
          </div>
          <p
            className="text-xs mt-1"
            style={{ color: "var(--color-text-muted)" }}
          >
            Contactless staff check-in: QR scanning, GPS location geofencing, and AI profile picture face verification.
          </p>
        </div>

        {/* Top Header Controls */}
        <div className="flex items-center gap-2">
          {/* Sound Toggle */}
          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            className={`p-2 rounded-md border text-xs cursor-pointer transition-colors shadow-2xs ${
              soundEnabled
                ? "bg-sky-50 border-sky-200 text-[#348bdd]"
                : "bg-white border-slate-200 text-slate-400 hover:text-slate-600"
            }`}
            title={soundEnabled ? "Mute audio sound" : "Enable sound chime"}
          >
            {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>

          {/* Flip Camera */}
          <button
            type="button"
            onClick={() =>
              setFacingMode((prev) => (prev === "user" ? "environment" : "user"))
            }
            className="p-2 rounded-md border bg-white hover:bg-slate-50 text-slate-600 border-slate-200 shadow-2xs cursor-pointer transition-colors"
            title="Switch Front / Rear Camera"
          >
            <FlipHorizontal size={16} />
          </button>

          {/* Restart Camera */}
          <button
            type="button"
            onClick={startCamera}
            className="p-2 rounded-md border bg-white hover:bg-slate-50 text-slate-600 border-slate-200 shadow-2xs cursor-pointer transition-colors"
            title="Restart Camera Stream"
          >
            <RotateCw size={16} />
          </button>

          {/* Settings Shortcut */}
          <Link
            href="/payroll"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-white hover:bg-slate-50 text-slate-700 border-slate-200 text-xs font-medium shadow-2xs transition-colors"
            title="Configure Scan Attendance Settings in Payroll"
          >
            <Settings size={14} className="text-[#348bdd]" />
            <span>Settings</span>
          </Link>
        </div>
      </div>

      {/* Main Kiosk Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Live Camera Viewport & Overlays (7 cols on lg) */}
        <div className="lg:col-span-7 flex flex-col items-center">
          <div className="w-full bg-white rounded-2xl border border-slate-200 shadow-2xs p-3 space-y-3">
            {/* Camera Viewport Container */}
            <div className="relative w-full aspect-4/3 rounded-xl overflow-hidden bg-slate-900 border border-slate-200 flex items-center justify-center shadow-inner">
              {/* Live Camera Video */}
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover transition-transform ${
                  facingMode === "user" ? "scale-x-[-1]" : ""
                }`}
              />

              {/* Camera Error Message */}
              {cameraError && (
                <div className="absolute inset-0 bg-white/95 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center z-20">
                  <AlertCircle size={36} className="text-rose-500 mb-2" />
                  <h3 className="text-sm font-medium text-slate-900">Camera Access Required</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-xs">{cameraError}</p>
                  <button
                    type="button"
                    onClick={startCamera}
                    className="mt-4 px-4 py-2 text-xs rounded-lg text-white font-medium hover:opacity-90 cursor-pointer shadow-xs"
                    style={{ backgroundColor: "var(--color-brand-primary)" }}
                  >
                    Retry Camera
                  </button>
                </div>
              )}

              {/* OVERLAY 1: QR Scanning Reticle */}
              {currentStep === "scan_qr" && cameraActive && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-6">
                  <div className="relative w-64 h-64 border-2 border-dashed border-[#348bdd]/80 rounded-2xl flex items-center justify-center shadow-[0_0_50px_rgba(52,139,221,0.25)]">
                    {/* Corner Accent Brackets */}
                    <div className="absolute -top-1 -left-1 w-6 h-6 border-t-3 border-l-3 border-[#348bdd] rounded-tl-lg" />
                    <div className="absolute -top-1 -right-1 w-6 h-6 border-t-3 border-r-3 border-[#348bdd] rounded-tr-lg" />
                    <div className="absolute -bottom-1 -left-1 w-6 h-6 border-b-3 border-l-3 border-[#348bdd] rounded-bl-lg" />
                    <div className="absolute -bottom-1 -right-1 w-6 h-6 border-b-3 border-r-3 border-[#348bdd] rounded-br-lg" />

                    {/* Scanning Laser Beam Animation */}
                    <div className="absolute w-full h-0.5 bg-sky-400 shadow-[0_0_12px_#38bdf8] animate-pulse" />

                    <QrCode size={34} className="text-sky-300/40" />
                  </div>
                  <div className="mt-4 px-3.5 py-1.5 rounded-full bg-white/90 backdrop-blur-md border border-slate-200 text-xs text-slate-800 font-medium flex items-center gap-2 shadow-sm">
                    <span className="w-2 h-2 rounded-full bg-[#348bdd] animate-ping" />
                    <span>Align Employee QR Code Inside Frame</span>
                  </div>
                </div>
              )}

              {/* OVERLAY 2: GPS Location Checking */}
              {currentStep === "checking_location" && (
                <div className="absolute inset-0 bg-white/90 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center z-10 animate-in fade-in duration-200">
                  <div className="w-16 h-16 rounded-2xl bg-sky-50 border border-sky-200 text-[#348bdd] flex items-center justify-center mb-3">
                    <MapPin size={32} className="animate-bounce" />
                  </div>
                  <h3 className="text-base font-medium text-slate-900">Validating GPS Geofence</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm">
                    Verifying store coordinates with device location ({settings.workplaceName})...
                  </p>
                  <div className="mt-4 flex items-center gap-2 text-xs font-mono text-[#348bdd]">
                    <Loader2 size={14} className="animate-spin" />
                    <span>Locating device...</span>
                  </div>
                </div>
              )}

              {/* OVERLAY 3: Face Recognition Oval Reticle */}
              {currentStep === "face_recognition" && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-6 z-10">
                  <div
                    className={`relative w-56 h-72 rounded-[48%] border-3 transition-all duration-300 flex items-center justify-center ${
                      faceStatus === "match"
                        ? "border-emerald-500 shadow-[0_0_40px_rgba(52,211,153,0.5)]"
                        : faceStatus === "mismatch"
                        ? "border-rose-500 shadow-[0_0_40px_rgba(244,63,94,0.5)]"
                        : "border-[#348bdd] shadow-[0_0_40px_rgba(52,139,221,0.35)]"
                    }`}
                  >
                    {isFaceModelLoading ? (
                      <div className="flex flex-col items-center gap-1.5 text-xs text-slate-700 bg-white/90 px-3 py-1.5 rounded-full shadow-xs">
                        <Loader2 size={20} className="animate-spin text-[#348bdd]" />
                        <span>Loading AI Model...</span>
                      </div>
                    ) : (
                      <div className="text-center p-2">
                        <Camera size={28} className="mx-auto text-white/50 mb-1" />
                        {faceSimilarityScore !== null && (
                          <span className="text-xs font-mono font-medium px-2.5 py-0.5 rounded-full bg-white/90 text-slate-900 border border-slate-200 shadow-xs">
                            {faceSimilarityScore}% Match
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 px-4 py-1.5 rounded-full bg-white/90 backdrop-blur-md border border-slate-200 text-xs text-slate-800 font-medium flex items-center gap-2 shadow-sm">
                    <Sparkles size={13} className="text-[#348bdd] animate-spin" />
                    <span>
                      {faceStatus === "evaluating"
                        ? `Matching Profile Pic (Required: ${settings.faceSimilarityThreshold}%)...`
                        : faceStatus === "match"
                        ? "Face Verified Successfully!"
                        : "Look Directly at Camera"}
                    </span>
                  </div>
                </div>
              )}

              {/* OVERLAY 4: Saving Record */}
              {currentStep === "saving" && (
                <div className="absolute inset-0 bg-white/92 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center z-10">
                  <Loader2 size={36} className="text-[#348bdd] animate-spin mb-3" />
                  <h3 className="text-base font-medium text-slate-900">Recording Attendance</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Writing check-in record to database...
                  </p>
                </div>
              )}

              {/* OVERLAY 5: Success Card */}
              {currentStep === "success" && scannedEmployee && (
                <div className="absolute inset-0 bg-white/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center z-20 animate-in zoom-in-95 duration-200">
                  <div className="w-16 h-16 rounded-full bg-emerald-50 border-2 border-emerald-400 text-emerald-600 flex items-center justify-center mb-3 shadow-[0_0_30px_rgba(52,211,153,0.3)]">
                    <CheckCircle2 size={36} />
                  </div>
                  <span className="text-xs font-mono tracking-wider text-emerald-700 uppercase font-medium">
                    Attendance Marked Successfully!
                  </span>
                  <h2 className="text-xl font-medium text-slate-900 mt-1">
                    {scannedEmployee.name}
                  </h2>
                  <div className="text-xs font-mono text-slate-500 mt-0.5">
                    ID: <span className="text-[#348bdd] font-medium">{scannedEmployee.employeeId}</span> • Time:{" "}
                    <span className="text-emerald-700 font-medium">{checkInTimeFormatted}</span>
                  </div>

                  <div className="mt-4 flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 px-3.5 py-1.5 rounded-full">
                    <span>Next scan in</span>
                    <span className="font-mono font-medium text-slate-900 bg-white border border-slate-200 px-2 py-0.5 rounded text-xs shadow-2xs">
                      {resetCountdown}s
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={resetForNextScan}
                    className="mt-4 px-5 py-2 text-xs rounded-lg text-white font-medium hover:opacity-90 cursor-pointer shadow-xs transition-opacity"
                    style={{ backgroundColor: "var(--color-brand-primary)" }}
                  >
                    Scan Next Employee Now
                  </button>
                </div>
              )}
            </div>

            {/* Quick Barcode Scanner / Manual Code Bar */}
            <div className="flex items-center gap-2 pt-1">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={qrRawInput}
                  onChange={(e) => setQrRawInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && qrRawInput.trim()) {
                      handleQrDetected(qrRawInput.trim());
                    }
                  }}
                  placeholder="Scan with Handheld USB Scanner or enter Employee ID..."
                  className="w-full text-xs px-3 py-2 rounded-lg border bg-white focus:outline-none font-mono font-medium focus:ring-1 focus:ring-[var(--color-brand-primary)] border-slate-200 text-slate-800 placeholder:font-sans placeholder:text-slate-400"
                />
                <span className="absolute right-3 top-2 text-[10px] text-slate-400 font-mono">
                  Press Enter
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (qrRawInput.trim()) handleQrDetected(qrRawInput.trim());
                }}
                className="px-3 py-2 rounded-lg border bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 border-slate-200 cursor-pointer shadow-2xs"
              >
                Verify
              </button>

              <button
                type="button"
                onClick={() => setIsManualModalOpen(true)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-white cursor-pointer shadow-xs flex items-center gap-1.5 transition-opacity hover:opacity-90"
                style={{ backgroundColor: "var(--color-brand-primary)" }}
              >
                <Search size={14} />
                <span className="hidden sm:inline">Select Staff</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Step-by-Step Progress & Status Panel (5 cols on lg) */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Active Employee Profile Card */}
          <div className="p-5 rounded-xl bg-white border border-slate-200/80 shadow-2xs space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <span className="text-[10px] font-mono tracking-wider uppercase text-slate-400 font-medium">
                Verification Workflow
              </span>
              <span className="text-[10px] font-mono text-[#348bdd] bg-sky-50 px-2 py-0.5 rounded border border-sky-100">
                {currentStep === "scan_qr"
                  ? "Step 1 of 4"
                  : currentStep === "checking_location"
                  ? "Step 2 of 4"
                  : currentStep === "face_recognition"
                  ? "Step 3 of 4"
                  : "Finalizing"}
              </span>
            </div>

            {scannedEmployee ? (
              <div className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                {scannedEmployee.profilePicUrl ? (
                  <img
                    src={scannedEmployee.profilePicUrl}
                    alt={scannedEmployee.name}
                    className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-sky-50 text-[#348bdd] border border-sky-100 flex items-center justify-center shrink-0">
                    <User size={22} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-medium text-slate-900 truncate">
                    {scannedEmployee.name}
                  </h4>
                  <div className="text-xs font-mono text-[#348bdd] font-medium mt-0.5">
                    {scannedEmployee.employeeId}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {scannedEmployee.city} • {scannedEmployee.phone}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500 bg-slate-50/50">
                <QrCode size={22} className="mx-auto mb-1.5 text-slate-400" />
                <p>Waiting for employee QR code scan...</p>
              </div>
            )}

            {/* Stepper Steps List */}
            <div className="space-y-2.5">
              {/* Step 1: QR Scan */}
              <div
                className={`p-3 rounded-lg border flex items-center justify-between text-xs transition-colors ${
                  scannedEmployee
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                    : currentStep === "scan_qr"
                    ? "bg-sky-50/70 border-sky-200 text-sky-900"
                    : "bg-slate-50 border-slate-200 text-slate-500"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-white border border-slate-200 flex items-center justify-center font-mono text-[10px] font-medium text-slate-700 shadow-2xs">
                    1
                  </div>
                  <div>
                    <div className="font-medium text-slate-900">Scan Employee QR</div>
                    <div className="text-[10px] text-slate-500">Digital ID Card or Barcode</div>
                  </div>
                </div>
                {scannedEmployee ? (
                  <CheckCircle2 size={16} className="text-emerald-600" />
                ) : (
                  <Loader2 size={14} className="animate-spin text-[#348bdd]" />
                )}
              </div>

              {/* Step 2: Location Geofence */}
              <div
                className={`p-3 rounded-lg border flex items-center justify-between text-xs transition-colors ${
                  !settings.enableLocationValidation
                    ? "bg-slate-50 border-slate-200 text-slate-500"
                    : locationStatus === "success"
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                    : locationStatus === "failed"
                    ? "bg-rose-50/70 border-rose-200 text-rose-900"
                    : currentStep === "checking_location"
                    ? "bg-sky-50/70 border-sky-200 text-sky-900"
                    : "bg-slate-50 border-slate-200 text-slate-500"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-white border border-slate-200 flex items-center justify-center font-mono text-[10px] font-medium text-slate-700 shadow-2xs">
                    2
                  </div>
                  <div>
                    <div className="font-medium text-slate-900">Store GPS Location</div>
                    <div className="text-[10px] text-slate-500">
                      {settings.enableLocationValidation
                        ? locationDistance !== null
                          ? `${locationDistance}m away (${locationDistance <= settings.allowedRadiusMeters ? "Within radius" : "Out of range"})`
                          : `Must be within ${settings.allowedRadiusMeters}m`
                        : "Bypassed in Settings"}
                    </div>
                  </div>
                </div>
                {!settings.enableLocationValidation ? (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200">
                    Bypassed
                  </span>
                ) : locationStatus === "success" ? (
                  <CheckCircle2 size={16} className="text-emerald-600" />
                ) : locationStatus === "failed" ? (
                  <XCircle size={16} className="text-rose-600" />
                ) : currentStep === "checking_location" ? (
                  <Loader2 size={14} className="animate-spin text-[#348bdd]" />
                ) : (
                  <span className="text-[10px] font-mono text-slate-400">Pending</span>
                )}
              </div>

              {/* Location Error Feedback & Retry */}
              {locationStatus === "failed" && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                    <span className="text-[11px] leading-relaxed">{locationErrorMessage}</span>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => scannedEmployee && processLocationCheck(scannedEmployee)}
                      className="px-2.5 py-1 text-[11px] rounded bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer shadow-2xs"
                    >
                      Retry GPS
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        // Allow manual supervisor bypass
                        setLocationStatus("success");
                        if (scannedEmployee) processFaceRecognition(scannedEmployee);
                      }}
                      className="px-2.5 py-1 text-[11px] rounded bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-medium cursor-pointer shadow-2xs"
                    >
                      Bypass GPS
                    </button>
                  </div>
                </div>
              )}

              {/* Step 3: Face Recognition */}
              <div
                className={`p-3 rounded-lg border flex items-center justify-between text-xs transition-colors ${
                  !settings.enableProfilePicValidation
                    ? "bg-slate-50 border-slate-200 text-slate-500"
                    : faceStatus === "match"
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                    : faceStatus === "mismatch"
                    ? "bg-rose-50/70 border-rose-200 text-rose-900"
                    : currentStep === "face_recognition"
                    ? "bg-purple-50/70 border-purple-200 text-purple-900"
                    : "bg-slate-50 border-slate-200 text-slate-500"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-white border border-slate-200 flex items-center justify-center font-mono text-[10px] font-medium text-slate-700 shadow-2xs">
                    3
                  </div>
                  <div>
                    <div className="font-medium text-slate-900">AI Profile Photo Match</div>
                    <div className="text-[10px] text-slate-500">
                      {settings.enableProfilePicValidation
                        ? faceSimilarityScore !== null
                          ? `Match: ${faceSimilarityScore}% (Req: ${settings.faceSimilarityThreshold}%)`
                          : `Threshold: ${settings.faceSimilarityThreshold}% match`
                        : "Bypassed in Settings"}
                    </div>
                  </div>
                </div>
                {!settings.enableProfilePicValidation ? (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200">
                    Bypassed
                  </span>
                ) : faceStatus === "match" ? (
                  <CheckCircle2 size={16} className="text-emerald-600" />
                ) : faceStatus === "mismatch" ? (
                  <XCircle size={16} className="text-rose-600" />
                ) : currentStep === "face_recognition" ? (
                  <Loader2 size={14} className="animate-spin text-purple-600" />
                ) : (
                  <span className="text-[10px] font-mono text-slate-400">Pending</span>
                )}
              </div>

              {/* Face Error Feedback & Retry */}
              {faceStatus === "mismatch" && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                    <span className="text-[11px] leading-relaxed">{faceErrorMessage}</span>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => scannedEmployee && processFaceRecognition(scannedEmployee)}
                      className="px-2.5 py-1 text-[11px] rounded bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer shadow-2xs"
                    >
                      Retry Face Match
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        // Allow manual supervisor override
                        setFaceStatus("match");
                        if (scannedEmployee) finalizeAttendance(scannedEmployee, 75);
                      }}
                      className="px-2.5 py-1 text-[11px] rounded bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-medium cursor-pointer shadow-2xs"
                    >
                      Bypass Face
                    </button>
                  </div>
                </div>
              )}

              {/* Step 4: Mark Attendance */}
              <div
                className={`p-3 rounded-lg border flex items-center justify-between text-xs transition-colors ${
                  currentStep === "success"
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                    : currentStep === "saving"
                    ? "bg-sky-50/70 border-sky-200 text-sky-900"
                    : "bg-slate-50 border-slate-200 text-slate-500"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-white border border-slate-200 flex items-center justify-center font-mono text-[10px] font-medium text-slate-700 shadow-2xs">
                    4
                  </div>
                  <div>
                    <div className="font-medium text-slate-900">Mark Attendance</div>
                    <div className="text-[10px] text-slate-500">
                      {currentStep === "success" ? `Logged at ${checkInTimeFormatted}` : "Instant sync with Payroll"}
                    </div>
                  </div>
                </div>
                {currentStep === "success" ? (
                  <CheckCircle2 size={16} className="text-emerald-600" />
                ) : currentStep === "saving" ? (
                  <Loader2 size={14} className="animate-spin text-[#348bdd]" />
                ) : (
                  <span className="text-[10px] font-mono text-slate-400">Pending</span>
                )}
              </div>
            </div>

            {/* Cancel & Scan Next Button */}
            {scannedEmployee && currentStep !== "success" && (
              <button
                type="button"
                onClick={resetForNextScan}
                className="w-full mt-2 px-3 py-2 text-xs rounded-lg border bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer border-slate-200 shadow-2xs transition-colors"
              >
                Cancel & Reset Scanner
              </button>
            )}
          </div>

          {/* Settings & Geofence Status Card */}
          <div className="p-5 rounded-xl bg-white border border-slate-200/80 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-medium">
                Active Scanner Rules
              </span>
              <Link
                href="/payroll"
                className="text-[#348bdd] hover:underline text-xs inline-flex items-center gap-1 font-medium"
              >
                <span>Edit Settings</span>
                <ExternalLink size={11} />
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-[10px] uppercase font-medium text-slate-400 block">GPS Geofence</span>
                <span
                  className={`font-mono font-medium text-xs mt-0.5 block ${
                    settings.enableLocationValidation ? "text-emerald-700" : "text-slate-400"
                  }`}
                >
                  {settings.enableLocationValidation ? `Active (${settings.allowedRadiusMeters}m)` : "Disabled"}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-[10px] uppercase font-medium text-slate-400 block">Face Recognition</span>
                <span
                  className={`font-mono font-medium text-xs mt-0.5 block ${
                    settings.enableProfilePicValidation ? "text-purple-700" : "text-slate-400"
                  }`}
                >
                  {settings.enableProfilePicValidation ? `Strict (≥${settings.faceSimilarityThreshold}%)` : "Disabled"}
                </span>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1 border-t border-slate-100">
              <span className="truncate">Store: {settings.workplaceName}</span>
              <span className="font-mono text-slate-400">
                {(settings.workplaceLatitude ?? 15.8281).toFixed(4)}, {(settings.workplaceLongitude ?? 80.3524).toFixed(4)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Manual Employee Selection Modal */}
      {isManualModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-sm font-medium text-slate-900 flex items-center gap-2">
                <User size={16} className="text-[#348bdd]" />
                <span>Select Employee Manually</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsManualModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-xs px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                value={manualSelectQuery}
                onChange={(e) => setManualSelectQuery(e.target.value)}
                placeholder="Search staff by name, ID or mobile..."
                className="w-full text-xs pl-8 pr-3 py-2.5 rounded-lg border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-[var(--color-brand-primary)]"
                autoFocus
              />
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
              {filteredEmployees.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No matching employees found.
                </div>
              ) : (
                filteredEmployees.map((emp) => (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => {
                      setIsManualModalOpen(false);
                      handleQrDetected(emp.id);
                    }}
                    className="w-full p-2.5 flex items-center gap-3 hover:bg-slate-50 text-left transition-colors cursor-pointer"
                  >
                    {emp.profilePicUrl ? (
                      <img
                        src={emp.profilePicUrl}
                        alt={emp.name}
                        className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-sky-50 text-[#348bdd] border border-sky-100 flex items-center justify-center shrink-0 text-xs font-mono font-medium">
                        {emp.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1 text-xs">
                      <div className="font-medium text-slate-900 truncate">{emp.name}</div>
                      <div className="text-[11px] font-mono text-[#348bdd]">{emp.employeeId}</div>
                    </div>
                    <ArrowRight size={14} className="text-slate-400" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}